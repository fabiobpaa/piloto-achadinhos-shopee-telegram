/** Cliente Shopee: auth documentada (Payload na assinatura), mapeamento defensivo, heurística de centavos, sem credenciais não inventa nada. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAuthHeader, buildSignature, ShopeeApiError, ShopeeClient, ShopeeCredentialsError, unixTimestampSeconds } from '../dist/shopee.js';
import { loadConfig } from '../dist/config.js';
import { createHash } from 'node:crypto';

const CFG_COM_CREDS = loadConfig({ SHOPEE_APP_ID: 'app123', SHOPEE_APP_SECRET: 'segredo' });
const CFG_SEM_CREDS = loadConfig({});

test('buildSignature é SHA256(appId + timestamp + payload + secret), determinística, 64 hex', () => {
  const ts = 1765300000;
  const payload = '{"query":"{ productOfferV2 }","variables":{"keyword":"x"}}';
  const esperado = createHash('sha256').update(`app123${ts}${payload}segredo`).digest('hex');
  assert.equal(buildSignature('app123', ts, payload, 'segredo'), esperado);
  assert.match(buildSignature('app123', ts, payload, 'segredo'), /^[0-9a-f]{64}$/);
  // Qualquer componente diferente muda a assinatura (era a causa do 10020).
  assert.notEqual(buildSignature('app123', ts + 1, payload, 'segredo'), esperado);
  assert.notEqual(buildSignature('app123', ts, '{"query":"outra"}', 'segredo'), esperado);
  assert.notEqual(buildSignature('app123', ts, payload, 'outro'), esperado);
});

test('buildAuthHeader segue o formato exato documentado', () => {
  assert.equal(
    buildAuthHeader('app123', 1765300000, 'a'.repeat(64)),
    `SHA256 Credential=app123, Timestamp=1765300000, Signature=${'a'.repeat(64)}`,
  );
});

test('searchOffers envia o header Authorization documentado, assinando o body exato enviado', async () => {
  const original = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ data: { productOfferV2: { nodes: [] } } }), {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const client = new ShopeeClient(CFG_COM_CREDS);
    const offers = await client.searchOffers('teste');
    assert.deepEqual(offers, []);
  } finally {
    globalThis.fetch = original;
  }
  const headers = captured.init.headers;
  // Sem os headers antigos (fora do formato documentado).
  assert.equal(headers['x-app-id'], undefined);
  assert.equal(headers['x-timestamp'], undefined);
  const auth = headers.Authorization;
  const m = auth.match(/^SHA256 Credential=([^,]+), Timestamp=(\d+), Signature=([0-9a-f]{64})$/);
  assert.ok(m, `header fora do formato documentado: ${auth}`);
  const [, cred, ts, sig] = m;
  assert.equal(cred, 'app123');
  // A assinatura cobre a string exata do body enviado.
  const esperado = createHash('sha256').update(`app123${ts}${captured.init.body}segredo`).digest('hex');
  assert.equal(sig, esperado);
  const body = JSON.parse(captured.init.body);
  assert.equal(body.variables.keyword, 'teste');
  assert.equal(body.variables.listType, 0);
  assert.equal(body.variables.sortType, 1);
  assert.ok(body.query.includes('priceMin'));
  assert.ok(body.query.includes('priceMax'));
  assert.ok(body.query.includes('sellerCommissionRate'));
});

test('generateShortLink usa a mutation documentada input: { originUrl, subIds }', async () => {
  const original = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ data: { generateShortLink: { shortLink: 'https://shope.ee/abc' } } }), {
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const client = new ShopeeClient(CFG_COM_CREDS);
    assert.equal(await client.generateShortLink('https://shopee.com.br/p', 'fone'), 'https://shope.ee/abc');
  } finally {
    globalThis.fetch = original;
  }
  const body = JSON.parse(captured.init.body);
  assert.ok(body.query.includes('generateShortLink(input: { originUrl: $originUrl, subIds: $subIds })'));
  assert.equal(body.variables.originUrl, 'https://shopee.com.br/p');
  assert.deepEqual(body.variables.subIds, ['telegram', 'fone']);
});

test('mapNode mapeia os campos documentados priceMin/priceMax e taxas em fração', () => {
  const client = new ShopeeClient(CFG_COM_CREDS);
  const offer = client.mapNode({
    itemId: '42', productName: 'Fone', imageUrl: 'https://x/i.jpg',
    priceMin: 50, priceMax: 100, priceDiscountRate: 0.5,
    commissionRate: '0.0850', commission: 4.25, sales: 500, ratingStar: 4.5,
    offerLink: 'https://shopee.com.br/...',
  }, 'fone', 'fone');
  assert.ok(offer);
  assert.equal(offer.price, 50);
  assert.equal(offer.originalPrice, 100);
  assert.equal(offer.discountPct, 50);
  assert.equal(offer.commissionRate, 8.5);
  assert.equal(offer.commission, 4.25);
  assert.equal(offer.sold, 500);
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
