/**
 * Templates PT-BR das mensagens do canal Zappa (Telegram, parse_mode HTML).
 *
 * Marca: Zappa — canal @zappaoficial, bot @zappaoficial_bot, slogan
 * "Achou. Conferiu. Zappa." Tom: curto, direto, elétrico, sem gritaria.
 * Paleta: amarelo elétrico #FFD400 + preto #111111.
 *
 * Regras:
 * - Nada de texto enganoso: só aparece desconto, avaliação e vendas quando
 *   o dado real existe (desconto > 0, avaliação > 0, vendas > 0).
 * - Preço antigo só aparece riscado quando é maior que o preço atual.
 * - Todo texto vindo da Shopee (título) passa por escape HTML.
 * - A legenda respeita o limite de 1024 caracteres do Telegram
 *   (sendPhoto); o título é encurtado primeiro, nunca o preço/link.
 * - Todo post carrega o selo "✓ PREÇO CONFERIDO".
 */
import type { Offer } from './types.js';

/** Limite de caracteres da legenda no Telegram (sendPhoto). */
export const TELEGRAM_CAPTION_LIMIT = 1024;

/** Margem de segurança abaixo do limite (cabeçalho + rodapé). */
const CAPTION_SAFE_LIMIT = 1000;

/** Nome da marca do canal. */
export const BRAND_NAME = 'Zappa';
/** Canal no Telegram. */
export const BRAND_CHANNEL = '@zappaoficial';
/** Bot no Telegram. */
export const BRAND_BOT = '@zappaoficial_bot';
/** Slogan da marca (três batidas). */
export const BRAND_SLOGAN = 'Achou. Conferiu. Zappa.';
/** Selo de verificação presente em todo post. */
export const BRAND_VERIFIED_SEAL = '✓ PREÇO CONFERIDO';

export interface OfferMessageOptions {
  /** Gancho da primeira linha. Padrão: `⚡ {desconto}% OFF — Zappa achou`. */
  hook?: string;
  /** Máximo de caracteres da legenda. Padrão: 1000. */
  maxLength?: number;
}

export interface OfferMessage {
  /** Legenda pronta (HTML do Telegram). */
  caption: string;
  /** Teclado inline com o botão de CTA, quando há link válido. */
  keyboard?: { inline_keyboard: Array<Array<{ text: string; url: string }>> };
}

/** Escapa texto para o parse_mode HTML do Telegram. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Formata BRL no padrão pt-BR (R$ 19,90). */
export function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

/** Formata contagens de forma compacta pt-BR (1.234 -> "1,2 mil"). */
export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat('pt-BR', { notation: 'compact' }).format(value);
}

/** Encurta um texto para no máximo `max` caracteres, com reticências. */
export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  if (max <= 1) return '…';
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Desconto real em % a partir dos preços (quando discountPct não veio). */
export function discountFromPrices(originalPrice: number, price: number): number {
  if (originalPrice <= 0 || price >= originalPrice) return 0;
  return Math.round((1 - price / originalPrice) * 100);
}

/** Link a usar no post: curto da Shopee quando houver, senão o de afiliado. */
export function offerLink(offer: Offer): string {
  return offer.shortUrl && offer.shortUrl.trim() !== ''
    ? offer.shortUrl
    : offer.affiliateUrl;
}

/**
 * Hashtags do post (SEO/busca dentro do Telegram): no Telegram, posts de
 * canal com hashtag são encontráveis pela busca e a hashtag é clicável.
 * Fixas do canal + 1 derivada da keyword (só letras/números, sem acento).
 * Nenhuma hashtag inventa produto, preço ou desconto — só o canal e o tema.
 */
export function offerHashtags(offer: Offer): string {
  const tags = ['#ofertas', '#shopee', '#achadinhos', '#desconto'];
  const kw = (offer.keyword ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (kw !== '' && !tags.includes(`#${kw}`)) tags.push(`#${kw}`);
  return tags.join(' ');
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/**
 * Monta a mensagem de uma oferta para o canal.
 *
 * Estrutura: gancho curto -> título -> preço -> desconto (taxa oficial
 * da Shopee) -> avaliação e vendas -> CTA (botão) -> rodapé de verificação.
 */
export function formatOfferMessage(
  offer: Offer,
  opts: OfferMessageOptions = {},
): OfferMessage {
  const maxLength = opts.maxLength ?? CAPTION_SAFE_LIMIT;
  const discount =
    offer.discountPct > 0
      ? offer.discountPct
      : discountFromPrices(offer.originalPrice, offer.price);
  const hook = opts.hook ?? (discount > 0 ? `⚡ ${discount}% OFF — Zappa achou` : '⚡ Zappa achou na Shopee');
  const link = offerLink(offer);

  // O título é a única parte flexível: encolhe até a legenda caber.
  // (for com fim garantido: o while antigo com Math.max(40, …) podia
  // repetir para sempre com o mesmo titleBudget se nada coubesse.)
  let caption = '';
  for (const titleBudget of [180, 150, 120, 90, 60, 40]) {
    const lines: string[] = [];
    lines.push(`<b>${escapeHtml(hook)}</b>`);
    lines.push('');
    lines.push(escapeHtml(truncate(offer.title, titleBudget)));
    lines.push('');
  // PREÇO HONESTO (correção 2026-12-11): a API devolve priceMin/priceMax
  // (faixa de preço das variantes) e priceDiscountRate (% da Shopee).
  // Mostrar priceMax como "de" criava desconto falso visível
  // ("R$ 31,99 por R$ 29,99 · 57% OFF"). Sem preço de lista real da API,
  // o post mostra só o preço e o % oficial da Shopee — nada inventado.
    lines.push(`<b>${formatBRL(offer.price)}</b>`);
    if (discount > 0) {
      lines.push(`💸 Desconto de ${discount}%`);
    }
    // Prova social só quando é forte (decisão de Fábio, 2026-12-11):
    // nota >= 4,9 E pelo menos mil vendidos. Abaixo disso a linha some —
    // "⭐ 4,7 · 230 vendidos" enfraquece a oferta em vez de ajudar.
    if (offer.rating >= 4.9 && offer.sold >= 1000) {
      lines.push(`⭐ ${offer.rating.toFixed(1).replace('.', ',')} · ${formatCompactNumber(offer.sold)} vendidos`);
    }
    lines.push('');
    lines.push(`${BRAND_VERIFIED_SEAL} · Preço verificado antes do envio · pode mudar na loja`);
    lines.push('');
    lines.push(offerHashtags(offer));
    caption = lines.join('\n');
    if (caption.length <= maxLength) break;
  }
  // Último recurso: corta a legenda no limite (nunca estoura o do Telegram).
  if (caption.length > TELEGRAM_CAPTION_LIMIT) {
    caption = caption.slice(0, TELEGRAM_CAPTION_LIMIT - 1).trimEnd() + '…';
  }

  const message: OfferMessage = { caption };
  if (isHttpUrl(link)) {
    message.keyboard = {
      inline_keyboard: [[{ text: '🛒 Ver oferta na Shopee', url: link }]],
    };
  }
  return message;
}

/**
 * Variante para repost por queda de preço (ver scheduler.isRepostEligible).
 * O preço anterior é dado real do histórico — nunca inventado.
 */
export function formatPriceDropMessage(offer: Offer, oldPrice: number): OfferMessage {
  const dropPct = discountFromPrices(oldPrice, offer.price);
  const hook =
    dropPct > 0
      ? `⚡ BAIXOU DE PREÇO! −${dropPct}%`
      : '⚡ BAIXOU DE PREÇO!';
  const message = formatOfferMessage(offer, { hook });
  // Reforça o "de/por" com o preço anterior real, logo após o título.
  const oldPriceLine = `<s>${formatBRL(oldPrice)}</s> por <b>${formatBRL(offer.price)}</b>`;
  message.caption = message.caption.replace(
    /(<s>[^<]*<\/s> por <b>[^<]*<\/b>|<b>R\$[^<]*<\/b>)/,
    () => oldPriceLine,
  );
  return message;
}
