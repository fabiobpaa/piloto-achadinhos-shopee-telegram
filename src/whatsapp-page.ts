/**
 * Página de pacotes do WhatsApp — Fase 1 (manual), evolução "hands-off".
 *
 * Contexto: não existe API oficial de postagem em canal do WhatsApp
 * (verificado em dez/2026 — pesquisa em
 * ~/workspace/ofertas/whatsapp/pesquisa-whatsapp-2026-12-10.md), então o
 * piloto NUNCA posta sozinho no canal. O que esta página faz é deixar o
 * encaminhamento num só toque: cada oferta da fila vira um cartão com a
 * imagem, o texto do pacote e um botão "Compartilhar no WhatsApp".
 *
 * Como funciona no celular do Fábio:
 * 1. Ele abre a página (GitHub Pages, HTTPS) e toca em "Compartilhar no
 *    WhatsApp" no cartão da oferta.
 * 2. A Web Share API manda a imagem + o texto juntos para o WhatsApp
 *    (a imagem é buscada da MESMA origem — por isso o gerador baixa as
 *    imagens da fila para zappa/pacotes/img/ — pois o fetch cross-origin
 *    do CDN da Shopee pode não ter CORS).
 * 3. No WhatsApp ele manda para a conversa consigo mesmo ("Mensagens
 *    para mim") e, de lá, encaminha para o canal "Zappa — Ofertas
 *    Shopee" (segurar a mensagem → Encaminhar → escolher o canal).
 *    O compartilhamento direto do sistema para o canal NÃO é possível:
 *    canais não aparecem como destino no seletor de compartilhamento
 *    do Android — a Central de Ajuda do WhatsApp documenta o
 *    encaminhamento de mensagens para o próprio canal como o caminho
 *    do admin (verificado por busca em dez/2026).
 * 4. Se o compartilhamento com imagem falhar (navegador sem suporte,
 *    imagem indisponível), a página cai para compartilhar só o texto e,
 *    em último caso, copia o texto completo (Clipboard API + fallback
 *    com textarea) para colar à mão.
 *
 * O texto de cada pacote é o MESMO de src/whatsapp-pack.ts (reutilizado,
 * não duplicado): gancho, preço, desconto, avaliação, selo
 * "✓ PREÇO CONFERIDO" e link de afiliado com UTM
 * (utm_source=whatsapp&utm_medium=channel). A única diferença é o texto
 * do compartilhamento, que tira o bloco final "🖼️ Imagem: <url>" — a
 * imagem já vai anexada, então a URL no texto seria ruído. O texto de
 * "Copiar" mantém o pacote completo.
 *
 * Geração: `npm run whatsapp-page` (ou o workflow, a cada ciclo) lê a
 * fila atual de data/state.json, baixa a imagem de cada oferta para
 * zappa/pacotes/img/, apaga imagens de ofertas que saíram da fila e
 * escreve zappa/pacotes/index.html. Nada aqui toca no garimpo Shopee,
 * score, dedup, fila, revalidação, janela, teto do Telegram nem no
 * envio ao Telegram. Nenhum segredo novo, nenhum custo, nenhuma chamada
 * a qualquer API do WhatsApp.
 *
 * Uso:
 *   npm run whatsapp-page        # gera zappa/pacotes/ a partir da fila
 * Variáveis: STATE_PATH (padrão data/state.json), PACKS_OUT_DIR
 * (padrão zappa/pacotes). O CLI nunca escreve em data/state.json.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_STATE_PATH, loadState } from './state.js';
import { escapeHtml, formatBRL, truncate } from './templates.js';
import { formatWhatsAppPack } from './whatsapp-pack.js';
import type { Offer } from './types.js';

/** Canal do WhatsApp da Zappa (criado pelo Fábio em 10/12/2026). */
export const PACKS_CHANNEL_URL = 'https://whatsapp.com/channel/0029VbECgQrFsn0by81D5s0c';
/** URL pública da página de pacotes (GitHub Pages, pasta zappa/). */
export const PACKS_PAGE_URL =
  'https://fabiobpaa.github.io/piloto-achadinhos-shopee-telegram/zappa/pacotes/';
/** Diretório de saída padrão (relativo à raiz do repo). */
export const DEFAULT_PACKS_OUT_DIR = 'zappa/pacotes';
/** Subpasta das imagens, dentro do diretório de saída. */
export const PACKS_IMAGE_DIR = 'img';
/** Extensões que a limpeza pode apagar (nunca apaga outra coisa). */
export const PACK_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

/** Nome de arquivo seguro para a imagem de uma oferta. */
export function sanitizeImageBase(itemId: string, index: number): string {
  const clean = itemId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  return clean === '' ? `oferta-${index + 1}` : clean;
}

/** Extensão do arquivo pela content-type da resposta (padrão .jpg). */
export function extensionForContentType(contentType: string | null | undefined): string {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('image/png')) return '.png';
  if (ct.includes('image/webp')) return '.webp';
  if (ct.includes('image/gif')) return '.gif';
  return '.jpg'; // image/jpeg e qualquer tipo desconhecido
}

/** fetch mínimo que o download de imagens precisa (o fetch global satisfaz). */
export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/**
 * Baixa a imagem de cada oferta para `imgDir` (mesma origem da página,
 * para a Web Share API conseguir anexar o arquivo). Devolve
 * itemId -> nome do arquivo. Falha numa imagem NUNCA derruba a geração:
 * a oferta fica sem imagem local (o cartão usa a URL remota só para
 * exibir, e o compartilhamento cai para texto).
 */
export async function downloadPackImages(
  offers: Offer[],
  imgDir: string,
  fetchFn: FetchLike = fetch,
  log: (msg: string) => void = () => {},
): Promise<Map<string, string>> {
  mkdirSync(imgDir, { recursive: true });
  const files = new Map<string, string>();
  for (let i = 0; i < offers.length; i++) {
    const offer = offers[i];
    if (!/^https?:\/\//i.test(offer.imageUrl)) continue;
    const base = sanitizeImageBase(offer.itemId, i);
    try {
      const res = await fetchFn(offer.imageUrl, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) {
        log(`[packs] imagem ${offer.itemId}: HTTP ${res.status} — cartão sai sem imagem local.`);
        continue;
      }
      const fileName = `${base}${extensionForContentType(res.headers.get('content-type'))}`;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength === 0) {
        log(`[packs] imagem ${offer.itemId}: resposta vazia — cartão sai sem imagem local.`);
        continue;
      }
      writeFileSync(join(imgDir, fileName), bytes);
      files.set(offer.itemId, fileName);
    } catch (err) {
      log(
        `[packs] imagem ${offer.itemId}: falhou (${err instanceof Error ? err.message : String(err)}) — cartão sai sem imagem local.`,
      );
    }
  }
  return files;
}

/**
 * Apaga da pasta de imagens só os arquivos de imagem que não estão em
 * `keep` (ofertas que saíram da fila). Nunca apaga index.html nem
 * qualquer arquivo que não seja imagem. Devolve quantos apagou.
 */
export function prunePackImages(imgDir: string, keep: Set<string>): number {
  if (!existsSync(imgDir)) return 0;
  let removed = 0;
  for (const name of readdirSync(imgDir)) {
    const dot = name.lastIndexOf('.');
    const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
    if (!PACK_IMAGE_EXTENSIONS.has(ext)) continue;
    if (keep.has(name)) continue;
    rmSync(join(imgDir, name), { force: true });
    removed++;
  }
  return removed;
}

/**
 * Texto do compartilhamento: o texto completo do pacote sem o bloco
 * final "🖼️ Imagem: <url>" — a imagem já vai anexada no share, então a
 * URL no texto seria ruído. Sem bloco de imagem, devolve o texto intacto.
 */
export function stripImageBlock(text: string): string {
  const marker = '\n🖼️ Imagem:\n';
  const idx = text.lastIndexOf(marker);
  if (idx < 0) return text;
  return text.slice(0, idx).trimEnd();
}

/** Dados de um cartão: imagem (local ou remota), texto de share e de cópia. */
export interface PackCardData {
  /** Caminho da imagem: `img/<arquivo>` local, URL remota ou '' (sem imagem). */
  img: string;
  /** Texto do compartilhamento (pacote sem o bloco da imagem). */
  shareText: string;
  /** Texto completo do pacote (para "Copiar texto"). */
  copyText: string;
}

/** Monta os dados de um cartão a partir da oferta e do mapa de imagens locais. */
export function packCardData(offer: Offer, imageFiles: Map<string, string>): PackCardData {
  const pack = formatWhatsAppPack(offer);
  const local = imageFiles.get(offer.itemId);
  return {
    img: local !== undefined ? `${PACKS_IMAGE_DIR}/${local}` : pack.imageUrl,
    shareText: stripImageBlock(pack.text),
    copyText: pack.text,
  };
}

function formatGeneratedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/**
 * Renderiza a página de pacotes (HTML puro). Função pura: não lê disco
 * nem rede — recebe as ofertas já ordenadas e o mapa de imagens locais.
 * O JSON dos pacotes vai embutido para o JavaScript da página (sem
 * `</` literal, para não fechar o <script> antes da hora).
 */
export function renderPacksPage(
  offers: Offer[],
  imageFiles: Map<string, string>,
  opts: { channelUrl?: string; generatedAt?: string } = {},
): string {
  const sorted = [...offers].sort((a, b) => b.score - a.score || b.discountPct - a.discountPct);
  const channelUrl = opts.channelUrl ?? PACKS_CHANNEL_URL;
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const cards = sorted.map((offer, i) => packCardData(offer, imageFiles));
  const dataJson = JSON.stringify(cards).replace(/</g, '\\u003c');

  const cardsHtml =
    sorted.length === 0
      ? '<p class="empty">Fila vazia no momento — nenhuma oferta aguardando. Volte daqui a pouco: o piloto enche a fila sozinho a cada ciclo.</p>'
      : sorted
          .map((offer, i) => {
            const card = cards[i];
            const title = escapeHtml(truncate(offer.title.replace(/\s+/g, ' ').trim(), 120));
            const discount =
              offer.discountPct > 0 ? `<span class="off">−${offer.discountPct}%</span>` : '';
            const imgHtml =
              card.img !== ''
                ? `<img class="photo" src="${escapeHtml(card.img)}" alt="${title}" loading="lazy">`
                : '<div class="photo missing">Sem imagem</div>';
            return `<article class="card">
${imgHtml}
<div class="card-body">
<h2>${title}</h2>
<p class="price">${formatBRL(offer.price)} ${discount}</p>
<pre>${escapeHtml(card.copyText)}</pre>
<button type="button" class="share" data-share="${i}">📲 Compartilhar no WhatsApp</button>
<button type="button" class="copy" data-copy="${i}">📋 Copiar texto</button>
<p class="status" data-status="${i}"></p>
</div>
</article>`;
          })
          .join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Zappa — Pacotes prontos para o WhatsApp</title>
<meta name="description" content="Ofertas da Shopee com preço conferido, prontas para encaminhar ao canal Zappa no WhatsApp em um toque: imagem + texto juntos.">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #FDDA02; color: #111; }
  .wrap { max-width: 560px; margin: 0 auto; padding: 24px 16px 40px; }
  .logo { width: 96px; height: auto; display: block; margin: 0 auto 8px; }
  .brand { font-size: 14px; font-weight: 800; letter-spacing: .18em; text-transform: uppercase; text-align: center; }
  h1 { font-size: 30px; line-height: 1.1; font-weight: 900; margin: 18px 0 10px; text-align: center; }
  .sub { font-size: 16px; line-height: 1.45; font-weight: 600; text-align: center; margin-bottom: 20px; }
  .howto { background: #111; color: #fff; border-radius: 16px; padding: 18px 18px 8px; margin-bottom: 20px; }
  .howto h2 { color: #FDDA02; font-size: 16px; margin-bottom: 8px; }
  .howto ol { list-style: none; }
  .howto li { font-size: 15px; line-height: 1.5; padding: 8px 0; border-top: 1px solid #333; }
  .howto li:first-child { border-top: none; }
  .howto li b { color: #FDDA02; }
  .card { background: #fff; border-radius: 16px; overflow: hidden; margin-bottom: 20px; box-shadow: 0 2px 10px rgba(0,0,0,.18); }
  .photo { width: 100%; height: auto; display: block; background: #f3f4f6; }
  .photo.missing { padding: 40px 0; text-align: center; color: #666; font-weight: 700; }
  .card-body { padding: 16px; }
  .card-body h2 { font-size: 17px; line-height: 1.35; margin-bottom: 6px; }
  .price { font-size: 20px; font-weight: 900; margin-bottom: 12px; }
  .off { background: #111; color: #FDDA02; font-size: 13px; padding: 2px 8px; border-radius: 6px; vertical-align: middle; }
  pre { white-space: pre-wrap; word-break: break-word; background: #f3f4f6; padding: 12px; border-radius: 10px; font-size: 13.5px; line-height: 1.5; font-family: inherit; margin-bottom: 12px; }
  button { display: block; width: 100%; border: none; border-radius: 999px; font-size: 17px; font-weight: 900; padding: 14px 16px; margin-bottom: 8px; cursor: pointer; }
  button.share { background: #25D366; color: #fff; }
  button.copy { background: #111; color: #FDDA02; }
  .status { font-size: 13.5px; line-height: 1.45; color: #333; min-height: 1.2em; }
  .empty { background: #fff; border-radius: 16px; padding: 24px 18px; font-size: 16px; line-height: 1.5; text-align: center; }
  footer { font-size: 12.5px; line-height: 1.6; color: #333; text-align: center; border-top: 1px solid rgba(0,0,0,.2); padding-top: 16px; }
  footer a { color: #111; }
</style>
</head>
<body>
<div class="wrap">
  <img class="logo" src="../logo-zappa.webp?v=2" alt="Zappa — etiqueta preta com raio amarelo">
  <div class="brand">Zappa — Ofertas Shopee</div>
  <h1>Pacotes prontos para o WhatsApp</h1>
  <p class="sub">Um toque por oferta: a imagem e o texto vão juntos para o WhatsApp. Não vai direto para o canal — o WhatsApp não mostra o canal na tela de compartilhamento, então o caminho é mandar para você mesmo e encaminhar (2 minutos).</p>

  <div class="howto">
    <h2>Como postar no canal</h2>
    <ol>
      <li><b>1.</b> Toque em <b>Compartilhar no WhatsApp</b> no cartão da oferta.</li>
      <li><b>2.</b> O WhatsApp abre uma lista de conversas — o canal <b>não aparece</b> nessa lista. Toque na conversa com você mesmo, <b>“Mensagens para mim”</b>, e envie.</li>
      <li><b>3.</b> No WhatsApp, segure a mensagem que chegou, toque em <b>Encaminhar</b> e escolha o canal <b>Zappa — Ofertas Shopee</b>.</li>
      <li><b>4.</b> Pronto — a oferta entra no canal como uma única mensagem, com foto e texto.</li>
    </ol>
  </div>

${cardsHtml}

  <footer>Atualizado em ${formatGeneratedAt(generatedAt)} (horário de Brasília) · Canal no WhatsApp: <a href="${escapeHtml(channelUrl)}">Zappa — Ofertas Shopee</a><br>
  O piloto nunca posta sozinho no WhatsApp — não existe API oficial para isso. Esta página só deixa o encaminhamento pronto.<br>
  Ofertas e preços são da Shopee e podem mudar sem aviso.</footer>
</div>
<script type="application/json" id="packs-data">${dataJson}</script>
<script>
(function () {
  var packs = JSON.parse(document.getElementById('packs-data').textContent || '[]');
  function statusEl(i) { return document.querySelector('[data-status="' + i + '"]'); }
  function setStatus(i, msg) { var el = statusEl(i); if (el) el.textContent = msg; }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'absolute';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  async function copyPack(i, silent) {
    var text = packs[i].copyText;
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      if (!fallbackCopy(text)) {
        if (!silent) setStatus(i, 'Não consegui copiar — copie o texto do cartão manualmente.');
        return false;
      }
    }
    if (!silent) setStatus(i, 'Texto copiado — cole no WhatsApp e anexe a imagem do cartão.');
    return true;
  }
  async function sharePack(i) {
    var p = packs[i];
    if (!navigator.share) { await copyPack(i, false); return; }
    try {
      if (p.img) {
        var res = await fetch(p.img);
        if (!res.ok) throw new Error('imagem indisponível');
        var blob = await res.blob();
        var file = new File([blob], 'oferta-zappa.jpg', { type: blob.type || 'image/jpeg' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text: p.shareText });
          setStatus(i, 'Compartilhado — escolha o WhatsApp, mande para você mesmo e encaminhe para o canal.');
          return;
        }
      }
      await navigator.share({ text: p.shareText });
      setStatus(i, 'Compartilhado (só texto) — escolha o WhatsApp e encaminhe para o canal.');
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      var copied = await copyPack(i, true);
      setStatus(i, copied ? 'Não deu para compartilhar a imagem — texto copiado. Cole no WhatsApp e anexe a imagem do cartão.' : 'Não deu para compartilhar — copie o texto do cartão manualmente.');
    }
  }
  document.querySelectorAll('[data-share]').forEach(function (btn) {
    btn.addEventListener('click', function () { sharePack(Number(btn.getAttribute('data-share'))); });
  });
  document.querySelectorAll('[data-copy]').forEach(function (btn) {
    btn.addEventListener('click', function () { copyPack(Number(btn.getAttribute('data-copy')), false); });
  });
})();
</script>
</body>
</html>`;
}

export interface GeneratePacksOptions {
  /** Caminho do state.json (padrão: data/state.json). */
  statePath?: string;
  /** Diretório de saída (padrão: zappa/pacotes). */
  outDir?: string;
  /** fetch injetável (testes: mock, nunca rede). */
  fetchFn?: FetchLike;
  /** Logger injetável (testes). Padrão: silencioso. */
  log?: (msg: string) => void;
  /** "Agora" injetável (testes). Padrão: new Date(). */
  now?: Date;
}

export interface GeneratePacksResult {
  offers: number;
  images: number;
  pruned: number;
  outDir: string;
  pagePath: string;
}

/**
 * Gera a página de pacotes a partir da fila atual: baixa as imagens,
 * limpa as obsoletas e escreve index.html. Falha numa imagem nunca
 * derruba a geração; só a leitura do estado ou a escrita da página
 * lançam erro (o workflow roda isto como best-effort).
 */
export async function generatePacksPage(opts: GeneratePacksOptions = {}): Promise<GeneratePacksResult> {
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;
  const outDir = resolve(opts.outDir ?? DEFAULT_PACKS_OUT_DIR);
  const imgDir = join(outDir, PACKS_IMAGE_DIR);
  const log = opts.log ?? (() => {});
  const state = loadState(statePath);
  const sorted = [...state.queue].sort((a, b) => b.score - a.score || b.discountPct - a.discountPct);
  const imageFiles = await downloadPackImages(sorted, imgDir, opts.fetchFn ?? fetch, log);
  const pruned = prunePackImages(imgDir, new Set(imageFiles.values()));
  const generatedAt = (opts.now ?? new Date()).toISOString();
  const html = renderPacksPage(sorted, imageFiles, { generatedAt });
  mkdirSync(outDir, { recursive: true });
  const pagePath = join(outDir, 'index.html');
  writeFileSync(pagePath, html, 'utf-8');
  return { offers: sorted.length, images: imageFiles.size, pruned, outDir, pagePath };
}

/**
 * CLI: gera a página de pacotes a partir da fila atual. Somente leitura
 * do estado (nunca escreve em data/state.json). Saída 0 mesmo com fila
 * vazia ou imagens que falharam — a página sai mesmo assim; só falha
 * de verdade (estado ilegível, disco) devolve 1.
 */
export async function main(): Promise<number> {
  try {
    const result = await generatePacksPage({
      statePath: process.env.STATE_PATH,
      outDir: process.env.PACKS_OUT_DIR,
      log: (m) => console.log(m),
    });
    console.log(
      `[packs] página gerada: ${result.offers} oferta(s), ${result.images} imagem(ns), ${result.pruned} imagem(ns) antiga(s) removida(s) → ${result.pagePath}`,
    );
    return 0;
  } catch (err) {
    console.error(`[packs] ERRO: ${err instanceof Error ? err.message : err}`);
    return 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  main().then((code) => process.exit(code));
}
