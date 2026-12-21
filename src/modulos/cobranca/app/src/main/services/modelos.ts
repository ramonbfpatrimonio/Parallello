// ============================================================
// MODELOS DE MENSAGEM editáveis (Supervisão → Modelos de mensagem)
// Sem modelo personalizado, o sistema usa o texto padrão de sempre.
// O rodapé (contato, dados bancários, PIX) entra no fim, ou onde estiver {rodape}.
// ============================================================
import { consultar, executar } from '../db';
import type { ChaveModelo, ModeloMensagem, Titulo } from '../../shared/types';
import { fmtData, moeda } from '../core/regras';
import { TEXTOS_FAIXA, type ChaveFaixaEmail } from '../core/mensagens';
import { exigirSupervisor } from './usuarios';

interface Info { nome: string; descricao: string; temAssunto: boolean; variaveis: string[]; assunto: string; corpo: string }

const VARS_TITULO = ['nome', 'documento', 'nota_fiscal', 'vencimento', 'valor', 'valor_original', 'dias_atraso', 'juros_multa', 'prazo', 'empresa', 'link'];
const DESC_FAIXA: Record<ChaveFaixaEmail, string> = {
  EMAIL_A_VENCER: 'E-mail de um título que vence daqui a mais de 7 dias (operador e régua).',
  EMAIL_PROX7: 'E-mail de um título que vence nos próximos 7 dias (operador e régua).',
  EMAIL_VENCE_HOJE: 'E-mail de um título que vence hoje (operador e régua).',
  EMAIL_VENC_1_30: 'E-mail de um título vencido de 1 a 30 dias (operador). {prazo} = hoje + 5 dias.',
  EMAIL_VENC_31_60: 'E-mail de um título vencido de 31 a 60 dias (operador).',
  EMAIL_VENC_61_90: 'E-mail de um título vencido de 61 a 90 dias (operador).',
  EMAIL_VENC_90: 'E-mail de um título vencido há mais de 90 dias: notificação extrajudicial (operador).',
};
const faixa = (k: ChaveFaixaEmail): Info => ({
  nome: `E-mail: ${TEXTOS_FAIXA[k].nome.toLowerCase()}`, temAssunto: true, descricao: DESC_FAIXA[k], variaveis: VARS_TITULO,
  assunto: TEXTOS_FAIXA[k].assunto, corpo: TEXTOS_FAIXA[k].corpo,
});

export const MODELOS: Record<ChaveModelo, Info> = {
  EMAIL_A_VENCER: faixa('EMAIL_A_VENCER'),
  EMAIL_PROX7: faixa('EMAIL_PROX7'),
  EMAIL_VENCE_HOJE: faixa('EMAIL_VENCE_HOJE'),
  EMAIL_VENC_1_30: faixa('EMAIL_VENC_1_30'),
  EMAIL_VENC_31_60: faixa('EMAIL_VENC_31_60'),
  EMAIL_VENC_61_90: faixa('EMAIL_VENC_61_90'),
  EMAIL_VENC_90: faixa('EMAIL_VENC_90'),
  EMAIL_TITULO: {
    nome: 'E-mail de um título (texto único, antigo)', temAssunto: true,
    descricao: 'Modelo antigo, único para todas as faixas. Só vale para a faixa que não tiver modelo próprio ligado.',
    variaveis: VARS_TITULO,
    assunto: 'Lembrete de vencimento - {documento} - {empresa}',
    corpo: 'Prezado(a) {nome},\n\nEsperamos que esta mensagem o(a) encontre bem.\n\nPassamos para lembrar do título abaixo:\n\nDocumento: {documento}\nVencimento: {vencimento}\nValor: {valor}\n\nSe já pagou, por favor desconsidere este aviso e envie o comprovante em resposta a este e-mail.\n\nAtenciosamente,\n{empresa}',
  },
  EMAIL_VENCIDOS: {
    nome: 'E-mail com vários títulos', temAssunto: true,
    descricao: 'Usado no "E-mail (todos)" do operador e na régua para títulos vencidos ou várias etapas juntas.',
    variaveis: ['nome', 'lista', 'total', 'qtd', 'empresa', 'link'],
    assunto: 'Aviso de títulos em aberto - {empresa}',
    corpo: 'Prezado(a) {nome},\n\nEsperamos que esta mensagem o(a) encontre bem.\n\nIdentificamos os seguintes títulos em aberto:\n\n{lista}\nTotal: {total}\n\nSolicitamos a gentileza de entrar em contato ou efetuar o pagamento para regularizarmos a situação.\n\nAtenciosamente,\n{empresa}',
  },
  WHATSAPP_COBRANCA: {
    nome: 'WhatsApp de cobrança', temAssunto: false,
    descricao: 'Usado no botão WhatsApp do operador e na régua automática.',
    variaveis: ['nome', 'lista', 'total', 'qtd', 'empresa', 'link'],
    assunto: '',
    corpo: 'Olá, {nome}!\n\nIdentificamos os seguintes títulos em aberto:\n\n{lista}\nTotal: *{total}*\n\nPor favor, entre em contato conosco para regularizarmos a situação.',
  },
  LEMBRETE_PARCELA: {
    nome: 'Lembrete de parcela de acordo', temAssunto: true,
    descricao: 'Enviado antes do vencimento de cada parcela de acordo (Automação).',
    variaveis: ['nome', 'parcela', 'valor', 'vencimento', 'acordo', 'empresa', 'link'],
    assunto: 'Lembrete: {parcela} do seu acordo vence em {vencimento}',
    corpo: 'Olá, {nome}!\n\nPassando para lembrar que {parcela} do seu acordo, no valor de {valor}, vence em {vencimento}.\n\nSe já pagou, desconsidere esta mensagem. Obrigado!',
  },
  AVISO_NEGATIVACAO: {
    nome: 'Aviso prévio de negativação/protesto', temAssunto: true,
    descricao: 'Enviado pela tela de Negativação e protesto antes de registrar o débito. Mantenha o {prazo}: é ele que dá ao cliente o tempo para pagar.',
    variaveis: ['nome', 'lista', 'total', 'qtd', 'prazo', 'empresa'],
    assunto: 'Aviso de débito em aberto - {empresa}',
    corpo: 'Prezado(a) {nome},\n\nConstam em aberto os títulos abaixo:\n\n{lista}\nTotal: {total}\n\nCaso o pagamento ou um acordo não seja feito até {prazo}, o débito poderá ser registrado nos órgãos de proteção ao crédito e/ou enviado a protesto.\n\nSe já pagou, desconsidere este aviso e nos envie o comprovante.\n\nAtenciosamente,\n{empresa}',
  },
};

let cache: { quando: number; mapa: Map<string, { assunto: string; corpo: string; ativo: boolean }> } | null = null;

async function personalizados(): Promise<Map<string, { assunto: string; corpo: string; ativo: boolean }>> {
  if (cache && Date.now() - cache.quando < 30000) return cache.mapa;
  const r = await consultar<{ Chave: string; Assunto: string | null; Corpo: string; Ativo: boolean }>('SELECT Chave, Assunto, Corpo, Ativo FROM dbo.Cob_Modelos').catch(() => []);
  cache = { quando: Date.now(), mapa: new Map(r.map((x) => [x.Chave, { assunto: String(x.Assunto ?? ''), corpo: String(x.Corpo ?? ''), ativo: !!x.Ativo }])) };
  return cache.mapa;
}

/** Troca {variavel} pelo valor; variáveis sem valor somem. */
export function preencher(texto: string, vars: Record<string, string | number>): string {
  return texto.replace(/\{([a-z_]+)\}/gi, (m, k: string) => {
    const v = vars[k.toLowerCase()];
    return v === undefined ? (k.toLowerCase() === 'rodape' ? m : '') : String(v);
  });
}

/** Lista de títulos para {lista}. */
export function listaTitulos(titulos: Titulo[], formato: 'EMAIL' | 'WHATSAPP'): string {
  const venc = (t: Titulo) => fmtData(new Date(t.vencimento + 'T00:00:00'));
  return titulos.map((t) => formato === 'WHATSAPP'
    ? `• ${t.documento} · venc. ${venc(t)}${t.dias > 0 ? ` (${t.dias} dias)` : ''} · *${moeda(t.valorAtual)}*`
    : `Documento: ${t.documento}${String(t.nf ?? '').trim() ? ` | Nota fiscal: ${String(t.nf).trim()}` : ''} | Vencimento: ${venc(t)}${t.dias > 0 ? ` | ${t.dias} dias de atraso` : ''} | Valor atualizado: ${moeda(t.valorAtual)}`).join('\n') + '\n';
}

/**
 * Se houver modelo personalizado ativo para a chave, monta a mensagem com ele;
 * senão devolve o texto padrão (que já vem com o rodapé).
 */
export async function aplicarModelo(
  chave: ChaveModelo | ChaveModelo[], vars: Record<string, string | number>, padrao: { assunto?: string; corpo: string }, rodape: string,
): Promise<{ assunto: string; corpo: string; personalizado: boolean }> {
  // várias chaves: vale a primeira que estiver ligada (ex.: modelo da faixa, depois o modelo único antigo)
  const p = await personalizados();
  const m = (Array.isArray(chave) ? chave : [chave]).map((k) => p.get(k)).find((x) => x && x.ativo && x.corpo.trim());
  if (!m || !m.ativo || !m.corpo.trim()) {
    const link = String(vars.link ?? '');
    const corpo = link && !padrao.corpo.includes(link) ? `${padrao.corpo}\n\nPague ou negocie pelo link: ${link}` : padrao.corpo;
    return { assunto: padrao.assunto ?? '', corpo, personalizado: false };
  }
  let corpo = preencher(m.corpo, vars);
  corpo = corpo.includes('{rodape}') ? corpo.replace('{rodape}', rodape.replace(/^\n+/, '')) : corpo + rodape;
  return { assunto: preencher(m.assunto || padrao.assunto || '', vars), corpo, personalizado: true };
}

export async function listarModelos(): Promise<ModeloMensagem[]> {
  exigirSupervisor();
  cache = null;
  const p = await personalizados();
  // o modelo único antigo só aparece se alguém já o usa
  return (Object.keys(MODELOS) as ChaveModelo[]).filter((k) => k !== 'EMAIL_TITULO' || p.get(k)?.ativo).map((k) => {
    const i = MODELOS[k];
    const c = p.get(k);
    return {
      chave: k, nome: i.nome, descricao: i.descricao, temAssunto: i.temAssunto, variaveis: [...i.variaveis, 'rodape'],
      assunto: c?.assunto || i.assunto, corpo: c?.corpo || i.corpo, personalizado: !!c?.ativo,
      assuntoPadrao: i.assunto, corpoPadrao: i.corpo,
    };
  });
}

export async function salvarModelo(chave: ChaveModelo, assunto: string, corpo: string, ativo: boolean): Promise<string> {
  const s = exigirSupervisor();
  if (!MODELOS[chave]) throw new Error('Modelo desconhecido.');
  if (ativo && String(corpo ?? '').trim().length < 20) throw new Error('O texto do modelo está muito curto.');
  const desconhecidas = [...String(`${assunto} ${corpo}`).matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1].toLowerCase())
    .filter((v) => v !== 'rodape' && !MODELOS[chave].variaveis.includes(v));
  if (desconhecidas.length) throw new Error(`Variável que não existe neste modelo: {${[...new Set(desconhecidas)].join('}, {')}}.`);
  await executar(`
    UPDATE dbo.Cob_Modelos SET Assunto = @a, Corpo = @c, Ativo = @at, AlteradoPor = @u, AlteradoEm = GETDATE() WHERE Chave = @k;
    IF @@ROWCOUNT = 0 INSERT INTO dbo.Cob_Modelos (Chave, Assunto, Corpo, Ativo, AlteradoPor, AlteradoEm) VALUES (@k, @a, @c, @at, @u, GETDATE())`,
  { k: chave, a: String(assunto ?? '').trim() || null, c: String(corpo ?? ''), at: ativo ? 1 : 0, u: s.nome });
  cache = null;
  return ativo ? 'Modelo salvo e em uso.' : 'Modelo desligado: o sistema volta a usar o texto padrão.';
}
