/**
 * Dedup de ofertas — funções puras, testáveis, sem I/O.
 *
 * Duas regras:
 * 1. Mesmo itemId postado nos últimos N dias (default 5) -> bloqueado.
 * 2. Título muito similar a um título já postado (similaridade >= 0,8)
 *    -> bloqueado (evita republicar o mesmo produto com outro itemId).
 *
 * Similaridade: Jaccard sobre tokens normalizados do título
 * (minúsculas, sem acentos, sem pontuação, sem stopwords curtas).
 */
import type { Offer, PilotState } from './types.js';

const STOPWORDS = new Set([
  'de', 'do', 'da', 'dos', 'das', 'em', 'com', 'para', 'por', 'e', 'o', 'a',
  'os', 'as', 'um', 'uma', 'uns', 'umas', 'no', 'na', 'nos', 'nas', 'se',
  'ao', 'aos', 'que', 'kit', 'novo', 'nova', 'original',
]);

/** Normaliza um título em tokens: minúsculas, sem acentos/pontuação. */
export function normalizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Similaridade de Jaccard entre dois conjuntos de tokens (0–1). */
export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

/** Similaridade entre dois títulos (0–1). */
export function titleSimilarity(titleA: string, titleB: string): number {
  return jaccardSimilarity(normalizeTitle(titleA), normalizeTitle(titleB));
}

export const TITLE_SIMILARITY_THRESHOLD = 0.8;

/** O itemId já foi postado dentro da janela de dedup? */
export function isDuplicateById(
  itemId: string,
  state: PilotState,
  dedupDays = 5,
  now = new Date(),
): boolean {
  const entry = state.posted[itemId];
  if (!entry) return false;
  const postedAt = new Date(entry.postedAt).getTime();
  if (Number.isNaN(postedAt)) return false;
  const ageMs = now.getTime() - postedAt;
  return ageMs >= 0 && ageMs < dedupDays * 24 * 60 * 60 * 1000;
}

/**
 * O título é similar demais a um título já postado (e ainda dentro da
 * janela de dedup)? `postedTitles` = títulos dos itens em state.posted.
 */
export function isDuplicateByTitle(
  title: string,
  postedTitles: { title: string; postedAt: string }[],
  dedupDays = 5,
  threshold = TITLE_SIMILARITY_THRESHOLD,
  now = new Date(),
): boolean {
  const cutoff = now.getTime() - dedupDays * 24 * 60 * 60 * 1000;
  for (const p of postedTitles) {
    const t = new Date(p.postedAt).getTime();
    if (Number.isNaN(t) || t < cutoff) continue;
    if (titleSimilarity(title, p.title) >= threshold) return true;
  }
  return false;
}

/** Motivo do bloqueio, ou null se a oferta pode entrar na fila. */
export function dedupReason(
  offer: Offer,
  state: PilotState,
  postedTitles: { title: string; postedAt: string }[],
  dedupDays = 5,
  now = new Date(),
): string | null {
  if (isDuplicateById(offer.itemId, state, dedupDays, now)) {
    return `itemId ${offer.itemId} já postado nos últimos ${dedupDays} dias`;
  }
  if (isDuplicateByTitle(offer.title, postedTitles, dedupDays, TITLE_SIMILARITY_THRESHOLD, now)) {
    return `título similar (>= ${TITLE_SIMILARITY_THRESHOLD}) a um post recente`;
  }
  return null;
}
