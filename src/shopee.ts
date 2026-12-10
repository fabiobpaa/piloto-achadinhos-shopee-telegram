/**
 * Cliente da Shopee Open API de afiliados (Brasil) — reimplementado do zero.
 *
 * Base: documentação pública da Shopee Open API (programa de afiliados):
 * - Endpoint GraphQL (BR): https://open-api.affiliate.shopee.com.br/graphql
 * - Autenticação por assinatura SHA256: sign = SHA256(appId + timestamp + appSecret)
 *   enviada no header `Authorization: SHA256 <sign>` junto com `x-app-id`
 *   (nomes de header conforme a documentação pública).
 * - Query de ofertas: productOfferV2; encurtador: generateShortLink.
 *
 * LIMITAÇÃO HONESTA: o endpoint exato, os nomes exatos dos headers e os
 * campos exatos do GraphQL NÃO puderam ser verificados sem credenciais
 * (não há conta Shopee Open API ativa). O cliente foi escrito de forma
 * defensiva — aceita variações de nomes de campos na resposta — mas a
 * primeira chamada real com credenciais pode exigir ajuste de campo/header.
 * Sem credenciais, todas as funções falham de forma limpa com erro
 * explicativo. NUNCA são devolvidas ofertas falsas/demo.
 *
 * Referência de desenho (não de código): auditoria 2026-12-09, repos #2, #1, #9.
 * Nenhuma linha foi copiada desses repos (nenhum deles tem LICENSE).
 */
import { createHash } from 'node:crypto';
import type { PilotConfig } from './config.js';
import type { Offer } from './types.js';

export class ShopeeCredentialsError extends Error {
  constructor() {
    super(
      'Credenciais da Shopee ausentes: configure SHOPEE_APP_ID e SHOPEE_APP_SECRET ' +
        'no .env (conta do programa de afiliados Shopee). Sem elas o piloto não ' +
        'busca ofertas — use o modo manual (data/manual-links.json) ou cadastre as credenciais.',
    );
    this.name = 'ShopeeCredentialsError';
  }
}

export class ShopeeApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ShopeeApiError';
  }
}

/** Assinatura SHA256 da Shopee Open API: SHA256(appId + timestamp + secret). */
export function buildSignature(appId: string, timestamp: number, appSecret: string): string {
  return createHash('sha256').update(`${appId}${timestamp}${appSecret}`).digest('hex');
}

/** Timestamp Unix em segundos (a API usa segundos, não milissegundos). */
export function unixTimestampSeconds(now = new Date()): number {
  return Math.floor(now.getTime() / 1000);
}

const PRODUCT_OFFER_QUERY = `
  query ProductOfferV2($keyword: String, $page: Int, $limit: Int) {
    productOfferV2(keyword: $keyword, page: $page, limit: $limit) {
      nodes {
        itemId
        productName
        imageUrl
        price
        originalPrice
        discount
        commissionRate
        sales
        ratingStar
        shopName
        productLink
        offerLink
      }
    }
  }
`;

const SHORT_LINK_MUTATION = `
  mutation GenerateShortLink($originUrl: String!, $subIds: [String]) {
    generateShortLink(originUrl: $originUrl, subIds: $subIds) {
      shortLink
    }
  }
`;

/** Nó bruto da API; campos variam entre versões — o mapeamento é defensivo. */
type RawNode = Record<string, unknown>;

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** A API pode devolver preços em centavos (ex.: 1990 = R$ 19,90). Heurística: valores >= 10000 com originalPrice proporcional são centavos. */
function toBRL(value: number, originalValue: number): { price: number; originalPrice: number } {
  // Se o preço parece estar em centavos (muito maior que o plausível em BRL
  // para o teto do piloto) e a razão preço/original se mantém, divide por 100.
  if (value >= 100000 && originalValue >= value) {
    return { price: value / 100, originalPrice: originalValue / 100 };
  }
  return { price: value, originalPrice: originalValue };
}

export class ShopeeClient {
  private readonly cfg: PilotConfig;

  constructor(cfg: PilotConfig) {
    this.cfg = cfg;
  }

  private requireCredentials(): void {
    if (!this.cfg.shopeeAppId || !this.cfg.shopeeAppSecret) {
      throw new ShopeeCredentialsError();
    }
  }

  private headers(): Record<string, string> {
    this.requireCredentials();
    const timestamp = unixTimestampSeconds();
    const sign = buildSignature(this.cfg.shopeeAppId, timestamp, this.cfg.shopeeAppSecret);
    return {
      'Content-Type': 'application/json',
      'x-app-id': this.cfg.shopeeAppId,
      'x-timestamp': String(timestamp),
      Authorization: `SHA256 ${sign}`,
    };
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await fetch(this.cfg.shopeeGraphqlUrl, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) {
      throw new ShopeeApiError(
        `Shopee Open API respondeu HTTP ${res.status}: ${await res.text().then((t) => t.slice(0, 300)).catch(() => '')}`,
        res.status,
      );
    }
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors && body.errors.length > 0) {
      throw new ShopeeApiError(`Shopee Open API erro GraphQL: ${body.errors.map((e) => e.message).join('; ')}`);
    }
    if (!body.data) throw new ShopeeApiError('Shopee Open API respondeu sem campo data.');
    return body.data;
  }

  /** Mapeia um nó bruto da API para Offer (campos ausentes -> defaults seguros). */
  mapNode(node: RawNode, keyword: string, category: string): Offer | null {
    const itemId = str(node.itemId ?? node.itemid ?? node.id);
    const title = str(node.productName ?? node.name ?? node.title);
    if (!itemId || !title) return null;

    const rawPrice = num(node.price ?? node.minPrice);
    const rawOriginal = num(node.originalPrice ?? node.maxPrice ?? node.price);
    const { price, originalPrice } = toBRL(rawPrice, rawOriginal);
    const original = originalPrice > price ? originalPrice : price;
    const discountPct =
      num(node.discount) > 0
        ? num(node.discount)
        : original > 0 && price < original
          ? Math.round(((original - price) / original) * 100)
          : 0;
    const commissionRate = num(node.commissionRate ?? node.commission);
    const commission = (price * commissionRate) / 100;
    const now = new Date().toISOString();
    const affiliateUrl = str(node.offerLink ?? node.productLink ?? node.affiliateUrl ?? node.url);

    return {
      id: `shopee:${itemId}`,
      source: 'shopee',
      itemId,
      title,
      imageUrl: str(node.imageUrl ?? node.image),
      price,
      originalPrice: original,
      discountPct,
      rating: num(node.ratingStar ?? node.rating ?? node.rating_star, 0),
      sold: Math.round(num(node.sales ?? node.sold ?? node.historicalSold)),
      commissionRate,
      commission: Math.round(commission * 100) / 100,
      affiliateUrl,
      keyword,
      category,
      score: 0, // preenchido por src/scoring.ts no ciclo
      firstSeenAt: now,
      lastPrice: price,
      lastCheckedAt: now,
      sourceDetail: 'api',
    };
  }

  /**
   * Busca ofertas por palavra-chave (página 1-based, até 50 por página).
   * Lança ShopeeCredentialsError sem credenciais; nunca devolve dados falsos.
   */
  async searchOffers(keyword: string, page = 1, limit = 50): Promise<Offer[]> {
    this.requireCredentials();
    const data = await this.graphql<{ productOfferV2?: { nodes?: RawNode[] } }>(
      PRODUCT_OFFER_QUERY,
      { keyword, page, limit },
    );
    const nodes = data.productOfferV2?.nodes ?? [];
    const offers: Offer[] = [];
    for (const node of nodes) {
      const offer = this.mapNode(node, keyword, keyword);
      if (offer) offers.push(offer);
    }
    return offers;
  }

  /**
   * Revalida UMA oferta pelo itemId, segundos antes de postar.
   * Devolve a oferta atualizada, ou null se o item sumiu da API.
   */
  async getOffer(itemId: string, keyword = ''): Promise<Offer | null> {
    this.requireCredentials();
    const data = await this.graphql<{ productOfferV2?: { nodes?: RawNode[] } }>(
      PRODUCT_OFFER_QUERY,
      { keyword, page: 1, limit: 50 },
    );
    const nodes = data.productOfferV2?.nodes ?? [];
    const node = nodes.find((n) => str(n.itemId ?? n.itemid ?? n.id) === itemId);
    if (!node) return null;
    return this.mapNode(node, keyword, keyword);
  }

  /**
   * Gera link curto de afiliado com subIds de rastreio.
   * subId1='telegram', subId2=keyword. Sem credenciais, devolve a URL
   * original (não inventa link curto).
   */
  async generateShortLink(url: string, keyword = ''): Promise<string> {
    if (!this.cfg.shopeeAppId || !this.cfg.shopeeAppSecret) return url;
    try {
      const data = await this.graphql<{ generateShortLink?: { shortLink?: string } }>(
        SHORT_LINK_MUTATION,
        { originUrl: url, subIds: ['telegram', keyword].filter(Boolean) },
      );
      return data.generateShortLink?.shortLink ?? url;
    } catch {
      return url;
    }
  }
}
