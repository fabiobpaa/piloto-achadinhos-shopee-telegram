/**
 * Fila de ofertas — ordenada por score (maior primeiro), sem duplicatas
 * de itemId. Funções puras sobre arrays (o estado persistente vive em
 * src/state.ts).
 *
 * REGRA DE DIVERSIDADE (Fábio, 2026-12-10 — vale para sempre): o canal
 * nunca pode repetir produtos nem focar num só tipo. Por isso:
 * - no máximo MAX_PER_CATEGORY ofertas da mesma categoria na fila viva;
 * - no máximo MAX_PER_CATEGORY_PER_DAY posts da mesma categoria por dia
 *   (o ciclo usa dequeueDiverse com as categorias bloqueadas do dia);
 * - o dequeue evita repetir a categoria do post imediatamente anterior
 *   quando há alternativa na fila.
 * Categoria = offer.category (na prática, a keyword que originou a
 * oferta) ou offer.keyword; vazio vira 'outros'.
 */
import type { Offer } from './types.js';

/** Máximo de ofertas da mesma categoria na fila viva. */
export const MAX_PER_CATEGORY = 2;

/** Máximo de posts da mesma categoria por dia. */
export const MAX_PER_CATEGORY_PER_DAY = 2;

/** Categoria de uma oferta para a regra de diversidade. */
export function categoryOf(offer: Pick<Offer, 'category' | 'keyword'>): string {
  const raw = (offer.category ?? offer.keyword ?? '').trim();
  return raw === '' ? 'outros' : raw;
}

/** Conta quantas ofertas há por categoria numa lista. */
export function countByCategory(offers: Pick<Offer, 'category' | 'keyword'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const o of offers) {
    const c = categoryOf(o);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return counts;
}

/** Insere ofertas na fila, ordenando por score decrescente, sem duplicar itemId. */
export function enqueue(queue: Offer[], offers: Offer[]): Offer[] {
  const seen = new Set(queue.map((o) => o.itemId));
  const merged = [...queue];
  for (const offer of offers) {
    if (seen.has(offer.itemId)) continue;
    seen.add(offer.itemId);
    merged.push(offer);
  }
  merged.sort((a, b) => b.score - a.score || b.discountPct - a.discountPct);
  return merged;
}

/** Remove da fila e devolve o próximo (maior score). */
export function dequeue(queue: Offer[]): { next: Offer | null; rest: Offer[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  const sorted = [...queue].sort((a, b) => b.score - a.score);
  return { next: sorted[0], rest: sorted.slice(1) };
}

/**
 * Remove da fila e devolve o próximo respeitando a diversidade:
 * - nunca devolve oferta de categoria em `blockedCategories` (ex.: já
 *   com 2 posts hoje) — nesse caso next=null e a fila volta intacta;
 * - evita a categoria de `avoidCategories` (ex.: a do post anterior)
 *   quando há alternativa com score menor na fila.
 * Se a fila só tem ofertas bloqueadas, não posta nada neste ciclo (a
 * fila se renova com outras keywords nos ciclos seguintes).
 */
export function dequeueDiverse(
  queue: Offer[],
  blockedCategories: Set<string> = new Set(),
  avoidCategories: Set<string> = new Set(),
): { next: Offer | null; rest: Offer[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  const sorted = [...queue].sort((a, b) => b.score - a.score);
  const allowed = sorted.filter((o) => !blockedCategories.has(categoryOf(o)));
  if (allowed.length === 0) return { next: null, rest: queue };
  const preferred = allowed.find((o) => !avoidCategories.has(categoryOf(o))) ?? allowed[0];
  return { next: preferred, rest: sorted.filter((o) => o !== preferred) };
}

/** Remove um item da fila por itemId. */
export function removeFromQueue(queue: Offer[], itemId: string): Offer[] {
  return queue.filter((o) => o.itemId !== itemId);
}

/** Tamanho da fila. */
export function queueSize(queue: Offer[]): number {
  return queue.length;
}
