/**
 * Scoring de ofertas — função pura, testável, sem I/O.
 * Score 0–100: desconto (até 40) + comissão (até 25) + vendas (até 20)
 * + avaliação (até 15). Limiar mínimo 60 para entrar na fila.
 *
 * Reimplementado do zero a partir do desenho (pesos documentados na
 * auditoria). Nenhum código copiado dos repos auditados.
 */
import type { Offer } from './types.js';

export const MIN_SCORE_DEFAULT = 60;

/** Pontos pelo desconto (0–40). Escala linear até 70% de desconto. */
export function discountPoints(discountPct: number): number {
  if (!Number.isFinite(discountPct) || discountPct <= 0) return 0;
  return Math.min(40, (discountPct / 70) * 40);
}

/** Pontos pela comissão estimada em BRL (0–25). Escala logarítmica suave. */
export function commissionPoints(commission: number): number {
  if (!Number.isFinite(commission) || commission <= 0) return 0;
  // R$ 0,50 -> ~4,4 pts; R$ 2 -> ~11,9; R$ 5 -> ~19,4; R$ 10+ -> 25.
  return Math.min(25, Math.log10(commission + 1) * 25);
}

/** Pontos pelas vendas (0–20). Escala logarítmica: 50 vendas ~ 8 pts. */
export function soldPoints(sold: number): number {
  if (!Number.isFinite(sold) || sold <= 0) return 0;
  return Math.min(20, (Math.log10(sold + 1) / Math.log10(10001)) * 20);
}

/** Pontos pela avaliação (0–15). Só avaliações >= 4.0 pontuam. */
export function ratingPoints(rating: number): number {
  if (!Number.isFinite(rating) || rating < 4.0) return 0;
  return Math.min(15, ((rating - 4.0) / 1.0) * 15);
}

export interface ScoreBreakdown {
  discount: number;
  commission: number;
  sold: number;
  rating: number;
  total: number;
}

export function scoreBreakdown(offer: Pick<Offer, 'discountPct' | 'commission' | 'sold' | 'rating'>): ScoreBreakdown {
  const discount = discountPoints(offer.discountPct);
  const commission = commissionPoints(offer.commission);
  const sold = soldPoints(offer.sold);
  const rating = ratingPoints(offer.rating);
  const total = Math.round(Math.min(100, discount + commission + sold + rating));
  return { discount, commission, sold, rating, total };
}

/** Score 0–100 de uma oferta. Função pura. */
export function scoreOffer(offer: Pick<Offer, 'discountPct' | 'commission' | 'sold' | 'rating'>): number {
  return scoreBreakdown(offer).total;
}

/** A oferta atinge o limiar mínimo para entrar na fila? */
export function passesScore(offer: Pick<Offer, 'discountPct' | 'commission' | 'sold' | 'rating'>, minScore = MIN_SCORE_DEFAULT): boolean {
  return scoreOffer(offer) >= minScore;
}
