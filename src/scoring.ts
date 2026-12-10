/**
 * Scoring de ofertas — função pura, testável, sem I/O.
 * Score 0–100: desconto (até 35) + comissão (até 20) + vendas (até 30)
 * + avaliação (até 15). Limiar mínimo 60 para entrar na fila.
 *
 * Reimplementado do zero a partir do desenho (pesos documentados na
 * auditoria). Nenhum código copiado dos repos auditados.
 *
 * PESOS 2026-12-10 (regra do Fábio: "o piloto está buscando O QUE VENDE?"):
 * vendas valem 30 (antes 20) — velocidade de vendas e compra por impulso
 * pesam mais que desconto puro; desconto 35 (antes 40), comissão 20
 * (antes 25), avaliação 15. O piso de qualidade NÃO muda: desconto real
 * >= 20% e avaliação >= 4,0 continuam obrigatórios nos filtros.
 */
import type { Offer } from './types.js';

export const MIN_SCORE_DEFAULT = 60;

/** Pontos pelo desconto (0–35). Escala linear até 70% de desconto. */
export function discountPoints(discountPct: number): number {
  if (!Number.isFinite(discountPct) || discountPct <= 0) return 0;
  return Math.min(35, (discountPct / 70) * 35);
}

/** Pontos pela comissão estimada em BRL (0–20). Escala logarítmica suave. */
export function commissionPoints(commission: number): number {
  if (!Number.isFinite(commission) || commission <= 0) return 0;
  // R$ 0,50 -> ~3,5 pts; R$ 2 -> ~9,5; R$ 5 -> ~15,6; R$ 10+ -> 20.
  return Math.min(20, Math.log10(commission + 1) * 20);
}

/** Pontos pelas vendas (0–30). Escala logarítmica: 50 vendas ~ 12,8 pts. */
export function soldPoints(sold: number): number {
  if (!Number.isFinite(sold) || sold <= 0) return 0;
  return Math.min(30, (Math.log10(sold + 1) / Math.log10(10001)) * 30);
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
