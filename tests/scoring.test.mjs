/** Score 0–100 (limiar 60): pesos e limites. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commissionPoints,
  discountPoints,
  passesScore,
  ratingPoints,
  scoreBreakdown,
  scoreOffer,
  soldPoints,
} from '../dist/scoring.js';

test('desconto: 0% = 0, 35% = 20, 70% = 40 (teto), 100% continua 40', () => {
  assert.equal(discountPoints(0), 0);
  assert.equal(discountPoints(35), 20);
  assert.equal(discountPoints(70), 40);
  assert.equal(discountPoints(100), 40);
  assert.equal(discountPoints(-5), 0);
  assert.equal(discountPoints(Number.NaN), 0);
});

test('comissão: 0 = 0, R$ 0,50 ~ 4,4, R$ 5 ~ 19,4, R$ 10+ = 25 (teto)', () => {
  assert.equal(commissionPoints(0), 0);
  assert.ok(commissionPoints(0.5) > 4 && commissionPoints(0.5) < 5);
  assert.ok(commissionPoints(5) > 19 && commissionPoints(5) < 20);
  assert.equal(commissionPoints(10), 25);
  assert.equal(commissionPoints(100), 25);
});

test('vendas: 50 ~ 8,5 pts; 10000 = 20 (teto)', () => {
  assert.ok(soldPoints(50) > 8 && soldPoints(50) < 9);
  assert.equal(soldPoints(10000), 20);
  assert.equal(soldPoints(0), 0);
});

test('avaliação: abaixo de 4,0 = 0; 4,5 = 7,5; 5,0 = 15', () => {
  assert.equal(ratingPoints(3.9), 0);
  assert.equal(ratingPoints(4.0), 0);
  assert.equal(ratingPoints(4.5), 7.5);
  assert.equal(ratingPoints(5.0), 15);
});

test('score total é 0–100 e o limiar padrão é 60', () => {
  const boa = { discountPct: 50, commission: 4.99, sold: 1200, rating: 4.8 };
  const breakdown = scoreBreakdown(boa);
  assert.ok(breakdown.total >= 60 && breakdown.total <= 100);
  assert.equal(scoreOffer(boa), breakdown.total);
  assert.equal(passesScore(boa), true);
  assert.equal(passesScore(boa, 60), true);
  assert.equal(passesScore(boa, 100), false);

  // Oferta fraca: desconto 20%, comissão R$ 0,50, 50 vendas, nota 4,0.
  const fraca = { discountPct: 20, commission: 0.5, sold: 50, rating: 4.0 };
  assert.ok(scoreOffer(fraca) < 60);
  assert.equal(passesScore(fraca), false);
});

test('score nunca passa de 100 mesmo com números extremos', () => {
  const extrema = { discountPct: 99, commission: 999, sold: 999999, rating: 5.0 };
  assert.equal(scoreOffer(extrema), 100);
});
