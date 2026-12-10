/**
 * Ciclo (runCycle): nunca inventa ofertas, revalidação de preço,
 * dedup, pausa após 3 falhas, intervalo entre posts, repost com
 * mensagem de queda, e o wiring do sender (resolveSender).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diversitySets, resolveSender, runCycle } from '../dist/run.js';
import { emptyState, loadState, saveState } from '../dist/state.js';
import {
  MockShopeeClient,
  makeMockSender,
  makeOffer,
  makeTempDir,
  noCredsConfig,
  setupPaths,
  spDate,
  testConfig,
} from './helpers.mjs';

const NOW = spDate(2026, 12, 10, 10, 0);
const DAY = 24 * 60 * 60 * 1000;
const silent = () => {};

function baseOpts(dir, extra = {}) {
  const paths = setupPaths(dir);
  return { ...paths, now: NOW, log: silent, ...extra };
}

test('sem credenciais Shopee e sem links manuais: fila vazia, nada postado, nada inventado', async () => {
  const dir = makeTempDir();
  const sender = makeMockSender();
  const result = await runCycle({
    ...baseOpts(dir),
    cfg: noCredsConfig(),
    sender,
  });
  assert.equal(result.found, 0);
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
  assert.equal(result.discarded, 0);
  assert.equal(sender.calls.length, 0);
  const state = loadState(join(dir, 'state.json'));
  assert.deepEqual(state.queue, []);
  assert.deepEqual(state.posted, {});
});

test('oferta manual com preço 0 NUNCA é postada sem revalidação (fica na fila)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  // Filtros zerados para a oferta manual chegar à fila mesmo com preço 0.
  const cfg = noCredsConfig({
    MIN_PRICE_BRL: '0', MIN_DISCOUNT_PCT: '0', MIN_RATING: '0', MIN_SOLD: '0', MIN_SCORE: '0',
  });
  writeFileSync(paths.manualLinksPath, JSON.stringify({
    links: ['https://shopee.com.br/garrafa-termica-i.123.987654321'],
  }), 'utf-8');
  const sender = makeMockSender();
  const r1 = await runCycle({ ...paths, now: NOW, log: silent, cfg, sender });
  assert.equal(r1.found, 1);
  assert.equal(r1.queued, 1);
  assert.equal(r1.posted, 0);
  assert.equal(sender.calls.length, 0);
  // Segundo ciclo: continua na fila, continua sem postar, sem duplicar.
  const r2 = await runCycle({ ...paths, now: NOW, log: silent, cfg, sender });
  assert.equal(r2.queued, 0);
  assert.equal(r2.posted, 0);
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).queue.length, 1);
});

test('revalidação descarta quando o preço SUBIU antes de postar', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const coletada = makeOffer({ itemId: '11', price: 50, originalPrice: 100, discountPct: 50 });
  const atual = makeOffer({ itemId: '11', price: 80, originalPrice: 100, discountPct: 20 });
  const client = new MockShopeeClient({
    search: [coletada],
    revalidate: new Map([['11', atual]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.queued, 1);
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).queue.length, 0);
  assert.equal(loadState(paths.statePath).priceHistory['11'][0].price, 80);
});

test('revalidação descarta quando o desconto SUMIU (preço igual, desconto 0)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const coletada = makeOffer({ itemId: '12', price: 50, discountPct: 50 });
  const atual = makeOffer({ itemId: '12', price: 50, discountPct: 0 });
  const client = new MockShopeeClient({
    search: [coletada],
    revalidate: new Map([['12', atual]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
});

test('revalidação descarta quando o item SUMIU da API', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '13' })],
    revalidate: new Map([['13', null]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.discarded, 1);
  assert.equal(result.posted, 0);
  assert.equal(sender.calls.length, 0);
});

test('repost: queda >= 5% após >= 3 dias posta com priceDropFrom = preço anterior real', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['21'] = {
    postedAt: new Date(NOW.getTime() - 4 * DAY).toISOString(),
    price: 100,
    title: 'Garrafa térmica inox 1 litro',
  };
  saveState(state, paths.statePath);
  const oferta = makeOffer({ itemId: '21', title: 'Garrafa térmica inox 1 litro', price: 90, originalPrice: 100, discountPct: 10 });
  // Desconto 10% < mínimo 20%: o repost precisa passar no filtro; usa preço
  // original maior para manter o desconto >= 20%.
  oferta.originalPrice = 150;
  oferta.discountPct = 40;
  const client = new MockShopeeClient({ search: [oferta] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 1);
  assert.equal(sender.calls.length, 1);
  assert.equal(sender.calls[0].opts?.priceDropFrom, 100);
  assert.equal(loadState(paths.statePath).posted['21'].price, 90);
});

test('dedup por itemId: postado há 1 dia não volta para a fila', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['31'] = { postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(), price: 50, title: 'Garrafa' };
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId: '31', price: 50 })] });
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.equal(result.filtered, 1);
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
});

test('dedup por título vale contra POSTS ANTIGOS (não só contra a fila viva)', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.posted['32'] = {
    postedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(),
    price: 50,
    title: 'Garrafa térmica inox 1 litro preta',
  };
  saveState(state, paths.statePath);
  // Outro itemId, título quase idêntico (similaridade 1,0 após normalização).
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '33', title: 'Garrafa termica inox 1 litro preta' })],
  });
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.equal(result.filtered, 1);
  assert.equal(result.queued, 0);
  assert.equal(result.posted, 0);
});

test('3 falhas seguidas na busca pausam o piloto; ciclo pausado não busca mais', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({ failSearch: new Error('Shopee fora do ar') });
  for (let i = 1; i <= 3; i++) {
    const r = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
    assert.equal(r.failures, i);
    if (i < 3) assert.equal(r.paused, false);
  }
  assert.equal(loadState(paths.statePath).paused, true);
  const callsBefore = client.searchCalls.length;
  const r4 = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender: makeMockSender() });
  assert.equal(r4.paused, true);
  assert.equal(client.searchCalls.length, callsBefore, 'ciclo pausado não busca');
});

test('intervalo: após um post, o ciclo seguinte (10 min depois) não posta; após o intervalo, posta', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const client = new MockShopeeClient({
    search: [makeOffer({ itemId: '41', score: 0 }), makeOffer({ itemId: '42', title: 'Fone bluetooth', score: 0 })],
  });
  const sender = makeMockSender();
  const cfg = testConfig();
  const t0 = spDate(2026, 12, 10, 10, 0);
  const r1 = await runCycle({ ...paths, now: t0, log: silent, cfg, client, sender });
  assert.equal(r1.posted, 1);
  const nextPostAfter = new Date(loadState(paths.statePath).nextPostAfter);
  const intervaloMin = (nextPostAfter.getTime() - t0.getTime()) / 60000;
  assert.ok(intervaloMin >= 25 && intervaloMin <= 45, `intervalo sorteado ${intervaloMin} min fora de 25–45`);

  const t1 = new Date(t0.getTime() + 10 * 60 * 1000);
  const r2 = await runCycle({ ...paths, now: t1, log: silent, cfg, client, sender });
  assert.equal(r2.posted, 0, 'dentro do intervalo não pode postar');
  assert.equal(sender.calls.length, 1);

  const t2 = new Date(nextPostAfter.getTime() + 60 * 1000);
  const r3 = await runCycle({ ...paths, now: t2, log: silent, cfg, client, sender });
  assert.equal(r3.posted, 1, 'após o intervalo pode postar de novo');
  assert.equal(sender.calls.length, 2);
});

test('teto diário: com 20 posts no dia, o ciclo enfileira mas NÃO posta', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  state.postsToday = { date: '2026-12-10', count: 20 };
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({ search: [makeOffer({ itemId: '51' })] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 0);
  assert.equal(result.queued, 1, 'a coleta continua, só a postagem trava no teto');
  assert.equal(sender.calls.length, 0);
  assert.equal(loadState(paths.statePath).postsToday.count, 20);
});

test('resolveSender: só devolve sender com postagem ligada, sem dry-run, token e chat', () => {
  assert.equal(typeof resolveSender(testConfig()), 'function');
  assert.equal(resolveSender(testConfig({ DRY_RUN: 'true' })), undefined);
  assert.equal(resolveSender(testConfig({ POSTING_ENABLED: 'false' })), undefined);
  assert.equal(resolveSender(testConfig({ TELEGRAM_BOT_TOKEN: '' })), undefined);
  assert.equal(resolveSender(testConfig({ TELEGRAM_CHAT_ID: '' })), undefined);
  assert.equal(resolveSender(testConfig(), true), undefined, 'override --dry-run bloqueia');
  assert.equal(typeof resolveSender(testConfig({ DRY_RUN: 'true' }), false), 'function');
});

test('pickKeyword roda por hora: mesma keyword travada era o bug de 2026-12-10', async () => {
  const { pickKeyword } = await import('../dist/run.js');
  const kws = ['a', 'b', 'c', 'd', 'e'];
  const base = new Date(Date.UTC(2026, 11, 10, 12, 0, 0));
  // Sem estado persistido (0 posts), a keyword muda com a hora.
  const h12 = pickKeyword(kws, 0, base);
  const h13 = pickKeyword(kws, 0, new Date(Date.UTC(2026, 11, 10, 13, 0, 0)));
  assert.notEqual(h12, h13, 'a keyword tem que mudar de uma hora para outra');
  // Determinístico e dentro da lista.
  assert.equal(pickKeyword(kws, 0, base), h12);
  assert.ok(kws.includes(h12));
  assert.equal(pickKeyword([], 0, base), 'achadinhos');
});

test('dedup no MESMO lote: dois títulos idênticos na mesma busca — só 1 entra na fila', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const titulo = 'Faixa De Luz De Grade LED Ultrafina 60W Neblina Branca';
  const a = makeOffer({ itemId: '41', title: titulo });
  const b = makeOffer({ itemId: '42', title: titulo });
  const c = makeOffer({ itemId: '43', title: 'Garrafa térmica inox 1 litro preta' });
  const client = new MockShopeeClient({ search: [a, b, c] });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  // 2 entram na fila (o duplicado é filtrado); 1 é postado no ciclo.
  assert.equal(result.queued, 2);
  assert.equal(result.filtered, 1);
  assert.equal(result.posted, 1);
  assert.equal(loadState(paths.statePath).queue.length, 1);
});

test('diversidade: no máximo 2 ofertas da mesma categoria entram na fila', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const fones = [51, 52, 53].map((n) =>
    makeOffer({ itemId: String(n), title: `Fone modelo ${n} bluetooth sem fio`, category: 'fone de ouvido', keyword: 'fone de ouvido' }),
  );
  const client = new MockShopeeClient({ search: fones });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.queued, 2);
  assert.equal(result.filtered, 1); // o 3º fone cai pela diversidade
  assert.equal(result.posted, 1);
});

test('diversidade: categoria com 2 posts hoje não posta mais hoje; outra categoria sai', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const state = emptyState();
  const umaHoraAtras = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
  state.posted['61'] = { postedAt: umaHoraAtras, price: 50, title: 'Fone A', category: 'fone de ouvido' };
  state.posted['62'] = { postedAt: umaHoraAtras, price: 40, title: 'Fone B', category: 'fone de ouvido' };
  const fone = makeOffer({ itemId: '63', title: 'Fone C bluetooth', category: 'fone de ouvido', keyword: 'fone de ouvido', score: 90 });
  const mochila = makeOffer({ itemId: '64', title: 'Mochila impermeável viagem', category: 'mochila', keyword: 'mochila', score: 70 });
  state.queue = [fone, mochila];
  saveState(state, paths.statePath);
  const client = new MockShopeeClient({
    search: [],
    revalidate: new Map([['63', fone], ['64', mochila]]),
  });
  const sender = makeMockSender();
  const result = await runCycle({ ...paths, now: NOW, log: silent, cfg: testConfig(), client, sender });
  assert.equal(result.posted, 1);
  assert.equal(sender.calls.length, 1);
  assert.equal(sender.calls[0].offer.itemId, '64'); // a mochila, não o fone
  assert.deepEqual(loadState(paths.statePath).queue.map((o) => o.itemId), ['63']);
});

test('diversitySets: bloqueia categoria com 2 posts hoje; evita a do último post', () => {
  const state = emptyState();
  const umaHoraAtras = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
  const ontem = new Date(NOW.getTime() - 26 * 60 * 60 * 1000).toISOString();
  state.posted['71'] = { postedAt: umaHoraAtras, price: 50, title: 'Fone A', category: 'fone de ouvido' };
  state.posted['72'] = { postedAt: umaHoraAtras, price: 40, title: 'Fone B', category: 'fone de ouvido' };
  state.posted['73'] = { postedAt: ontem, price: 30, title: 'Mochila X', category: 'mochila' };
  const { blockedCategories, avoidCategories } = diversitySets(state, NOW);
  assert.deepEqual([...blockedCategories], ['fone de ouvido']);
  assert.deepEqual([...avoidCategories], ['fone de ouvido']);
});
