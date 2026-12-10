# Relatório de testes — Piloto Shopee → Telegram (Fase 1)

**Data:** 2026-12-09
**Escopo:** frente final (testes + integração + documentação) do piloto em `~/workspace/ofertas/fase1-piloto/`
**Como rodar:** `npm test` (compila com `tsc` e roda a suíte com `node:test`, zero dependências novas)
**Resultado: 100 testes, 100 passaram, 0 falharam** (duração ~18 s, Node v24.22.1)

> Nenhum teste toca na rede, em dados reais ou em segredos. Tudo usa mocks
> (cliente Shopee fake, sender fake, `fetch` fake) e valores fictícios
> (`test-app-id`, token `123456789:TESTE-FAKE-TOKEN`). Nenhuma oferta real
> foi postada em lugar nenhum.

## 1. O que foi testado

| Área | Arquivo de teste | Testes |
|---|---|---|
| Score 0–100, limiar 60 | `tests/scoring.test.mjs` | 6 |
| Dedup por itemId (5 dias) e por título (≥ 0,8) | `tests/dedup.test.mjs` | 6 |
| Scheduler: janela, teto, intervalo, pausa, repost | `tests/scheduler.test.mjs` | 8 |
| Templates: legenda ≤ 1024, escape HTML, sem texto enganoso | `tests/templates.test.mjs` | 8 |
| Comandos /status /fila /pausar /retomar /agora (admin vs não-admin) | `tests/commands.test.mjs` | 7 |
| Config: defaults seguros, TELEGRAM_ADMIN_IDS, canPostReally | `tests/config.test.mjs` | 6 |
| Estado: compat retroativa, markPosted, contador diário | `tests/state.test.mjs` | 7 |
| Fila: ordem por score, sem duplicar itemId | `tests/queue.test.mjs` | 3 |
| Modo manual: itemId, URL válida, preço 0 | `tests/manual.test.mjs` | 5 |
| Cliente Shopee: mapeamento, centavos, sem credenciais | `tests/shopee.test.mjs` | 6 |
| Telegram: dry-run, retry 429, fallback 400, mensagem de queda | `tests/telegram.test.mjs` | 9 |
| Polling: offset, processUpdate, loop com fetch fake | `tests/poll.test.mjs` | 6 |
| Dashboard: recusa sem senha, Basic Auth, somente leitura, escape | `tests/dashboard.test.mjs` | 4 |
| Ciclo: nunca inventa ofertas, revalidação, dedup, pausa, intervalo, teto, sender | `tests/run-cycle.test.mjs` | 12 |
| **Simulação do dia inteiro (09h–22h)** | `tests/day-simulation.test.mjs` | 1 |
| CLI dry-run sem credenciais (exit 0) | `tests/cli.test.mjs` | 1 |
| server.ts: applyPollAction, serve só-painel, serve sem nada | `tests/server.test.mjs` | 4 |
| **Total** | | **100** |

## 2. Simulação de um dia inteiro (a prova principal)

**Como:** relógio simulado em `America/Sao_Paulo`, 1 ciclo a cada 15 min
(o mesmo ritmo do cron do GitHub Actions), das 09:00 às 22:00 do dia
2026-12-10 = **53 ciclos**. Mock do cliente Shopee com um pool de 60
ofertas simuladas (40 fortes, que passam filtro + score ≥ 60; 20 fracas,
que não passam), preços estáveis. Sender fake regista cada post com o
horário simulado. Nada de rede, nada real.

**Números desta execução** (o número de posts varia de 18 a 20 entre
execuções, porque o intervalo é sorteado — ver §5):

| Métrica | Valor |
|---|---|
| Ciclos executados | 53 |
| Ofertas encontradas (60 por ciclo) | 3.180 |
| Filtradas (fracas + já vistas) | 3.140 |
| Enfileiradas | 40 |
| **Postadas** | **20** |
| Descartadas por revalidação | 0 |
| Itens postados 2 vezes | **0** |
| Posts fora da janela 09:00–22:00 | **0** |
| Primeiro post | 09:00 |
| Último post | 21:45 |
| Menor intervalo real entre posts | 30 min |
| Maior intervalo real entre posts | 45 min |
| Intervalo sorteado (mín–máx) | 25–42 min |
| Ofertas fracas postadas | 0 |
| Fila restante no fim do dia | 20 |
| Pausado / falhas no fim do dia | não / 0 |

**O que a simulação prova:** nenhum item postado 2 vezes; teto de 20/dia
respeitado (nesta execução o teto foi atingido: 20 posts); nenhum post
fora da janela; intervalo sempre ≥ 25 min (na prática 30–45 min, porque
o sorteio de 25–45 min é quantizado nos ticks de 15 min do cron);
nenhuma oferta fraca postada; o piloto termina o dia íntegro, com fila
para o dia seguinte.

## 3. Nunca há oferta falsa/demo

- **Sem credenciais Shopee e sem links manuais:** ciclo devolve
  `found=0, queued=0, posted=0`, fila e `posted` vazios no estado.
  O CLI (`node dist/run.js --once --dry-run`) sai com **exit 0** e loga
  "modo manual".
- **Oferta manual com preço 0:** entra na fila (com os filtros zerados
  no teste, para chegar lá) e **fica na fila para sempre sem ser
  postada** — 2 ciclos seguidos, 0 envios, 1 item na fila, sem duplicar.
  Com os filtros padrão ela nem entra na fila (preço fora da faixa).
- **Sem credenciais, `searchOffers`/`getOffer` lançam
  `ShopeeCredentialsError`** (erro limpo, sem dados falsos) e
  `generateShortLink` devolve a URL original.

## 4. Revalidação de preço (segundos antes de postar)

| Caso | Resultado provado |
|---|---|
| Preço subiu (R$ 50 → R$ 80) | Descartada, 0 envios, preço novo (R$ 80) registado no histórico |
| Desconto sumiu (50% → 0%, mesmo preço) | Descartada, 0 envios |
| Item sumiu da API (`getOffer` = null) | Descartada, 0 envios |
| Queda ≥ 5% após ≥ 3 dias (R$ 100 → R$ 90, 4 dias depois) | **Repost com `priceDropFrom = 100`** (preço anterior real) e o estado passa a guardar R$ 90 |

A mensagem de queda (`📉 BAIXOU DE PREÇO! −10%`, com o preço anterior
riscado) foi verificada na legenda capturada do `sendPhoto` fake.

## 5. Bugs reais encontrados pelos testes — e corrigidos

1. **O intervalo de 25–45 min entre posts NÃO era aplicado.** O cron
   roda a cada 15 min e o `canPostNow` só checava pausa, janela e teto;
   `randomIntervalMinutes`/`nextPostTime` existiam mas nunca eram usados.
   Na prática, os posts sairiam com 15 min de intervalo. **Correção
   (código próprio):** após cada post, `state.nextPostAfter` recebe
   `nextPostTime()` (sorteio 25–45 min, respeitando a janela); o
   `canPostNow` bloqueia até esse horário. Com o cron de 15 min, os
   intervalos reais ficam em 30 ou 45 min (média 41,25 min) — por isso
   um dia de 13 h comporta 18–20 posts, e o teto de 20/dia raramente é
   o fator limitante; o intervalo é.
2. **A mensagem de queda de preço existia mas nunca era usada.**
   O repost por queda sairia com a mensagem normal, sem mencionar a
   queda. **Correção:** o `OfferSender` aceita `opts.priceDropFrom`
   (preço anterior real); o ciclo passa o valor quando o repost é
   elegível; `postOffer` usa `formatPriceDropMessage` nesse caso.
3. **Comentário errado em `src/scoring.ts`:** dizia que comissão de
   R$ 0,50 valia ~7 pontos; o cálculo real dá ~4,4. Corrigido o
   comentário (o código estava certo).

Também foram corrigidos 3 erros nos próprios testes (expectativas
minhas erradas, não do código): regex do `/status`, valor de
`commissionPoints(0.5)` e a expectativa de 20 posts fixos na simulação.

## 6. Cobertura por regra de negócio

- **Score:** desconto 0/35/70/100%, comissão 0/0,5/5/10, vendas
  0/50/10000, avaliação 3,9/4,0/4,5/5,0; total nunca passa de 100;
  oferta fraca (~24 pts) não passa no limiar 60.
- **Dedup:** itemId postado há 1 dia bloqueia, há 6 dias libera,
  exatamente 5 dias libera; título similar 0,8 bloqueia, 0,67 libera;
  **dedup por título agora vale contra posts antigos** (o estado
  guarda o título desde a v0.2; estados antigos sem título continuam
  carregando — provado no teste de compatibilidade).
- **Pausa:** 3 falhas seguidas na busca → `paused=true`; ciclo pausado
  não busca mais; `resetFailures` só manual despausa.
- **Teto:** com 20 posts no dia, o ciclo enfileira mas não posta.
- **Comandos:** `/status` e `/fila` para qualquer pessoa;
  `/pausar`, `/retomar` e `/agora` só para admin (não-admin recebe
  "Só o admin" e nenhuma ação); `/agora` respeita pausa, fila vazia,
  janela e teto.
- **Templates:** legenda de título gigante fica ≤ 1024 caracteres;
  `<script>` no título sai escapado; sem desconto/avaliação/vendas
  quando o dado não existe; preço antigo riscado só com "de" maior;
  botão de CTA só com link http válido.
- **Telegram:** dry-run nunca chama o `fetch`; `sendPhoto` 400 faz
  fallback para `sendMessage`; 429 com `retry_after` retenta; 401 não
  retenta e lança `TelegramError`; `getMe` valida o token sem postar;
  `tokenLabel` nunca expõe o segredo.
- **Dashboard:** recusa subir sem usuário/senha; 401 sem auth ou com
  senha errada; `/health` e `/api/state` OK com auth; POST → 405;
  título com HTML sai escapado.
- **Polling:** offset persistido (`update_id + 1`); `/pausar` de admin
  processado, respondido e aplicado; texto sem `/` ignorado.
- **server.ts:** `/pausar` e `/retomar` aplicados no estado; `/agora`
  em dry-run roda o ciclo sem enviar; `serve` sem token sobe só o
  painel e avisa; sem painel e sem token sai com erro (exit 1).
- **Sender (wiring):** `resolveSender` só devolve sender com
  `POSTING_ENABLED=true`, `DRY_RUN=false`, token e chat presentes;
  `--dry-run` na linha de comando bloqueia mesmo com env ligado.

## 7. Limitações conhecidas (não resolvidas — dependem do mundo real)

1. **Endpoint/campos da Shopee não verificáveis sem credenciais.**
   O cliente usa o endpoint GraphQL documentado publicamente, a
   assinatura `SHA256(appId + timestamp + secret)`, a query
   `productOfferV2` e `generateShortLink`, com mapeamento defensivo
   (aceita variações de nome de campo). A primeira chamada real com
   credenciais pode exigir ajuste de header/campo — o código falha de
   forma limpa nesse caso (nunca inventa ofertas), mas **ninguém pode
   garantir que a primeira busca real funciona sem testar com a conta**.
2. **Preços em centavos:** a heurística só converte valores
   ≥ 100000 (ex.: 199000 → R$ 1.990,00). Um preço em centavos menor
   que isso (ex.: 1990 = R$ 19,90) seria lido como R$ 1.990,00 e
   cairia fora da faixa de preço (R$ 10–500) — ou seja, seria
   descartado, não postado errado. Vale conferir no primeiro retorno
   real da API.
3. **Dedup por título:** estados antigos (antes da v0.2) não têm
   título guardado; esses posts antigos só são bloqueados por itemId,
   não por título similar. A partir do primeiro post feito com o
   código atual, o título passa a ser guardado.
4. **Polling precisa de processo sempre ligado:** o ciclo de 15 min
   roda no GitHub Actions, mas os comandos do bot (`/pausar`, `/agora`)
   e o painel só funcionam com `npm run serve` rodando em algum lugar
   contínuo. Sem isso, o piloto posta sozinho mas não obedece comandos.
5. **O `nextPostTime` usa offset fixo de -03:00** para empurrar o
   próximo post para a abertura da janela. Brasília não tem horário de
   verão desde 2019, então o offset é estável.
6. **O loop de polling real não tem busy-loop:** o `getUpdates` usa
   long polling de 30 s (a API segura a resposta). O busy-loop visto
   durante os testes era do stub fake, não do código real — corrigido
   no teste com latência simulada.
7. **Números da simulação variam entre execuções** (18–20 posts/dia)
   porque o intervalo é sorteado com `Math.random`. Os intervalos
   sorteados ficam sempre em 25–45 min e os reais em 30–45 min.

## 8. Veredito: pronto para dry-run real de 3–5 dias?

**Sim — com duas ressalvas.**

**Por quê sim:**
- 100/100 testes passam, incluindo a simulação do dia inteiro com
  0 duplicatas, 0 posts fora da janela, intervalos respeitados e
  0 ofertas inventadas.
- O default é seguro: sem autorização explícita (`POSTING_ENABLED=true`
  + `DRY_RUN=false` + token + chat), nada é enviado — o ciclo só loga.
- As regras duras estão provadas: revalidação antes de postar, preço 0
  nunca postado, pausa após 3 falhas, teto diário, dedup por itemId e
  por título (inclusive contra posts antigos).
- `npm run typecheck`, `npm run build` e `bash scripts/check-secrets.sh`
  passam limpos.

**Ressalvas (o que o dry-run real precisa provar e os testes não podem):**
1. **A primeira chamada real à Shopee Open API** — endpoint, headers e
   campos GraphQL não foram verificáveis sem credenciais. No dry-run,
   observar os logs: se a busca falhar, o piloto pausa após 3 falhas
   (por desenho) e nada é postado; será preciso ajustar o cliente com
   o retorno real da API.
2. **Preços em centavos** — conferir o primeiro retorno real: se os
   preços vierem em centavos abaixo de 100000, a heurística não
   converte e as ofertas serão descartadas por preço fora da faixa
   (seguro, mas a fila ficaria vazia).

**Recomendação prática para os 3–5 dias:** rodar com `DRY_RUN=true`
e credenciais Shopee reais no `.env` (ou Secrets), acompanhar os logs
de cada ciclo (o que foi encontrado, filtrado, enfileirado e "postaria"),
e só então decidir ligar a postagem real — quando o Fábio entregar o
que falta (ver README, secção "O que falta do Fábio").

## 9. Arquivos criados/alterados nesta frente

**Integração (src/):**
- `src/run.ts` — `main()` injeta o sender via `resolveSender()`; ciclo
  aceita `cfg`/`client`/`now` injetáveis (testes); dedup por título
  contra posts antigos; `nextPostAfter` após cada post; repost passa
  `priceDropFrom` ao sender; `now` usado em vez de `new Date()` solto.
- `src/config.ts` — lê `TELEGRAM_ADMIN_IDS` (`telegramAdminIds`);
  `parseAdminIds` centralizado aqui.
- `src/types.ts` — `posted` guarda `title?`; estado ganha
  `nextPostAfter`; `OfferSender` aceita `opts.priceDropFrom`;
  `ShopeeClientLike` (interface estrutural para o mock).
- `src/state.ts` — `markPosted` guarda o título; `loadState` compatível
  com estados antigos (sem título, sem `nextPostAfter`).
- `src/scheduler.ts` — `canPostNow` aplica o intervalo
  (`nextPostAfter`).
- `src/telegram.ts` — `postOffer` usa a mensagem de queda com
  `priceDropFrom`; `createOfferSender` repassa a opção.
- `src/poll.ts` — `parseAdminIds` re-exportado de `config.ts`;
  comentário do offset atualizado (já está no `.gitignore`).
- `src/server.ts` — **novo**: dashboard + polling no mesmo processo
  (`npm run serve`); `applyPollAction` (pausar/retomar/agora).
- `src/scoring.ts` — comentário da comissão corrigido (~4,4, não ~7).
- `src/telegram-shims.d.ts` — `Server.address()` declarado (usado nos
  testes do dashboard). **Mantido** (não apagado): o `node-shims.d.ts`
  do núcleo **não** declara `node:http`, então o shim duplicado não
  existe — ver README.
- `src/node-shims.d.ts` — `process.on('SIGINT'|'SIGTERM')` declarado
  (usado pelo `server.ts`).

**Configuração:**
- `.gitignore` — adicionado `.telegram-offset.json`.
- `.env.example` — adicionado `TELEGRAM_ADMIN_IDS` com comentário em PT-BR.
- `package.json` — scripts `serve` e `test` (`build` + `node --test tests/*.test.mjs`).
- `.github/workflows/pilot.yml` — nota do sender atualizada (wiring feito).

**Testes (tests/):** `helpers.mjs` + 17 arquivos `*.test.mjs` (ver tabela no §1).

**Documentação:** este relatório e o `README.md` reescrito (guia de setup em PT-BR).
