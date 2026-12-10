/**
 * Cliente da Shopee Open API de afiliados (Brasil) — reimplementado do zero.
 *
 * Base: documentação pública da Shopee Affiliate Open API:
 * - Endpoint GraphQL (BR): https://open-api.affiliate.shopee.com.br/graphql
 * - Autenticação por assinatura SHA256. O header tem que ser EXATAMENTE:
 *     Authorization: SHA256 Credential={AppId}, Timestamp={Timestamp}, Signature={Signature}
 *   com Signature = SHA256(AppId + Timestamp + Payload + Secret), onde
 *   Payload é o body JSON completo da requisição como string, e o
 *   Timestamp é Unix em segundos. NÃO existem headers x-app-id/x-timestamp.
 * - Query de ofertas: productOfferV2 (listType: 0=Recomendados,
 *   1=Maior comissão, 2=Top performance; sortType: 1=Relevância,
 *   2=Vendidos, 3=Maior preço, 4=Menor preço, 5=Comissão).
 *   Campos: priceMin, priceMax, priceDiscountRate, sales, ratingStar,
 *   commissionRate, sellerCommissionRate, shopeeCommissionRate, commission,
 *   shopId, shopName, shopType, productLink, offerLink, imageUrl,
 *   periodStartTime, periodEndTime. commissionRate vem como string fração
 *   (ex.: "0.0850" = 8,5%); commission é o valor estimado em R$.
 * - Encurtador: generateShortLink(input: { originUrl, subIds }).
 *
 * Fonte: https://www.affiliateshopee.com.br/documentacao (espelho da
 * documentação pública da Shopee; a página se declara não oficial, baseada
 * na documentação pública — fonte oficial affiliate.shopee.com.br).
 * O código 10020 (Invalid Credential) é o erro de autenticação documentado.
 *
 * HISTÓRICO: em 2026-12-10 o piloto devolveu 10020 com credenciais válidas
 * (runs 48539937419 e 48541102110) porque o cliente assinava
 * SHA256(appId + timestamp + secret) — sem o Payload — e enviava
 * `Authorization: SHA256 <sign>` + x-app-id/x-timestamp. A correção acima
 * (auth exata + Payload na assinatura) foi aplicada em 2026-12-10.
 *
 * O mapeamento de nós continua defensivo: aceita os nomes antigos
 * (price/originalPrice/discount) e os documentados (priceMin/priceMax/
 * priceDiscountRate), para não quebrar se a API devolver variação.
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

/**
 * Assinatura SHA256 da Shopee Affiliate Open API:
 * SHA256(appId + timestamp + payload + appSecret), onde payload é o body
 * JSON completo da requisição como string, sem espaços extras.
 */
export function buildSignature(appId: string, timestamp: number, payload: string, appSecret: string): string {
  return createHash('sha256').update(`${appId}${timestamp}${payload}${appSecret}`).digest('hex');
}

/** Header Authorization exato exigido pela API (3 componentes, separados por vírgula). */
export function buildAuthHeader(appId: string, timestamp: number, signature: string): string {
  return `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`;
}

/** Timestamp Unix em segundos (a API usa segundos, não milissegundos). */
export function unixTimestampSeconds(now = new Date()): number {
  return Math.floor(now.getTime() / 1000);
}

const PRODUCT_OFFER_QUERY = `
  query ProductOfferV2($keyword: String, $listType: Int, $sortType: Int, $itemId: Int64, $page: Int, $limit: Int) {
    productOfferV2(keyword: $keyword, listType: $listType, sortType: $sortType, itemId: $itemId, page: $page, limit: $limit) {
      nodes {
        itemId
        productName
        productLink
        offerLink
        imageUrl
        priceMin
        priceMax
        priceDiscountRate
        sales
        ratingStar
        commissionRate
        sellerCommissionRate
        shopeeCommissionRate
        commission
        shopId
        shopName
        shopType
        periodStartTime
        periodEndTime
      }
    }
  }
`;

const SHORT_LINK_MUTATION = `
  mutation GenerateShortLink($originUrl: String!, $subIds: [String]) {
    generateShortLink(input: { originUrl: $originUrl, subIds: $subIds }) {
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

/**
 * Normaliza uma taxa que pode vir como fração (0.085 = 8,5%) ou como
 * percentual (8.5 = 8,5%). A API documenta commissionRate como string
 * fração ("0.0850"); clientes antigos usavam percentual.
 */
function toPercent(rate: number): number {
  if (rate > 0 && rate < 1) return rate * 100;
  return rate;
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

  /**
   * Headers da requisição. A assinatura é calculada SOBRE o body JSON exato
   * que será enviado — por isso recebe bodyJson. Só existe o header
   * Authorization no formato documentado (sem x-app-id/x-timestamp).
   */
  private headers(bodyJson: string): Record<string, string> {
    this.requireCredentials();
    const timestamp = unixTimestampSeconds();
    const sign = buildSignature(this.cfg.shopeeAppId, timestamp, bodyJson, this.cfg.shopeeAppSecret);
    return {
      'Content-Type': 'application/json',
      Authorization: buildAuthHeader(this.cfg.shopeeAppId, timestamp, sign),
    };
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    // O body é construído ANTES dos headers: a assinatura cobre esta string exata.
    const bodyJson = JSON.stringify({ query, variables });
    const res = await fetch(this.cfg.shopeeGraphqlUrl, {
      method: 'POST',
      headers: this.headers(bodyJson),
      body: bodyJson,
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

    // Preço documentado: priceMin (menor preço) / priceMax (maior preço).
    // Fallbacks para os nomes antigos (price/originalPrice/minPrice/maxPrice).
    const rawPrice = num(node.priceMin ?? node.price ?? node.minPrice);
    const rawOriginal = num(node.priceMax ?? node.originalPrice ?? node.maxPrice ?? node.price ?? node.minPrice);
    const { price, originalPrice } = toBRL(rawPrice, rawOriginal);
    const original = originalPrice > price ? originalPrice : price;
    const rate = toPercent(num(node.priceDiscountRate ?? node.discount));
    const discountPct =
      rate > 0
        ? Math.round(rate)
        : original > 0 && price < original
          ? Math.round(((original - price) / original) * 100)
          : 0;
    // commissionRate documentada como fração ("0.0850"); commission é o valor em R$.
    const commissionRate = toPercent(num(node.commissionRate));
    const commissionValue = num(node.commission);
    const commission =
      commissionValue > 0
        ? commissionValue
        : Math.round(((price * commissionRate) / 100) * 100) / 100;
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
      commission,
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
   * listType 0=Recomendados, sortType 1=Relevância (padrões neutros, iguais
   * ao comportamento anterior, que não ordenava). Lança
   * ShopeeCredentialsError sem credenciais; nunca devolve dados falsos.
   */
  async searchOffers(keyword: string, page = 1, limit = 50, listType = 0, sortType = 1): Promise<Offer[]> {
    this.requireCredentials();
    const data = await this.graphql<{ productOfferV2?: { nodes?: RawNode[] } }>(
      PRODUCT_OFFER_QUERY,
      { keyword, listType, sortType, page, limit },
    );
    const nodes = data.productOfferV2?.nodes ?? [];
    // TEMP-DEBUG: visibilidade da resposta bruta para diagnosticar 0 ofertas.
    console.log(`[piloto] Shopee bruto: keyword="${keyword}" nodes=${nodes.length} chaves=${nodes.length > 0 ? Object.keys(nodes[0]).join(',') : '(nenhum)'}`);
    if (nodes.length > 0) {
      console.log(`[piloto] Shopee bruto amostra: ${JSON.stringify(nodes[0]).slice(0, 600)}`);
    }
    const offers: Offer[] = [];
    for (const node of nodes) {
      const offer = this.mapNode(node, keyword, keyword);
      if (offer) offers.push(offer);
    }
    console.log(`[piloto] Shopee mapeadas: ${offers.length} de ${nodes.length} nós`);
    return offers;
  }

  /**
   * Revalida UMA oferta pelo itemId, segundos antes de postar.
   * Devolve a oferta atualizada, ou null se o item sumiu da API.
   */
  async getOffer(itemId: string, keyword = ''): Promise<Offer | null> {
    this.requireCredentials();
    const numericId = Number(itemId);
    const data = await this.graphql<{ productOfferV2?: { nodes?: RawNode[] } }>(
      PRODUCT_OFFER_QUERY,
      {
        keyword,
        listType: 0,
        sortType: 1,
        itemId: Number.isFinite(numericId) ? Math.trunc(numericId) : undefined,
        page: 1,
        limit: 50,
      },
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
