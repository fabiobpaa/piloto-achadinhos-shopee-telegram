/** Templates: legenda <= 1024, escape HTML, sem texto enganoso. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRAND_BOT,
  BRAND_CHANNEL,
  TELEGRAM_CAPTION_LIMIT,
  discountFromPrices,
  escapeHtml,
  formatBRL,
  formatOfferMessage,
  formatPriceDropMessage,
  truncate,
} from '../dist/templates.js';
import { makeOffer } from './helpers.mjs';

test('escapeHtml escapa &, < e > (título vindo da Shopee nunca quebra o HTML)', () => {
  assert.equal(escapeHtml('<b>Grátis</b> & "promo"'), '&lt;b&gt;Grátis&lt;/b&gt; &amp; "promo"');
  const msg = formatOfferMessage(makeOffer({ title: '<script>alert(1)</script> Oferta' }));
  assert.ok(!msg.caption.includes('<script>'));
  assert.ok(msg.caption.includes('&lt;script&gt;'));
});

test('legenda nunca passa de 1024 caracteres, mesmo com título gigante', () => {
  const gigante = makeOffer({ title: 'Palavra '.repeat(200) });
  const msg = formatOfferMessage(gigante);
  assert.ok(msg.caption.length <= TELEGRAM_CAPTION_LIMIT, `legenda com ${msg.caption.length} caracteres`);
  assert.match(msg.caption, /R\$\s49,90/);
  // Com maxLength menor, também respeita.
  const curta = formatOfferMessage(gigante, { maxLength: 300 });
  assert.ok(curta.caption.length <= TELEGRAM_CAPTION_LIMIT);
});

test('sem texto enganoso: sem desconto/rating/vendas quando o dado não existe', () => {
  const semDados = makeOffer({ discountPct: 0, originalPrice: 49.9, rating: 0, sold: 0 });
  const msg = formatOfferMessage(semDados);
  assert.ok(!msg.caption.includes('Desconto'), 'não pode falar de desconto sem desconto');
  assert.ok(!msg.caption.includes('⭐'), 'não pode mostrar avaliação sem avaliação');
  assert.ok(!msg.caption.includes('vendidos'), 'não pode mostrar vendas sem vendas');
  assert.ok(!msg.caption.includes('<s>'), 'sem preço antigo riscado quando não há "de"');
  assert.ok(msg.caption.includes('Preço verificado antes do envio'));
});

test('preço honesto: nunca mostra "de/por" (priceMax é faixa de variantes, não preço de lista)', () => {
  // Correção 2026-12-11: "R$ 31,99 por R$ 29,99 · 57% OFF" parecia desconto falso.
  const msg = formatOfferMessage(makeOffer({ price: 29.99, originalPrice: 31.99, discountPct: 57 }));
  assert.ok(!msg.caption.includes('<s>'), 'sem preço antigo riscado');
  assert.ok(!msg.caption.includes('31,99'), 'priceMax não aparece como preço antigo');
  assert.match(msg.caption, /<b>R\$\s29,99<\/b>/);
  assert.ok(msg.caption.includes('💸 Desconto de 57%'), 'o % é a taxa oficial da Shopee');
});

test('botão de CTA só existe com link http válido; sem link, sem teclado', () => {
  const comLink = formatOfferMessage(makeOffer());
  assert.ok(comLink.keyboard, 'com link deve ter botão');
  assert.equal(comLink.keyboard.inline_keyboard[0][0].text, '🛒 Ver oferta na Shopee');
  const semLink = formatOfferMessage(makeOffer({ affiliateUrl: '' }));
  assert.equal(semLink.keyboard, undefined);
});

test('mensagem de queda usa o preço anterior REAL e mostra a queda', () => {
  const oferta = makeOffer({ price: 80, originalPrice: 99.9, discountPct: 20 });
  const msg = formatPriceDropMessage(oferta, 100);
  assert.ok(msg.caption.includes('BAIXOU DE PREÇO'), 'gancho de queda');
  assert.ok(msg.caption.includes('−20%'), 'queda de 20%');
  assert.match(msg.caption, /<s>R\$\s100,00<\/s> por <b>R\$\s80,00<\/b>/, 'de/por com o preço anterior real');
});

test('marca Zappa: canal e bot finais são @zappaoficial / @zappaoficial_bot', () => {
  // @zappa e @zappa_bot já estavam em uso; os finais são os oficiais.
  assert.equal(BRAND_CHANNEL, '@zappaoficial');
  assert.equal(BRAND_BOT, '@zappaoficial_bot');
});

test('tom Zappa: gancho curto com a marca e selo de conferência em todo post', () => {
  const msg = formatOfferMessage(makeOffer({ price: 49.9, originalPrice: 99.9, discountPct: 50 }));
  assert.ok(msg.caption.includes('Zappa achou'), 'gancho traz a marca');
  assert.ok(msg.caption.includes('✓ PREÇO CONFERIDO'), 'selo em todo post');
  assert.ok(!msg.caption.includes('Núcleo'), 'nenhuma referência ao Núcleo');
  const queda = formatPriceDropMessage(makeOffer({ price: 80, originalPrice: 99.9, discountPct: 20 }), 100);
  assert.ok(queda.caption.includes('✓ PREÇO CONFERIDO'), 'selo também no repost de queda');
});

test('formatBRL e discountFromPrices no padrão pt-BR', () => {
  assert.equal(formatBRL(19.9), 'R$ 19,90');
  assert.equal(discountFromPrices(100, 80), 20);
  assert.equal(discountFromPrices(100, 100), 0);
  assert.equal(discountFromPrices(0, 50), 0);
});

test('truncate encurta com reticências e não estoura o máximo', () => {
  assert.equal(truncate('abcdef', 4), 'abc…');
  assert.equal(truncate('abc', 10), 'abc');
  assert.equal(truncate('  a   b  ', 10), 'a b');
});

test('hashtags: todo post traz #ofertas #shopee #achadinhos #desconto + tag da keyword', () => {
  const msg = formatOfferMessage(makeOffer({ keyword: 'fone de ouvido' }));
  assert.ok(msg.caption.includes('#ofertas'), 'tag fixa ofertas');
  assert.ok(msg.caption.includes('#shopee'), 'tag fixa shopee');
  assert.ok(msg.caption.includes('#achadinhos'), 'tag fixa achadinhos');
  assert.ok(msg.caption.includes('#desconto'), 'tag fixa desconto');
  assert.ok(msg.caption.includes('#fonedeouvido'), 'tag da keyword sem espaço nem acento');
  // Sem duplicata quando a keyword já é uma tag fixa.
  const repetida = formatOfferMessage(makeOffer({ keyword: 'achadinhos' }));
  assert.equal(repetida.caption.match(/#achadinhos/g)?.length, 1, 'sem hashtag duplicada');
  // A queda de preço também carrega as hashtags.
  const queda = formatPriceDropMessage(makeOffer({ keyword: 'cozinha' }), 100);
  assert.ok(queda.caption.includes('#cozinha'), 'hashtag da keyword no repost');
});

test('hashtags não estouram o limite: legenda gigante continua <= 1024', () => {
  const gigante = makeOffer({ title: 'Palavra '.repeat(200), keyword: 'utilidades para casa' });
  const msg = formatOfferMessage(gigante);
  assert.ok(msg.caption.length <= TELEGRAM_CAPTION_LIMIT, `legenda com ${msg.caption.length} caracteres`);
  assert.ok(msg.caption.includes('#utilidadesparacasa'), 'hashtag sobrevive ao encurtamento');
});
