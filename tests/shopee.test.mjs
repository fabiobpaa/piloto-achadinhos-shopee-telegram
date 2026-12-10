/** Cliente Shopee: mapeamento defensivo, heurística de centavos, sem credenciais não inventa nada. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSignature, ShopeeApiError, ShopeeClient, ShopeeCredentialsError, unixTimestampSeconds } from '../dist/shopee.js';
import { loadConfig } from '../dist/config.js';
import { createHash } from 'node:crypto';

const CFG_COM_CREDS = loadConfig({ SHOPEE_APP_ID: 'app123', SHOPEE_APP_SECRET: 'segredo' });
const CFG_SEM_CREDS = loadConfig({});

test('buildSignature é SHA256(appId + timestamp + secret), determinística, 64 hex', () => {
  const ts = 1765300000;
  const esperado = createHash('sha256').update(`app123${ts}segredo`).digest('hex');
  assert.equal(buildSignature('app123', ts, 'segredo'), esperado);
  assert.match(buildSignature('app123', ts, 'segredo'), /^[0-9a-f]{64}$/);
  assert.notEqual(buildSignature('app123', ts + 1, 'segredo'), esperado);
});

test('unixTimestampSeconds devolve segundos, não milissegundos', () => {
  const d = new Date(Date.UTC(2026, 11, 10, 12, 0, 0));
  assert.equal(unixTimestampSeconds(d), Math.floor(d.getTime() / 1000));
});

test('mapNode mapeia campos e calcula desconto/comissão a partir dos preços', () => {
  const client = new ShopeeClient(CFG_COM_CREDS);
  const offer = client.mapNode({
    itemId: '987', productName: 'Garrafa térmica', imageUrl: 'https://x/img.jpg',
    price: 50, originalPrice: 100, commissionRate: 10, sales: 1200,
    ratingStar: 4.8, offerLink: 'https://shopee.com.br/...',
  }, 'achadinhos', 'achadinhos');
  assert.ok(offer);
  assert.equal(offer.itemId, '987');
  assert.equal(offer.price, 50);
  assert.equal(offer.originalPrice, 100);
  assert.equal(offer.discountPct, 50);
  assert.equal(offer.commission, 5);
  assert.equal(offer.sold, 1200);
  assert.equal(offer.rating, 4.8);
  assert.equal(offer.sourceDetail, 'api');
});

test('mapNode aceita variações de nome de campo e devolve null sem itemId/título', () => {
  const client = new ShopeeClient(CFG_COM_CREDS);
  const offer = client.mapNode({ id: '5', name: 'Produto X', price: '79.9', sales: '300' }, 'k', 'k');
  assert.ok(offer);
  assert.equal(offer.itemId, '5');
  assert.equal(offer.price, 79.9);
  assert.equal(client.mapNode({ productName: 'Sem id' }, 'k', 'k'), null);
  assert.equal(client.mapNode({ itemId: '1' }, 'k', 'k'), null);
});

test('mapNode: heurística de centavos — valores >= 100000 são divididos por 100', () => {
  const client = new ShopeeClient(CFG_COM_CREDS);
  const emCentavos = client.mapNode({ itemId: '1', productName: 'P', price: 199000, originalPrice: 299000 }, 'k', 'k');
  assert.equal(emCentavos.price, 1990);
  assert.equal(emCentavos.originalPrice, 2990);
  // Limitação conhecida: valores menores que 100000 NÃO são convertidos
  // (R$ 19,90 em centavos = 1990 ficaria como R$ 1.990,00 se viesse assim).
  const pequeno = client.mapNode({ itemId: '2', productName: 'P', price: 1990, originalPrice: 2990 }, 'k', 'k');
  assert.equal(pequeno.price, 1990);
});

test('sem credenciais: searchOffers/getOffer lançam erro limpo; generateShortLink devolve a URL original', async () => {
  const client = new ShopeeClient(CFG_SEM_CREDS);
  await assert.rejects(() => client.searchOffers('achadinhos'), ShopeeCredentialsError);
  await assert.rejects(() => client.getOffer('1'), ShopeeCredentialsError);
  assert.equal(
    await client.generateShortLink('https://shopee.com.br/produto-i.1.2'),
    'https://shopee.com.br/produto-i.1.2',
  );
});

test('ShopeeApiError carrega o status HTTP', () => {
  const err = new ShopeeApiError('falhou', 500);
  assert.equal(err.status, 500);
  assert.equal(err.name, 'ShopeeApiError');
});
