/**
 * Entrypoint combinado — dashboard + polling no MESMO processo.
 *
 * Por que existe: o ciclo de postagem (src/run.ts) roda a cada 15 min via
 * GitHub Actions e sai; o polling de comandos é um processo de longa
 * duração e precisa de um lugar para viver junto com o painel. Este
 * arquivo sobe os dois no mesmo processo — sem duplicar o run.ts.
 *
 * Comportamento:
 * - Com TELEGRAM_BOT_TOKEN: sobe o painel E o loop de polling (getUpdates).
 * - Sem token: sobe SÓ o painel e avisa (comandos do bot ficam desligados).
 * - Sem DASHBOARD_USER/DASHBOARD_PASSWORD: o painel recusa subir (por
 *   desenho — sem senha, não há painel); o polling continua sozinho.
 * - Sem painel E sem token: não há nada para servir — sai com erro.
 *
 * Ações do polling (/pausar, /retomar, /agora) são aplicadas aqui, no
 * estado vivo (data/state.json): pausar/retomar salvam o estado; /agora
 * roda um ciclo imediato do run.ts, com o mesmo sender da postagem real
 * (só envia se POSTING_ENABLED=true, DRY_RUN=false e houver token+chat).
 *
 * Uso: `npm run serve` (ou `node dist/server.js`).
 * Variáveis: as mesmas do .env.example (TELEGRAM_*, DASHBOARD_*,
 * STATE_PATH opcional, DASHBOARD_HOST/DASHBOARD_PORT opcionais).
 */
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, type PilotConfig } from './config.js';
import type { CommandAction } from './commands.js';
import { startDashboard } from './dashboard.js';
import { startPolling } from './poll.js';
import { resolveSender, runCycle } from './run.js';
import { pause, resetFailures } from './scheduler.js';
import { loadState, saveState, DEFAULT_STATE_PATH } from './state.js';

/** Aplica no estado a ação devolvida por um comando do bot. */
export async function applyPollAction(
  action: CommandAction,
  cfg: PilotConfig,
  statePath: string,
  log: (msg: string) => void,
): Promise<void> {
  if (action === 'pause') {
    const state = loadState(statePath);
    pause(state);
    saveState(state, statePath);
    log('[server] Ação /pausar aplicada: piloto pausado.');
    return;
  }
  if (action === 'resume') {
    const state = loadState(statePath);
    resetFailures(state);
    saveState(state, statePath);
    log('[server] Ação /retomar aplicada: piloto retomado, falhas zeradas.');
    return;
  }
  if (action === 'postNow') {
    log('[server] Ação /agora: rodando um ciclo imediato.');
    const result = await runCycle({ once: true, cfg, sender: resolveSender(cfg), log });
    log(
      `[server] /agora concluído: encontradas=${result.found} enfileiradas=${result.queued} ` +
        `postadas=${result.posted} descartadas=${result.discarded} dryRun=${result.dryRun}.`,
    );
    return;
  }
  // 'none': nada a aplicar.
}

/** Sobe painel e/ou polling conforme o ambiente. Resolve quando encerrar. */
export async function serve(): Promise<void> {
  const cfg = config;
  const statePath = process.env['STATE_PATH'] ?? DEFAULT_STATE_PATH;
  const log = (msg: string): void => console.log(msg);

  // 1. Painel (somente leitura, Basic Auth). Recusa subir sem senha.
  let dashboard: Server | null = null;
  try {
    dashboard = await startDashboard();
  } catch (err) {
    log(
      `[server] Painel não subiu: ${err instanceof Error ? err.message : String(err)} ` +
        `O polling continua sem painel — configure DASHBOARD_USER e DASHBOARD_PASSWORD para ligá-lo.`,
    );
  }

  // 2. Polling de comandos — só com token válido.
  const token = cfg.telegramBotToken;
  if (token === '') {
    if (!dashboard) {
      throw new Error(
        'Nada para servir: sem TELEGRAM_BOT_TOKEN (polling) e sem DASHBOARD_PASSWORD (painel). ' +
          'Configure ao menos um dos dois no .env.',
      );
    }
    log('[server] Sem TELEGRAM_BOT_TOKEN — polling de comandos desligado; só o painel está no ar.');
    log('[server] Painel no ar. Para comandos do bot (/status, /pausar...), configure TELEGRAM_BOT_TOKEN e reinicie.');
    return; // O servidor HTTP mantém o processo vivo.
  }

  const abort = new AbortController();
  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('[server] Encerrando (sinal recebido)...');
    abort.abort();
    if (dashboard) dashboard.close(() => log('[server] Painel encerrado.'));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  log(`[server] Polling ligado (${cfg.telegramAdminIds.length} admin(s) configurado(s)). Comandos: /status /fila /pausar /retomar /agora.`);
  await startPolling({
    token,
    adminIds: cfg.telegramAdminIds,
    stateProvider: () => loadState(statePath),
    queueProvider: () => loadState(statePath).queue,
    cfg,
    onAction: async (action) => {
      await applyPollAction(action, cfg, statePath, log);
    },
    signal: abort.signal,
    log,
  });
  if (dashboard) dashboard.close();
  log('[server] Encerrado.');
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  serve().catch((err: unknown) => {
    console.error('[server]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
