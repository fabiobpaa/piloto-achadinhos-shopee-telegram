/**
 * Polling de comandos do bot (getUpdates, long polling).
 *
 * DECISÃO DE DESENHO: o polling vive aqui (src/poll.ts), separado do
 * ciclo de postagem (src/run.ts). O run.ts roda a cada 15 min via
 * GitHub Actions e sai; o polling é um processo de longa duração e
 * roda à parte (ex.: `node dist/poll.js` num serviço sempre ligado,
 * ou junto ao dashboard). Os dois nunca escrevem o estado ao mesmo
 * tempo sem passar por state.ts (escrita atômica).
 *
 * - Long polling com `getUpdates` (timeout 30s) e offset persistido em
 *   arquivo, para não reprocessar comandos após reiniciar.
 * - Offset padrão: `.telegram-offset.json` na raiz do projeto.
 *   O arquivo está no .gitignore (guarda só um número — update_id —
 *   nenhum segredo), mas vale incluí-lo lá para não versionar ruído.
 * - getUpdates e webhook são mutuamente exclusivos no Telegram: se um
 *   webhook estiver configurado, o polling não recebe nada.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseAdminIds, type PilotConfig } from './config.js';
import { handleCommand, type CommandAction } from './commands.js';
import { callBotApi, sendText } from './telegram.js';
import type { Offer, PilotState } from './types.js';

// Re-exportado para compatibilidade: quem importava de poll.ts continua funcionando.
export { parseAdminIds };

export const DEFAULT_OFFSET_FILE = resolve('.telegram-offset.json');
const DEFAULT_POLL_TIMEOUT_SECONDS = 30;
const ERROR_RETRY_DELAY_MS = 5_000;

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number; username?: string };
    chat: { id: number | string; type?: string };
    text?: string;
  };
}

export interface PollUpdateResult {
  /** ID do chat onde responder (string, como a Bot API espera). */
  chatId: string;
  reply: string;
  action: CommandAction;
}

export interface PollerOptions {
  token: string;
  /** IDs numéricos dos admins (TELEGRAM_ADMIN_IDS, separados por vírgula). */
  adminIds: string[];
  /** Lê o estado vivo a cada update (para /status refletir o agora). */
  stateProvider: () => PilotState;
  /** Lê a fila viva a cada update. */
  queueProvider: () => Offer[];
  cfg?: PilotConfig;
  /**
   * Aplica a ação devolvida por handleCommand ('pause' | 'resume' |
   * 'postNow') — ex.: pausar/retomar o estado e salvar, ou rodar um
   * ciclo imediato. O polling nunca aplica sozinho.
   */
  onAction: (action: CommandAction) => Promise<void> | void;
  /** Arquivo do offset. Padrão: `.telegram-offset.json` na raiz. */
  offsetFile?: string;
  /** Long polling em segundos. Padrão: 30. */
  pollTimeoutSeconds?: number;
  /** Sinal para encerrar o loop com elegância. */
  signal?: AbortSignal;
  log?: (msg: string) => void;
}

/** Lê TELEGRAM_ADMIN_IDS do env: "123,456" -> ["123", "456"].
 *  Implementação em src/config.ts (parseAdminIds); aqui só re-exportada. */

/** Lê o offset persistido; sem arquivo, começa do 0. (Leitura síncrona: o arquivo tem 1 linha.) */
export function loadOffset(offsetFile: string): number {
  try {
    const parsed: unknown = JSON.parse(readFileSync(offsetFile, 'utf-8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { offset?: unknown }).offset === 'number'
    ) {
      return (parsed as { offset: number }).offset;
    }
    return 0;
  } catch {
    return 0;
  }
}

/** Persiste o offset (só um número; nenhum segredo). */
export function saveOffset(offsetFile: string, offset: number): void {
  writeFileSync(offsetFile, JSON.stringify({ offset }), 'utf-8');
}

async function getUpdates(
  token: string,
  offset: number,
  timeoutSeconds: number,
): Promise<TelegramUpdate[]> {
  const result = await callBotApi(
    token,
    'getUpdates',
    { offset, timeout: timeoutSeconds, allowed_updates: ['message'] },
    { timeoutMs: (timeoutSeconds + 10) * 1000 },
  );
  return Array.isArray(result) ? (result as TelegramUpdate[]) : [];
}

/**
 * Processa UM update (função pura de rede, exceto o envio da resposta
 * feito pelo chamador): devolve o que responder e qual ação aplicar,
 * ou null quando o update não é um comando.
 */
export function processUpdate(
  update: TelegramUpdate,
  deps: {
    adminIds: string[];
    state: PilotState;
    queue: Offer[];
    cfg?: PilotConfig;
    now?: Date;
  },
): PollUpdateResult | null {
  const message = update.message;
  const text = message?.text ?? '';
  if (!text.trim().startsWith('/')) return null;

  const fromId = message?.from?.id !== undefined ? String(message.from.id) : '';
  const isAdmin = fromId !== '' && deps.adminIds.includes(fromId);
  const { reply, action } = handleCommand(text, {
    isAdmin,
    state: deps.state,
    queue: deps.queue,
    cfg: deps.cfg,
    now: deps.now,
  });
  return { chatId: String(message?.chat.id ?? ''), reply, action };
}

/**
 * Loop de polling: busca updates, responde comandos e aplica ações.
 * Roda até o `signal` abortar (ou o processo morrer). Em erro de rede,
 * espera 5s e tenta de novo — nunca derruba o processo por um update ruim.
 */
export async function startPolling(opts: PollerOptions): Promise<void> {
  const log = opts.log ?? ((msg: string) => console.log(msg));
  const offsetFile = opts.offsetFile ?? DEFAULT_OFFSET_FILE;
  const pollTimeout = opts.pollTimeoutSeconds ?? DEFAULT_POLL_TIMEOUT_SECONDS;
  let offset = loadOffset(offsetFile);
  log(`[poll] Iniciando polling (offset=${offset}, arquivo=${offsetFile}).`);

  while (opts.signal?.aborted !== true) {
    try {
      const updates = await getUpdates(opts.token, offset, pollTimeout);
      for (const update of updates) {
        offset = update.update_id + 1;
        let processed: PollUpdateResult | null = null;
        try {
          processed = processUpdate(update, {
            adminIds: opts.adminIds,
            state: opts.stateProvider(),
            queue: opts.queueProvider(),
            cfg: opts.cfg,
          });
        } catch (err) {
          log(`[poll] Update ${update.update_id} inválido, ignorado: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (!processed || processed.chatId === '') continue;
        try {
          await sendText(opts.token, processed.chatId, processed.reply);
        } catch (err) {
          log(`[poll] Falha ao responder no chat ${processed.chatId}: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (processed.action !== 'none') {
          try {
            await opts.onAction(processed.action);
          } catch (err) {
            log(`[poll] Falha ao aplicar ação ${processed.action}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
      if (updates.length > 0) saveOffset(offsetFile, offset);
    } catch (err) {
      log(`[poll] Erro no getUpdates: ${err instanceof Error ? err.message : String(err)}; nova tentativa em ${ERROR_RETRY_DELAY_MS / 1000}s.`);
      await new Promise((resolve) => setTimeout(resolve, ERROR_RETRY_DELAY_MS));
    }
  }
  saveOffset(offsetFile, offset);
  log('[poll] Polling encerrado.');
}
