/** Fila: ordenada por score, sem duplicar itemId. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dequeue, enqueue, queueSize, removeFromQueue } from '../dist/queue.js';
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
