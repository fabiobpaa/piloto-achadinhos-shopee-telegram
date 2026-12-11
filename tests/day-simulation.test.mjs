/**
 * Simulação de um dia inteiro (07h–22h America/Sao_Paulo) com relógio
 * simulado e mock da Shopee — NUNCA dados reais nem chamadas de rede.
 *
 * Prova: nenhum item postado 2 vezes, teto de 20/dia respeitado, nenhum
 * post fora da janela, intervalo de 25–45 min entre posts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadState } from '../dist/state.js';
import { runCycle } from '../dist/run.js';
import {
  MockShopeeClient,
  makeOffer,
  makeTempDir,
  mulberry32,
  setupPaths,
  spDate,
  testConfig,
} from './helpers.mjs';

/** 60 títulos de produtos distintos (token sets bem diferentes entre si). */
const TITULOS = [
  'Garrafa térmica inox 1 litro preta',
  'Fone de ouvido bluetooth sem fio',
  'Luminária LED de mesa articulada',
  'Mochila impermeável para notebook 15 polegadas',
  'Tapete de yoga antiderrapante 6mm',
  'Cafeteira elétrica italiana 600ml',
  'Kit pincéis de maquiagem 12 peças',
  'Relógio digital esportivo à prova d\'água',
  'Caixa organizadora de acrílico para banheiro',
  'Ventilador portátil USB recarregável',
  'Panela de pressão elétrica digital',
  'Tênis de corrida leve respirável',
  'Cadeira gamer ergonômica reclinável',
  'Aspirador de pó robô inteligente',
  'Liquidificador potente 1400W',
  'Luminária solar para jardim',
  'Bolsa transversal feminina couro sintético',
  'Suporte articulado para monitor',
  'Fritadeira elétrica sem óleo 4 litros',
  'Escova secadora alisadora 3 em 1',
  'Kit ferramentas 46 peças com maleta',
  'Colchão de solteiro espuma D33',
  'Cafeteira espresso portátil manual',
  'Câmera de segurança wifi giratória',
  'Travesseiro viscoelástico cervical',
  'Bicicleta aro 29 câmbio shimano',
  'Projetor portátil full hd android',
  'Sanduicheira grill antiaderente',
  'Mala de viagem rígida com rodinhas',
  'Caixa de som inteligente com assistente de voz',
  'Kit 6 potes herméticos de vidro',
  'Secador de cabelo profissional 2200W',
  'Mesa dobrável para notebook com cooler',
  'Kit jardinagem 10 ferramentas aço inox',
  'Fone gamer com microfone rgb',
  'Relógio smartwatch monitor cardíaco',
  'Purificador de água gelada bivolt',
  'Chapinha alisadora cerâmica bivolt',
  'Organizador de sapatos 10 andares',
  'Panela wok antiaderente 28cm',
  'Teclado mecânico gamer retroiluminado',
  'Mouse sem fio ergonômico silencioso',
  'Abajur de mesa com controle remoto',
  'Kit 4 toalhas de banho algodão',
  'Chaleira elétrica inox 1,7 litro',
  'Bicicleta infantil aro 16 com rodinhas',
  'Cortina blackout para quarto 2,80m',
  'Espelho de corpo inteiro com led',
  'Kit churrasco 12 peças inox',
  'Cafeteira coador de vidro permanente',
  'Ferro de passar a vapor vertical',
  'Mini geladeira portátil 12 litros',
  'Kit costura completo 100 peças',
  'Prancha de stand up paddle inflável',
  'Barraca de camping 4 pessoas',
  'Mochila de hidratação para trilha',
  'Lanterna de cabeça recarregável led',
  'Kit academia em casa halteres 20kg',
  'Capa de chuva impermeável motoqueiro',
  'Balança digital de cozinha 10kg',
];

/** Pool simulado: 40 ofertas fortes (passam filtro+score) e 20 fracas (não passam). */
function buildPool() {
  const rand = mulberry32(20261209);
  // Categorias variadas (20): a regra de diversidade (máx. 2 por categoria
  // na fila e por dia) precisa de um pool realista — um pool de categoria
  // única travaria o dia em 2 posts, o que não representa a operação real.
  const CATEGORIAS = [
    'garrafa térmica', 'fone de ouvido', 'iluminação', 'mochila', 'fitness',
    'cozinha', 'beleza', 'smartwatch', 'organizador', 'eletrônicos',
    'panela', 'tênis', 'casa', 'café', 'ferramentas',
    'pet', 'decoração', 'livros', 'papelaria', 'brinquedos',
  ];
  const pool = [];
  for (let i = 0; i < 40; i++) {
    const price = 50 + Math.floor(rand() * 250);
    const rate = 10 + Math.floor(rand() * 6);
    const originalPrice = Math.round(price / (1 - (0.4 + rand() * 0.2)));
    const categoria = CATEGORIAS[i % CATEGORIAS.length];
    pool.push(makeOffer({
      itemId: String(1000 + i),
      title: TITULOS[i],
      price,
      originalPrice,
      discountPct: Math.round((1 - price / originalPrice) * 100),
      rating: 4.7 + Math.floor(rand() * 4) / 10,
      sold: 1000 + Math.floor(rand() * 19000),
      commissionRate: rate,
      commission: Math.round(((price * rate) / 100) * 100) / 100,
      keyword: categoria,
      category: categoria,
    }));
  }
  for (let i = 0; i < 20; i++) {
    // Fracas: desconto baixo, nota baixa, poucas vendas ou preço fora da faixa.
    pool.push(makeOffer({
      itemId: String(2000 + i),
      title: TITULOS[40 + i],
      price: i % 3 === 0 ? 5 : 100 + i,
      originalPrice: 120 + i,
      discountPct: 10 + (i % 3) * 5,
      rating: 3.5 + (i % 9) / 10,
      sold: 10 + i * 3,
      commissionRate: 5,
      commission: 1,
    }));
  }
  return pool;
}

test('simulação do dia inteiro: 07h–22h, 1 ciclo a cada 15 min (cron), mock Shopee + sender fake', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const cfg = testConfig();
  const pool = buildPool();
  const client = new MockShopeeClient({ search: pool });
  const posts = []; // { itemId, at: Date, price }
  let tick = null;
  const sender = async (offer) => {
    posts.push({ itemId: offer.itemId, title: offer.title, at: new Date(tick), price: offer.price });
  };

  // 07:00 → 22:00 SP, passo de 15 min = 61 ciclos (o das 22:00 prova que nada posta fora).
  const start = spDate(2026, 12, 10, 7, 0);
  const totals = { cycles: 0, found: 0, filtered: 0, queued: 0, posted: 0, discarded: 0 };
  const intervalosSorteadosMin = [];
  for (let step = 0; step <= 60; step++) {
    tick = new Date(start.getTime() + step * 15 * 60 * 1000);
    const r = await runCycle({ ...paths, now: tick, log: () => {}, cfg, client, sender });
    totals.cycles += 1;
    totals.found += r.found;
    totals.filtered += r.filtered;
    totals.queued += r.queued;
    totals.posted += r.posted;
    totals.discarded += r.discarded;
    if (r.posted === 1) {
      const state = loadState(paths.statePath);
      const sorteadoMin = (new Date(state.nextPostAfter).getTime() - tick.getTime()) / 60000;
      intervalosSorteadosMin.push({ sorteadoMin, nextPostAfter: state.nextPostAfter, tick: tick.toISOString() });
    }
  }

  const state = loadState(paths.statePath);

  // 1. Nenhum item postado 2 vezes.
  const ids = posts.map((p) => p.itemId);
  assert.equal(new Set(ids).size, ids.length, 'item postado 2 vezes!');

  // 2. Teto de 20/dia respeitado. O número exato varia (18–20) porque o
  // intervalo sorteado (25–45 min) é quantizado nos ticks de 15 min do
  // cron: gaps reais de 30 ou 45 min (média 41,25 min) em 900 min de
  // janela. O teto é provado separadamente (ver run-cycle.test.mjs:
  // com 20 posts no dia, o ciclo não posta).
  assert.ok(posts.length >= 18 && posts.length <= 20, `posts no dia: ${posts.length}`);
  assert.equal(totals.posted, posts.length);
  assert.equal(state.postsToday.count, posts.length);
  assert.equal(state.postsToday.date, '2026-12-10');

  // 3. Nenhum post fora da janela 07:00–22:00.
  for (const p of posts) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(p.at));
    assert.ok(hour >= 7 && hour < 22, `post fora da janela às ${hour}h`);
  }

  // 4. Intervalo entre posts: cada sorteio 25–45 min — exceto o último
  // post do dia, cujo próximo horário é empurrado para 07:00 do dia
  // seguinte (nextPostTime respeita a janela); o intervalo real >= 25 min.
  assert.equal(intervalosSorteadosMin.length, posts.length);
  for (const { sorteadoMin, nextPostAfter } of intervalosSorteadosMin) {
    const ehEmpurraoParaAmanha = nextPostAfter === spDate(2026, 12, 11, 7, 0).toISOString();
    assert.ok(
      (sorteadoMin >= 25 && sorteadoMin <= 45) || ehEmpurraoParaAmanha,
      `intervalo sorteado ${sorteadoMin} min fora de 25–45 (e não é o empurrão para 07:00 do dia seguinte)`,
    );
  }
  for (let i = 1; i < posts.length; i++) {
    const gapMin = (posts[i].at.getTime() - posts[i - 1].at.getTime()) / 60000;
    assert.ok(gapMin >= 25, `posts com ${gapMin} min de intervalo (< 25)`);
  }

  // 5. Nada foi descartado por revalidação (preços simulados estáveis).
  assert.equal(totals.discarded, 0);
  // 6. As 20 ofertas fracas nunca entraram na fila (filtradas em todos os ciclos).
  assert.ok(totals.filtered > 0);
  // 7. Nenhuma oferta fraca foi postada.
  for (const p of posts) {
    assert.ok(!p.itemId.startsWith('2'), `oferta fraca ${p.itemId} foi postada!`);
  }
  // 8. O estado final ainda tem fila (ofertas fortes restantes) — nada se perdeu.
  assert.equal(state.queue.length, 40 - posts.length);
  assert.equal(state.paused, false);
  assert.equal(state.failures, 0);

  // Resumo para o relatório de testes (números da simulação).
  console.log(JSON.stringify({
    simulacaoDiaInteiro: {
      ciclos: totals.cycles,
      encontradosPorCiclo: 60,
      encontradosTotal: totals.found,
      filtradosTotal: totals.filtered,
      enfileiradosTotal: totals.queued,
      postados: totals.posted,
      descartadosRevalidacao: totals.discarded,
      primeiroPost: posts[0].at.toISOString(),
      ultimoPost: posts[posts.length - 1].at.toISOString(),
      menorIntervaloMin: Math.min(...posts.slice(1).map((p, i) => (p.at - posts[i].at) / 60000)),
      maiorIntervaloMin: Math.max(...posts.slice(1).map((p, i) => (p.at - posts[i].at) / 60000)),
      intervaloSorteadoMin: Math.min(...intervalosSorteadosMin.map((x) => x.sorteadoMin)),
      intervaloSorteadoMax: Math.max(...intervalosSorteadosMin.filter((x) => x.sorteadoMin <= 45).map((x) => x.sorteadoMin)),
      filaRestante: state.queue.length,
    },
  }));
});
