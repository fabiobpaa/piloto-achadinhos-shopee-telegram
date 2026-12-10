/** Modo manual: extração de itemId, validação de URL, oferta parcial com preço 0. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  extractItemId,
  isShopeeProductUrl,
  loadManualLinks,
  loadManualOffers,
  normalizeManualLink,
} from '../dist/manual.js';
import { makeTempDir } from './helpers.mjs';

const URL_VALIDA = 'https://shopee.com.br/garrafa-termica-inox-1l-i.123456789.987654321';

test('extractItemId lê o itemId do formato shopee.com.br/...-i.<shop>.<item>', () => {
  assert.equal(extractItemId(URL_VALIDA), '987654321');
  assert.equal(extractItemId('https://shopee.com.br/x?itemId=555'), '555');
  assert.equal(extractItemId('https://shopee.com.br/sem-id'), null);
});

test('isShopeeProductUrl só aceita produto Shopee BR com itemId', () => {
  assert.equal(isShopeeProductUrl(URL_VALIDA), true);
  assert.equal(isShopeeProductUrl('https://shopee.com.br/'), false);
  assert.equal(isShopeeProductUrl('https://www.amazon.com.br/produto-i.1.2'), false);
  assert.equal(isShopeeProductUrl('não é url'), false);
});

test('normalizeManualLink cria oferta parcial com preço 0 e sourceDetail manual', () => {
  const offer = normalizeManualLink({ url: URL_VALIDA, title: 'Garrafa' });
  assert.ok(offer);
  assert.equal(offer.itemId, '987654321');
  assert.equal(offer.price, 0);
  assert.equal(offer.discountPct, 0);
  assert.equal(offer.rating, 0);
  assert.equal(offer.sold, 0);
  assert.equal(offer.sourceDetail, 'manual');
  assert.equal(offer.title, 'Garrafa');
  assert.equal(normalizeManualLink({ url: 'https://google.com' }), null);
});

test('loadManualOffers: arquivo inexistente ou inválido -> lista vazia (nunca inventa)', () => {
  const dir = makeTempDir();
  assert.deepEqual(loadManualOffers(join(dir, 'manual-links.json')), []);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, 'não json', 'utf-8');
  assert.deepEqual(loadManualOffers(bad), []);
});

test('loadManualLinks aceita strings e objetos; ignora entradas sem URL', () => {
  const dir = makeTempDir();
  const path = join(dir, 'manual-links.json');
  writeFileSync(path, JSON.stringify({
    links: [URL_VALIDA, { url: URL_VALIDA, keyword: 'cozinha' }, { semUrl: true }, ''],
  }), 'utf-8');
  const links = loadManualLinks(path);
  assert.equal(links.length, 2);
  assert.equal(links[1].keyword, 'cozinha');
  assert.equal(loadManualOffers(path).length, 2);
});
