/** Estado persistente: compatibilidade retroativa, markPosted, contador diário. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  emptyState,
  lastKnownPrice,
  loadState,
  markPosted,
  recordPrice,
  resetDailyCounterIfNeeded,
  saveState,
} from '../dist/state.js';
import { makeOffer, makeTempDir, spDate } from './helpers.mjs';

test('loadState: arquivo inexistente ou corrompido devolve estado vazio', () => {
  const dir = makeTempDir();
  assert.deepEqual(loadState(join(dir, 'state.json')), emptyState());
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{quebrado', 'utf-8');
  assert.deepEqual(loadState(bad), emptyState());
});

test('loadState: estado ANTIGO (sem title nos posts, sem nextPostAfter) continua carregando', () => {
  const dir = makeTempDir();
  const path = join(dir, 'state.json');
  const antigo = {
    posted: { 111: { postedAt: '2026-12-08T10:00:00.000Z', price: 50 } },
    queue: [],
    failures: 0,
    paused: false,
    postsToday: { date: '2026-12-08', count: 1 },
    lastRunAt: null,
    priceHistory: {},
    // sem nextPostAfter, sem title
  };
  writeFileSync(path, JSON.stringify(antigo), 'utf-8');
  const state = loadState(path);
  assert.equal(state.posted['111'].price, 50);
  assert.equal(state.posted['111'].title, undefined);
  assert.equal(state.nextPostAfter, null);
});

test('markPosted guarda itemId, preço, TÍTULO e incrementa o contador do dia', () => {
  const state = emptyState();
  const now = spDate(2026, 12, 10, 10, 0);
  markPosted(state, makeOffer({ itemId: '7', title: 'Garrafa térmica', price: 42.5 }), now.toISOString());
  assert.equal(state.posted['7'].price, 42.5);
  assert.equal(state.posted['7'].title, 'Garrafa térmica');
  assert.equal(state.postsToday.count, 1);
  assert.equal(state.postsToday.date, '2026-12-10');
  assert.equal(lastKnownPrice(state, '7'), 42.5);
  assert.equal(lastKnownPrice(state, 'inexistente'), null);
  // A oferta sai da fila ao ser marcada.
  state.queue = [makeOffer({ itemId: '7' }), makeOffer({ itemId: '8' })];
  markPosted(state, makeOffer({ itemId: '7' }), now.toISOString());
  assert.deepEqual(state.queue.map((o) => o.itemId), ['8']);
});

test('saveState grava e relê; escrita atômica não deixa .tmp para trás', () => {
  const dir = makeTempDir();
  const path = join(dir, 'state.json');
  const state = emptyState();
  state.failures = 2;
  saveState(state, path);
  assert.deepEqual(loadState(path), state);
  assert.ok(!readdirSync(dir).some((f) => f.includes('.tmp-')), 'nenhum arquivo temporário restante');
  assert.ok(existsSync(path));
});

test('recordPrice guarda histórico e poda entradas com mais de 90 dias', () => {
  const state = emptyState();
  recordPrice(state, '1', 100, '2026-09-01T10:00:00.000Z', 90);
  recordPrice(state, '1', 90, '2026-12-10T10:00:00.000Z', 90);
  assert.deepEqual(state.priceHistory['1'].map((h) => h.price), [90]);
});

test('resetDailyCounterIfNeeded zera o contador quando o dia vira', () => {
  const state = emptyState();
  state.postsToday = { date: '2026-12-09', count: 20 };
  resetDailyCounterIfNeeded(state, spDate(2026, 12, 10, 9, 0));
  assert.deepEqual(state.postsToday, { date: '2026-12-10', count: 0 });
  resetDailyCounterIfNeeded(state, spDate(2026, 12, 10, 10, 0));
  assert.deepEqual(state.postsToday, { date: '2026-12-10', count: 0 });
});

test('todayInSaoPaulo usa o fuso de Brasília, não o UTC do servidor', async () => {
  const { todayInSaoPaulo } = await import('../dist/state.js');
  // 2026-12-10 01:00 UTC ainda é 2026-12-09 22:00 em SP.
  assert.equal(todayInSaoPaulo(new Date(Date.UTC(2026, 11, 10, 1, 0))), '2026-12-09');
  assert.equal(todayInSaoPaulo(new Date(Date.UTC(2026, 11, 10, 12, 0))), '2026-12-10');
});
