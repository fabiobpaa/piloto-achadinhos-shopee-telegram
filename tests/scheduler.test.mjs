/** Scheduler: janela 09–22h, teto 20/dia, intervalo 25–45 min, pausa após 3 falhas, repost. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPostNow,
  hourInSaoPaulo,
  isRepostEligible,
  isWithinWindow,
  nextPostTime,
  pause,
  randomIntervalMinutes,
  reachedDailyCap,
  recordFailure,
  resetFailures,
} from '../dist/scheduler.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, spDate, testConfig } from './helpers.mjs';

const CFG = testConfig();
const DAY = 24 * 60 * 60 * 1000;

test('hora em São Paulo: 12:00 UTC = 09:00 SP; 01:00 UTC (dia seguinte) = 22:00 SP', () => {
  assert.equal(hourInSaoPaulo(new Date(Date.UTC(2026, 11, 10, 12, 0)), 'America/Sao_Paulo'), 9);
  assert.equal(hourInSaoPaulo(new Date(Date.UTC(2026, 11, 11, 1, 0)), 'America/Sao_Paulo'), 22);
});

test('janela: 08:59 fora, 09:00 dentro, 21:59 dentro, 22:00 fora', () => {
  assert.equal(isWithinWindow(CFG, spDate(2026, 12, 10, 8, 59)), false);
  assert.equal(isWithinWindow(CFG, spDate(2026, 12, 10, 9, 0)), true);
  assert.equal(isWithinWindow(CFG, spDate(2026, 12, 10, 21, 59)), true);
  assert.equal(isWithinWindow(CFG, spDate(2026, 12, 10, 22, 0)), false);
});

test('intervalo sorteado é sempre 25–45 min (random 0 -> 25; random ~1 -> 45)', () => {
  assert.equal(randomIntervalMinutes(CFG, () => 0), 25);
  assert.equal(randomIntervalMinutes(CFG, () => 0.999), 45);
  for (let i = 0; i < 200; i++) {
    const v = randomIntervalMinutes(CFG);
    assert.ok(v >= 25 && v <= 45, `intervalo ${v} fora de 25–45`);
  }
});

test('nextPostTime: dentro da janela soma o intervalo; fora empurra para 09:00 do dia seguinte', () => {
  const t1 = nextPostTime(CFG, spDate(2026, 12, 10, 10, 0), () => 0);
  assert.equal(t1.getTime(), spDate(2026, 12, 10, 10, 25).getTime());
  const t2 = nextPostTime(CFG, spDate(2026, 12, 10, 21, 50), () => 0);
  assert.equal(t2.getTime(), spDate(2026, 12, 11, 9, 0).getTime());
});

test('canPostNow: bloqueia pausado, fora da janela, teto e intervalo; libera no caso normal', () => {
  const now = spDate(2026, 12, 10, 10, 0);
  const base = emptyState();
  base.postsToday = { date: '2026-12-10', count: 0 };
  assert.equal(canPostNow(base, CFG, now), null);

  const paused = emptyState();
  paused.paused = true;
  assert.match(canPostNow(paused, CFG, now), /pausado/);

  assert.match(canPostNow(base, CFG, spDate(2026, 12, 10, 23, 0)), /fora da janela/);

  const capped = emptyState();
  capped.postsToday = { date: '2026-12-10', count: 20 };
  assert.match(canPostNow(capped, CFG, now), /teto diário/);

  const interval = emptyState();
  interval.postsToday = { date: '2026-12-10', count: 1 };
  interval.nextPostAfter = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
  assert.match(canPostNow(interval, CFG, now), /intervalo mínimo/);
  // Depois do horário liberado, pode postar.
  assert.equal(canPostNow(interval, CFG, new Date(now.getTime() + 31 * 60 * 1000)), null);
});

test('teto diário zera quando o dia vira', () => {
  const state = emptyState();
  state.postsToday = { date: '2026-12-09', count: 20 };
  assert.equal(reachedDailyCap(state, CFG, spDate(2026, 12, 10, 10, 0)), false);
  assert.equal(state.postsToday.count, 0);
  assert.equal(state.postsToday.date, '2026-12-10');
});

test('pausa automática após 3 falhas; resetFailures só manual despausa', () => {
  const state = emptyState();
  recordFailure(state, CFG);
  recordFailure(state, CFG);
  assert.equal(state.paused, false);
  recordFailure(state, CFG);
  assert.equal(state.failures, 3);
  assert.equal(state.paused, true);
  resetFailures(state);
  assert.equal(state.failures, 0);
  assert.equal(state.paused, false);
  pause(state);
  assert.equal(state.paused, true);
});

test('repost por queda: >= 5% após >= 3 dias libera; antes disso ou com queda menor, não', () => {
  const now = spDate(2026, 12, 10, 10, 0);
  const state = emptyState();
  const postedAt3d = new Date(now.getTime() - 3 * DAY).toISOString();
  const postedAt2d = new Date(now.getTime() - 2 * DAY).toISOString();
  state.posted['1'] = { postedAt: postedAt3d, price: 100 };
  state.posted['2'] = { postedAt: postedAt2d, price: 100 };
  state.posted['3'] = { postedAt: postedAt3d, price: 100 };

  assert.equal(isRepostEligible(makeOffer({ itemId: '1', price: 95 }), state, CFG, now), true); // -5%
  assert.equal(isRepostEligible(makeOffer({ itemId: '1', price: 95.01 }), state, CFG, now), false); // -4,99%
  assert.equal(isRepostEligible(makeOffer({ itemId: '2', price: 90 }), state, CFG, now), false); // só 2 dias
  assert.equal(isRepostEligible(makeOffer({ itemId: '3', price: 100 }), state, CFG, now), false); // sem queda
  assert.equal(isRepostEligible(makeOffer({ itemId: '9', price: 50 }), state, CFG, now), false); // nunca postado
});
