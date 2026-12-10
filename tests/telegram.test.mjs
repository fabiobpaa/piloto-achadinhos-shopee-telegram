/** Telegram (Bot API): dry-run não chama a API, retry, fallback de foto, mensagem de queda. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TelegramError,
  createOfferSender,
  getMe,
  postOffer,
  sendText,
  tokenLabel,
} from '../dist/telegram.js';
import { makeOffer } from './helpers.mjs';

const TOKEN = '123456789:FAKE-TOKEN-PARA-TESTE';
const CHAT = '-1001234567890';

/** Instala um fetch fake que responde conforme a fila de respostas configurada. */
function installFetchStub(t, responder) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, body });
    return responder(calls.length, url, body);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

function okJson(result) {
  return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
}

function errJson(status, errorCode, description, retryAfter) {
  return {
    ok: false,
    status,
    json: async () => ({
      ok: false,
      error_code: errorCode,
      description,
      ...(retryAfter !== undefined ? { parameters: { retry_after: retryAfter } } : {}),
    }),
  };
}

test('tokenLabel mostra só o ID numérico do bot — o segredo nunca vai para log', () => {
  assert.equal(tokenLabel(TOKEN), 'bot:123456789');
  assert.ok(!tokenLabel(TOKEN).includes('FAKE'));
  assert.equal(tokenLabel(''), 'bot:?');
});

test('postOffer em dry-run só loga: fetch NUNCA é chamado', async (t) => {
  const calls = installFetchStub(t, () => okJson({ message_id: 1 }));
  const r = await postOffer(TOKEN, CHAT, makeOffer(), { dryRun: true });
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.equal(calls.length, 0);
});

test('postOffer real envia sendPhoto com a legenda e devolve o message_id', async (t) => {
  const calls = installFetchStub(t, () => okJson({ message_id: 7 }));
  const r = await postOffer(TOKEN, CHAT, makeOffer({ title: 'Garrafa térmica' }));
  assert.equal(r.ok, true);
  assert.equal(r.messageId, 7);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/bot123456789:FAKE-TOKEN-PARA-TESTE\/sendPhoto/);
  assert.equal(calls[0].body.photo, 'https://example.com/img.jpg');
  assert.match(calls[0].body.caption, /Garrafa térmica/);
  assert.equal(calls[0].body.parse_mode, 'HTML');
});

test('sendPhoto com 400 faz fallback para sendMessage (a oferta não se perde)', async (t) => {
  const calls = installFetchStub(t, (n) => {
    if (n === 1) return errJson(400, 400, 'Bad Request: wrong file identifier');
    return okJson({ message_id: 8 });
  });
  const r = await postOffer(TOKEN, CHAT, makeOffer());
  assert.equal(r.ok, true);
  assert.equal(r.fallback, true);
  assert.equal(r.messageId, 8);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/sendPhoto$/);
  assert.match(calls[1].url, /\/sendMessage$/);
  assert.match(calls[1].body.text, /Foto indisponível/);
});

test('429 com retry_after=0 é retentado e depois dá certo; 401 não retenta', async (t) => {
  const calls429 = installFetchStub(t, (n) => {
    if (n === 1) return errJson(429, 429, 'Too Many Requests', 0);
    return okJson({ message_id: 9 });
  });
  const r = await sendText(TOKEN, CHAT, 'oi');
  assert.equal(r.messageId, 9);
  assert.equal(calls429.length, 2);
});

test('401 lança TelegramError com o status, após 1 tentativa só', async (t) => {
  const calls = installFetchStub(t, () => errJson(401, 401, 'Unauthorized'));
  await assert.rejects(() => sendText(TOKEN, CHAT, 'oi'), (err) => {
    assert.ok(err instanceof TelegramError);
    assert.equal(err.status, 401);
    return true;
  });
  assert.equal(calls.length, 1);
});

test('getMe valida o token sem postar nada', async (t) => {
  installFetchStub(t, () => okJson({ id: 123, is_bot: true, first_name: 'Bot', username: 'bot_teste' }));
  const me = await getMe(TOKEN);
  assert.equal(me.username, 'bot_teste');
  assert.equal(me.is_bot, true);
});

test('createOfferSender repassa priceDropFrom e a legenda sai como mensagem de queda', async (t) => {
  const calls = installFetchStub(t, () => okJson({ message_id: 10 }));
  const sender = createOfferSender(TOKEN, CHAT);
  await sender(makeOffer({ price: 80, originalPrice: 99.9, discountPct: 20 }), { priceDropFrom: 100 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].body.caption, /BAIXOU DE PREÇO/);
  assert.match(calls[0].body.caption, /R\$ 100,00/);
});

test('createOfferSender sem priceDropFrom usa a mensagem normal', async (t) => {
  const calls = installFetchStub(t, () => okJson({ message_id: 11 }));
  const sender = createOfferSender(TOKEN, CHAT);
  await sender(makeOffer({ price: 49.9 }));
  assert.ok(!calls[0].body.caption.includes('BAIXOU DE PREÇO'));
});
