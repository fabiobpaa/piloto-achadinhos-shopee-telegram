/** Comandos do bot: /status /fila /pausar /retomar /agora (admin vs não-admin). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCommand, parseCommand } from '../dist/commands.js';
import { emptyState } from '../dist/state.js';
import { makeOffer, spDate, testConfig } from './helpers.mjs';

const CFG = testConfig();

function ctx(overrides = {}) {
  const state = emptyState();
  state.postsToday = { date: '2026-12-10', count: 3 };
  state.lastRunAt = '2026-12-10T12:00:00.000Z';
  return {
    isAdmin: true,
    state,
    queue: [],
    cfg: CFG,
    now: spDate(2026, 12, 10, 10, 0),
    ...overrides,
  };
}

test('parseCommand extrai o comando e ignora @nomedobot e maiúsculas', () => {
  assert.deepEqual(parseCommand('/status@MeuBot extra'), { command: '/status', args: ['extra'] });
  assert.deepEqual(parseCommand('  /PAUSAR  '), { command: '/pausar', args: [] });
});

test('/status mostra posts do dia, fila, pausa, falhas e último ciclo', () => {
  const r = handleCommand('/status', ctx({ queue: [makeOffer(), makeOffer({ itemId: '2' })] }));
  assert.equal(r.action, 'none');
  assert.match(r.reply, /3\/20/);
  assert.match(r.reply, /Fila:.*<b>2<\/b> oferta/);
  assert.match(r.reply, /Pausado:.*não/);
  assert.match(r.reply, /7:00–22:00/);
});

test('/fila: vazia avisa; com ofertas lista as 5 primeiras e conta o resto', () => {
  assert.match(handleCommand('/fila', ctx()).reply, /fila está vazia/);
  const queue = Array.from({ length: 7 }, (_, i) => makeOffer({ itemId: String(100 + i), title: `Produto ${i}` }));
  const r = handleCommand('/fila', ctx({ queue }));
  assert.match(r.reply, /Produto 0/);
  assert.match(r.reply, /Produto 4/);
  assert.ok(!r.reply.includes('Produto 5'), 'só as 5 primeiras');
  assert.match(r.reply, /mais 2 na fila/);
});

test('/pausar e /retomar: só admin; repetição avisa sem mudar nada', () => {
  const negado = handleCommand('/pausar', ctx({ isAdmin: false }));
  assert.equal(negado.action, 'none');
  assert.match(negado.reply, /Só o admin/);

  const pausa = handleCommand('/pausar', ctx());
  assert.equal(pausa.action, 'pause');
  assert.match(pausa.reply, /pausado/);

  const jaPausado = handleCommand('/pausar', ctx({ state: { ...emptyState(), paused: true } }));
  assert.equal(jaPausado.action, 'none');
  assert.match(jaPausado.reply, /já está pausado/);

  const retoma = handleCommand('/retomar', ctx({ state: { ...emptyState(), paused: true } }));
  assert.equal(retoma.action, 'resume');
  const jaRodando = handleCommand('/retomar', ctx());
  assert.equal(jaRodando.action, 'none');
  assert.match(jaRodando.reply, /já está rodando/);
});

test('/agora: não-admin é recusado; pausado, fila vazia, fora da janela e teto bloqueiam', () => {
  const c = ctx({ queue: [makeOffer()] });
  assert.match(handleCommand('/agora', { ...c, isAdmin: false }).reply, /Só o admin/);
  assert.equal(handleCommand('/agora', { ...c, isAdmin: false }).action, 'none');

  const pausado = ctx({ queue: [makeOffer()], state: { ...emptyState(), paused: true } });
  assert.match(handleCommand('/agora', pausado).reply, /pausado/);

  const vazia = ctx({ queue: [] });
  assert.match(handleCommand('/agora', vazia).reply, /fila está vazia/);

  const fora = ctx({ queue: [makeOffer()], now: spDate(2026, 12, 10, 23, 0) });
  assert.match(handleCommand('/agora', fora).reply, /fora da janela/);

  const teto = ctx({ queue: [makeOffer()] });
  teto.state.postsToday = { date: '2026-12-10', count: 20 };
  assert.match(handleCommand('/agora', teto).reply, /teto diário/);
});

test('/agora: dentro da janela, com fila e abaixo do teto, devolve postNow', () => {
  const r = handleCommand('/agora', ctx({ queue: [makeOffer({ title: 'Garrafa térmica' })] }));
  assert.equal(r.action, 'postNow');
  assert.match(r.reply, /Garrafa térmica/);
});

test('/start, /ajuda e comando desconhecido mostram a ajuda', () => {
  for (const cmd of ['/start', '/ajuda', '/help']) {
    assert.match(handleCommand(cmd, ctx()).reply, /Comandos do piloto/);
  }
  const desconhecido = handleCommand('/banana', ctx());
  assert.equal(desconhecido.action, 'none');
  assert.match(desconhecido.reply, /não reconhecido/);
});
