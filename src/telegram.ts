/**
 * Cliente da Bot API oficial do Telegram — SÓ https://api.telegram.org.
 *
 * Regras duras:
 * - Nunca userbot, Telethon ou conta pessoal: só a Bot API com o token
 *   do @BotFather, passado por argumento (nunca hardcoded, nunca logado).
 * - Dry-run por padrão no nível do chamador: `postOffer` aceita
 *   `opts.dryRun`; com dry-run, nada é enviado, só logado.
 * - Timeout + retry com backoff (máx. 3 tentativas). Retenta só erro de
 *   rede, 429 (respeitando `retry_after`) e 5xx. Erro 4xx não retenta.
 * - Envio de oferta usa sendPhoto com a foto real do produto; se a foto
 *   falhar (400 — URL inválida/removida), faz fallback para sendMessage
 *   com o link, em vez de perder a oferta.
 */
import { formatOfferMessage, formatPriceDropMessage } from './templates.js';
import type { Offer, OfferSender } from './types.js';

const API_BASE = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

export interface TelegramSendOptions {
  /** Se true, apenas loga o que seria enviado; nunca chama a API. */
  dryRun?: boolean;
  /** Timeout por tentativa, em ms. Padrão: 15000. */
  timeoutMs?: number;
  /** Teclado inline (ex.: botão "Ver oferta na Shopee"). */
  keyboard?: { inline_keyboard: Array<Array<{ text: string; url: string }>> };
  /** Desativa a prévia de link no sendMessage. Padrão: true. */
  disableWebPagePreview?: boolean;
  /**
   * Preço anterior real de um repost por queda de preço. Quando presente
   * e maior que o preço atual, a mensagem de queda é usada
   * (formatPriceDropMessage) em vez da mensagem normal.
   */
  priceDropFrom?: number;
}

export interface TelegramSendResult {
  ok: boolean;
  /** ID da mensagem enviada (quando houve envio real). */
  messageId?: number;
  /** true quando foi só logado (dry-run). */
  dryRun?: boolean;
  /** true quando o sendPhoto falhou e o fallback sendMessage foi usado. */
  fallback?: boolean;
}

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

/** Erro da Bot API, com o código HTTP e o `retry_after` quando houver. */
export class TelegramError extends Error {
  readonly status: number;
  readonly code?: number;
  readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, code?: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'TelegramError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Parte pública do token (o ID numérico do bot) — o segredo nunca vai para log. */
export function tokenLabel(token: string): string {
  const id = token.split(':')[0] ?? '';
  return id !== '' ? `bot:${id}` : 'bot:?';
}

function log(prefix: string, msg: string): void {
  console.log(`[telegram] ${prefix} ${msg}`);
}

/**
 * Chamada genérica à Bot API (POST JSON). Exportada para o polling
 * (src/poll.ts) reutilizar o mesmo timeout/retry. O token nunca é logado.
 * Devolve o `result` da API (objeto ou array, conforme o método).
 */
export async function callBotApi(
  token: string,
  method: string,
  payload: Record<string, unknown>,
  opts: { timeoutMs?: number } = {},
): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${API_BASE}/bot${token}/${method}`;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        result?: Record<string, unknown>;
        description?: string;
        error_code?: number;
        parameters?: { retry_after?: number };
      };

      if (res.ok && body.ok) {
        return body.result ?? {};
      }

      const description = body.description ?? `HTTP ${res.status}`;
      const retryAfter = body.parameters?.retry_after;
      const err = new TelegramError(
        `Telegram ${method} falhou: ${description}`,
        res.status,
        body.error_code,
        retryAfter,
      );

      const retryable =
        res.status === 429 || res.status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS) throw err;

      const waitMs = retryAfter !== undefined
        ? retryAfter * 1000
        : 1000 * 2 ** (attempt - 1);
      log(tokenLabel(token), `${method} tentativa ${attempt}/${MAX_ATTEMPTS} falhou (${description}); nova tentativa em ${waitMs}ms.`);
      await sleep(waitMs);
      lastError = err;
    } catch (err) {
      if (err instanceof TelegramError) throw err;
      // Erro de rede / timeout / abort: retenta até o limite.
      lastError = err;
      if (attempt === MAX_ATTEMPTS) {
        throw new TelegramError(
          `Telegram ${method} falhou após ${MAX_ATTEMPTS} tentativas: ${err instanceof Error ? err.message : String(err)}`,
          0,
        );
      }
      const waitMs = 1000 * 2 ** (attempt - 1);
      log(tokenLabel(token), `${method} tentativa ${attempt}/${MAX_ATTEMPTS} erro de rede; nova tentativa em ${waitMs}ms.`);
      await sleep(waitMs);
    }
  }
  // Inalcançável na prática; o loop sempre retorna ou lança.
  throw lastError instanceof Error ? lastError : new Error('Falha na Bot API');
}

/**
 * Valida o token sem postar nada: GET getMe. Use antes de qualquer envio
 * real e no health-check semanal. Lança TelegramError se o token for
 * inválido (401) ou a API estiver fora.
 */
export async function getMe(
  token: string,
  opts: { timeoutMs?: number } = {},
): Promise<TelegramUser> {
  const result = await callBotApi(token, 'getMe', {}, opts);
  return result as TelegramUser;
}

/**
 * Número de inscritos do canal (getChatMemberCount). Usado pelo ciclo
 * para gravar state.channelMembers — a página pública t.me nem sempre
 * exibe a contagem, e o monitoramento da campanha precisa dela.
 */
export async function getChatMemberCount(
  token: string,
  chatId: string,
  opts: { timeoutMs?: number } = {},
): Promise<number> {
  const result = await callBotApi(token, 'getChatMemberCount', { chat_id: chatId }, opts);
  if (typeof result !== 'number') throw new Error('getChatMemberCount: resposta inesperada');
  return result;
}

/** Envia texto (sendMessage, parse_mode HTML). */
export async function sendText(
  token: string,
  chatId: string,
  text: string,
  opts: TelegramSendOptions = {},
): Promise<TelegramSendResult> {
  if (opts.dryRun) {
    log(tokenLabel(token), `[dry-run] sendMessage para ${chatId}: ${text.slice(0, 120)}${text.length > 120 ? '…' : ''}`);
    return { ok: true, dryRun: true };
  }
  const result = (await callBotApi(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: opts.disableWebPagePreview ?? true,
    ...(opts.keyboard ? { reply_markup: opts.keyboard } : {}),
  }, opts)) as Record<string, unknown>;
  const messageId = result['message_id'];
  log(tokenLabel(token), `sendMessage enviado para ${chatId} (message_id=${typeof messageId === 'number' ? messageId : '?'})`);
  return { ok: true, messageId: typeof messageId === 'number' ? messageId : undefined };
}

/**
 * Envia foto com legenda (sendPhoto, parse_mode HTML). Se a foto falhar
 * com 400 (URL inválida/removida), faz fallback para sendMessage com a
 * legenda + link — a oferta não se perde por causa da imagem.
 */
export async function sendTelegramPhoto(
  token: string,
  chatId: string,
  photoUrl: string,
  caption: string,
  opts: TelegramSendOptions = {},
): Promise<TelegramSendResult> {
  if (opts.dryRun) {
    log(tokenLabel(token), `[dry-run] sendPhoto para ${chatId}: foto=${photoUrl} legenda=${caption.slice(0, 120)}${caption.length > 120 ? '…' : ''}`);
    return { ok: true, dryRun: true };
  }
  try {
    const result = (await callBotApi(token, 'sendPhoto', {
      chat_id: chatId,
      photo: photoUrl,
      caption,
      parse_mode: 'HTML',
      ...(opts.keyboard ? { reply_markup: opts.keyboard } : {}),
    }, opts)) as Record<string, unknown>;
    const messageId = result['message_id'];
    log(tokenLabel(token), `sendPhoto enviado para ${chatId} (message_id=${typeof messageId === 'number' ? messageId : '?'})`);
    return { ok: true, messageId: typeof messageId === 'number' ? messageId : undefined };
  } catch (err) {
    if (err instanceof TelegramError && err.code === 400) {
      log(tokenLabel(token), `sendPhoto rejeitado (400: ${err.message}); fallback para sendMessage.`);
      const fallbackText = `${caption}\n\n🖼️ Foto indisponível — veja o produto pelo botão abaixo.`;
      const sent = await sendText(token, chatId, fallbackText, opts);
      return { ...sent, fallback: true };
    }
    throw err;
  }
}

/**
 * Posta uma oferta no canal: monta a mensagem (templates.ts) e envia com
 * a foto real do produto. Sem foto válida, usa texto com o link.
 * Em dry-run, só loga — nada é enviado.
 * Com `opts.priceDropFrom` (preço anterior real, maior que o atual), usa
 * a mensagem de queda de preço ("BAIXOU DE PREÇO!").
 */
export async function postOffer(
  token: string,
  chatId: string,
  offer: Offer,
  opts: TelegramSendOptions = {},
): Promise<TelegramSendResult> {
  const message =
    opts.priceDropFrom !== undefined && opts.priceDropFrom > offer.price
      ? formatPriceDropMessage(offer, opts.priceDropFrom)
      : formatOfferMessage(offer);
  if (offer.imageUrl && offer.imageUrl.trim() !== '') {
    return sendTelegramPhoto(token, chatId, offer.imageUrl, message.caption, {
      ...opts,
      keyboard: message.keyboard,
    });
  }
  // Sem imagem (oferta manual sem foto): texto + botão não é possível no
  // sendMessage sem teclado inline — o teclado vai junto no texto.
  return sendText(token, chatId, message.caption, {
    ...opts,
    // sendMessage aceita reply_markup; reutiliza o botão de CTA.
    ...(message.keyboard ? { keyboard: message.keyboard } : {}),
  });
}

/**
 * Adapta postOffer ao `OfferSender` do motor (runCycle aceita um sender
 * injetável). Uso: `runCycle({ sender: createOfferSender(token, chatId) })`.
 * O dry-run continua sendo decidido pelo motor (opts.dryRun / env).
 * O segundo argumento (`opts.priceDropFrom`) é repassado: reposts por
 * queda de preço saem com a mensagem de queda.
 */
export function createOfferSender(
  token: string,
  chatId: string,
  opts: TelegramSendOptions = {},
): OfferSender {
  return async (offer: Offer, sendOpts?: { priceDropFrom?: number }): Promise<void> => {
    const merged: TelegramSendOptions = { ...opts };
    if (sendOpts?.priceDropFrom !== undefined) merged.priceDropFrom = sendOpts.priceDropFrom;
    const result = await postOffer(token, chatId, offer, merged);
    if (!result.ok) throw new Error('Envio ao Telegram não retornou ok.');
  };
}
