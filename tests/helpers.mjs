/**
 * Helpers partilhados da suíte de testes (não é um arquivo de teste:
 * o node --test só executa *.test.mjs).
 *
 * Tudo aqui é mock/fake: nenhuma chamada de rede, nenhum segredo real,
 * nenhuma oferta real. Credenciais "test-*" são valores fictícios.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../dist/config.js';

/** Diretório temporário novo para cada teste que usa arquivos. */
export function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'piloto-test-'));
}

/** Config de teste: credenciais Shopee FICTÍCIAS + postagem ligada. */
export function testConfig(overrides = {}) {
  return loadConfig({
    SHOPEE_APP_ID: 'test-app-id',
    SHOPEE_APP_SECRET: 'test-app-secret',
    TELEGRAM_BOT_TOKEN: '123456789:TESTE-FAKE-TOKEN',
    TELEGRAM_CHAT_ID: '-1001234567890',
    TELEGRAM_ADMIN_IDS: '111,222',
    DRY_RUN: 'false',
    POSTING_ENABLED: 'true',
    ...overrides,
  });
}

/** Config SEM credenciais Shopee (modo manual) e SEM token do Telegram. */
export function noCredsConfig(overrides = {}) {
  return loadConfig({
    SHOPEE_APP_ID: '',
    SHOPEE_APP_SECRET: '',
    TELEGRAM_BOT_TOKEN: '',
    TELEGRAM_CHAT_ID: '',
    DRY_RUN: 'false',
    POSTING_ENABLED: 'true',
    ...overrides,
  });
}

/** Oferta fake válida (passa filtro + score >= 60). */
export function makeOffer(overrides = {}) {
  const itemId = overrides.itemId ?? '1001';
  return {
    id: `shopee:${itemId}`,
    source: 'shopee',
    itemId,
    title: overrides.title ?? `Produto simulado ${itemId}`,
    imageUrl: 'https://example.com/img.jpg',
    price: 49.9,
    originalPrice: 99.9,
    discountPct: 50,
    rating: 4.8,
    sold: 1200,
    commissionRate: 10,
    commission: 4.99,
    affiliateUrl: `https://shopee.com.br/produto-i.1.${itemId}`,
    keyword: 'achadinhos',
    category: 'achadinhos',
    score: 0,
    firstSeenAt: '2026-12-09T10:00:00.000Z',
    lastPrice: 49.9,
    lastCheckedAt: '2026-12-09T10:00:00.000Z',
    sourceDetail: 'api',
    ...overrides,
  };
}

/**
 * Mock do cliente Shopee: nunca toca na rede.
 * - searchOffers devolve a lista configurada (cópias novas a cada chamada).
 * - getOffer devolve o preço "atual" do mapa de revalidação (ou a oferta
 *   da busca, quando não há override) — ou null (item sumiu).
 * - generateShortLink devolve a URL original.
 */
export class MockShopeeClient {
  constructor({ search = [], revalidate = new Map(), failSearch = null } = {}) {
    this.searchOffersList = search;
    this.revalidate = revalidate;
    this.failSearch = failSearch;
    this.searchCalls = [];
    this.getOfferCalls = [];
  }

  async searchOffers(keyword, page = 1, limit = 50) {
    this.searchCalls.push({ keyword, page, limit });
    if (this.failSearch) throw this.failSearch;
    return this.searchOffersList.map((o) => ({ ...o }));
  }

  async getOffer(itemId, keyword = '') {
    this.getOfferCalls.push({ itemId, keyword });
    if (this.revalidate.has(itemId)) {
      const v = this.revalidate.get(itemId);
      return v ? { ...v } : null;
    }
    const found = this.searchOffersList.find((o) => o.itemId === itemId);
    return found ? { ...found } : null;
  }

  async generateShortLink(url) {
    return url;
  }
}

/** Sender fake: regista cada envio (oferta + opts) sem tocar na rede. */
export function makeMockSender() {
  const calls = [];
  const sender = async (offer, opts) => {
    calls.push({ offer: { ...offer }, opts: opts ? { ...opts } : undefined });
  };
  sender.calls = calls;
  return sender;
}

/** Escreve keywords.json no dir e devolve os caminhos usados pelo ciclo. */
export function setupPaths(dir, keywords = ['achadinhos', 'cozinha']) {
  mkdirSync(dir, { recursive: true });
  const statePath = join(dir, 'state.json');
  const keywordsPath = join(dir, 'keywords.json');
  const manualLinksPath = join(dir, 'manual-links.json');
  writeFileSync(keywordsPath, JSON.stringify(keywords), 'utf-8');
  return { statePath, keywordsPath, manualLinksPath };
}

/** Data em America/Sao_Paulo (UTC-3 fixo, sem horário de verão desde 2019). */
export function spDate(year, month /* 1-based */, day, hour, minute = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour + 3, minute, 0));
}

/** PRNG determinístico (mulberry32) — a simulação é reproduzível. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
