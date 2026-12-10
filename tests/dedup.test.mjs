/** Dedup: por itemId (5 dias) e por título similar (>= 0,8). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupReason,
  isDuplicateById,
  isDuplicateByTitle,
  jaccardSimilarity,
  normalizeTitle,
  titleSimilarity,
} from '../dist/dedup.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, spDate } from './helpers.mjs';

const NOW = spDate(2026, 12, 10, 10, 0);
const DAY = 24 * 60 * 60 * 1000;

test('normalizeTitle: minúsculas, sem acento, sem pontuação, sem stopwords', () => {
  assert.deepEqual(normalizeTitle('Garrafa TÉRMICA de Inox 1 Litro!'), [
    'garrafa', 'termica', 'inox', 'litro',
  ]);
});

test('titleSimilarity: títulos iguais = 1; bem diferentes < 0,8', () => {
  assert.equal(titleSimilarity('Garrafa térmica inox 1 litro', 'Garrafa termica inox 1 litro'), 1);
  assert.ok(titleSimilarity('Garrafa térmica inox 1 litro', 'Fone bluetooth sem fio') < 0.8);
  assert.equal(titleSimilarity('', 'qualquer coisa'), 0);
  assert.equal(jaccardSimilarity(['a', 'b'], ['a', 'b', 'c']), 2 / 3);
});

test('similaridade no limiar: 4/5 tokens iguais = 0,8 (bloqueia); 4/6 = 0,67 (libera)', () => {
  const a = 'Organizador de cozinha para gaveta e armário';
  const quaseIgual = 'Organizador de cozinha para gaveta e armário com divisória';
  const diferente = 'Organizador de cozinha para gaveta e armário com divisória ajustável';
  assert.ok(titleSimilarity(a, quaseIgual) >= 0.8);
  assert.ok(titleSimilarity(a, diferente) < 0.8);
});

test('isDuplicateById: postado há 1 dia bloqueia; há 6 dias libera; exatamente 5 dias libera', () => {
  const state = emptyState();
  state.posted['1'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50 };
  state.posted['2'] = { postedAt: new Date(NOW.getTime() - 6 * DAY).toISOString(), price: 50 };
  state.posted['3'] = { postedAt: new Date(NOW.getTime() - 5 * DAY).toISOString(), price: 50 };
  assert.equal(isDuplicateById('1', state, 5, NOW), true);
  assert.equal(isDuplicateById('2', state, 5, NOW), false);
  assert.equal(isDuplicateById('3', state, 5, NOW), false);
  assert.equal(isDuplicateById('inexistente', state, 5, NOW), false);
});

test('isDuplicateByTitle: respeita a janela de 5 dias e ignora títulos antigos', () => {
  const recentes = [{ title: 'Garrafa térmica inox 1 litro', postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString() }];
  const antigos = [{ title: 'Garrafa térmica inox 1 litro', postedAt: new Date(NOW.getTime() - 6 * DAY).toISOString() }];
  assert.equal(isDuplicateByTitle('Garrafa termica inox 1 litro', recentes, 5, 0.8, NOW), true);
  assert.equal(isDuplicateByTitle('Garrafa termica inox 1 litro', antigos, 5, 0.8, NOW), false);
  assert.equal(isDuplicateByTitle('Fone bluetooth sem fio', recentes, 5, 0.8, NOW), false);
});

test('dedupReason: bloqueia por itemId primeiro, depois por título; null quando libera', () => {
  const state = emptyState();
  state.posted['1'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50, title: 'Garrafa térmica inox 1 litro' };
  const mesmoId = makeOffer({ itemId: '1', title: 'Qualquer outra coisa' });
  const tituloParecido = makeOffer({ itemId: '2', title: 'Garrafa termica inox 1 litro' });
  const livre = makeOffer({ itemId: '3', title: 'Fone bluetooth sem fio' });
  const postedTitles = [{ title: 'Garrafa térmica inox 1 litro', postedAt: state.posted['1'].postedAt }];
  assert.match(dedupReason(mesmoId, state, postedTitles, 5, NOW), /já postado/);
  assert.match(dedupReason(tituloParecido, state, postedTitles, 5, NOW), /similar/);
  assert.equal(dedupReason(livre, state, postedTitles, 5, NOW), null);
});
