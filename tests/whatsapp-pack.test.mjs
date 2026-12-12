/** Pacote WhatsApp: texto pronto para encaminhar, sem tocar na fila nem no estado. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyState } from '../dist/state.js';
import { WHATSAPP_UTM_MEDIUM, WHATSAPP_UTM_SOURCE, formatWhatsAppPack, whatsappLink } from '../dist/whatsapp-pack.js';
import { makeOffer, makeTempDir } from './helpers.mjs';

const WHATSAPP_PACK_JS = fileURLToPath(new URL('../dist/whatsapp-pack.js', import.meta.url));

test('pacote traz gancho, preço, desconto, avaliação, vendas, selo, link com UTM e imagem', () => {
  const pack = formatWhatsAppPack(makeOffer());
  assert.match(pack.text, /⚡ 50% OFF — Zappa achou/);
  assert.match(pack.text, /\*Produto simulado 1001\*/);
  assert.match(pack.text, /\*R\$\s49,90\*/);
  assert.ok(!pack.text.includes('99,90'), 'sem preço antigo inventado (priceMax é faixa de variantes)');
  assert.ok(pack.text.includes('💸 Desconto de 50%'));
  assert.ok(pack.text.includes('⭐ 4,9'));
  assert.match(pack.text, /1,2\s+mil vendidos/);
  assert.ok(pack.text.includes('✓ PREÇO CONFERIDO'));
  assert.ok(pack.text.includes('🛒 Ver oferta na Shopee'));
  assert.equal(pack.link, 'https://shopee.com.br/produto-i.1.1001?utm_source=whatsapp&utm_medium=group');
  assert.ok(pack.text.includes(pack.link), 'o texto traz o link com UTM');
  assert.equal(pack.imageUrl, 'https://example.com/img.jpg');
  assert.ok(pack.text.includes('🖼️ Imagem:'));
  assert.ok(pack.text.includes('https://example.com/img.jpg'));
});

test('UTM preserva o link curto de afiliado e usa & quando já há query string', () => {
  const curto = makeOffer({ shortUrl: 'https://s.shopee.com.br/abc123' });
  assert.equal(
    whatsappLink(curto),
    'https://s.shopee.com.br/abc123?utm_source=whatsapp&utm_medium=group',
    'link curto intacto, só com a query acrescentada',
  );
  const comQuery = makeOffer({ affiliateUrl: 'https://shopee.com.br/produto-i.1.1001?afsiteid=123' });
  assert.equal(
    whatsappLink(comQuery),
    'https://shopee.com.br/produto-i.1.1001?afsiteid=123&utm_source=whatsapp&utm_medium=group',
  );
  assert.equal(WHATSAPP_UTM_SOURCE, 'whatsapp');
  assert.equal(WHATSAPP_UTM_MEDIUM, 'group');
});

test('sem texto enganoso: sem desconto/avaliação/vendas/preço antigo quando o dado não existe', () => {
  const semDados = makeOffer({ discountPct: 0, originalPrice: 49.9, rating: 0, sold: 0 });
  const pack = formatWhatsAppPack(semDados);
  assert.ok(!pack.text.includes('Desconto'), 'não pode falar de desconto sem desconto');
  assert.ok(!pack.text.includes('⭐'), 'não pode mostrar avaliação sem avaliação');
  assert.ok(!pack.text.includes('vendidos'), 'não pode mostrar vendas sem vendas');
  assert.ok(!pack.text.includes('~R$'), 'sem preço antigo riscado quando não há "de"');
  assert.match(pack.text, /\*R\$\s49,90\*/, 'só o preço atual, em negrito');
  assert.ok(pack.text.includes('Preço verificado antes do envio'));
});

test('formatação do WhatsApp, não do Telegram: sem HTML, negrito com *', () => {
  const pack = formatWhatsAppPack(makeOffer({ title: 'Fone top & cia' }));
  assert.ok(!pack.text.includes('<b>'), 'sem tag <b> do Telegram');
  assert.ok(!pack.text.includes('</b>'), 'sem tag de fechamento do Telegram');
  assert.ok(!pack.text.includes('<s>'), 'sem tag <s> do Telegram');
  assert.ok(!pack.text.includes('&lt;'), 'sem escape HTML');
  assert.ok(!pack.text.includes('&amp;'), 'sem escape HTML');
  assert.match(pack.text, /\*Fone top & cia\*/, 'título em negrito com *');
  assert.ok(!pack.text.includes('~'), 'sem preço riscado: nada de desconto falso');
});

test('sem link válido, o pacote sai sem o bloco do link (como o Telegram sem botão)', () => {
  const semLink = makeOffer({ affiliateUrl: '', shortUrl: '' });
  const pack = formatWhatsAppPack(semLink);
  assert.equal(pack.link, '');
  assert.ok(!pack.text.includes('Ver oferta na Shopee'));
  assert.ok(pack.text.includes('✓ PREÇO CONFERIDO'), 'o resto do pacote continua');
});

test('pacote nunca altera a oferta', () => {
  const offer = makeOffer({ shortUrl: 'https://s.shopee.com.br/abc123' });
  const antes = JSON.stringify(offer);
  formatWhatsAppPack(offer);
  whatsappLink(offer);
  assert.equal(JSON.stringify(offer), antes, 'a oferta sai idêntica');
});

function runPackCli(dir, args, env = {}) {
  return new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      [WHATSAPP_PACK_JS, ...args],
      { cwd: dir, env: { PATH: process.env.PATH, ...env }, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err && err.code !== 0) reject(new Error(`exit ${err.code}: ${stderr}`));
        else resolvePromise({ code: err ? err.code : 0, stdout, stderr });
      },
    );
  });
}

function writeState(dir, queue) {
  const state = { ...emptyState(), queue };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf-8');
  return statePath;
}

test('CLI imprime o pacote da próxima oferta (maior score) e não altera o estado', async () => {
  const dir = makeTempDir();
  const queue = [
    makeOffer({ itemId: '1001', title: 'Oferta menor score', score: 60 }),
    makeOffer({ itemId: '1002', title: 'Oferta maior score', score: 90 }),
  ];
  const statePath = writeState(dir, queue);
  const antes = readFileSync(statePath, 'utf-8');
  const { code, stdout } = await runPackCli(dir, [], { STATE_PATH: statePath });
  assert.equal(code, 0);
  assert.ok(stdout.includes('Oferta maior score'), 'pacote da próxima da fila');
  assert.ok(!stdout.includes('Oferta menor score'), 'só a próxima, não a fila inteira');
  assert.ok(stdout.includes('utm_source=whatsapp&utm_medium=group'));
  assert.equal(readFileSync(statePath, 'utf-8'), antes, 'o CLI é somente leitura: estado intacto');
});

test('CLI --all imprime os pacotes de todas as ofertas da fila, em ordem de score', async () => {
  const dir = makeTempDir();
  const statePath = writeState(dir, [
    makeOffer({ itemId: '1001', title: 'Oferta menor score', score: 60 }),
    makeOffer({ itemId: '1002', title: 'Oferta maior score', score: 90 }),
  ]);
  const { code, stdout } = await runPackCli(dir, ['--all'], { STATE_PATH: statePath });
  assert.equal(code, 0);
  assert.ok(stdout.includes('Oferta maior score'));
  assert.ok(stdout.includes('Oferta menor score'));
  assert.ok(stdout.indexOf('Oferta maior score') < stdout.indexOf('Oferta menor score'), 'maior score primeiro');
});

test('CLI com fila vazia avisa e sai com 0', async () => {
  const dir = makeTempDir();
  const statePath = writeState(dir, []);
  const { code, stdout } = await runPackCli(dir, [], { STATE_PATH: statePath });
  assert.equal(code, 0);
  assert.match(stdout, /Fila vazia/);
});
