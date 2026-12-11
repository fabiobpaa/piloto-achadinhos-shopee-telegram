/**
 * Configuração do piloto — TUDO via variáveis de ambiente, com defaults seguros.
 *
 * Regras duras:
 * - Nenhum token, tag de afiliado, senha ou segredo hardcoded aqui.
 * - A tag de afiliado é SÓ a do Fábio: não existe tag padrão/fallback.
 *   Sem a tag configurada, nenhum link de afiliado é gerado.
 * - Defaults seguros: DRY_RUN=true e POSTING_ENABLED=false — o piloto
 *   nasce em dry-run e só posta quando o Fábio autorizar explicitamente.
 */
import { readFileSync } from 'node:fs';

export interface PilotConfig {
  shopeeAppId: string;
  shopeeAppSecret: string;
  telegramBotToken: string;
  telegramChatId: string;
  /** 'true' (default) = apenas loga o que seria postado. */
  dryRun: boolean;
  /** 'true' = postagem real permitida (ainda exige dryRun=false + token). */
  postingEnabled: boolean;
  dashboardUser: string;
  dashboardPassword: string;
  timezone: string;
  /** Janela de postagem (hora local, America/Sao_Paulo). */
  windowStartHour: number;
  windowEndHour: number;
  /** Teto de posts por dia. */
  maxPostsPerDay: number;
  /** Dedup: dias sem repostar o mesmo itemId. */
  dedupDays: number;
  /** Filtros de qualidade. */
  minDiscountPct: number;
  minPrice: number;
  maxPrice: number;
  minRating: number;
  minSold: number;
  /** Score mínimo (0–100) para entrar na fila. */
  minScore: number;
  /** Páginas de 50 ofertas buscadas por ciclo na Shopee (default 1). */
  shopeeSearchPages: number;
  /** Intervalo entre posts, em minutos (sorteado a cada post). */
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
  /** Falhas consecutivas que pausam o piloto. */
  maxConsecutiveFailures: number;
  /** Repost por queda de preço: queda mínima (%) e dias desde o último post. */
  repostMinDropPct: number;
  repostMinDays: number;
  /** Retenção do histórico de preços, em dias. */
  priceHistoryRetentionDays: number;
  /** Endpoint GraphQL da Shopee Open API (afiliados, Brasil). */
  shopeeGraphqlUrl: string;
  /** IDs numéricos dos admins do bot (TELEGRAM_ADMIN_IDS, vírgula). */
  telegramAdminIds: string[];
}

/** "123, 456" -> ["123", "456"]. Lista vazia quando não configurada. */
export function parseAdminIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter((s) => s !== '');
}

function env(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw.trim().toLowerCase() === 'true';
}

export function loadConfig(envObj: Record<string, string | undefined> = process.env): PilotConfig {
  const get = (name: string, fallback = ''): string => {
    const v = envObj[name];
    return v === undefined || v === '' ? fallback : v;
  };
  const getInt = (name: string, fallback: number): number => {
    const raw = envObj[name];
    if (raw === undefined || raw === '') return fallback;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : fallback;
  };
  const getBool = (name: string, fallback: boolean): boolean => {
    const raw = envObj[name];
    if (raw === undefined || raw === '') return fallback;
    return raw.trim().toLowerCase() === 'true';
  };

  return {
    shopeeAppId: get('SHOPEE_APP_ID'),
    shopeeAppSecret: get('SHOPEE_APP_SECRET'),
    telegramBotToken: get('TELEGRAM_BOT_TOKEN'),
    telegramChatId: get('TELEGRAM_CHAT_ID'),
    dryRun: getBool('DRY_RUN', true),
    postingEnabled: getBool('POSTING_ENABLED', false),
    dashboardUser: get('DASHBOARD_USER', 'admin'),
    dashboardPassword: get('DASHBOARD_PASSWORD'),
    timezone: get('TIMEZONE', 'America/Sao_Paulo'),
    windowStartHour: getInt('WINDOW_START_HOUR', 7),
    windowEndHour: getInt('WINDOW_END_HOUR', 22),
    maxPostsPerDay: getInt('MAX_POSTS_PER_DAY', 20),
    dedupDays: getInt('DEDUP_DAYS', 5),
    minDiscountPct: getInt('MIN_DISCOUNT_PCT', 20),
    minPrice: getInt('MIN_PRICE_BRL', 10),
    maxPrice: getInt('MAX_PRICE_BRL', 500),
    minRating: Number(envObj['MIN_RATING'] ?? '4.0'),
    minSold: getInt('MIN_SOLD', 50),
    minScore: getInt('MIN_SCORE', 60),
    shopeeSearchPages: getInt('SHOPEE_SEARCH_PAGES', 1),
    minIntervalMinutes: getInt('MIN_INTERVAL_MINUTES', 25),
    maxIntervalMinutes: getInt('MAX_INTERVAL_MINUTES', 45),
    maxConsecutiveFailures: getInt('MAX_CONSECUTIVE_FAILURES', 3),
    repostMinDropPct: Number(envObj['REPOST_MIN_DROP_PCT'] ?? '5'),
    repostMinDays: getInt('REPOST_MIN_DAYS', 3),
    priceHistoryRetentionDays: getInt('PRICE_HISTORY_RETENTION_DAYS', 90),
    shopeeGraphqlUrl: get(
      'SHOPEE_GRAPHQL_URL',
      'https://open-api.affiliate.shopee.com.br/graphql',
    ),
    telegramAdminIds: parseAdminIds(get('TELEGRAM_ADMIN_IDS')),
  };
}

/** Config carregada do ambiente do processo (uso normal). */
export const config: PilotConfig = loadConfig();

/** O piloto pode postar de verdade? Só se as 3 condições forem verdadeiras. */
export function canPostReally(cfg: PilotConfig): boolean {
  return cfg.postingEnabled && !cfg.dryRun && cfg.telegramBotToken !== '';
}

/** Há credenciais da Shopee para usar a Open API? */
export function hasShopeeCredentials(cfg: PilotConfig): boolean {
  return cfg.shopeeAppId !== '' && cfg.shopeeAppSecret !== '';
}

/** Lê data/keywords.json (lista de keywords do rodízio). */
export function loadKeywords(keywordsPath: string): string[] {
  try {
    const raw = readFileSync(keywordsPath, 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((k): k is string => typeof k === 'string' && k.trim() !== '');
  } catch {
    return [];
  }
}

// Re-exportados para quem importa só de config.ts (compatibilidade).
export { env, envInt, envBool };
