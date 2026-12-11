/** Página de pacotes do WhatsApp: HTML com imagem + texto + share, imagens na mesma origem e limpeza de obsoletas. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyState } from '../dist/state.js';
import {
  PACKS_GROUP_URL,
  downloadPackImages,
  extensionForContentType,
  generatePacksPage,
  packCardData,
  postedOffersForPacks,
  prunePackImages,
  renderPacksPage,
  sanitizeImageBase,
  stripImageBlock,
} from '../dist/whatsapp-page.js';
import { makeOffer, makeTempDir } from './helpers.mjs';

const WHATSAPP_PAGE_JS = fileURLToPath(new URL('../dist/whatsapp-page.js', import.meta.url));

test('página traz cada oferta da fila, caminhos das imagens, botões e UTM do WhatsApp', () => {
  const offers = [
    makeOffer({ itemId: '1001', title: 'Oferta menor score', score: 60 }),
    makeOffer({ itemId: '1002', title: 'Oferta maior score', score: 90, shortUrl: 'https://s.shopee.com.br/abc123' }),
  ];
  const imageFiles = new Map([
    ['1001', '1001.jpg'],
    ['1002', '1002.jpg'],
  ]);
  const html = renderPacksPage(offers, imageFiles);
  assert.ok(html.includes('Oferta maior score'));
  assert.ok(html.includes('Oferta menor score'));
  assert.ok(html.indexOf('Oferta maior score') < html.indexOf('Oferta menor score'), 'maior score primeiro');
  assert.ok(html.includes('src="img/1001.jpg"'), 'imagem local, mesma origem');
  assert.ok(html.includes('src="img/1002.jpg"'));
  assert.ok(html.includes('data-share="0"') && html.includes('data-share="1"'), 'botão de compartilhar por cartão');
  assert.ok(html.includes('data-copy="0"') && html.includes('data-copy="1"'), 'botão de copiar por cartão');
  assert.ok(html.includes('Compartilhar no WhatsApp'));
  assert.ok(html.includes('Copiar texto'));
  assert.ok(html.includes('https://s.shopee.com.br/abc123?utm_source=whatsapp&amp;utm_medium=group'), 'link com UTM do WhatsApp (escapado no HTML)');
  assert.ok(html.includes('utm_source=whatsapp'), 'UTM preservado');
  assert.ok(html.includes(PACKS_GROUP_URL), 'link do grupo na página');
  assert.ok(html.includes('navigator.share'), 'usa Web Share API');
  assert.ok(html.includes('navigator.canShare'), 'checa canShare antes de anexar o arquivo');
  assert.ok(html.includes('navigator.clipboard'), 'fallback de cópia via Clipboard API');
  assert.ok(html.includes('new File('), 'anexa a imagem como File no share');
  assert.ok(html.includes('<title>Zappa — Pacotes prontos para o WhatsApp</title>'), 'página identifica o projeto');
});

test('fila vazia rende página com aviso, sem cartões', () => {
  const html = renderPacksPage([], new Map());
  assert.match(html, /Fila vazia/);
  assert.ok(!html.includes('data-share='), 'sem botão de compartilhar sem oferta');
  assert.ok(html.includes('Como postar no grupo'), 'o passo a passo continua na página');
});

test('texto do share tira o bloco da imagem; texto de cópia mantém o pacote completo', () => {
  const pack = packCardData(makeOffer(), new Map([['1001', '1001.jpg']]));
  assert.ok(pack.copyText.includes('🖼️ Imagem:'), 'cópia traz o pacote completo');
  assert.ok(pack.copyText.includes('https://example.com/img.jpg'));
  assert.ok(!pack.shareText.includes('🖼️ Imagem:'), 'share não repete a URL da imagem (ela vai anexada)');
  assert.ok(!pack.shareText.includes('https://example.com/img.jpg'));
  assert.ok(pack.shareText.includes('utm_source=whatsapp&utm_medium=group'), 'share mantém o link com UTM');
  assert.equal(pack.img, 'img/1001.jpg', 'imagem local preferida');
});

test('sem imagem local, o cartão usa a URL remota só para exibir', () => {
  const pack = packCardData(makeOffer(), new Map());
  assert.equal(pack.img, 'https://example.com/img.jpg');
  assert.ok(pack.shareText.includes('utm_source=whatsapp'), 'share continua com o texto');
});

test('stripImageBlock só tira o bloco final da imagem', () => {
  assert.equal(stripImageBlock('texto\n\n🖼️ Imagem:\nhttps://x/img.jpg'), 'texto');
  assert.equal(stripImageBlock('texto sem imagem'), 'texto sem imagem');
  assert.equal(
    stripImageBlock('🖼️ Imagem: no meio\nnão é bloco\n\n🖼️ Imagem:\nhttps://x/img.jpg'),
    '🖼️ Imagem: no meio\nnão é bloco',
    'só o bloco final sai',
  );
});

test('sanitizeImageBase e extensão por content-type', () => {
  assert.equal(sanitizeImageBase('58212386832', 0), '58212386832');
  assert.equal(sanitizeImageBase('../../etc/passwd', 0), 'etcpasswd');
  assert.equal(sanitizeImageBase('', 2), 'oferta-3');
  assert.equal(extensionForContentType('image/jpeg'), '.jpg');
  assert.equal(extensionForContentType('image/png; charset=binary'), '.png');
  assert.equal(extensionForContentType('image/webp'), '.webp');
  assert.equal(extensionForContentType('image/gif'), '.gif');
  assert.equal(extensionForContentType(null), '.jpg');
  assert.equal(extensionForContentType('application/octet-stream'), '.jpg');
});

function mockFetch(files) {
  // files: Map<url, { status, contentType, bytes }>
  return async (url) => {
    const hit = files.get(url);
    if (!hit) return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    if (hit instanceof Error) throw hit;
    return {
      ok: hit.status >= 200 && hit.status < 300,
      status: hit.status,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? hit.contentType : null) },
      arrayBuffer: async () => hit.bytes.buffer.slice(hit.bytes.byteOffset, hit.bytes.byteOffset + hit.bytes.byteLength),
    };
  };
}

test('downloadPackImages baixa para a mesma origem, com extensão pela content-type, e nunca derruba por falha isolada', async () => {
  const dir = makeTempDir();
  const imgDir = join(dir, 'img');
  const offers = [
    makeOffer({ itemId: '1001', imageUrl: 'https://cdn/img1' }),
    makeOffer({ itemId: '1002', imageUrl: 'https://cdn/img2' }),
    makeOffer({ itemId: '1003', imageUrl: 'https://cdn/quebra' }),
    makeOffer({ itemId: '1004', imageUrl: '' }),
  ];
  const fetchFn = mockFetch(
    new Map([
      ['https://cdn/img1', { status: 200, contentType: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) }],
      ['https://cdn/img2', { status: 200, contentType: 'image/webp', bytes: new Uint8Array([4, 5]) }],
      ['https://cdn/quebra', { status: 500, contentType: 'text/html', bytes: new Uint8Array(0) }],
    ]),
  );
  const logs = [];
  const files = await downloadPackImages(offers, imgDir, fetchFn, (m) => logs.push(m));
  assert.equal(files.get('1001'), '1001.jpg');
  assert.equal(files.get('1002'), '1002.webp');
  assert.ok(!files.has('1003'), 'HTTP 500 não entra no mapa');
  assert.ok(!files.has('1004'), 'sem URL, sem download');
  assert.deepEqual(readFileSync(join(imgDir, '1001.jpg')), Buffer.from([1, 2, 3]));
  assert.deepEqual(readFileSync(join(imgDir, '1002.webp')), Buffer.from([4, 5]));
  assert.ok(logs.some((m) => m.includes('1003')), 'falha isolada é logada, não lançada');
});

test('downloadPackImages tolera fetch que lança exceção', async () => {
  const dir = makeTempDir();
  const imgDir = join(dir, 'img');
  const fetchFn = mockFetch(new Map([['https://cdn/img1', new Error('rede caiu')]]));
  const files = await downloadPackImages([makeOffer({ itemId: '1001', imageUrl: 'https://cdn/img1' })], imgDir, fetchFn);
  assert.equal(files.size, 0, 'nenhuma imagem, nenhuma exceção');
});

test('prunePackImages apaga só imagens obsoletas e nunca toca em outros arquivos', () => {
  const dir = makeTempDir();
  const imgDir = join(dir, 'img');
  mkdirSync(imgDir, { recursive: true });
  writeFileSync(join(imgDir, '1001.jpg'), 'nova');
  writeFileSync(join(imgDir, '9999.jpg'), 'velha');
  writeFileSync(join(imgDir, '8888.png'), 'velha');
  writeFileSync(join(imgDir, 'index.html'), '<html>');
  writeFileSync(join(imgDir, 'notas.txt'), 'não apagar');
  const removed = prunePackImages(imgDir, new Set(['1001.jpg']));
  assert.equal(removed, 2);
  assert.ok(existsSync(join(imgDir, '1001.jpg')));
  assert.ok(!existsSync(join(imgDir, '9999.jpg')));
  assert.ok(!existsSync(join(imgDir, '8888.png')));
  assert.ok(existsSync(join(imgDir, 'index.html')), 'index.html intacto');
  assert.ok(existsSync(join(imgDir, 'notas.txt')), 'arquivo que não é imagem intacto');
  assert.equal(prunePackImages(join(dir, 'inexistente'), new Set()), 0, 'pasta inexistente não é erro');
});

function writeState(dir, queue) {
  const state = { ...emptyState(), queue };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf-8');
  return statePath;
}

test('generatePacksPage ponta a ponta: página + imagens, e limpeza na segunda geração', async () => {
  const dir = makeTempDir();
  const outDir = join(dir, 'pacotes');
  const queue = [
    makeOffer({ itemId: '1001', title: 'Oferta A', score: 90, imageUrl: 'https://cdn/a' }),
    makeOffer({ itemId: '1002', title: 'Oferta B', score: 60, imageUrl: 'https://cdn/b' }),
  ];
  const statePath = writeState(dir, queue);
  const fetchFn = mockFetch(
    new Map([
      ['https://cdn/a', { status: 200, contentType: 'image/jpeg', bytes: new Uint8Array([1]) }],
      ['https://cdn/b', { status: 200, contentType: 'image/jpeg', bytes: new Uint8Array([2]) }],
    ]),
  );
  const r1 = await generatePacksPage({ statePath, outDir, fetchFn, now: new Date('2026-12-10T20:00:00.000Z') });
  assert.equal(r1.offers, 2);
  assert.equal(r1.images, 2);
  assert.equal(r1.pruned, 0);
  assert.ok(existsSync(join(outDir, 'index.html')));
  assert.ok(existsSync(join(outDir, 'img', '1001.jpg')));
  assert.ok(existsSync(join(outDir, 'img', '1002.jpg')));
  const html = readFileSync(join(outDir, 'index.html'), 'utf-8');
  assert.ok(html.includes('Oferta A') && html.includes('Oferta B'));
  assert.ok(html.includes('img/1001.jpg'));

  // Segunda geração: a oferta B saiu da fila — a imagem dela some, a página é reescrita.
  const statePath2 = writeState(dir, [queue[0]]);
  const r2 = await generatePacksPage({ statePath: statePath2, outDir, fetchFn, now: new Date('2026-12-10T20:15:00.000Z') });
  assert.equal(r2.offers, 1);
  assert.equal(r2.images, 1);
  assert.equal(r2.pruned, 1);
  assert.ok(existsSync(join(outDir, 'img', '1001.jpg')));
  assert.ok(!existsSync(join(outDir, 'img', '1002.jpg')), 'imagem da oferta que saiu da fila foi removida');
  assert.ok(!readFileSync(join(outDir, 'index.html'), 'utf-8').includes('Oferta B'));
});

test('generatePacksPage com fila vazia escreve a página de aviso sem falhar', async () => {
  const dir = makeTempDir();
  const outDir = join(dir, 'pacotes');
  const statePath = writeState(dir, []);
  const result = await generatePacksPage({ statePath, outDir, fetchFn: mockFetch(new Map()) });
  assert.equal(result.offers, 0);
  assert.equal(result.images, 0);
  assert.match(readFileSync(join(outDir, 'index.html'), 'utf-8'), /Fila vazia/);
});

function runPageCli(dir, env = {}) {
  return new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      [WHATSAPP_PAGE_JS],
      { cwd: dir, env: { PATH: process.env.PATH, ...env }, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err && err.code !== 0) reject(new Error(`exit ${err.code}: ${stderr}`));
        else resolvePromise({ code: err ? err.code : 0, stdout, stderr });
      },
    );
  });
}

test('CLI gera a página a partir do estado e não altera o state.json', async () => {
  const dir = makeTempDir();
  const outDir = join(dir, 'pacotes');
  const statePath = writeState(dir, [makeOffer({ itemId: '1001', title: 'Oferta CLI', score: 80, imageUrl: '' })]);
  const antes = readFileSync(statePath, 'utf-8');
  const { code, stdout } = await runPageCli(dir, { STATE_PATH: statePath, PACKS_OUT_DIR: outDir });
  assert.equal(code, 0);
  assert.match(stdout, /página gerada: 1 oferta/);
  assert.ok(existsSync(join(outDir, 'index.html')));
  assert.ok(readFileSync(join(outDir, 'index.html'), 'utf-8').includes('Oferta CLI'));
  assert.equal(readFileSync(statePath, 'utf-8'), antes, 'o CLI é somente leitura do estado');
  assert.deepEqual(readdirSync(join(outDir, 'img')), [], 'sem mock de rede a imagem não baixa, mas a página sai');
});

test('postedOffersForPacks: só postadas com snapshot, mais nova primeiro', () => {
  const state = {
    ...emptyState(),
    posted: {
      '2001': { postedAt: '2026-12-11T11:00:00.000Z', price: 10, title: 'Antiga sem snapshot' },
      '2002': {
        postedAt: '2026-12-11T11:10:00.000Z', price: 20, title: 'Postada antes',
        imageUrl: 'https://cdn/2', affiliateUrl: 'https://s.shopee.com.br/bbb',
        originalPrice: 40, discountPct: 50, rating: 4.8, sold: 100,
      },
      '2003': {
        postedAt: '2026-12-11T11:11:00.000Z', price: 30, title: 'Postada agora',
        imageUrl: 'https://cdn/3', affiliateUrl: 'https://s.shopee.com.br/ccc',
        originalPrice: 60, discountPct: 50, rating: 4.9, sold: 200,
      },
    },
  };
  const offers = postedOffersForPacks(state);
  assert.deepEqual(offers.map((o) => o.itemId), ['2003', '2002']);
  assert.equal(offers[0].affiliateUrl, 'https://s.shopee.com.br/ccc');
  assert.equal(offers[0].price, 30);
});

test('generatePacksPage prefere as postadas no Telegram à fila', async () => {
  const dir = makeTempDir();
  const outDir = join(dir, 'pacotes');
  const state = {
    ...emptyState(),
    queue: [makeOffer({ itemId: '1001', title: 'Na fila parada', score: 99, imageUrl: 'https://cdn/q' })],
    posted: {
      '2003': {
        postedAt: '2026-12-11T11:11:00.000Z', price: 30, title: 'Acabou de sair no Telegram',
        imageUrl: 'https://cdn/3', affiliateUrl: 'https://s.shopee.com.br/ccc',
        originalPrice: 60, discountPct: 50, rating: 4.9, sold: 200,
      },
    },
  };
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf-8');
  const fetchFn = mockFetch(new Map([
    ['https://cdn/3', { status: 200, contentType: 'image/jpeg', bytes: new Uint8Array([3]) }],
  ]));
  const r = await generatePacksPage({ statePath, outDir, fetchFn });
  assert.equal(r.offers, 1);
  const html = readFileSync(join(outDir, 'index.html'), 'utf-8');
  assert.ok(html.includes('Acabou de sair no Telegram'));
  assert.ok(!html.includes('Na fila parada'), 'a fila não aparece quando há postadas');
  assert.ok(html.includes('acabaram de sair no Telegram'), 'subtítulo explica a origem');
});

test('página tem anti-cache: recarrega sozinha se a cópia estiver velha', () => {
  const html = renderPacksPage([], new Map(), { generatedAt: '2026-12-11T11:40:00.000Z' });
  assert.ok(html.includes('__packsGeneratedAt = "2026-12-11T11:40:00.000Z"'));
  assert.ok(html.includes("location.replace(location.pathname + '?r=' + Date.now())"));
});
