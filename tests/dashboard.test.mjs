/** Dashboard: recusa sem senha, Basic Auth, somente leitura, escape HTML. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDashboardServer } from '../dist/dashboard.js';
import { emptyState, saveState } from '../dist/state.js';
import { makeOffer, makeTempDir } from './helpers.mjs';

function basic(user, pass) {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function startServer(t, statePath) {
  const server = createDashboardServer({ user: 'admin', password: 'senha-forte', statePath });
  const port = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return port;
}

test('createDashboardServer RECUSA subir sem usuário/senha', () => {
  assert.throws(() => createDashboardServer({ user: '', password: '' }), /DASHBOARD/);
  assert.throws(() => createDashboardServer({ user: 'admin', password: '' }), /DASHBOARD/);
});

test('sem Basic Auth -> 401; com credenciais erradas -> 401; certas -> 200', async (t) => {
  const dir = makeTempDir();
  const statePath = join(dir, 'state.json');
  saveState(emptyState(), statePath);
  const port = await startServer(t, statePath);
  const base = `http://127.0.0.1:${port}`;

  const semAuth = await fetch(`${base}/`);
  assert.equal(semAuth.status, 401);

  const errada = await fetch(`${base}/`, { headers: { authorization: basic('admin', 'errada') } });
  assert.equal(errada.status, 401);

  const certa = await fetch(`${base}/`, { headers: { authorization: basic('admin', 'senha-forte') } });
  assert.equal(certa.status, 200);
  const html = await certa.text();
  assert.match(html, /Piloto Shopee/);
  assert.ok(!html.includes('senha-forte'), 'a senha nunca aparece no HTML');
});

test('/health e /api/state respondem JSON; POST é recusado (somente leitura)', async (t) => {
  const dir = makeTempDir();
  const statePath = join(dir, 'state.json');
  const state = emptyState();
  state.queue = [makeOffer({ itemId: '5', title: 'Garrafa térmica', price: 42.5, score: 75 })];
  state.postsToday = { date: '2026-12-10', count: 2 };
  saveState(state, statePath);
  const port = await startServer(t, statePath);
  const base = `http://127.0.0.1:${port}`;
  const auth = { authorization: basic('admin', 'senha-forte') };

  const health = await fetch(`${base}/health`, { headers: auth });
  assert.deepEqual(await health.json(), { ok: true });

  const api = await fetch(`${base}/api/state`, { headers: auth });
  const body = await api.json();
  assert.equal(body.ok, true);
  assert.equal(body.state.postsToday.count, 2);
  assert.equal(body.state.queue[0].itemId, '5');

  const post = await fetch(`${base}/`, { method: 'POST', headers: auth });
  assert.equal(post.status, 405);
});

test('título com HTML é escapado no painel (sem injeção)', async (t) => {
  const dir = makeTempDir();
  const statePath = join(dir, 'state.json');
  const state = emptyState();
  state.queue = [makeOffer({ title: '<script>alert(1)</script> Oferta' })];
  saveState(state, statePath);
  const port = await startServer(t, statePath);
  const res = await fetch(`http://127.0.0.1:${port}/`, {
    headers: { authorization: basic('admin', 'senha-forte') },
  });
  const html = await res.text();
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});
