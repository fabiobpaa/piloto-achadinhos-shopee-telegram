/** CLI: `node dist/run.js --once --dry-run` sem credenciais sai com 0 e não inventa nada. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTempDir } from './helpers.mjs';

const RUN_JS = fileURLToPath(new URL('../dist/run.js', import.meta.url));

function runCli(cwd, env) {
  return new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      [RUN_JS, '--once', '--dry-run'],
      { cwd, env, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err && err.code !== 0) reject(new Error(`exit ${err.code}: ${stderr}`));
        else resolvePromise({ code: err ? err.code : 0, stdout, stderr });
      },
    );
  });
}

test('CLI dry-run sem credenciais: exit 0, modo manual, estado criado com fila vazia', async () => {
  const dir = makeTempDir();
  const { code, stdout } = await runCli(dir, { PATH: process.env.PATH });
  assert.equal(code, 0);
  assert.match(stdout, /modo manual/);
  assert.match(stdout, /Ciclo concluído/);
  assert.match(stdout, /postadas=0/);
  const statePath = join(dir, 'data', 'state.json');
  assert.ok(existsSync(statePath), 'state.json criado no cwd');
  const state = JSON.parse(readFileSync(statePath, 'utf-8'));
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.posted, {});
});
