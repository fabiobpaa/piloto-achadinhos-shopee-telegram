/**
 * Tipos do motor do piloto Shopee → Telegram (Fase 1).
 * Contrato partilhado com o agente de Telegram/operações e com os testes.
 * Não alterar a forma destes tipos sem alinhar com os dois.
 */

/** Uma oferta de produto Shopee pronta para entrar na fila. */
export interface Offer {
  id: string;
  source: 'shopee';
  itemId: string;
  title: string;
  imageUrl: string;
  /** Preço atual em BRL. */
  price: number;
  /** Preço "de" (antes do desconto) em BRL. */
  originalPrice: number;
  /** Desconto em % (0–100). */
  discountPct: number;
  /** Avaliação 0–5. */
  rating: number;
  /** Unidades vendidas (histórico). */
  sold: number;
  /** Taxa de comissão em % (ex.: 10 = 10%). */
  commissionRate: number;
  /** Comissão estimada em BRL por venda. */
  commission: number;
  /** URL de afiliado (link longo, com a tag do Fábio). */
  affiliateUrl: string;
  /** Link curto gerado pela Shopee (opcional). */
  shortUrl?: string;
  /** Palavra-chave que originou a oferta. */
  keyword: string;
  category: string;
  /** Score 0–100 (ver src/scoring.ts). */
  score: number;
  firstSeenAt: string; // ISO
  lastPrice: number;
  lastCheckedAt: string; // ISO
  postedAt?: string; // ISO
  /** Origem detalhada: 'api' (Open API) ou 'manual' (link colado). */
  sourceDetail?: 'api' | 'manual';
}

/** Oferta parcial do modo manual: preço/desconto ainda não validados. */
export interface ManualOfferInput {
  url: string;
  keyword?: string;
  category?: string;
  title?: string;
}

/** Registro de um item já postado no Telegram. */
export interface PostedRecord {
  postedAt: string; // ISO
  price: number;
  title?: string;
  category?: string;
  /**
   * Snapshot da oferta no momento do post (desde 2026-12-11), para a
   * página de pacotes do WhatsApp mostrar as ofertas JÁ postadas no
   * Telegram — prontas para o Fábio encaminhar ao grupo. Antes a página
   * mostrava a fila, e os cartões ficavam parados nela por horas ("não
   * tem nada novo", Fábio em 2026-12-11). Registros antigos sem snapshot
   * são ignorados pela página.
   */
  imageUrl?: string;
  affiliateUrl?: string;
  originalPrice?: number;
  discountPct?: number;
  rating?: number;
  sold?: number;
}

/** Estado persistente em data/state.json. */
export interface PilotState {
  /**
   * Itens já postados: itemId -> PostedRecord.
   * `title` é opcional para compatibilidade retroativa: estados antigos
   * sem título continuam carregando (o dedup por título só ignora esses).
   * `category` (desde 2026-12-10) alimenta a regra de diversidade: no
   * máximo 2 posts da mesma categoria por dia. Estados antigos sem
   * categoria contam como '' e são ignorados pela contagem.
   */
  posted: Record<string, PostedRecord>;
  queue: Offer[];
  failures: number;
  paused: boolean;
  postsToday: { date: string; count: number };
  lastRunAt: string | null;
  priceHistory: Record<string, { price: number; at: string }[]>;
  /**
   * Próximo instante em que um post é permitido (ISO), sorteado 25–45 min
   * após o último post. Null = sem restrição de intervalo.
   * Estados antigos sem o campo continuam carregando (equivale a null).
   */
  nextPostAfter: string | null;
  /**
   * Inscritos do canal na última checagem do ciclo (getChatMemberCount).
   * Opcional: estados antigos sem o campo continuam carregando.
   */
  channelMembers?: { count: number; checkedAt: string };
}

/**
 * Cliente Shopee mínimo que o ciclo precisa (interface estrutural):
 * o ShopeeClient real a satisfaz; testes injetam um mock — nunca rede.
 */
export interface ShopeeClientLike {
  searchOffers(keyword: string, page?: number, limit?: number): Promise<Offer[]>;
  getOffer(itemId: string, keyword?: string): Promise<Offer | null>;
  generateShortLink(url: string, keyword?: string): Promise<string>;
}

/** Sender injetável: o agente de Telegram implementa o envio real.
 *  O motor nunca chama a API do Telegram diretamente.
 *  `opts.priceDropFrom`: preço anterior real, quando o post é um repost
 *  por queda de preço — o sender usa a mensagem de queda, não a normal. */
export type OfferSender = (offer: Offer, opts?: { priceDropFrom?: number }) => Promise<void>;

/** Opções do ciclo (src/run.ts). */
export interface RunCycleOptions {
  /** Força um único ciclo e sai (modo CLI). */
  once?: boolean;
  /** Se true, apenas loga o que seria postado; nunca envia. */
  dryRun?: boolean;
  /** Sender opcional (injetado pelo agente de Telegram). */
  sender?: OfferSender;
  /** Keyword forçada (ignora o rodízio); útil para testes. */
  keyword?: string;
  /** Caminho alternativo do state.json (testes). */
  statePath?: string;
  /** Caminho alternativo do keywords.json (testes). */
  keywordsPath?: string;
  /** Caminho alternativo do manual-links.json (testes). */
  manualLinksPath?: string;
  /** Logger injetável (testes). Default: console. */
  log?: (msg: string) => void;
  /** Config injetável (testes). Default: a config do processo. */
  cfg?: import('./config.js').PilotConfig;
  /** Cliente Shopee injetável (testes: mock, nunca rede). Default: ShopeeClient real. */
  client?: ShopeeClientLike;
  /** "Agora" injetável (testes: relógio simulado). Default: new Date(). */
  now?: Date;
}

/** Resultado de um ciclo, para logs e para o dashboard. */
export interface RunCycleResult {
  keyword: string;
  found: number;
  filtered: number;
  queued: number;
  posted: number;
  discarded: number;
  dryRun: boolean;
  paused: boolean;
  failures: number;
  at: string;
}
