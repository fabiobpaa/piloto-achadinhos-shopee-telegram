/** Fila: ordenada por score, sem duplicar itemId. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countByCategory, dequeue, dequeueDiverse, enqueue, queueSize, removeFromQueue } from '../dist/queue.js';
import { makeOffer } from './helpers.mjs';

test('enqueue ordena por score decrescente e não duplica itemId', () => {
  const a = makeOffer({ itemId: '1', score: 70 });
  const b = makeOffer({ itemId: '2', score: 90 });
  const c = makeOffer({ itemId: '3', score: 80 });
  const q = enqueue([], [a, b, c]);
  assert.deepEqual(q.map((o) => o.itemId), ['2', '3', '1']);
  const q2 = enqueue(q, [makeOffer({ itemId: '2', score: 99 }), makeOffer({ itemId: '4', score: 60 })]);
  assert.equal(queueSize(q2), 4);
  assert.equal(q2.find((o) => o.itemId === '2').score, 90); // o duplicado não entrou
});

test('dequeue devolve o maior score e o resto; fila vazia devolve null', () => {
  const q = enqueue([], [makeOffer({ itemId: '1', score: 70 }), makeOffer({ itemId: '2', score: 90 })]);
  const { next, rest } = dequeue(q);
  assert.equal(next.itemId, '2');
  assert.deepEqual(rest.map((o) => o.itemId), ['1']);
  assert.deepEqual(dequeue([]), { next: null, rest: [] });
});

test('removeFromQueue tira só o itemId pedido', () => {
  const q = [makeOffer({ itemId: '1' }), makeOffer({ itemId: '2' })];
  assert.deepEqual(removeFromQueue(q, '1').map((o) => o.itemId), ['2']);
});

test('dequeueDiverse evita a categoria do post anterior quando há alternativa', () => {
  const foneTop = makeOffer({ itemId: '1', score: 90, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const garrafa = makeOffer({ itemId: '2', score: 70, category: 'garrafa térmica', keyword: 'garrafa térmica' });
  const q = enqueue([], [foneTop, garrafa]);
  // Último post foi fone: mesmo com score menor, a garrafa sai primeiro.
  const { next, rest } = dequeueDiverse(q, new Set(), new Set(['fone de ouvido']));
  assert.equal(next.itemId, '2');
  assert.deepEqual(rest.map((o) => o.itemId), ['1']);
  // Sem categoria a evitar, volta o maior score.
  assert.equal(dequeueDiverse(q, new Set(), new Set()).next.itemId, '1');
});

test('dequeueDiverse nunca devolve categoria bloqueada; sem alternativa, não posta', () => {
  const a = makeOffer({ itemId: '1', score: 90, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const b = makeOffer({ itemId: '2', score: 80, category: 'fone de ouvido', keyword: 'fone de ouvido' });
  const q = enqueue([], [a, b]);
  const blocked = dequeueDiverse(q, new Set(['fone de ouvido']), new Set());
  assert.equal(blocked.next, null);
  assert.deepEqual(blocked.rest.map((o) => o.itemId), ['1', '2']); // fila intacta
  // Com outra categoria na fila, ela sai mesmo com score menor.
  const c = makeOffer({ itemId: '3', score: 60, category: 'mochila', keyword: 'mochila' });
  const q2 = enqueue([], [a, b, c]);
  assert.equal(dequeueDiverse(q2, new Set(['fone de ouvido']), new Set()).next.itemId, '3');
});

test('countByCategory conta por categoria (keyword de origem)', () => {
  const q = [
    makeOffer({ itemId: '1', category: 'fone de ouvido' }),
    makeOffer({ itemId: '2', category: 'fone de ouvido' }),
    makeOffer({ itemId: '3', category: 'mochila' }),
  ];
  const counts = countByCategory(q);
  assert.equal(counts.get('fone de ouvido'), 2);
  assert.equal(counts.get('mochila'), 1);
});
