/**
 * Modo MANUAL — sem Open API.
 *
 * O Fábio (ou o operador) cola URLs de produto Shopee em
 * data/manual-links.json; este módulo lê a lista e normaliza cada URL
 * para uma Offer parcial, com sourceDetail 'manual'. Preço, desconto,
 * avaliação e vendas ficam zerados até a revalidação — o ciclo NUNCA
 * posta uma oferta manual sem antes validar os números (via API, quando
 * houver credenciais, ou descartando-a).
 *
 * data/manual-links.json é pessoal e está no .gitignore. O arquivo de
 * exemplo (data/manual-links.example.json) contém SÓ URLs de exemplo
 * claramente marcadas — nunca links reais de afiliado de terceiros.
 */
import { readFileSync } from 'node:fs';
import type { ManualOfferInput, Offer } from './types.js';

export interface ManualLinksFile {
  links?: (string | ManualOfferInput)[];
  /** URLs marcadas como exemplo dentro do arquivo (ignoradas). */
  example?: boolean;
}

/** Extrai o itemId de uma URL de produto Shopee (shopee.com.br/...-i.<shopId>.<itemId>). */
export function extractItemId(url: string): string | null {
  const m = url.match(/-i\.(\d+)\.(\d+)/);
  if (m) return m[2];
  const m2 = url.match(/[?&]itemId=(\d+)/);
  if (m2) return m2[1];
  return null;
}

/** É uma URL de produto Shopee válida? */
export function isShopeeProductUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname.endsWith('shopee.com.br') && extractItemId(url) !== null;
  } catch {
    return false;
  }
}

/** Lê data/manual-links.json. Arquivo ausente ou inválido -> lista vazia. */
export function loadManualLinks(manualLinksPath: string): ManualOfferInput[] {
  try {
    const raw = readFileSync(manualLinksPath, 'utf-8');
    const parsed = JSON.parse(raw) as ManualLinksFile | unknown[];
    const list: unknown[] = Array.isArray(parsed) ? parsed : (parsed.links ?? []);
    const out: ManualOfferInput[] = [];
    for (const entry of list) {
      if (typeof entry === 'string') {
        if (entry.trim()) out.push({ url: entry.trim() });
      } else if (entry && typeof entry === 'object' && typeof (entry as ManualOfferInput).url === 'string') {
        out.push(entry as ManualOfferInput);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Normaliza um link manual para Offer parcial.
 * Preço/desconto/rating/vendas = 0 (a revalidação preenche depois).
 * Devolve null se a URL não for um produto Shopee válido.
 */
export function normalizeManualLink(input: ManualOfferInput, now = new Date()): Offer | null {
  const url = input.url.trim();
  if (!isShopeeProductUrl(url)) return null;
  const itemId = extractItemId(url);
  if (!itemId) return null;
  const at = now.toISOString();
  return {
    id: `shopee:${itemId}`,
    source: 'shopee',
    itemId,
    title: input.title?.trim() || `Produto Shopee ${itemId}`,
    imageUrl: '',
    price: 0,
    originalPrice: 0,
    discountPct: 0,
    rating: 0,
    sold: 0,
    commissionRate: 0,
    commission: 0,
    affiliateUrl: url,
    keyword: input.keyword?.trim() || 'manual',
    category: input.category?.trim() || 'manual',
    score: 0,
    firstSeenAt: at,
    lastPrice: 0,
    lastCheckedAt: at,
    sourceDetail: 'manual',
  };
}

/** Carrega e normaliza todos os links manuais válidos. */
export function loadManualOffers(manualLinksPath: string, now = new Date()): Offer[] {
  const offers: Offer[] = [];
  for (const input of loadManualLinks(manualLinksPath)) {
    const offer = normalizeManualLink(input, now);
    if (offer) offers.push(offer);
  }
  return offers;
}
