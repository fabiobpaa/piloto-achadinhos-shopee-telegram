/**
 * Pacote "pronto para encaminhar" ao grupo do WhatsApp — Fase 1 (manual).
 *
 * Contexto: o piloto posta ofertas no canal do Telegram (@zappaoficial)
 * pela Bot API oficial. Para o WhatsApp NÃO existe API oficial de
 * postagem em grupo (a Groups API oficial só aceita grupos de até 8
 * pessoas e exige selo verde — verificado em dez/2026, pesquisa em
 * ~/workspace/ofertas/whatsapp/pesquisa-whatsapp-2026-12-10.md). Por
 * isso a Fase 1 NÃO envia nada ao WhatsApp, não chama nenhuma API do
 * WhatsApp, não usa número pessoal, não cria conta e não custa nada —
 * ela só renderiza o pacote (texto + imagem + link) da próxima oferta
 * da fila, já formatado para copiar e encaminhar à mão ao grupo da
 * Zappa no app. (Antes era um canal; em 10/12/2026 o Fábio decidiu
 * mudar para grupo.)
 *
 * Formato do texto: texto puro do WhatsApp — sem HTML e sem Markdown do
 * Telegram. Negrito com *asteriscos*, riscado com ~til~. As mesmas
 * regras anti-enganação do Telegram valem aqui: desconto, avaliação e
 * vendas só aparecem quando o dado real existe; preço antigo riscado só
 * quando é maior que o preço atual; todo pacote carrega o selo
 * "✓ PREÇO CONFERIDO".
 *
 * Link com UTM: o link de afiliado da oferta (curto da Shopee quando
 * houver, senão o de afiliado) ganha `utm_source=whatsapp` e
 * `utm_medium=group` para medir os cliques vindos do grupo.
 * DECISÃO (2026-12-10): os UTMs vão como query string no link curto de
 * afiliado (s.shopee.com.br/<código>). A afiliação vive no caminho do
 * link curto (o código), não na query — acrescentar
 * `?utm_source=...&utm_medium=...` não muda o caminho, então o redirect
 * continua resolvendo para o mesmo produto com a mesma afiliação. No
 * pior caso o redirect descarta a query e só se perde a atribuição do
 * UTM, nunca a comissão. Por isso o link curto vai intacto (só com a
 * query acrescentada) em vez de trocar pelo link longo.
 *
 * Uso:
 *   npm run whatsapp-pack        # pacote da próxima oferta da fila
 *   npm run whatsapp-pack -- --all  # pacotes de todas as ofertas da fila
 * O CLI é somente leitura: nunca escreve em data/state.json nem altera
 * a fila — só lê o estado e imprime.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dequeue } from './queue.js';
import { DEFAULT_STATE_PATH, loadState } from './state.js';
import {
  BRAND_VERIFIED_SEAL,
  discountFromPrices,
  formatBRL,
  formatCompactNumber,
  offerLink,
  truncate,
} from './templates.js';
import type { Offer } from './types.js';

/** Origem do UTM do pacote WhatsApp (cliques vindos do grupo). */
export const WHATSAPP_UTM_SOURCE = 'whatsapp';
/** Meio do UTM do pacote WhatsApp (grupo, não mensagem 1:1). */
export const WHATSAPP_UTM_MEDIUM = 'group';

/** Título no máximo 200 caracteres (o WhatsApp não tem o limite de 1024 do Telegram). */
export const WHATSAPP_TITLE_MAX = 200;

/** Pacote pronto para encaminhar: texto copiável + imagem + link. */
export interface WhatsAppPack {
  /** Texto completo pronto para copiar (inclui link e URL da imagem). */
  text: string;
  /** URL da imagem da oferta ('' quando não há imagem válida). */
  imageUrl: string;
  /** Link de afiliado com UTM do WhatsApp ('' quando não há link válido). */
  link: string;
}

export interface WhatsAppPackOptions {
  /** Gancho da primeira linha. Padrão: `⚡ {desconto}% OFF — Zappa achou`. */
  hook?: string;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/**
 * Link do pacote: o link de afiliado da oferta + UTMs do WhatsApp.
 * Usa `&` quando o link já tem query string, `?` quando não tem.
 * Sem link http válido, devolve '' (o pacote sai sem o bloco do link,
 * como o Telegram sai sem botão quando não há link).
 */
export function whatsappLink(offer: Offer): string {
  const base = offerLink(offer);
  if (!isHttpUrl(base)) return '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}utm_source=${WHATSAPP_UTM_SOURCE}&utm_medium=${WHATSAPP_UTM_MEDIUM}`;
}

/**
 * Monta o pacote WhatsApp de uma oferta já validada/enfileirada.
 * Função pura: não altera a oferta nem a fila.
 *
 * Estrutura: gancho curto -> título em negrito -> preço -> desconto
 * (taxa oficial da Shopee) -> avaliação
 * e vendas -> selo de verificação -> CTA com link -> URL da imagem.
 */
export function formatWhatsAppPack(offer: Offer, opts: WhatsAppPackOptions = {}): WhatsAppPack {
  const discount =
    offer.discountPct > 0
      ? offer.discountPct
      : discountFromPrices(offer.originalPrice, offer.price);
  const hook =
    opts.hook ?? (discount > 0 ? `⚡ ${discount}% OFF — Zappa achou` : '⚡ Zappa achou na Shopee');
  const link = whatsappLink(offer);
  const imageUrl = isHttpUrl(offer.imageUrl) ? offer.imageUrl : '';

  const lines: string[] = [];
  lines.push(hook);
  lines.push('');
  lines.push(`*${truncate(offer.title, WHATSAPP_TITLE_MAX)}*`);
  lines.push('');
  // PREÇO HONESTO (correção 2026-12-11): a API devolve priceMin/priceMax
  // (faixa de preço das variantes) e priceDiscountRate (% da Shopee).
  // Mostrar priceMax como "de" criava desconto falso visível
  // ("R$ 31,99 por R$ 29,99 · 57% OFF"). Sem preço de lista real da API,
  // o post mostra só o preço e o % oficial da Shopee — nada inventado.
  lines.push(`*${formatBRL(offer.price)}*`);
  if (discount > 0) {
    lines.push(`💸 Desconto de ${discount}%`);
  }
  // Prova social só quando é forte (decisão de Fábio, 2026-12-11):
  // nota >= 4,9 E pelo menos mil vendidos. Abaixo disso a linha some —
  // "⭐ 4,7 · 230 vendidos" enfraquece a oferta em vez de ajudar.
  if (offer.rating >= 4.9 && offer.sold >= 1000) {
    lines.push(`⭐ ${offer.rating.toFixed(1).replace('.', ',')} · ${formatCompactNumber(offer.sold)} vendidos`);
  }
  lines.push('');
  lines.push(`${BRAND_VERIFIED_SEAL} · Preço verificado antes do envio · pode mudar na loja`);
  if (link !== '') {
    lines.push('');
    lines.push('🛒 Ver oferta na Shopee');
    lines.push(link);
  }
  if (imageUrl !== '') {
    lines.push('');
    lines.push('🖼️ Imagem:');
    lines.push(imageUrl);
  }
  return { text: lines.join('\n'), imageUrl, link };
}

/**
 * CLI: imprime o pacote da próxima oferta da fila (ou de todas, com
 * `--all`). Somente leitura: lê o estado e imprime; nunca escreve.
 * Estado via STATE_PATH (env) ou data/state.json. Fila vazia: avisa e
 * sai com 0 (não é erro — é só não haver nada para encaminhar).
 */
export function printWhatsAppPacks(argv: string[] = process.argv.slice(2)): number {
  const all = argv.includes('--all');
  const statePath = process.env.STATE_PATH ?? DEFAULT_STATE_PATH;
  const state = loadState(statePath);
  if (state.queue.length === 0) {
    console.log('Fila vazia — nenhuma oferta aguardando. Rode um ciclo do piloto para encher a fila.');
    return 0;
  }
  const sorted = [...state.queue].sort((a, b) => b.score - a.score || b.discountPct - a.discountPct);
  const packs = all ? sorted : [dequeue(state.queue).next ?? sorted[0]];
  packs.forEach((offer, i) => {
    if (i > 0) console.log('\n---\n');
    console.log(formatWhatsAppPack(offer as Offer).text);
  });
  return 0;
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isMain) {
  process.exit(printWhatsAppPacks());
}
