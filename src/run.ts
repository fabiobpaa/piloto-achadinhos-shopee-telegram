/**
 * Ciclo do piloto — orquestra coleta -> filtro -> score -> dedup -> fila -> postagem.
 *
 * Regras duras:
 * - Em dry-run (default), apenas LOGA o que seria postado. Nunca chama o
 *   Telegram, nunca marca nada como postado.
 * - Postagem real só se POSTING_ENABLED='true' E DRY_RUN='false' E token
 *   presente — e mesmo assim delegada a um `sender` injetável (o agente de
 *   Telegram implementa o envio; sem sender, nada é enviado). O main()
 *   injeta o sender (createOfferSender) quando as condições são atendidas.
 * - Intervalo entre posts: após cada post, `state.nextPostAfter` é sorteado
 *   (25–45 min); o ciclo não posta antes dele, mesmo com o cron de 15 min.
 * - Repost por queda de preço sai com a mensagem de queda (preço anterior
 *   real passado ao sender), não com a mensagem normal.
 * - Revalidação: o preço é conferido segundos antes de postar (getOffer);
 *   se o preço subiu ou o desconto sumiu, a oferta é descartada e registrada.
 * - Sem credenciais da Shopee, nenhuma oferta é inventada: o ciclo usa só o
 *   modo manual — e ofertas manuais sem preço validado nunca são postadas.
 * - Nenhuma chamada ao Telegram é feita neste arquivo.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canPostReally, config as defaultConfig, hasShopeeCredentials, loadKeywords, type PilotConfig } from './config.js';
import { dedupReason } from './dedup.js';
import { loadManualOffers } from './manual.js';
import { categoryOf, countByCategory, dequeueDiverse, enqueue, MAX_PER_CATEGORY, MAX_PER_CATEGORY_PER_DAY } from './queue.js';
import { canPostNow, isRepostEligible, nextPostTime, recordFailure, isWithinWindow } from './scheduler.js';
import { scoreOffer } from './scoring.js';
import { isTransientShopeeError, ShopeeClient } from './shopee.js';
import { loadState, markPosted, recordPrice, resetDailyCounterIfNeeded, saveState, todayInSaoPaulo, DEFAULT_STATE_PATH } from './state.js';
import { createOfferSender, getChatMemberCount } from './telegram.js';
import type { Offer, OfferSender, PilotState, RunCycleOptions, RunCycleResult } from './types.js';

export const DEFAULT_KEYWORDS_PATH = resolve('data/keywords.json');
export const DEFAULT_MANUAL_LINKS_PATH = resolve('data/manual-links.json');

/**
 * Escolhe a keyword do ciclo por rodízio (dia + hora + nº de posts do dia).
 *
 * CORREÇÃO 2026-12-10: o rodízio antigo usava só (dia + posts do dia).
 * Como o estado não persistia entre execuções do GitHub Actions, os posts
 * do dia eram sempre 0 e TODOS os ciclos buscavam a mesma keyword
 * ("brinquedos") — cujas 50 ofertas eram todas descartadas pelos filtros.
 * A hora entra no rodízio para a keyword mudar a cada hora mesmo sem
 * estado persistido; os posts do dia continuam variando dentro da hora.
 */
export function pickKeyword(keywords: string[], statePostsToday: number, now = new Date()): string {
  if (keywords.length === 0) return 'achadinhos';
  const dayNumber = Math.floor(now.getTime() / (24 * 60 * 60 * 1000));
  const hour = now.getHours();
  return keywords[(dayNumber * 24 + hour + statePostsToday) % keywords.length];
}

/**
 * Conjuntos da regra de diversidade para a seleção do post deste ciclo.
 * - blockedCategories: categorias com MAX_PER_CATEGORY_PER_DAY posts
 *   hoje (data de America/Sao_Paulo) — não postam mais hoje.
 * - avoidCategories: categoria do post mais recente — evitada quando há
 *   alternativa na fila (o canal nunca repete o tipo do post anterior).
 * Posts antigos sem `category` no estado são ignorados.
 */
export function diversitySets(
  state: PilotState,
  now = new Date(),
): { blockedCategories: Set<string>; avoidCategories: Set<string> } {
  const today = todayInSaoPaulo(now);
  const perCategory = new Map<string, number>();
  let lastCategory = '';
  let lastAt = 0;
  for (const entry of Object.values(state.posted)) {
    if (!entry.category) continue;
    const at = new Date(entry.postedAt).getTime();
    if (Number.isNaN(at)) continue;
    if (at > lastAt) {
      lastAt = at;
      lastCategory = entry.category;
    }
    if (todayInSaoPaulo(new Date(entry.postedAt)) === today) {
      perCategory.set(entry.category, (perCategory.get(entry.category) ?? 0) + 1);
    }
  }
  const blockedCategories = new Set(
    [...perCategory.entries()]
      .filter(([, n]) => n >= MAX_PER_CATEGORY_PER_DAY)
      .map(([c]) => c),
  );
  return {
    blockedCategories,
    avoidCategories: lastCategory ? new Set([lastCategory]) : new Set(),
  };
}

/** Filtros de qualidade do piloto (config). Devolve o motivo do descarte ou null. */
export function filterReason(offer: Offer, cfg: PilotConfig): string | null {
  if (offer.price < cfg.minPrice || offer.price > cfg.maxPrice) {
    return `preço R$ ${offer.price.toFixed(2)} fora da faixa R$ ${cfg.minPrice}–R$ ${cfg.maxPrice}`;
  }
  if (offer.discountPct < cfg.minDiscountPct) {
    return `desconto ${offer.discountPct}% abaixo do mínimo ${cfg.minDiscountPct}%`;
  }
  if (offer.rating < cfg.minRating) return `avaliação ${offer.rating} abaixo de ${cfg.minRating}`;
  if (offer.sold < cfg.minSold) return `vendas ${offer.sold} abaixo de ${cfg.minSold}`;
  if (!offer.affiliateUrl) return 'sem URL de afiliado';
  return null;
}

async function refreshChannelMembers(
  state: PilotState,
  cfg: PilotConfig,
  dryRun: boolean,
  now: Date,
  log: (msg: string) => void,
): Promise<void> {
  if (dryRun || cfg.telegramBotToken === '' || cfg.telegramChatId === '') return;
  try {
    const count = await getChatMemberCount(cfg.telegramBotToken, cfg.telegramChatId);
    state.channelMembers = { count, checkedAt: now.toISOString() };
    log(`[piloto] Inscritos do canal: ${count}.`);
  } catch (err) {
    log(`[piloto] Não consegui ler inscritos do canal: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function runCycle(opts: RunCycleOptions = {}): Promise<RunCycleResult> {
  const log = opts.log ?? ((msg: string) => console.log(msg));
  const cfg = opts.cfg ?? defaultConfig;
  const dryRun = opts.dryRun ?? cfg.dryRun;
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const keywordsPath = opts.keywordsPath ?? DEFAULT_KEYWORDS_PATH;
  const manualLinksPath = opts.manualLinksPath ?? DEFAULT_MANUAL_LINKS_PATH;
  // "Agora" injetável (testes usam relógio simulado); produção usa o relógio real.
  const now = opts.now ?? new Date();

  const state = loadState(statePath);
  resetDailyCounterIfNeeded(state, now);
  const result: RunCycleResult = {
    keyword: '',
    found: 0,
    filtered: 0,
    queued: 0,
    posted: 0,
    discarded: 0,
    dryRun,
    paused: state.paused,
    failures: state.failures,
    at: now.toISOString(),
  };

  if (state.paused) {
    log('[piloto] Pausado — nenhuma coleta neste ciclo. Use /agora ou intervenção manual para retomar.');
    await refreshChannelMembers(state, cfg, dryRun, now, log);
    state.lastRunAt = now.toISOString();
    saveState(state, statePath);
    return result;
  }

  const keywords = loadKeywords(keywordsPath);
  const keyword = opts.keyword ?? pickKeyword(keywords, state.postsToday.count, now);
  result.keyword = keyword;

  const client = opts.client ?? new ShopeeClient(cfg);
  let offers: Offer[] = [];

  // 1. Coleta via Open API (ou modo manual se não houver credenciais).
  // Busca N páginas de 50 ofertas (default 1): mais candidatos para os
  // mesmos filtros/score — o filtro não muda, só o tamanho da amostra.
  // CORREÇÃO 2026-12-10: com 1 página, keywords como "eletrônicos" e
  // "carregador" devolviam 50 ofertas e 0 passava nos filtros — a fila
  // secava e o canal não chegava a 10 posts. Com 3 páginas, o ciclo
  // avalia 150 ofertas e enfileira as que passam.
  if (hasShopeeCredentials(cfg)) {
    const pages = Math.max(1, Math.min(5, cfg.shopeeSearchPages || 1));
    const seenIds = new Set<string>();
    for (let page = 1; page <= pages; page++) {
      try {
        const pageOffers = await client.searchOffers(keyword, page, 50);
        if (page === 1 && state.failures > 0) state.failures = 0; // API voltou: zera falhas
        log(`[piloto] Shopee: ${pageOffers.length} ofertas para "${keyword}" (página ${page}/${pages}).`);
        for (const o of pageOffers) {
          if (!seenIds.has(o.itemId)) {
            seenIds.add(o.itemId);
            offers.push(o);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (page === 1) {
          log(`[piloto] ERRO na busca Shopee: ${msg}`);
          // Falha de busca fora da janela não conta para a pausa automática
          // (correção 2026-12-12: erro [10000] da Shopee de madrugada
          // pausou o piloto e o canal amanheceu sem postar).
          if (isWithinWindow(cfg, now)) recordFailure(state, cfg);
          // CORREÇÃO 2026-12-10: a busca falhar (ex.: [10000] intermitente,
          // mesmo após os 3 retries) NÃO pode travar a postagem da fila — as
          // ofertas enfileiradas já passaram pelos filtros e são revalidadas
          // (getOffer) segundos antes de postar. O ciclo continua com
          // offers=[] e tenta postar da fila em vez de abortar aqui.
        } else {
          log(`[piloto] ERRO na busca Shopee (página ${page}): ${msg} — segue com ${offers.length} oferta(s) das páginas anteriores.`);
        }
      }
    }
  } else {
    log('[piloto] Sem credenciais Shopee (SHOPEE_APP_ID/SHOPEE_APP_SECRET) — modo manual.');
  }

  // 2. Links manuais entram no mesmo pipeline (nunca com preço inventado).
  const manualOffers = loadManualOffers(manualLinksPath, now);
  if (manualOffers.length > 0) {
    log(`[piloto] Manual: ${manualOffers.length} link(s) em data/manual-links.json.`);
    const seen = new Set(offers.map((o) => o.itemId));
    for (const m of manualOffers) {
      if (!seen.has(m.itemId)) offers.push(m);
    }
  }

  result.found = offers.length;

  // 3. Filtro + score + dedup + enfileiramento.
  // Títulos conhecidos: posts antigos (guardados no estado desde a v0.2,
  // com compatibilidade retroativa) + fila viva. Antes o dedup por título
  // só valia contra a fila viva — posts antigos com outro itemId passavam.
  const postedTitles = Object.values(state.posted)
    .filter((p) => typeof p.title === 'string' && p.title !== '')
    .map((p) => ({ title: p.title as string, postedAt: p.postedAt }));
  const queuedTitles = state.queue.map((o) => ({ title: o.title, postedAt: o.lastCheckedAt }));
  const knownTitles = [...postedTitles, ...queuedTitles];
  // CORREÇÃO 2026-12-10: o dedup por título só valia contra títulos
  // conhecidos ANTES do ciclo — duas ofertas idênticas no MESMO lote
  // passavam juntas (foi o que postou a mesma barra de LED duas vezes,
  // msgs 10 e 11). Os títulos aceitos neste ciclo entram no conjunto.
  const batchTitles = [...knownTitles];
  // REGRA DE DIVERSIDADE (Fábio, 2026-12-10): no máximo 2 ofertas da
  // mesma categoria na fila viva (conta a fila atual + o que já entrou
  // neste ciclo). O canal nunca pode focar num só tipo de produto.
  const categoryCounts = countByCategory(state.queue);
  const toQueue: Offer[] = [];
  for (const raw of offers) {
    const scored: Offer = { ...raw, score: scoreOffer(raw) };
    const reason = filterReason(scored, cfg);
    if (reason) {
      result.filtered += 1;
      log(`[piloto] Descartada "${scored.title.slice(0, 60)}": ${reason}.`);
      continue;
    }
    if (scored.score < cfg.minScore) {
      result.filtered += 1;
      log(`[piloto] Descartada "${scored.title.slice(0, 60)}": score ${scored.score} < ${cfg.minScore}.`);
      continue;
    }
    // Repost por queda de preço contorna o dedup por itemId.
    const repost = isRepostEligible(scored, state, cfg, now);
    const block = repost ? null : dedupReason(scored, state, batchTitles, cfg.dedupDays, now);
    if (block) {
      result.filtered += 1;
      log(`[piloto] Descartada "${scored.title.slice(0, 60)}": dedup — ${block}.`);
      continue;
    }
    const cat = categoryOf(scored);
    if (!repost && (categoryCounts.get(cat) ?? 0) >= MAX_PER_CATEGORY) {
      result.filtered += 1;
      log(`[piloto] Descartada "${scored.title.slice(0, 60)}": diversidade — categoria "${cat}" já tem ${MAX_PER_CATEGORY} na fila.`);
      continue;
    }
    if (repost) log(`[piloto] Repost por queda de preço: "${scored.title.slice(0, 60)}".`);
    toQueue.push(scored);
    batchTitles.push({ title: scored.title, postedAt: now.toISOString() });
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
  }

  state.queue = enqueue(state.queue, toQueue);
  result.queued = toQueue.length;
  log(`[piloto] Fila: ${state.queue.length} oferta(s); ${toQueue.length} nova(s) neste ciclo.`);

  // 4. Postagem: 1 oferta por ciclo (o intervalo 25–45 min é o ritmo do cron).
  const block = canPostNow(state, cfg, now);
  if (block) {
    log(`[piloto] Sem postagem neste ciclo: ${block}.`);
  } else if (state.queue.length === 0) {
    log('[piloto] Fila vazia — nada para postar.');
  } else {
    // REGRA DE DIVERSIDADE: categorias com 2 posts hoje estão bloqueadas;
    // a categoria do post anterior é evitada quando há alternativa.
    const { blockedCategories, avoidCategories } = diversitySets(state, now);
    const { next, rest } = dequeueDiverse(state.queue, blockedCategories, avoidCategories);
    if (!next) {
      log('[piloto] Sem postagem neste ciclo: diversidade — categorias na fila já atingiram o limite do dia.');
    } else {
      const posted = await tryPostOffer(next, { cfg, client, state, dryRun, sender: opts.sender, log, now });
      if (posted === 'posted') {
        state.queue = rest;
        result.posted = 1;
        // Um post bem-sucedido prova que o pipeline está vivo: zera as
        // falhas consecutivas (senão 3 erros [10000] intermitentes de
        // busca pausariam o piloto mesmo com a fila postando normalmente).
        state.failures = 0;
        // Intervalo 25–45 min até o próximo post (sorteado; respeita a janela).
        state.nextPostAfter = nextPostTime(cfg, now).toISOString();
      } else if (posted === 'discarded') {
        state.queue = rest;
        result.discarded = 1;
      } else {
        // 'skipped' (dry-run) ou 'failed': mantém na fila (failed já registou a falha).
        state.queue = [next, ...rest];
        if (posted === 'failed') {
          result.failures = state.failures;
          result.paused = state.paused;
        }
      }
    }
  }

  await refreshChannelMembers(state, cfg, dryRun, now, log);

  state.lastRunAt = now.toISOString();
  result.failures = state.failures;
  result.paused = state.paused;
  saveState(state, statePath);
  return result;
}

type PostOutcome = 'posted' | 'discarded' | 'skipped' | 'failed';

async function tryPostOffer(
  offer: Offer,
  ctx: {
    cfg: PilotConfig;
    client: { getOffer(itemId: string, keyword?: string): Promise<Offer | null>; generateShortLink(url: string, keyword?: string): Promise<string> };
    state: ReturnType<typeof loadState>;
    dryRun: boolean;
    sender?: (offer: Offer, opts?: { priceDropFrom?: number }) => Promise<void>;
    log: (msg: string) => void;
    now: Date;
  },
): Promise<PostOutcome> {
  const { cfg, client, state, log, now } = ctx;

  // Revalidação segundos antes de postar.
  let fresh: Offer | null = null;
  if (hasShopeeCredentials(cfg)) {
    try {
      fresh = await client.getOffer(offer.itemId, offer.keyword);
    } catch (err) {
      // Erro transitório (ex.: [10000] após retries): mantém na fila.
      // Erro NÃO transitório (ex.: "wrong type"): descarta a oferta —
      // senão ela trava no topo da fila e nenhum post sai nunca.
      if (!isTransientShopeeError(err)) {
        log(`[piloto] Descartada "${offer.title.slice(0, 60)}": revalidação falhou de forma definitiva (${err instanceof Error ? err.message : String(err)}).`);
        return 'discarded';
      }
      log(`[piloto] Revalidação falhou para ${offer.itemId}: ${err instanceof Error ? err.message : String(err)} — oferta mantida na fila.`);
      return 'failed';
    }
    if (!fresh) {
      log(`[piloto] Descartada "${offer.title.slice(0, 60)}": item sumiu da API na revalidação.`);
      return 'discarded';
    }
    if (fresh.price > offer.price || fresh.discountPct < cfg.minDiscountPct) {
      log(
        `[piloto] Descartada "${offer.title.slice(0, 60)}": preço subiu R$ ${offer.price.toFixed(2)} -> R$ ${fresh.price.toFixed(2)} ou desconto sumiu (${fresh.discountPct}%).`,
      );
      recordPrice(state, offer.itemId, fresh.price, now.toISOString());
      return 'discarded';
    }
    // Preço caiu desde a coleta: usa o preço fresco.
    offer = { ...fresh, score: offer.score, firstSeenAt: offer.firstSeenAt };
  } else if (offer.sourceDetail === 'manual' && offer.price <= 0) {
    // Oferta manual sem preço validado: nunca posta.
    log(`[piloto] Oferta manual ${offer.itemId} sem preço validado — mantida na fila até haver credenciais Shopee.`);
    return 'skipped';
  }

  // Short link (só com credenciais; sem elas, usa a URL original).
  if (hasShopeeCredentials(cfg) && offer.affiliateUrl && !offer.shortUrl) {
    try {
      offer.shortUrl = await client.generateShortLink(offer.affiliateUrl, offer.keyword);
    } catch {
      // Falha no encurtador não bloqueia: usa o link longo.
    }
  }

  if (ctx.dryRun) {
    log(
      `[dry-run] POSTARIA: "${offer.title}" | R$ ${offer.price.toFixed(2)} (de R$ ${offer.originalPrice.toFixed(2)}, -${offer.discountPct}%) | score ${offer.score} | ${offer.shortUrl ?? offer.affiliateUrl}`,
    );
    return 'skipped';
  }

  if (!cfg.postingEnabled || !cfg.telegramBotToken) {
    log('[piloto] Postagem real bloqueada: POSTING_ENABLED=false ou sem TELEGRAM_BOT_TOKEN.');
    return 'skipped';
  }
  if (!ctx.sender) {
    log('[piloto] Postagem real bloqueada: nenhum sender (agente de Telegram) injetado neste ciclo.');
    return 'skipped';
  }

  try {
    // Repost por queda de preço: o sender usa a mensagem de queda, com o
    // preço anterior real (nunca inventado) — ver templates.ts.
    const postedEntry = state.posted[offer.itemId];
    const priceDropFrom =
      postedEntry && isRepostEligible(offer, state, cfg, now) ? postedEntry.price : undefined;
    await ctx.sender(offer, priceDropFrom !== undefined ? { priceDropFrom } : undefined);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`[piloto] Falha ao enviar "${offer.title.slice(0, 60)}": ${msg}`);
    recordFailure(state, cfg);
    return 'failed';
  }

  markPosted(state, { ...offer, postedAt: now.toISOString() }, now.toISOString());
  log(`[piloto] POSTADO: "${offer.title}" | R$ ${offer.price.toFixed(2)} | score ${offer.score}.`);
  return 'posted';
}

/**
 * Ponto de entrada CLI: `node dist/run.js --once [--dry-run]`.
 * PILOT_KEYWORD (env, vindo do input `keyword` do workflow_dispatch)
 * força a keyword deste ciclo — para testar uma keyword específica sem
 * esperar o rodízio. Vazio = rodízio automático.
 */
export function main(argv: string[] = process.argv.slice(2)): Promise<RunCycleResult> {
  const once = argv.includes('--once');
  const dryRun = argv.includes('--dry-run') ? true : undefined;
  const keyword = process.env.PILOT_KEYWORD?.trim() || undefined;
  return runCycle({ once, dryRun, keyword, sender: resolveSender(defaultConfig, dryRun) });
}

/**
 * Decide se o ciclo pode enviar de verdade e, se sim, cria o sender do
 * Telegram. Regra dura (a mesma do motor): POSTING_ENABLED='true' E
 * DRY_RUN='false' E token E chat presentes. Em qualquer outro caso,
 * devolve undefined e o ciclo só loga (dry-run) — o comportamento
 * default não muda: sem autorização explícita, nada é enviado.
 */
export function resolveSender(cfg: PilotConfig, dryRunOverride?: boolean): OfferSender | undefined {
  const effectiveDryRun = dryRunOverride ?? cfg.dryRun;
  const effectiveCfg: PilotConfig = { ...cfg, dryRun: effectiveDryRun };
  if (!canPostReally(effectiveCfg) || cfg.telegramChatId === '') return undefined;
  return createOfferSender(cfg.telegramBotToken, cfg.telegramChatId);
}

const isMain = process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  main()
    .then((r) => {
      console.log(`[piloto] Ciclo concluído: keyword="${r.keyword}" encontradas=${r.found} enfileiradas=${r.queued} postadas=${r.posted} descartadas=${r.discarded} dryRun=${r.dryRun} pausado=${r.paused}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[piloto] Ciclo falhou:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
