/** Config: defaults seguros, TELEGRAM_ADMIN_IDS, canPostReally. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { canPostReally, hasShopeeCredentials, loadConfig, parseAdminIds } from '../dist/config.js';

test('defaults seguros: dry-run ligado, postagem desligada, janela 09–22, teto 20, limiar 60', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.dryRun, true);
  assert.equal(cfg.postingEnabled, false);
  assert.equal(cfg.windowStartHour, 9);
  assert.equal(cfg.windowEndHour, 22);
  assert.equal(cfg.maxPostsPerDay, 20);
  assert.equal(cfg.minScore, 60);
  assert.equal(cfg.minIntervalMinutes, 25);
  assert.equal(cfg.maxIntervalMinutes, 45);
  assert.equal(cfg.maxConsecutiveFailures, 3);
  assert.equal(cfg.dedupDays, 5);
  assert.equal(cfg.timezone, 'America/Sao_Paulo');
  assert.deepEqual(cfg.telegramAdminIds, []);
});

test('parseAdminIds: "123, 456" -> ["123","456"]; vazio/undefined -> []', () => {
  assert.deepEqual(parseAdminIds('123,456'), ['123', '456']);
  assert.deepEqual(parseAdminIds('123, 456 , ,789'), ['123', '456', '789']);
  assert.deepEqual(parseAdminIds(''), []);
  assert.deepEqual(parseAdminIds(undefined), []);
});

test('TELEGRAM_ADMIN_IDS é lido do env para a config', () => {
  const cfg = loadConfig({ TELEGRAM_ADMIN_IDS: '111, 222' });
  assert.deepEqual(cfg.telegramAdminIds, ['111', '222']);
});

test('canPostReally exige as 3 condições juntas', () => {
  const base = loadConfig({
    TELEGRAM_BOT_TOKEN: '123:abc', POSTING_ENABLED: 'true', DRY_RUN: 'false',
  });
  assert.equal(canPostReally(base), true);
  assert.equal(canPostReally({ ...base, dryRun: true }), false);
  assert.equal(canPostReally({ ...base, postingEnabled: false }), false);
  assert.equal(canPostReally({ ...base, telegramBotToken: '' }), false);
});

test('hasShopeeCredentials exige appId E secret', () => {
  assert.equal(hasShopeeCredentials(loadConfig({ SHOPEE_APP_ID: 'x', SHOPEE_APP_SECRET: 'y' })), true);
  assert.equal(hasShopeeCredentials(loadConfig({ SHOPEE_APP_ID: 'x' })), false);
  assert.equal(hasShopeeCredentials(loadConfig({})), false);
});

test('valores inválidos caem para o default (não quebram o ciclo)', () => {
  const cfg = loadConfig({ MAX_POSTS_PER_DAY: 'banana', DRY_RUN: 'sim' });
  assert.equal(cfg.maxPostsPerDay, 20);
  assert.equal(cfg.dryRun, false); // 'sim' !== 'true' -> false (só 'true' liga)
});
