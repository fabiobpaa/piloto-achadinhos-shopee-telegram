/**
 * Fila de ofertas — ordenada por score (maior primeiro), sem duplicatas
 * de itemId. Funções puras sobre arrays (o estado persistente vive em
 * src/state.ts).
 */
import type { Offer } from './types.js';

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

/** Remove um item da fila por itemId. */
export function removeFromQueue(queue: Offer[], itemId: string): Offer[] {
  return queue.filter((o) => o.itemId !== itemId);
}

/** Tamanho da fila. */
export function queueSize(queue: Offer[]): number {
  return queue.length;
}
