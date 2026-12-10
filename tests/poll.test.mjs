/** Polling: offset persistido, processUpdate (admin vs não-admin). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadOffset, parseAdminIds, processUpdate, saveOffset, startPolling } from '../dist/poll.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, makeTempDir, spDate, testConfig } from './helpers.mjs';

function update(id, userId, text, chatId = 999) {
  return {
    update_id: id,
    message: {
      message_id: 1,
      from: { id: userId, username: 'alguem' },
      chat: { id: chatId, type: 'private' },
      text,
    },
  };
}

test('parseAdminIds (re-exportado de config) lê a lista do env', () => {
  assert.deepEqual(parseAdminIds('111, 222'), ['111', '222']);
  assert.deepEqual(parseAdminIds(''), []);
});

test('offset: sem arquivo começa em 0; save/load faz round-trip', () => {
  const dir = makeTempDir();
  const file = join(dir, '.telegram-offset.json');
  assert.equal(loadOffset(file), 0);
  saveOffset(file, 42);
  assert.equal(loadOffset(file), 42);
  assert.equal(JSON.parse(readFileSync(file, 'utf-8')).offset, 42);
  assert.ok(existsSync(file));
});

test('processUpdate: admin /pausar devolve ação pause; não-admin é recusado sem ação', () => {
  const deps = {
    adminIds: ['111'],
    state: emptyState(),
    queue: [],
    cfg: testConfig(),
    now: spDate(2026, 12, 10, 10, 0),
  };
  const admin = processUpdate(update(1, 111, '/pausar'), deps);
  assert.equal(admin.action, 'pause');
  assert.equal(admin.chatId, '999');
  const naoAdmin = processUpdate(update(2, 333, '/pausar'), deps);
  assert.equal(naoAdmin.action, 'none');
  assert.match(naoAdmin.reply, /Só o admin/);
});

test('processUpdate: /status e /fila funcionam para qualquer pessoa; texto sem / é ignorado', () => {
  const deps = {
    adminIds: ['111'],
    state: emptyState(),
    queue: [makeOffer()],
    cfg: testConfig(),
    now: spDate(2026, 12, 10, 10, 0),
  };
  const status = processUpdate(update(3, 333, '/status'), deps);
  assert.equal(status.action, 'none');
  assert.match(status.reply, /Status do piloto/);
  const fila = processUpdate(update(4, 333, '/fila'), deps);
  assert.match(fila.reply, /Próximas ofertas/);
  assert.equal(processUpdate(update(5, 333, 'oi, tudo bem?'), deps), null);
  assert.equal(processUpdate({ update_id: 6 }, deps), null);
});

test('processUpdate: /agora de admin com fila devolve postNow', () => {
  const deps = {
    adminIds: ['111'],
    state: { ...emptyState(), postsToday: { date: '2026-12-10', count: 0 } },
    queue: [makeOffer()],
    cfg: testConfig(),
    now: spDate(2026, 12, 10, 10, 0),
  };
  const r = processUpdate(update(7, 111, '/agora'), deps);
  assert.equal(r.action, 'postNow');
});

test('startPolling (fetch fake): processa /pausar, responde, aplica a ação e persiste o offset', async (t) => {
  const dir = makeTempDir();
  const offsetFile = join(dir, '.telegram-offset.json');
  const originalFetch = globalThis.fetch;
  const sendCalls = [];
  let getUpdatesCalls = 0;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (String(url).endsWith('/getUpdates')) {
      getUpdatesCalls += 1;
      // Simula o long polling: a resposta vazia demora um pouco — sem
      // isso o loop giraria sem pausa e o teste entraria em busy-loop.
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
      if (getUpdatesCalls === 1) {
        return { ok: true, status: 200, json: async () => ({ ok: true, result: [update(5, 111, '/pausar')] }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
    }
    sendCalls.push({ url, body });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const actions = [];
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 300);
  await startPolling({
    token: '123:fake',
    adminIds: ['111'],
    stateProvider: () => emptyState(),
    queueProvider: () => [],
    cfg: testConfig(),
    onAction: (action) => actions.push(action),
    offsetFile,
    pollTimeoutSeconds: 1,
    signal: abort.signal,
    log: () => {},
  });

  assert.deepEqual(actions, ['pause']);
  assert.equal(loadOffset(offsetFile), 6, 'offset = update_id + 1');
  assert.equal(sendCalls.length, 1);
  assert.match(sendCalls[0].body.text, /pausado/);
  assert.equal(sendCalls[0].body.chat_id, '999');
});
