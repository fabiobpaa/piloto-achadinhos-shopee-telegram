/**
 * Estado persistente do piloto (data/state.json).
 * Escrita atômica: grava em arquivo temporário e renomeia por cima.
 * Histórico de preços com retenção de 90 dias (configurável).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Offer, PilotState } from './types.js';

export const DEFAULT_STATE_PATH = resolve('data/state.json');

export function emptyState(): PilotState {
  return {
    posted: {},
    queue: [],
    failures: 0,
    paused: false,
    postsToday: { date: '', count: 0 },
    lastRunAt: null,
    priceHistory: {},
    nextPostAfter: null,
  };
}

/** Carrega o estado; se o arquivo não existir ou estiver corrompido, devolve estado vazio.
 *  Compatibilidade retroativa: estados antigos sem `title` nos posts e sem
 *  `nextPostAfter` carregam normalmente (title ausente, nextPostAfter null). */
export function loadState(statePath: string = DEFAULT_STATE_PATH): PilotState {
  try {
    const raw = readFileSync(statePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PilotState>;
    const base = emptyState();
    return {
      posted: parsed.posted ?? base.posted,
      queue: Array.isArray(parsed.queue) ? parsed.queue : base.queue,
      failures: typeof parsed.failures === 'number' ? parsed.failures : 0,
      paused: parsed.paused === true,
      postsToday: parsed.postsToday ?? base.postsToday,
      lastRunAt: parsed.lastRunAt ?? null,
      priceHistory: parsed.priceHistory ?? base.priceHistory,
      nextPostAfter: typeof parsed.nextPostAfter === 'string' ? parsed.nextPostAfter : null,
      ...(parsed.channelMembers &&
      typeof parsed.channelMembers.count === 'number' &&
      typeof parsed.channelMembers.checkedAt === 'string'
        ? { channelMembers: parsed.channelMembers }
        : {}),
    };
  } catch {
    return emptyState();
  }
}

/** Salva o estado de forma atômica (tmp + rename). */
export function saveState(state: PilotState, statePath: string = DEFAULT_STATE_PATH): void {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
  renameSync(tmpPath, statePath);
}

/** Data de hoje em America/Sao_Paulo (YYYY-MM-DD). */
export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Zera o contador diário se o dia virou. */
export function resetDailyCounterIfNeeded(state: PilotState, now = new Date()): void {
  const today = todayInSaoPaulo(now);
  if (state.postsToday.date !== today) {
    state.postsToday = { date: today, count: 0 };
  }
}

/**
 * Registra um preço no histórico e poda entradas mais antigas que
 * `retentionDays` (default 90).
 */
export function recordPrice(
  state: PilotState,
  itemId: string,
  price: number,
  at = new Date().toISOString(),
  retentionDays = 90,
): void {
  const history = state.priceHistory[itemId] ?? [];
  history.push({ price, at });
  const cutoff = new Date(at).getTime() - retentionDays * 24 * 60 * 60 * 1000;
  state.priceHistory[itemId] = history.filter((h) => new Date(h.at).getTime() >= cutoff);
}

/** Marca uma oferta como postada (posted + histórico + contador do dia).
 *  Guarda também o título, para o dedup por título valer contra posts
 *  antigos (antes só valia contra a fila viva), e a categoria, para a
 *  regra de diversidade (máx. 2 posts da mesma categoria por dia). */
export function markPosted(state: PilotState, offer: Offer, at = new Date().toISOString()): void {
  state.posted[offer.itemId] = {
    postedAt: at,
    price: offer.price,
    title: offer.title,
    category: offer.category ?? offer.keyword ?? '',
    // Snapshot para a página de pacotes do WhatsApp (ofertas postadas).
    imageUrl: offer.imageUrl,
    affiliateUrl: offer.affiliateUrl,
    originalPrice: offer.originalPrice,
    discountPct: offer.discountPct,
    rating: offer.rating,
    sold: offer.sold,
  };
  recordPrice(state, offer.itemId, offer.price, at);
  resetDailyCounterIfNeeded(state, new Date(at));
  state.postsToday.count += 1;
  state.queue = state.queue.filter((q) => q.itemId !== offer.itemId);
}

/** Último preço conhecido de um item (do histórico ou do registro de post). */
export function lastKnownPrice(state: PilotState, itemId: string): number | null {
  const history = state.priceHistory[itemId];
  if (history && history.length > 0) return history[history.length - 1].price;
  const posted = state.posted[itemId];
  return posted ? posted.price : null;
}
