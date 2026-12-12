/**
 * Setup único do canal (melhorias de 2026-12-12, a partir do plano de
 * aquisição avaliado por Fábio):
 *
 * 1. Links de convite nomeados por origem (anuncio_c/e/f/g, organico) —
 *    a landing troca o botão do Telegram conforme o utm_content, e cada
 *    entrada fica atribuível ao anúncio (join_count do link).
 * 2. Mensagem de boas-vindas fixada, se ainda não houver nenhuma fixada.
 *
 * Idempotente: links já gravados em data/invite-links.json são reusados;
 * boas-vindas só é enviada se o canal não tiver mensagem fixada.
 * Roda via workflow manual (setup-canal.yml) com os secrets do Telegram.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { config } from './config.js';
import { callBotApi, sendText } from './telegram.js';

const LINKS_PATH = 'data/invite-links.json';
const SOURCES = ['anuncio_c', 'anuncio_e', 'anuncio_f', 'anuncio_g', 'organico'];

const WELCOME = [
  '⚡ <b>Bem-vindo ao Zappa — Ofertas Shopee!</b>',
  '',
  'Aqui você recebe até <b>20 ofertas da Shopee por dia</b>, sempre com o preço conferido antes de postar. Só desconto de verdade, sem desconto inventado.',
  '',
  '🔔 Para não perder as boas, ative as notificações do canal. Se preferir, silencie e passe aqui quando quiser — as ofertas ficam no histórico.',
  '',
  '🛒 Tocou numa oferta, você compra direto na Shopee. O preço é conferido na postagem e pode mudar na loja.',
  '',
  '<b>Achou. Conferiu. Zappa.</b>',
].join('\n');

async function main(): Promise<void> {
  const { telegramBotToken: token, telegramChatId: chatId } = config;
  if (!token || !chatId) throw new Error('TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID ausentes');

  const links: Record<string, string> = existsSync(LINKS_PATH)
    ? (JSON.parse(readFileSync(LINKS_PATH, 'utf-8')) as Record<string, string>)
    : {};

  for (const source of SOURCES) {
    if (links[source]) {
      console.log(`[setup] link ${source} já existe, reusando.`);
      continue;
    }
    try {
      const result = (await callBotApi(token, 'createChatInviteLink', {
        chat_id: chatId,
        name: source,
      })) as Record<string, unknown>;
      const url = result['invite_link'];
      if (typeof url !== 'string') throw new Error('sem invite_link na resposta');
      links[source] = url;
      console.log(`[setup] link ${source} criado.`);
    } catch (err) {
      // Sem a permissão "convidar usuários via link" o bot não cria links;
      // registra e segue para as boas-vindas (Fábio libera no app).
      console.log(`[setup] link ${source} NÃO criado: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (Object.keys(links).length > 0) writeFileSync(LINKS_PATH, JSON.stringify(links, null, 2) + '\n', 'utf-8');

  const chat = (await callBotApi(token, 'getChat', { chat_id: chatId })) as Record<string, unknown>;
  if (chat['pinned_message']) {
    console.log('[setup] canal já tem mensagem fixada; boas-vindas não enviada.');
    return;
  }
  const sent = await sendText(token, chatId, WELCOME, {});
  if (!sent.messageId) throw new Error('boas-vindas enviada sem message_id');
  await callBotApi(token, 'pinChatMessage', {
    chat_id: chatId,
    message_id: sent.messageId,
    disable_notification: true,
  });
  console.log('[setup] boas-vindas enviada e fixada.');
}

main().catch((err) => {
  console.error('[setup] ERRO:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
