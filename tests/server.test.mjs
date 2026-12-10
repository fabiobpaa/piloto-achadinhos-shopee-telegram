/** server.ts: applyPollAction e o entrypoint combinado (painel e/ou polling). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPollAction } from '../dist/server.js';
import { emptyState, loadState, saveState } from '../dist/state.js';
import { makeTempDir, noCredsConfig, setupPaths, testConfig } from './helpers.mjs';

const SERVER_JS = fileURLToPath(new URL('../dist/server.js', import.meta.url));
const silent = () => {};

test('applyPollAction pause/resume: pausa e retoma o estado persistido', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const cfg = testConfig();
  saveState(emptyState(), paths.statePath);
  await applyPollAction('pause', cfg, paths.statePath, silent);
  assert.equal(loadState(paths.statePath).paused, true);
  await applyPollAction('resume', cfg, paths.statePath, silent);
  const state = loadState(paths.statePath);
  assert.equal(state.paused, false);
  assert.equal(state.failures, 0);
  await applyPollAction('none', cfg, paths.statePath, silent);
  assert.equal(loadState(paths.statePath).paused, false);
});

test('applyPollAction postNow em dry-run e sem credenciais: roda o ciclo sem enviar nada', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  saveState(emptyState(), paths.statePath);
  // Sem credenciais Shopee e dry-run: o ciclo só loga, não toca na rede.
  await applyPollAction('postNow', noCredsConfig(), paths.statePath, silent);
  assert.deepEqual(loadState(paths.statePath).queue, []);
});

function waitForOutput(child, needle, timeoutMs = 10000) {
  return new Promise((resolvePromise, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`não apareceu "${needle}" em ${timeoutMs}ms; saída: ${out}`)), timeoutMs);
    child.stdout.on('data', (d) => {
      out += String(d);
      if (out.includes(needle)) {
        clearTimeout(timer);
        resolvePromise(out);
      }
    });
    child.stderr.on('data', (d) => {
      out += String(d);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`processo saiu com ${code} antes de "${needle}"; saída: ${out}`));
    });
  });
}

test('serve sem token: sobe SÓ o painel e avisa; /health responde com auth', async (t) => {
  const dir = makeTempDir();
  const statePath = join(dir, 'state.json');
  saveState(emptyState(), statePath);
  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      DASHBOARD_USER: 'admin',
      DASHBOARD_PASSWORD: 'senha-forte',
      DASHBOARD_PORT: '18099',
      STATE_PATH: statePath,
    },
  });
  t.after(() => {
    if (!child.killed) child.kill('SIGTERM');
  });
  // O aviso "Sem TELEGRAM_BOT_TOKEN" é logado DEPOIS da linha do painel
  // (serve() sobe o dashboard antes de checar o token), então esperar por
  // ele garante que as duas linhas já estão na saída — esperar só pelo
  // painel era uma corrida e falhava quando as linhas chegavam em chunks
  // separados.
  const out = await waitForOutput(child, 'Sem TELEGRAM_BOT_TOKEN');
  assert.match(out, /Painel em http:\/\/127\.0\.0\.1:18099/);
  const health = await fetch('http://127.0.0.1:18099/health', {
    headers: { authorization: `Basic ${Buffer.from('admin:senha-forte').toString('base64')}` },
  });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => child.on('exit', resolvePromise));
});

test('serve sem painel e sem token: sai com erro explicativo', async () => {
  const dir = makeTempDir();
  const statePath = join(dir, 'state.json');
  saveState(emptyState(), statePath);
  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: dir,
    env: { PATH: process.env.PATH, STATE_PATH: statePath },
  });
  const code = await new Promise((resolvePromise, reject) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += String(d);
    });
    child.stderr.on('data', (d) => {
      out += String(d);
    });
    child.on('exit', (c) => resolvePromise({ code: c, out }));
    setTimeout(() => reject(new Error(`não saiu; saída: ${out}`)), 10000);
  });
  assert.equal(code.code, 1);
  assert.match(code.out, /Nada para servir/);
});
