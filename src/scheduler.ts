/**
 * Scheduler — decide QUANDO postar.
 *
 * Regras:
 * - Janela 07:00–22:00 (America/Sao_Paulo, configurável).
 * - Intervalo aleatório de 25–45 min entre posts (configurável).
 * - Teto de 20 posts/dia (configurável).
 * - Pausa automática após 3 falhas consecutivas (configurável):
 *   paused=true; o contador de falhas só é zerado por /agora manual
 *   ou intervenção (resetFailures), nunca sozinho pelo ciclo.
 * - Repost por queda de preço: item já postado há >= 3 dias cuja
 *   queda atual é >= 5% volta a ser elegível (ideia do repo #13 da
 *   auditoria, reimplementada do zero).
 */
import type { PilotConfig } from './config.js';
import type { Offer, PilotState } from './types.js';
import { resetDailyCounterIfNeeded, todayInSaoPaulo } from './state.js';

/** Hora atual em America/Sao_Paulo (0–23). */
export function hourInSaoPaulo(now = new Date(), timezone = 'America/Sao_Paulo'): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  return Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
}

/** Estamos dentro da janela de postagem? */
export function isWithinWindow(cfg: PilotConfig, now = new Date()): boolean {
  const hour = hourInSaoPaulo(now, cfg.timezone);
  return hour >= cfg.windowStartHour && hour < cfg.windowEndHour;
}

/** Intervalo aleatório entre posts, em minutos (default 25–45). */
export function randomIntervalMinutes(cfg: PilotConfig, random = Math.random): number {
  const min = cfg.minIntervalMinutes;
  const max = cfg.maxIntervalMinutes;
  return min + Math.floor(random() * (max - min + 1));
}

/** O teto diário já foi atingido? */
export function reachedDailyCap(state: PilotState, cfg: PilotConfig, now = new Date()): boolean {
  resetDailyCounterIfNeeded(state, now);
  return state.postsToday.count >= cfg.maxPostsPerDay;
}

/** Pode postar agora? Devolve o motivo do bloqueio, ou null se pode. */
export function canPostNow(
  state: PilotState,
  cfg: PilotConfig,
  now = new Date(),
): string | null {
  if (state.paused) return 'piloto pausado (falhas consecutivas ou pausa manual)';
  if (!isWithinWindow(cfg, now)) {
    return `fora da janela de postagem (${cfg.windowStartHour}:00–${cfg.windowEndHour}:00 ${cfg.timezone})`;
  }
  if (reachedDailyCap(state, cfg, now)) {
    return `teto diário atingido (${cfg.maxPostsPerDay} posts em ${todayInSaoPaulo(now)})`;
  }
  // Intervalo 25–45 min entre posts: após cada post, nextPostAfter é
  // sorteado (ver nextPostTime). O cron roda a cada 15 min, então sem
  // este bloqueio os posts sairiam com 15 min de intervalo.
  if (state.nextPostAfter) {
    const next = new Date(state.nextPostAfter).getTime();
    if (!Number.isNaN(next) && now.getTime() < next) {
      const waitMin = Math.ceil((next - now.getTime()) / 60000);
      return `intervalo mínimo entre posts: próximo post liberado em ~${waitMin} min`;
    }
  }
  return null;
}

/** Registra uma falha; pausa o piloto ao atingir o limite. */
export function recordFailure(state: PilotState, cfg: PilotConfig): void {
  state.failures += 1;
  if (state.failures >= cfg.maxConsecutiveFailures) {
    state.paused = true;
  }
}

/** Zera falhas e despausa — só por /agora manual ou intervenção humana. */
export function resetFailures(state: PilotState): void {
  state.failures = 0;
  state.paused = false;
}

/** Pausa manual. */
export function pause(state: PilotState): void {
  state.paused = true;
}

/**
 * Repost por queda de preço: o item foi postado há >= repostMinDays dias
 * e o preço atual caiu >= repostMinDropPct % em relação ao preço do post.
 */
export function isRepostEligible(
  offer: Offer,
  state: PilotState,
  cfg: PilotConfig,
  now = new Date(),
): boolean {
  const posted = state.posted[offer.itemId];
  if (!posted) return false;
  const postedAt = new Date(posted.postedAt).getTime();
  if (Number.isNaN(postedAt)) return false;
  const ageDays = (now.getTime() - postedAt) / (24 * 60 * 60 * 1000);
  if (ageDays < cfg.repostMinDays) return false;
  if (posted.price <= 0 || offer.price <= 0) return false;
  const dropPct = ((posted.price - offer.price) / posted.price) * 100;
  return dropPct >= cfg.repostMinDropPct;
}

/**
 * Próximo horário de post (para logs): agora + intervalo sorteado,
 * respeitando a janela (se cair fora, empurra para a abertura seguinte).
 */
export function nextPostTime(cfg: PilotConfig, now = new Date(), random = Math.random): Date {
  const next = new Date(now.getTime() + randomIntervalMinutes(cfg, random) * 60 * 1000);
  if (isWithinWindow(cfg, next)) return next;
  // Empurra para a abertura da janela no dia seguinte (ou no mesmo dia,
  // se ainda for antes da abertura).
  const candidate = new Date(next);
  const hour = hourInSaoPaulo(candidate, cfg.timezone);
  if (hour < cfg.windowStartHour) {
    // mesmo dia: ajusta a hora local — aproximação via offset de SP (-03:00)
    const sp = new Date(candidate.getTime() - 3 * 60 * 60 * 1000);
    sp.setUTCHours(cfg.windowStartHour, 0, 0, 0);
    return new Date(sp.getTime() + 3 * 60 * 60 * 1000);
  }
  const sp = new Date(candidate.getTime() - 3 * 60 * 60 * 1000);
  sp.setUTCDate(sp.getUTCDate() + 1);
  sp.setUTCHours(cfg.windowStartHour, 0, 0, 0);
  return new Date(sp.getTime() + 3 * 60 * 60 * 1000);
}
