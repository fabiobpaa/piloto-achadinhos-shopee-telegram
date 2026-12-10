/**
 * Painel de operações — SOMENTE LEITURA, com autenticação obrigatória.
 *
 * Regras duras:
 * - Sem DASHBOARD_USER/DASHBOARD_PASSWORD configurados, o servidor
 *   RECUSA subir (lança erro). Não existe acesso sem senha.
 * - Basic Auth com comparação em tempo constante sobre os hashes SHA-256
 *   hex das credenciais (sem timingSafeEqual/Buffer: o projeto usa só o
 *   shim mínimo de node do motor, sem @types/node).
 * - Bind em 127.0.0.1 por padrão (DASHBOARD_HOST); só exponha para fora
 *   atrás de um proxy com TLS, nunca direto.
 * - Lê data/state.json e exibe fila, posts do dia, falhas, pausado e
 *   último ciclo. NUNCA exibe segredos (token, senhas, tags) nem permite
 *   alterar nada — não há POST, PUT ou qualquer escrita.
 * - Nenhum segredo aparece nos logs.
 *
 * Uso: `DASHBOARD_USER=admin DASHBOARD_PASSWORD=... node dist/dashboard.js`
 * ou `npm run build && DASHBOARD_*=... node dist/dashboard.js`.
 *
 * NOTA DE SHIM: `node:http` é declarado no `telegram-shims.d.ts` (lado
 * Telegram/operações), porque o `node-shims.d.ts` do motor não o cobre.
 * Se o motor passar a declarar `node:http` no shim dele, apague o
 * `telegram-shims.d.ts`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { DEFAULT_STATE_PATH } from './state.js';
import { escapeHtml } from './templates.js';
import { dequeue } from './queue.js';
import type { Offer, PilotState } from './types.js';
import { formatWhatsAppPack } from './whatsapp-pack.js';

export interface DashboardOptions {
  user: string;
  password: string;
  host?: string;
  port?: number;
  statePath?: string;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Comparação em tempo constante entre duas strings (hashes hex SHA-256,
 * sempre com o mesmo comprimento). Não vaza nem o tamanho nem o conteúdo.
 */
export function credentialsMatch(
  providedUser: string,
  providedPassword: string,
  expectedUser: string,
  expectedPassword: string,
): boolean {
  const userHash = sha256Hex(providedUser);
  const expectedUserHash = sha256Hex(expectedUser);
  const passHash = sha256Hex(providedPassword);
  const expectedPassHash = sha256Hex(expectedPassword);
  let diff = 0;
  for (let i = 0; i < userHash.length; i++) {
    diff |= userHash.charCodeAt(i) ^ expectedUserHash.charCodeAt(i);
  }
  for (let i = 0; i < passHash.length; i++) {
    diff |= passHash.charCodeAt(i) ^ expectedPassHash.charCodeAt(i);
  }
  return diff === 0;
}

function parseBasicAuth(req: IncomingMessage): { user: string; password: string } | null {
  const header = req.headers['authorization'];
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return null;
  try {
    // atob: credenciais Basic Auth são ASCII por definição (RFC 7617).
    const decoded = atob(header.slice('Basic '.length));
    const sep = decoded.indexOf(':');
    if (sep < 0) return null;
    return { user: decoded.slice(0, sep), password: decoded.slice(sep + 1) };
  } catch {
    return null;
  }
}

function loadStateSync(statePath: string): { state: PilotState | null; error: string | null } {
  try {
    const raw = readFileSync(statePath, 'utf-8');
    return { state: JSON.parse(raw) as PilotState, error: null };
  } catch (err) {
    return { state: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'inválida';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function formatBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

/** HTML do painel (somente leitura). Todos os valores dinâmicos escapados. */
export function renderDashboard(state: PilotState | null, error: string | null): string {
  const queue: Offer[] = state?.queue ?? [];
  const postedCount = state ? Object.keys(state.posted ?? {}).length : 0;
  const priceHistoryCount = state ? Object.keys(state.priceHistory ?? {}).length : 0;

  const queueRows = queue.slice(0, 10).map((offer) => {
    const title = escapeHtml(offer.title.replace(/\s+/g, ' ').trim());
    const discount = offer.discountPct > 0 ? `−${offer.discountPct}%` : '—';
    return `<tr><td>${offer.score}</td><td title="${title}">${title.slice(0, 70)}</td><td>${formatBRL(offer.price)}</td><td>${discount}</td><td>${escapeHtml(offer.keyword)}</td></tr>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Piloto Shopee → Telegram — Painel</title>
<style>
body{font-family:system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#222}
h1{font-size:1.4rem} .badge{display:inline-block;padding:.1rem .5rem;border-radius:1rem;font-size:.85rem}
.paused{background:#fde68a}.running{background:#bbf7d0}.error{background:#fecaca}
table{border-collapse:collapse;width:100%;margin-top:1rem}th,td{border:1px solid #ddd;padding:.4rem .6rem;text-align:left;font-size:.9rem}
th{background:#f3f4f6}code{background:#f3f4f6;padding:.1rem .3rem;border-radius:.25rem}
.muted{color:#666;font-size:.85rem}
</style></head>
<body>
<h1>🛍️ Piloto Shopee → Telegram</h1>
<p class="muted">Painel somente leitura · atualizado a cada carregamento · nenhum segredo é exibido aqui.</p>
${error ? `<p class="badge error">Não foi possível ler o estado: ${escapeHtml(error)}</p>` : ''}
${state ? `
<p>Estado: ${state.paused ? '<span class="badge paused">⏸️ Pausado</span>' : '<span class="badge running">▶️ Rodando</span>'}</p>
<ul>
<li><b>Posts hoje:</b> ${state.postsToday.count} (${escapeHtml(state.postsToday.date || 'sem data')})</li>
<li><b>Fila:</b> ${queue.length} oferta(s) aguardando</li>
<li><b>Já postados:</b> ${postedCount}</li>
<li><b>Falhas consecutivas:</b> ${state.failures}</li>
<li><b>Último ciclo:</b> ${formatDateTime(state.lastRunAt)}</li>
<li><b>Itens com histórico de preço:</b> ${priceHistoryCount}</li>
</ul>
<h2>Próximas da fila</h2>
${queue.length === 0 ? '<p class="muted">Fila vazia.</p>' : `<table><thead><tr><th>Score</th><th>Título</th><th>Preço</th><th>Desconto</th><th>Keyword</th></tr></thead><tbody>${queueRows}</tbody></table>`}
${queue.length > 10 ? `<p class="muted">…e mais ${queue.length - 10} na fila.</p>` : ''}
${(() => {
  const { next } = dequeue(queue);
  if (!next) return '';
  const pack = formatWhatsAppPack(next);
  return `<h2>📱 Pacote WhatsApp — próxima oferta (Fase 1, manual)</h2>
<p class="muted">O piloto <b>não envia nada</b> ao WhatsApp — não existe API oficial de postagem em canal. Copie o pacote abaixo e encaminhe ao canal da Zappa no aplicativo. Link com UTM <code>utm_source=whatsapp&amp;utm_medium=channel</code>.</p>
<pre style="white-space:pre-wrap;background:#f3f4f6;padding:1rem;border-radius:.5rem;font-size:.9rem">${escapeHtml(pack.text)}</pre>
${pack.imageUrl !== '' ? `<p><a href="${escapeHtml(pack.imageUrl)}" target="_blank" rel="noopener">🖼️ Abrir imagem da oferta</a></p>` : ''}`;
})()}
` : ''}
<p class="muted">Comandos do bot: /status · /fila · /pausar · /retomar · /agora (só admin).</p>
</body></html>`;
}

/**
 * Cria o servidor do painel. RECUSA subir sem usuário/senha (lança erro).
 * Não inicia a escuta — use `startDashboard` ou `.listen()` você mesmo.
 */
export function createDashboardServer(opts: DashboardOptions): Server {
  if (!opts.user || !opts.password) {
    throw new Error(
      'Dashboard recusou subir: DASHBOARD_USER/DASHBOARD_PASSWORD não configurados. ' +
        'Defina ambos no ambiente — sem senha, não há painel.',
    );
  }
  const statePath = opts.statePath ?? DEFAULT_STATE_PATH;

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const creds = parseBasicAuth(req);
    if (!creds || !credentialsMatch(creds.user, creds.password, opts.user, opts.password)) {
      res.writeHead(401, {
        'www-authenticate': 'Basic realm="Piloto Shopee-Telegram"',
        'content-type': 'text/plain; charset=utf-8',
      });
      res.end('Não autorizado.\n');
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Método não permitido — o painel é somente leitura.\n');
      return;
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (url.pathname === '/api/state') {
      const { state, error } = loadStateSync(statePath);
      if (error || !state) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: error ?? 'estado indisponível' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state }));
      return;
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      const { state, error } = loadStateSync(statePath);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(renderDashboard(state, error));
      return;
    }

    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Não encontrado.\n');
  });
}

/** Sobe o painel a partir do ambiente (DASHBOARD_* + STATE_PATH opcional). */
export function startDashboard(envObj: Record<string, string | undefined> = process.env): Promise<Server> {
  const cfg = loadConfig(envObj);
  const host = envObj['DASHBOARD_HOST'] ?? '127.0.0.1';
  const port = Number.parseInt(envObj['DASHBOARD_PORT'] ?? '3000', 10);
  const statePath = envObj['STATE_PATH'] ?? DEFAULT_STATE_PATH;
  const server = createDashboardServer({
    user: cfg.dashboardUser,
    password: cfg.dashboardPassword,
    host,
    port: Number.isFinite(port) ? port : 3000,
    statePath,
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(Number.isFinite(port) ? port : 3000, host, () => {
      console.log(`[dashboard] Painel em http://${host}:${Number.isFinite(port) ? port : 3000} (somente leitura, Basic Auth).`);
      resolvePromise(server);
    });
  });
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  startDashboard().catch((err: unknown) => {
    console.error('[dashboard]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
