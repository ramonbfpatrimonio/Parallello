// ============================================================
// TEXTOS DE E-MAIL E WHATSAPP (portados de AbrirTelaEmail,
// AbrirEmailTodos, frmEmail, EnviarWhatsAppInteligente e DispararEmail7Dias)
// ============================================================
import type { ClientePainel, Titulo } from '../../shared/types';
import { fmtData, lerData, MapaConfig, montarRodape, moeda, numeroBR, addDias } from './regras';

function dataBR(iso: string | null): string {
  const d = lerData(iso);
  return d ? fmtData(d) : '-';
}

function encargos(t: Titulo): string {
  return moeda(t.juros + t.multa);
}

/** Linha da nota fiscal (só quando o título tem número de nota). */
function linhaNF(nf: string | undefined): string {
  const n = String(nf ?? '').trim();
  return n ? `Nota Fiscal: ${n}\n` : '';
}

function blocoDetalhado(t: Titulo): string {
  return (
    `Título / Documento: ${t.documento}\n` + linhaNF(t.nf) +
    `Data de Vencimento: ${dataBR(t.vencimento)}\n` +
    `Valor Original: ${moeda(t.valor)}\n` +
    `Dias em Atraso: ${t.dias} dias\n` +
    `Juros e Multa: ${encargos(t)}\n` +
    `Valor Atualizado: ${moeda(t.valorAtual)}\n\n`
  );
}

function nomeEmpresa(empresa: string): string {
  return empresa.trim() ? empresa.trim() : 'Departamento Financeiro';   // sem Dados da empresa: texto neutro
}

// ---------------------------------------------------------------- e-mail de um título, por faixa
// Os textos abaixo são o padrão do sistema. A supervisão pode trocar cada um em Modelos de mensagem.
export type ChaveFaixaEmail = 'EMAIL_A_VENCER' | 'EMAIL_PROX7' | 'EMAIL_VENCE_HOJE' | 'EMAIL_VENC_1_30' | 'EMAIL_VENC_31_60' | 'EMAIL_VENC_61_90' | 'EMAIL_VENC_90';

export function chaveFaixaEmail(faixa: string): ChaveFaixaEmail {
  switch (faixa) {
    case 'VENCE HOJE': return 'EMAIL_VENCE_HOJE';
    case 'PRÓXIMOS 7': return 'EMAIL_PROX7';
    case 'VENCIDO 1-30': return 'EMAIL_VENC_1_30';
    case 'VENCIDO 31-60': return 'EMAIL_VENC_31_60';
    case 'VENCIDO 61-90': return 'EMAIL_VENC_61_90';
    case 'VENCIDO +90': return 'EMAIL_VENC_90';
    default: return 'EMAIL_A_VENCER';
  }
}

const INTRO = 'Prezado(a) {nome},\n\nEsperamos que esta mensagem o(a) encontre bem.\n\n';
const BLOCO = 'Título / Documento: {documento}\nNota Fiscal: {nota_fiscal}\nData de Vencimento: {vencimento}\nValor Original: {valor_original}\nDias em Atraso: {dias_atraso} dias\nJuros e Multa: {juros_multa}\nValor Atualizado: {valor}\n\n--------------------------------------------------\n\n';

export const TEXTOS_FAIXA: Record<ChaveFaixaEmail, { nome: string; assunto: string; corpo: string }> = {
  EMAIL_A_VENCER: {
    nome: 'A vencer (mais de 7 dias)',
    assunto: 'Notificação de Título a Vencer',
    corpo: 'Prezado(a) {nome},\n\nInformamos que há um compromisso financeiro próximo do vencimento. Solicitamos, por gentileza, que programe o pagamento dentro do prazo estabelecido, a fim de evitar encargos por atraso.\n\nDocumento: {documento}\nNota Fiscal: {nota_fiscal}\nValor: {valor}\nVencimento: {vencimento}\n\nAgradecemos pela atenção e parceria.\n\nAtenciosamente,\n{empresa} – Contas a Receber.',
  },
  EMAIL_PROX7: {
    nome: 'Vence nos próximos 7 dias',
    assunto: 'Lembrete de Vencimento - Título(s) com vencimento em 7 dias ({vencimento}) - {empresa}',
    corpo: INTRO + 'Passamos para lembrá-lo(a) de que o(s) título(s) abaixo relacionado(s) vence(m) nos próximos dias. Antecipamos o aviso para que possa se organizar e efetuar o pagamento dentro do prazo, evitando juros, multa e demais encargos.\n\nTítulo / Documento: {documento}\nNota Fiscal: {nota_fiscal}\nData de Vencimento: {vencimento}\nValor: {valor}\n\nPor favor, entre em contato conosco caso já tenha realizado o pagamento ou para obter o boleto atualizado.',
  },
  EMAIL_VENCE_HOJE: {
    nome: 'Vence hoje',
    assunto: 'Lembrete de Vencimento - Título(s) com vencimento hoje ({vencimento}) - {empresa}',
    corpo: INTRO + 'Passamos para lembrá-lo(a) de que o(s) título(s) abaixo relacionado(s) vence(m) hoje, {vencimento}. Solicitamos a gentileza de efetuar o pagamento até o final do dia para evitar a incidência de juros, multa e demais encargos previstos.\n\nTítulo / Documento: {documento}\nNota Fiscal: {nota_fiscal}\nData de Vencimento: {vencimento}\nValor: {valor}\n\nJá pagou? Por favor, desconsidere este aviso e envie o comprovante em resposta a este e-mail para que possamos dar baixa no título.',
  },
  EMAIL_VENC_1_30: {
    nome: 'Vencido de 1 a 30 dias',
    assunto: 'Aviso de Título em Atraso (1 a 30 dias) - {empresa}',
    corpo: INTRO + 'Identificamos que o(s) título(s) abaixo relacionado(s) encontra(m)-se em atraso, conforme detalhamento:\n\n' + BLOCO + 'O atraso é de 1 a 30 dias, período em que ainda é possível regularizar a situação de forma amigável. Solicitamos a gentileza de efetuar o pagamento até {prazo} ou entrar em contato conosco.',
  },
  EMAIL_VENC_31_60: {
    nome: 'Vencido de 31 a 60 dias',
    assunto: 'Aviso de Título em Atraso (31 a 60 dias) - {empresa}',
    corpo: INTRO + 'Identificamos que o(s) título(s) abaixo relacionado(s) encontra(m)-se com um atraso considerável (entre 31 e 60 dias), conforme detalhamento:\n\n' + BLOCO + 'Solicitamos a gentileza de efetuar o pagamento ou entrar em contato conosco para negociarmos a regularização e evitar maiores transtornos.',
  },
  EMAIL_VENC_61_90: {
    nome: 'Vencido de 61 a 90 dias',
    assunto: 'URGENTE: Título em Atraso (61 a 90 dias) - {empresa}',
    corpo: INTRO + 'Identificamos que o(s) título(s) abaixo relacionado(s) encontra(m)-se com um atraso crítico (entre 61 e 90 dias), conforme detalhamento:\n\n' + BLOCO + 'Solicitamos a regularização imediata para evitar a inclusão do nome nos órgãos de proteção ao crédito (SPC/SERASA) e demais medidas cabíveis.',
  },
  EMAIL_VENC_90: {
    nome: 'Vencido há mais de 90 dias',
    assunto: 'Notificação Extrajudicial - Título em Atraso (+90 dias) - {empresa}',
    corpo: INTRO + 'Vimos, por meio deste, notificá-lo(a) formalmente sobre a existência de título(s) em aberto em nosso sistema, conforme detalhamento abaixo:\n\n' + BLOCO +
      'SITUAÇÃO ATUAL\nIdentificamos que o referido título encontra-se em atraso há mais de 90 (noventa) dias, sem que tenhamos recebido qualquer manifestação ou proposta de regularização por parte de V.Sa., apesar das tentativas anteriores de contato.\n\n' +
      'Diante disso, informamos que, caso o pagamento não seja efetuado no prazo de 5 (cinco) dias úteis a contar do recebimento deste e-mail, adotaremos as seguintes medidas:\n\n' +
      '- Envio do título a protesto em cartório, nos termos do art. 1º da Lei nº 9.492/1997;\n' +
      '- Inclusão do nome do(a) sacado(a) e/ou avalista(s) nos cadastros de proteção ao crédito (SPC, SERASA e demais órgãos);\n' +
      '- Negativação e restrição de crédito junto ao nosso cadastro interno e parceiros comerciais;\n' +
      '- Cobrança judicial, com acréscimo de honorários advocatícios, custas processuais e demais encargos previstos em contrato;\n' +
      '- Suspensão imediata de fornecimento de produtos/serviços e/ou cancelamento de contratos vigentes.\n\n' +
      'FORMAS DE REGULARIZAÇÃO\nPara evitar as medidas acima, solicitamos que o pagamento seja realizado via boleto atualizado ou PIX.\nPor favor, entre em contato conosco imediatamente para envio dos dados de pagamento.',
  },
};

/** Variáveis de um título para os textos/modelos de e-mail. */
export function variaveisTitulo(nome: string, t: Titulo, empresa: string, hoje: Date, link = ''): Record<string, string | number> {
  return {
    nome, documento: t.documento, nota_fiscal: String(t.nf ?? '').trim() || '-', vencimento: dataBR(t.vencimento), valor: moeda(t.valorAtual), valor_original: moeda(t.valor),
    dias_atraso: t.dias, juros_multa: encargos(t), prazo: fmtData(addDias(hoje, 5)), empresa: nomeEmpresa(empresa), link,
  };
}

function trocar(texto: string, vars: Record<string, string | number>): string {
  return texto.replace(/\{([a-z_]+)\}/gi, (m, k: string) => (vars[k.toLowerCase()] === undefined ? m : String(vars[k.toLowerCase()])));
}

/** E-mail de um título (duplo clique na coluna Ação / Situação): texto padrão da faixa do título. */
export function emailDoTitulo(
  cli: ClientePainel, t: Titulo, empresa: string, cfg: MapaConfig, valorPix: number, hoje: Date,
): { assunto: string; corpo: string; tipo: 'Cobrança' | 'Notificação'; chave: ChaveFaixaEmail } {
  const chave = chaveFaixaEmail(t.faixa);
  const vars = variaveisTitulo(cli.nome, t, empresa, hoje);
  const txt = TEXTOS_FAIXA[chave];
  return {
    assunto: trocar(txt.assunto, vars), corpo: trocar(txt.corpo, vars) + montarRodape(cfg, 'EMAIL', valorPix, hoje),
    tipo: chave === 'EMAIL_A_VENCER' ? 'Notificação' : 'Cobrança', chave,
  };
}

/** Texto "Notificação de Título a Vencer" do frmEmail (sem rodapé). */
export function textoAVencer(nome: string, doc: string, valor: string, venc: string, empresa: string, nf = '') {
  const assin = empresa.trim() ? `${empresa.trim()} – Contas a Receber.` : 'Departamento Financeiro – Contas a Receber.';
  return {
    assunto: 'Notificação de Título a Vencer',
    corpo:
      `Prezado(a) ${nome},\n\n` +
      'Informamos que há um compromisso financeiro próximo do vencimento. Solicitamos, por gentileza, que programe o pagamento dentro do prazo estabelecido, a fim de evitar encargos por atraso.\n\n' +
      `Documento: ${doc}\n` + linhaNF(nf) + `Valor: ${valor}\nVencimento: ${venc}\n\n` +
      'Agradecemos pela atenção e parceria.\n\nAtenciosamente,\n' + assin,
  };
}

/** Texto "Aviso de Vencimento Hoje" do frmEmail (sem rodapé). */
export function textoVenceHoje(nome: string, doc: string, valor: string, venc: string, empresa: string, nf = '') {
  const assin = empresa.trim() ? `${empresa.trim()} – Contas a Receber.` : 'Departamento Financeiro – Contas a Receber.';
  return {
    assunto: 'Aviso de Vencimento Hoje',
    corpo:
      `Prezado(a) ${nome},\n\n` +
      'Informamos que hoje é a data de vencimento de seu compromisso financeiro. Solicitamos, por gentileza, que realize o pagamento dentro do prazo para evitar a incidência de juros e encargos por atraso.\n\n' +
      `Documento: ${doc}\n` + linhaNF(nf) + `Valor: ${valor}\nVencimento: ${venc}\n\n` +
      'Agradecemos pela atenção e parceria.\n\nAtenciosamente,\n' + assin,
  };
}

/** E-mail com todos os títulos vencidos do cliente (botão "Email (Todos)"). */
export function emailTodosVencidos(
  cli: ClientePainel, empresa: string, cfg: MapaConfig, valorPix: number, hoje: Date,
): { assunto: string; corpo: string } | null {
  const emp = nomeEmpresa(empresa);
  const grupos: Record<string, { titulos: Titulo[]; total: number }> = {
    '+90': { titulos: [], total: 0 }, '61-90': { titulos: [], total: 0 },
    '31-60': { titulos: [], total: 0 }, '1-30': { titulos: [], total: 0 },
  };
  for (const t of cli.titulos) {
    if (!t.faixa.includes('VENCIDO')) continue;
    const g = t.faixa.includes('+90') ? '+90' : t.faixa.includes('61-90') ? '61-90' : t.faixa.includes('31-60') ? '31-60' : '1-30';
    grupos[g].titulos.push(t);
    grupos[g].total += t.valorAtual;
  }
  const qtd = Object.values(grupos).reduce((s, g) => s + g.titulos.length, 0);
  if (qtd === 0) return null;

  const tem = (k: string) => grupos[k].titulos.length > 0;
  const assunto = tem('+90')
    ? `Notificação Extrajudicial e Aviso de Débitos - ${emp}`
    : tem('61-90') ? `URGENTE: Títulos em Atraso (61 a 90 dias) - ${emp}` : `Aviso de Títulos em Aberto - ${emp}`;

  const bloco = (t: Titulo) => blocoDetalhado(t).replace(/\n\n$/, '\n') + '--------------------------------------------------\n\n';
  let msg = `Prezado(a) ${cli.nome},\n\nEsperamos que esta mensagem o(a) encontre bem.\n\n` +
    'Identificamos em nosso sistema os seguintes títulos vencidos em aberto, organizados por período:\n\n';
  const titulos: [string, string][] = [
    ['+90', '*** TÍTULOS EM ATRASO (+90 DIAS) ***'],
    ['61-90', '*** TÍTULOS VENCIDOS DE 61 A 90 DIAS ***'],
    ['31-60', '*** TÍTULOS VENCIDOS DE 31 A 60 DIAS ***'],
    ['1-30', '*** TÍTULOS VENCIDOS DE 1 A 30 DIAS ***'],
  ];
  for (const [k, cab] of titulos) {
    if (!tem(k)) continue;
    msg += `${cab}\n\n${grupos[k].titulos.map(bloco).join('')}Subtotal: R$ ${numeroBR(grupos[k].total)}\n\n`;
  }
  if (tem('+90')) {
    msg += 'SITUAÇÃO ATUAL\n' +
      'Identificamos que o(s) título(s) acima de 90 dias encontra(m)-se em atraso sem que tenhamos recebido qualquer manifestação. Caso o pagamento não seja efetuado no prazo de 5 (cinco) dias úteis, adotaremos as seguintes medidas:\n\n' +
      '- Envio do título a protesto em cartório, nos termos do art. 1º da Lei nº 9.492/1997;\n' +
      '- Inclusão do nome nos cadastros de proteção ao crédito (SPC, SERASA e demais órgãos);\n' +
      '- Negativação e restrição de crédito junto ao nosso cadastro interno;\n' +
      '- Cobrança judicial, com acréscimo de honorários advocatícios e demais encargos.\n\n';
  }
  msg += 'Solicitamos a gentileza de entrar em contato conosco ou efetuar o pagamento dos títulos em aberto para regularizarmos a situação.';
  return { assunto, corpo: msg + montarRodape(cfg, 'EMAIL', valorPix, hoje) };
}

/** Mensagem de WhatsApp com os títulos escolhidos. */
export function mensagemWhatsApp(nome: string, titulos: Titulo[], cfg: MapaConfig, valorPix: number, hoje: Date): string {
  let msg = `Olá, ${nome}!\n\nIdentificamos os seguintes títulos em aberto:\n\n`;
  for (const t of titulos) {
    msg += `Título / Documento: ${t.documento}\n` +
      `Data de Vencimento: ${dataBR(t.vencimento)}\n` +
      `Valor Original: ${moeda(t.valor)}\n` +
      `Dias em Atraso: ${t.dias} dias\n` +
      `Juros e Multa: ${encargos(t)}\n` +
      `Valor Atualizado: ${moeda(t.valorAtual)}\n\n` +
      '--------------------------------------------------\n\n';
  }
  msg += 'Por favor, entre em contato conosco para regularizarmos a situação.';
  msg += '\n' + montarRodape(cfg, 'WHATSAPP', valorPix, hoje);
  return msg;
}

/** E-mail do disparo em massa (títulos que vencem nos próximos 7 dias). */
/** E-mail em massa: títulos que vencem hoje (botão "Alerta vence hoje"). */
export function emailVenceHojeLista(
  nome: string, linhas: { doc: string; venc: Date; valor: number; nf?: string }[], empresa: string, cfg: MapaConfig, valorPix: number, hoje: Date,
): { assunto: string; corpo: string } {
  const emp = nomeEmpresa(empresa);
  const corpoTit = linhas.map((l) => `Título / Documento: ${l.doc}\n${linhaNF(l.nf)}Vencimento: ${fmtData(l.venc)} (hoje)\nValor: ${moeda(l.valor)}\n--------------------------------------------------\n`).join('\n');
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  const corpo = `Prezado(a) ${nome},\n\n` +
    `Informamos que hoje é a data de vencimento ${linhas.length > 1 ? 'dos títulos abaixo' : 'do título abaixo'}. Solicitamos, por gentileza, que o pagamento seja feito ainda hoje para evitar juros, multa e demais encargos.\n\n` +
    corpoTit + (linhas.length > 1 ? `\nTotal: ${moeda(total)}\n\n` : '\n') +
    'Se o pagamento já foi feito, por favor desconsidere este aviso. Para receber o boleto atualizado, é só responder este e-mail.\n\n' +
    `Atenciosamente,\n${emp}` + montarRodape(cfg, 'EMAIL', valorPix, hoje);
  return { assunto: `Aviso de Vencimento Hoje - ${emp}`, corpo };
}

export function emailAlerta7Dias(
  nome: string, linhas: { doc: string; venc: Date; dias: number; valor: number; nf?: string }[],
  empresa: string, cfg: MapaConfig, valorPix: number, hoje: Date,
): { assunto: string; corpo: string } {
  const emp = nomeEmpresa(empresa);
  let corpoTit = '';
  for (const l of linhas) {
    corpoTit += `Título / Documento: ${l.doc}\n${linhaNF(l.nf)}Data de Vencimento: ${fmtData(l.venc)} (${l.dias} dias)\n` +
      `Valor Original: ${moeda(l.valor)}\n--------------------------------------------------\n\n`;
  }
  const corpo = `Prezado(a) ${nome},\n\nEsperamos que esta mensagem o(a) encontre bem.\n\n` +
    'Passamos para lembrá-lo(a) de que o(s) título(s) abaixo relacionado(s) vence(m) nos próximos dias. Antecipamos o aviso para que possa se organizar e efetuar o pagamento dentro do prazo, evitando juros, multa e demais encargos.\n\n' +
    corpoTit +
    'Por favor, entre em contato conosco caso já tenha realizado o pagamento ou para obter o boleto atualizado.\n\n' +
    `Atenciosamente,\n${emp}` + montarRodape(cfg, 'EMAIL', valorPix, hoje);
  return { assunto: `Lembrete de Vencimento - Títulos a Vencer em 7 Dias - ${emp}`, corpo };
}
