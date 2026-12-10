# Zappa — Piloto Shopee → Telegram (Fase 1)

Um robozinho que busca ofertas na Shopee e posta as melhores no canal
**Zappa** (@zappaoficial) no Telegram — sozinho, nos horários certos, sem
inventar oferta nenhuma.

> **Marca: Zappa.** Canal @zappaoficial, bot @zappaoficial_bot, slogan "Achou.
> Conferiu. Zappa." Amarelo elétrico #FFD400 + preto #111111, logo
> etiqueta preta + raio. Projeto separado, sem nenhuma relação com
> outro perfil ou marca do Fábio. O repositório no GitHub continua
> `piloto-achadinhos-shopee-telegram` por enquanto — é só o nome interno
> do código, e não será renomeado nesta etapa.
>
> **Você é o Fábio e não é técnico?** Este guia foi escrito para você.
> Você só precisa fazer a parte de **criar contas e copiar códigos**
> (secção "O que falta de você"). O resto o Muse faz.

## Identidade visual Zappa

| Peça | Arquivo | Onde usar |
|---|---|---|
| Logo | `assets/logo-zappa.webp` | Foto do canal @zappaoficial no Telegram |
| Capa | `assets/capa-zappa.webp` | Capa do canal @zappaoficial (não repete o nome, só a frase e o raio) |

- **Cores:** amarelo elétrico #FFD400 (principal) + preto #111111.
- **Tom das mensagens:** curto, direto, elétrico. Gancho "⚡ X% OFF —
  Zappa achou", preço antigo riscado → preço novo, selo
  "✓ PREÇO CONFERIDO" em todo post. Sem "IMPERDÍVEL!!!", sem "menor
  preço da história" sem histórico, sem urgência inventada.
- **Bio do canal:** "O preço caiu, a Zappa avisou. Ofertas conferidas
  no link antes de postar, todos os dias, das 9h às 22h. Tech, games,
  moda e casa — só entra o que é desconto de verdade. Se o preço mudar,
  a gente avisa."

## O que é o piloto

Um programa que roda a cada 15 minutos e faz isto, nesta ordem:

1. **Busca** ofertas na Shopee (por palavra-chave: achadinhos, cozinha, sono…).
2. **Filtra** só as boas: desconto de pelo menos 20%, nota 4,0 ou mais,
   50 ou mais vendas, preço entre R$ 10 e R$ 500.
3. **Dá uma nota** de 0 a 100 (desconto + comissão + vendas + avaliação);
   só entra na fila quem tira 60 ou mais.
4. **Evita repetição:** não posta o mesmo produto 2 vezes em 5 dias,
   nem produto com título muito parecido com um post recente.
5. **Confere o preço segundos antes de postar:** se subiu ou o desconto
   sumiu, descarta. Se o preço caiu 5% ou mais depois de 3 dias, pode
   postar de novo avisando "BAIXOU DE PREÇO!".
6. **Posta no canal** (foto + legenda + botão "Ver oferta na Shopee"),
   no máximo 20 por dia, entre 09:00 e 22:00, com 25 a 45 minutos entre
   um post e outro.

## O que ele faz e o que ele NÃO faz

| Faz | NÃO faz |
|---|---|
| Posta só ofertas reais da Shopee, com preço conferido | Nunca inventa oferta, preço ou desconto |
| Pede para você seguir nada; só posta no canal | Não manda mensagem para ninguém, não usa seu número pessoal, não envia nada ao WhatsApp (a Fase 1 só gera o pacote para encaminhar à mão — não existe API oficial de postagem em canal) |
| Para sozinho após 3 erros seguidos | Não compra nada, não gasta nada, não vende nada sozinho |
| Guarda histórico de preços por 90 dias | Não copia ofertas de outros grupos ou canais |
| Obedece a você pelo bot: /pausar, /retomar, /agora, /status, /fila | Não posta fora do horário nem acima do teto de 20/dia |

**Modo de segurança (dry-run):** por padrão o piloto **só escreve no log
o que ele postaria**. Nada é enviado ao Telegram até você autorizar
explicitamente (ver "Como ligar a postagem real").

## Pré-requisitos

- Um computador ou servidor com **Node.js 22 ou mais** instalado.
- Uma conta no **GitHub** (para rodar o ciclo automático de 15 em 15 min).
- Uma conta no **Telegram** (a sua, normal).
- Uma conta no **programa de afiliados da Shopee** — ou, se preferir
  começar sem ela, o **modo manual** (abaixo).

## Passo a passo

### 1. Criar o bot no Telegram (BotFather)

1. No Telegram, fale com **@BotFather** e envie `/newbot`.
2. Escolha o nome `Zappa` e o username `zappaoficial_bot`. O username precisa
   terminar em `bot`. **Confirmado:** `@zappa` e `@zappa_bot` já estavam
   em uso, então o bot final é `@zappaoficial_bot` — criado e ativo.
3. O BotFather responde com um **token** — um código comprido parecido
   com `123456789:AAE...`. **Guarde este token: ele é a senha do bot.
   Não mostre a ninguém nem cole em nenhum grupo.**
4. O **ID numérico de usuário** do Fábio (admin) já está confirmado:
   `1009138420`. Esse ID diz ao piloto que **você** é o admin.

### 2. Criar o canal e ligar o bot a ele

1. No Telegram, crie um **canal público** chamado `Zappa`, com
   @ `zappaoficial` (https://t.me/zappaoficial). **Confirmado:**
   `@zappa` já estava em uso, então o canal final é `@zappaoficial`.
2. Coloque a logo (`assets/logo-zappa.webp`) como foto do canal e a
   capa (`assets/capa-zappa.webp`) como imagem de capa.
3. Adicione o bot `@zappaoficial_bot` como **administrador** do canal
   (precisa poder postar).
4. O **ID do canal** já está confirmado: `-1006005043512`.
   Esse número é o `TELEGRAM_CHAT_ID` (ver `.env.example`).

### 3. Pegar o App ID e o App Secret da Shopee (ou usar o modo manual)

**Opção A — automática (recomendada):**

1. Entre no **portal de afiliados da Shopee** (programa de afiliados,
   Brasil) com a sua conta.
2. Crie um aplicativo / credencial de API e copie o **App ID** e o
   **App Secret**. São as chaves que deixam o piloto buscar ofertas
   sozinho.
3. Guarde os dois como segredos (próximo passo).

**Opção B — manual (sem conta de API):**

1. Copie `data/manual-links.example.json` para `data/manual-links.json`.
2. Cole ali as URLs de produtos Shopee que você quer postar, no formato
   `https://shopee.com.br/...-i.<loja>.<produto>`.
3. **Atenção:** no modo manual o piloto **não conhece o preço** do
   produto, então ele **não posta** até ter as credenciais da Shopee
   para conferir o preço. O modo manual sozinho serve para deixar os
   links prontos — a postagem precisa da Opção A.

### 4. Colocar os segredos no GitHub (nunca no código)

No repositório do piloto, vá em **Settings → Secrets and variables →
Actions → New repository secret** e crie um por um:

| Secret | O que é |
|---|---|
| `TELEGRAM_BOT_TOKEN` | O token do passo 1 |
| `TELEGRAM_CHAT_ID` | O ID do canal do passo 2: `-1006005043512` |
| `TELEGRAM_ADMIN_IDS` | O seu ID numérico do passo 1: `1009138420` |
| `SHOPEE_APP_ID` | O App ID da Shopee (Opção A) |
| `SHOPEE_APP_SECRET` | O App Secret da Shopee (Opção A) |
| `DASHBOARD_PASSWORD` | Uma senha forte, inventada por você, para o painel |

**Regras de ouro:** segredo só vive em **Secrets** (GitHub) ou no
arquivo **`.env`** (no seu computador). Nunca cole token ou senha no
código, num commit, num print ou num grupo. O arquivo `.env` já está
no `.gitignore` — ele nunca vai para o GitHub. Antes de cada execução
o script `scripts/check-secrets.sh` procura segredos vazados no código.

### 5. Rodar em dry-run no seu computador (para ver antes de ligar)

```bash
cd ~/workspace/ofertas/fase1-piloto
cp .env.example .env        # e preencha o .env com os seus dados
npm install                 # instala só o TypeScript (ferramenta de build)
npm test                    # compila e roda os 100 testes (tudo deve passar)
node dist/run.js --once --dry-run
```

Você vai ver no terminal o que o piloto faria: quantas ofertas achou,
quantas filtrou, quantas entraram na fila e o que ele "postaria".
**Nada é enviado ao Telegram** — é só um ensaio. Sem credenciais da
Shopee, ele roda em modo manual e só loga isso.

### 6. Como ligar a postagem real

Só depois de ver o dry-run funcionando bem por alguns dias:

1. No GitHub, crie (ou edite) os Secrets `DRY_RUN` = `false` e
   `POSTING_ENABLED` = `true`. O workflow `.github/workflows/pilot.yml`
   já lê esses valores — **nada no código precisa mudar**.
2. A postagem real só acontece quando as 4 condições estão juntas:
   `POSTING_ENABLED=true` **e** `DRY_RUN=false` **e** token **e** chat
   presentes. Se qualquer uma faltar, o piloto só loga.
3. O ciclo automático roda sozinho a cada 15 min pelo GitHub Actions.

**Para voltar ao modo seguro** é só trocar os Secrets de volta
(`DRY_RUN=true`, `POSTING_ENABLED=false`) — o piloto volta a só logar.

### 7. Como pausar, retomar e acompanhar

**Pelo bot no Telegram** (só você, o admin, consegue os 3 últimos):

| Comando | O que faz |
|---|---|
| `/status` | Posts de hoje, fila, pausado, falhas, último ciclo |
| `/fila` | As próximas 5 ofertas da fila |
| `/pausar` | Pausa tudo (só admin) |
| `/retomar` | Retoma (só admin) |
| `/agora` | Posta a próxima da fila agora (só admin; respeita teto e janela) |

**Pelo painel (só leitura):** para ver fila, posts do dia e falhas
numa página, rode o painel junto com o polling no mesmo processo:

```bash
npm run serve
# Painel em http://127.0.0.1:3000 — pede DASHBOARD_USER e DASHBOARD_PASSWORD.
# Sem TELEGRAM_BOT_TOKEN, sobe só o painel e avisa.
```

O painel nunca mostra segredos e não deixa mudar nada — é só leitura.
Sem `DASHBOARD_PASSWORD` configurada, ele **recusa subir**.

## O que NÃO fazer

- **Não compartilhe o token do bot** com ninguém — quem tem o token
  controla o bot.
- **Não use o seu número pessoal no WhatsApp** para automação de
  ofertas — o piloto usa **só a Bot API oficial do Telegram**
  (`api.telegram.org`), nunca conta pessoal, userbot ou Telethon.
- **Não copie ofertas de outros grupos ou canais** — as ofertas vêm
  da API da Shopee ou dos links que você colou.
- **Não rode `npm install` em repositório alheio** — alguns repositórios
  auditados tinham `postinstall` malicioso (um deles baixava um binário
  escondido). Este piloto tem **zero dependências de runtime** e só o
  pacote oficial `typescript` como ferramenta de build; o `npm install`
  dele é seguro.
- **Não cole segredos no código nem no chat** — só em Secrets ou `.env`.

## O que falta do Fábio para ligar a postagem real

1. **Token do bot** (`TELEGRAM_BOT_TOKEN`) — bot `@zappaoficial_bot`
   já criado no @BotFather; falta só guardar o token dele no GitHub
   Secrets (nunca no chat nem no código).
2. **ID do canal** (`TELEGRAM_CHAT_ID`) — ✅ confirmado:
   `-1006005043512` (canal público @zappaoficial, bot já é admin).
3. **Seu ID numérico** (`TELEGRAM_ADMIN_IDS`) — ✅ confirmado:
   `1009138420`.
4. **Shopee App ID e App Secret** — criar a credencial no portal de
   afiliados Shopee (**ou** aceitar o modo manual colando links em
   `data/manual-links.json` — mas sem a API o piloto não posta).
5. **Senha do painel** (`DASHBOARD_PASSWORD`) — inventar uma senha forte.
6. **Autorização para ligar** — dizer "pode ligar" para trocar
   `DRY_RUN` para `false` e `POSTING_ENABLED` para `true` nos Secrets.
7. **(Opcional, depois)** Um lugar sempre ligado para rodar
   `npm run serve` (painel + comandos do bot). O ciclo de 15 min já
   roda sozinho no GitHub Actions; só o polling e o painel precisam de
   um processo contínuo.

Sem os itens 1–4 e 6, o piloto fica em dry-run (só logando) — por
desenho, nunca posta sem eles.

## Arquivos do projeto

| Arquivo | Papel |
|---|---|
| `src/run.ts` | O ciclo: busca → filtro → score → dedup → fila → revalidação → postagem |
| `src/config.ts` | Tudo via variáveis de ambiente, defaults seguros |
| `src/shopee.ts` | Cliente da Shopee Open API (GraphQL, assinatura SHA256) |
| `src/manual.ts` | Modo manual (`data/manual-links.json`) |
| `src/scoring.ts` | Nota 0–100 (desconto 40 + comissão 25 + vendas 20 + avaliação 15); limiar 60 |
| `src/dedup.ts` | Não repete item em 5 dias nem título parecido (≥ 0,8) |
| `src/queue.ts` | Fila ordenada por nota |
| `src/scheduler.ts` | Janela 09–22h, intervalo 25–45 min, teto 20/dia, pausa após 3 falhas, repost por queda ≥ 5% após ≥ 3 dias |
| `src/state.ts` | `data/state.json` (escrita atômica); histórico de preços 90 dias |
| `src/telegram.ts` | Envio pela Bot API oficial (com retry e fallback de foto) |
| `src/templates.ts` | Legenda PT-BR no tom Zappa (≤ 1024 caracteres, HTML escapado, sem texto enganoso, selo "✓ PREÇO CONFERIDO") |
| `src/whatsapp-pack.ts` | Pacote WhatsApp pronto para encaminhar (Fase 1, manual, só leitura — texto + imagem + link com UTM; nunca envia nada ao WhatsApp) |
| `assets/logo-zappa.webp` | Logo Zappa — foto do canal @zappaoficial |
| `assets/capa-zappa.webp` | Capa Zappa — imagem de capa do canal @zappaoficial |
| `src/commands.ts` | Comandos do bot (puros, sem I/O) |
| `src/poll.ts` | Polling de comandos (getUpdates, offset persistido) |
| `src/dashboard.ts` | Painel somente leitura com Basic Auth |
| `src/server.ts` | Entrypoint combinado: painel + polling no mesmo processo (`npm run serve`) |
| `tests/` | 100 testes (`node:test`, zero dependências novas) — ver `docs/relatorio-testes-dry-run-2026-12-09.md` |
| `data/keywords.json` | 24 palavras-chave do rodízio de busca |
| `.github/workflows/pilot.yml` | Ciclo a cada 15 min + health-check semanal |
| `.github/workflows/keep-alive.yml` | Mantém o cron do GitHub ativo |

## WhatsApp (Fase 1 — manual, sem automação)

Não existe API oficial para postar no canal do WhatsApp (verificado em
dez/2026) — por isso o piloto **não envia nada** ao WhatsApp. A Fase 1
só deixa o encaminhamento pronto:

1. Crie o canal **"Zappa — Ofertas Shopee"** no aplicativo do WhatsApp
   (aba Atualizações → criar canal, foto = logo Zappa). Só você faz
   isso, no celular — 2 minutos. ✅ Criado em 10/12/2026:
   https://whatsapp.com/channel/0029VbECgQrFsn0by81D5s0c
2. Para cada oferta da fila, o piloto já gera o **pacote pronto para
   encaminhar**: texto com gancho, preço, desconto, avaliação, selo
   "✓ PREÇO CONFERIDO", link de afiliado com UTM
   (`utm_source=whatsapp&utm_medium=channel`) e a URL da imagem.
   O link curto de afiliado vai intacto — os UTMs entram só como query
   string, sem quebrar o redirect nem a comissão.
3. **Encaminhar num só toque — página de pacotes:**
   https://fabiobpaa.github.io/piloto-achadinhos-shopee-telegram/zappa/pacotes/
   Abra no celular: cada oferta da fila é um cartão com a imagem e o
   texto. Toque em **"Compartilhar no WhatsApp"** — a imagem e o texto
   vão juntos (Web Share API). Depois, no WhatsApp, mande para você
   mesmo (conversa "Mensagens para mim") e encaminhe para o canal
   (segure a mensagem → Encaminhar → canal "Zappa — Ofertas Shopee").
   O compartilhamento direto do sistema para o canal não existe:
   canais não aparecem como destino no seletor de compartilhamento —
   o caminho do admin é compartilhar para si e encaminhar para o
   canal. Se o compartilhamento falhar, a página cai para compartilhar
   só o texto e, em último caso, copia o texto (botão "Copiar texto").
   A página é regenerada a cada ciclo do piloto (imagens baixadas para
   a mesma origem, obsoletas removidas); geração best-effort — nunca
   derruba o ciclo nem o Telegram.
4. Alternativas manuais (sem a página): o painel (`npm run serve`)
   mostra o pacote da próxima oferta; o terminal mostra com:

```bash
npm run whatsapp-pack        # pacote da próxima oferta da fila
npm run whatsapp-pack -- --all  # pacotes de todas as ofertas da fila
npm run whatsapp-page        # regenera a página de pacotes localmente
```

O comando é somente leitura: não altera a fila nem o estado, não
posta no Telegram e não custa nada. A Fase 2 (Cloud API, 1 resumo
diário pago por destinatário) só faz sentido com audiência e receita —
ver `~/workspace/ofertas/whatsapp/pesquisa-whatsapp-2026-12-10.md`.

## O que o piloto busca: o que vende (não só o maior desconto)

Regra do Fábio (2026-12-10): manter os DOIS critérios juntos — o sistema
já pesa vendas e avaliação e não posta produto encalhado (isso continua),
E caça também o que está vendendo agora e compra por impulso. Desconto
real + avaliação boa + vendas comprovadas continuam obrigatórios; nunca se
baixa o piso de qualidade para perseguir tendência.

**Piso de qualidade (obrigatório, não muda):** desconto real ≥ 20%,
avaliação ≥ 4,0, vendas ≥ 50, score ≥ 60, preço revalidado segundos antes
de postar. Produto sem venda comprovada não entra, por maior que seja o
desconto.

**Por cima do piso, a seleção prioriza tendência e impulso:**

- **Score reponderado (2026-12-10):** vendas valem 30 pontos (antes 20),
  desconto 35 (antes 40), comissão 20 (antes 25), avaliação 15. Total 100.
  Um produto com milhares de vendas e desconto real passa na frente de um
  com desconto maior e quase nenhuma venda.
- **Keywords "o que vende" (pesquisa 2026-12-10, fontes públicas — Mapa
  Shopee 2026, levantamento anual da Shopee, Nuvemshop, HunterHub, Tray,
  Loja Integrada):** as categorias que mais vendem no Brasil são celulares
  e acessórios, casa e utilidades, eletrodomésticos de cozinha, moda
  feminina, beleza e fitness/pet. O perfil que converte é sempre o mesmo:
  ticket R$ 20–80, utilidade imediata, desejo imediato, apelo visual.
  O item mais vendido de 2025 foi o jogo de lençol casal 400 fios (11M+
  de buscas). A lista em `data/keywords.json` começa por essas categorias
  (air fryer, smartwatch, fone de ouvido, caixa de som, jogo de lençol,
  lip tint, bolsa, óculos de sol, liquidificador, mini processador, jogo
  de panelas, tênis, capinha, kit de pincéis...) e só depois traz as
  demais. O rodízio passa por todas, mas as de tendência vêm primeiro.

## Regra de diversidade (vale sempre)

Regra do Fábio (2026-12-10): o canal NUNCA pode repetir produtos nem
focar num só tipo. Vale para o lote inicial e para sempre, e está gravada
no código (não é só um cuidado manual):

- **Dedup por título vale também dentro do mesmo lote:** duas ofertas
  idênticas encontradas na mesma busca não entram juntas na fila (antes
  disso, a mesma barra de LED foi postada duas vezes seguidas, msgs 10 e
  11 de 2026-12-10).
- **No máximo 2 ofertas da mesma categoria na fila viva.**
- **No máximo 2 posts da mesma categoria por dia** (a categoria do post
  fica guardada no estado desde 2026-12-10).
- **O post nunca repete a categoria do post anterior** quando há outra
  categoria na fila.

Categoria = a keyword que originou a oferta (ex.: "fone de ouvido",
"air fryer", "garrafa térmica").

## Limitações conhecidas

1. **Endpoint/campos da Shopee não verificados sem credenciais.**
   O endpoint, a assinatura e a query são os documentados publicamente,
   e o mapeamento aceita variações de campo — mas a primeira chamada
   real com credenciais pode exigir ajuste. O piloto falha de forma
   limpa nesse caso (pausa após 3 falhas, nada postado).
2. **Preços em centavos:** a API pode devolver preços em centavos; a
   heurística só converte valores ≥ 100000. Vale conferir no primeiro
   retorno real.
3. **Dedup por título:** posts feitos antes da v0.2 não têm título
   guardado no estado; esses só são bloqueados por itemId. A partir do
   primeiro post com o código atual, o título passa a ser guardado.
4. **Shim `node:http`:** o projeto instala só `typescript` (sem
   `@types/node`), então os tipos mínimos do Node vivem em shims.
   `src/node-shims.d.ts` não declara `node:http`, por isso
   `src/telegram-shims.d.ts` existe e **não** é duplicado — ele é
   necessário. Se um dia `@types/node` for permitido, os dois shims
   podem ser apagados.
5. **Polling precisa de processo contínuo:** sem `npm run serve`
   rodando, os comandos do bot não respondem (o ciclo de postagem
   continua sozinho pelo GitHub Actions).

## Testes

```bash
npm test   # compila (tsc) e roda os 131 testes contra o dist/
```

Relatório completo da última rodada (2026-12-09, 100/100 passando,
incluindo a simulação de um dia inteiro 09h–22h):
[`docs/relatorio-testes-dry-run-2026-12-09.md`](docs/relatorio-testes-dry-run-2026-12-09.md)

Código próprio, reimplementado do zero. Nenhuma linha copiada dos
repositórios auditados em `~/workspace/ofertas/auditoria/` (usados só
como referência de desenho). Licença MIT.
