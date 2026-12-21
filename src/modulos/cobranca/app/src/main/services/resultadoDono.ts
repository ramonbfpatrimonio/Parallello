// ============================================================
// RESULTADO PARA O DONO: uma tela (e um e-mail no dia 1º) com o que a cobrança trouxe no mês,
// comparado com o mês anterior e com como a empresa estava antes de usar o sistema.
// Usa os mesmos cálculos do relatório da semana e da tela "Evolução desde o início".
// ============================================================
import { consultar } from '../db';
import { moeda } from '../core/regras';
import { numerosDoPeriodo } from './desempenho';
import { calcularEvolucao } from './evolucao';
import { enviarEmailHtml } from './email';
import { lerAutomacao } from './automacao';
import { gravarValorSistema, lerValorSistema } from './configuracoes';
import { exigirSupervisor } from './usuarios';
import type { ResultadoDono } from '../../shared/types';

const CHAVE_CUSTO = 'Resultado: custo mensal do sistema (R$)';
const CHAVE_EMAILS = 'Resultado: e-mails do dono';
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const n = (v: unknown) => { const x = Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(x) ? x : 0; };
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Números do mês (mes 1-12). Sem exigir login: o e-mail automático também usa. */
export async function calcularResultado(ano: number, mes: number): Promise<ResultadoDono> {
  const ini = new Date(ano, mes - 1, 1);
  const fim = new Date(ano, mes, 1);
  const iniAnt = new Date(ano, mes - 2, 1);
  const hoje = new Date();
  const mesAtual = hoje >= ini && hoje < fim;
  const [atual, anterior, evol, ac, reg, custoTxt, emails] = await Promise.all([
    numerosDoPeriodo(ini, fim),
    numerosDoPeriodo(iniAnt, ini),
    calcularEvolucao('').catch(() => null),
    consultar<{ Q: number; V: number }>(`
      SELECT COUNT(*) AS Q, ISNULL(SUM(TotalPagar), 0) AS V FROM dbo.Cob_Acordos
      WHERE DataHora >= @ini AND DataHora < @fim AND Status <> 'CANCELADO'`, { ini, fim }).catch(() => []),
    consultar<{ R: number; C: number }>(`
      SELECT COUNT(*) AS R, COUNT(DISTINCT CodCliente) AS C FROM dbo.Cob_Historico
      WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim`, { ini, fim }).catch(() => []),
    lerValorSistema(CHAVE_CUSTO).catch(() => ''),
    lerValorSistema(CHAVE_EMAILS).catch(() => ''),
  ]);
  const custo = n(custoTxt);
  const somaOps = (k: 'promessas' | 'cumpridas' | 'quebradas' | 'valorPromessas') => atual.operadores.reduce((a, o) => a + (o[k] ?? 0), 0);
  const r = evol?.resumo;
  return {
    rotulo: `${MESES[mes - 1]} de ${ano}`, ano, mes, parcial: mesAtual,
    recebido: atual.recebido, recuperado: atual.recuperado,
    recuperadoMesAnterior: anterior.recuperado, recebidoMesAnterior: anterior.recebido,
    acordos: Number(ac[0]?.Q ?? 0), valorAcordos: Number(ac[0]?.V ?? 0),
    registros: Number(reg[0]?.R ?? 0), clientesContatados: Number(reg[0]?.C ?? 0),
    promessas: somaOps('promessas'), promessasCumpridas: somaOps('cumpridas'), promessasQuebradas: somaOps('quebradas'),
    custoMensal: custo, retorno: custo > 0 ? atual.recuperado / custo : 0,
    operadores: [...atual.operadores].sort((a, b) => b.recuperado - a.recuperado).slice(0, 5)
      .map((o) => ({ operador: o.operador, recuperado: o.recuperado, registros: o.registros })),
    inicioUso: evol?.inicio ?? '', diasDeUso: evol?.diasDeUso ?? 0,
    vencidoInicio: r?.vencidoInicio ?? 0, vencidoHoje: r?.vencidoHoje ?? 0,
    mais90Inicio: r?.mais90Inicio ?? 0, mais90Hoje: r?.mais90Hoje ?? 0,
    recebidoMesAntes: r?.recebidoMesAntes ?? 0, recebidoMesDepois: r?.recebidoMesDepois ?? 0,
    recuperadoTotal: r?.recuperadoTotal ?? 0,
    emails: emails.trim(),
  };
}

export async function resultadoDono(ano: number, mes: number): Promise<ResultadoDono> {
  exigirSupervisor();
  const hoje = new Date();
  const a = Number(ano) || hoje.getFullYear();
  const m = Math.min(12, Math.max(1, Number(mes) || hoje.getMonth() + 1));
  return calcularResultado(a, m);
}

export async function salvarConfigResultado(custo: string, emails: string): Promise<string> {
  exigirSupervisor();
  const c = String(custo ?? '').trim();
  if (c && !(n(c) >= 0)) throw new Error('Custo mensal inválido.');
  const lista = String(emails ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (!lista.every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new Error('Confira os e-mails (separe por vírgula).');
  await gravarValorSistema(CHAVE_CUSTO, c);
  await gravarValorSistema(CHAVE_EMAILS, lista.join(', '));
  return 'Configuração do resultado salva.';
}

const variacao = (a: number, b: number) => (b > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs(((a - b) / b) * 100).toFixed(0)}%` : '');

export function htmlResultado(d: ResultadoDono): { assunto: string; html: string; texto: string } {
  const card = (rot: string, valor: string, sub = '') =>
    `<td style="padding:10px 12px;border:1px solid #E2E7EE;border-radius:8px;vertical-align:top;width:33%"><div style="font-size:12px;color:#5B6B82">${esc(rot)}</div>`
    + `<div style="font-size:20px;font-weight:700;color:#1C2B45;margin-top:2px">${esc(valor)}</div>${sub ? `<div style="font-size:12px;color:#5B6B82;margin-top:2px">${esc(sub)}</div>` : ''}</td>`;
  const bloco = (t: string, corpo: string) => `<h3 style="margin:22px 0 8px;font-size:15px;color:#1C2B45;border-bottom:1px solid #E2E7EE;padding-bottom:4px">${esc(t)}</h3>${corpo}`;
  const linha = (a: string, b: string) => `<tr><td style="padding:4px 8px;color:#3A4A60">${esc(a)}</td><td style="padding:4px 8px;text-align:right;font-weight:600">${esc(b)}</td></tr>`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:680px;color:#1C2B45">
    <h2 style="margin:0 0 4px">Resultado da cobrança · ${esc(d.rotulo)}${d.parcial ? ' (até hoje)' : ''}</h2>
    <div style="color:#5B6B82;font-size:13px">${d.inicioUso ? `Usando o sistema desde ${esc(d.inicioUso)} (${d.diasDeUso} dias).` : ''}</div>
    <table style="width:100%;border-collapse:separate;border-spacing:6px;margin-top:12px"><tr>
      ${card('Recuperado pela cobrança', moeda(d.recuperado), `${variacao(d.recuperado, d.recuperadoMesAnterior)} vs. mês anterior (${moeda(d.recuperadoMesAnterior)})`)}
      ${card('Acordos fechados', `${d.acordos}`, moeda(d.valorAcordos))}
      ${card(d.custoMensal > 0 ? 'Retorno sobre o custo' : 'Recebido no mês', d.custoMensal > 0 ? `${d.retorno.toFixed(1)}x` : moeda(d.recebido), d.custoMensal > 0 ? `cada R$ 1 do sistema trouxe ${moeda(d.retorno)}` : '')}
    </tr></table>
    ${bloco('Antes e depois do sistema', `<table style="width:100%;border-collapse:collapse">
      ${linha('Vencido em aberto no início → hoje', `${moeda(d.vencidoInicio)} → ${moeda(d.vencidoHoje)}`)}
      ${linha('Vencido há mais de 90 dias no início → hoje', `${moeda(d.mais90Inicio)} → ${moeda(d.mais90Hoje)}`)}
      ${linha('Recebido de títulos vencidos por mês: antes → depois', `${moeda(d.recebidoMesAntes)} → ${moeda(d.recebidoMesDepois)}`)}
      ${linha('Recuperado pela cobrança desde o início', moeda(d.recuperadoTotal))}</table>`)}
    ${bloco('Trabalho da equipe no mês', `<table style="width:100%;border-collapse:collapse">
      ${linha('Cobranças registradas', `${d.registros}`)}
      ${linha('Clientes contatados', `${d.clientesContatados}`)}
      ${linha('Promessas de pagamento (cumpridas / quebradas)', `${d.promessas} (${d.promessasCumpridas} / ${d.promessasQuebradas})`)}</table>`)}
    ${d.operadores.length ? bloco('Quem mais recuperou', `<table style="width:100%;border-collapse:collapse">${d.operadores.map((o) => linha(o.operador, `${moeda(o.recuperado)} · ${o.registros} registros`)).join('')}</table>`) : ''}
    <p style="font-size:12px;color:#5B6B82;margin-top:18px">Recuperado pela cobrança = títulos pagos depois do vencimento e depois de uma cobrança registrada no sistema (mesma regra da tela Evolução). E-mail automático do sistema de cobrança.</p>
  </div>`;
  const texto = `Resultado da cobrança · ${d.rotulo}\nRecuperado: ${moeda(d.recuperado)} (mês anterior ${moeda(d.recuperadoMesAnterior)})\n`
    + `Acordos: ${d.acordos} (${moeda(d.valorAcordos)})\nVencido: ${moeda(d.vencidoInicio)} no início → ${moeda(d.vencidoHoje)} hoje\n`
    + `Recuperado desde o início: ${moeda(d.recuperadoTotal)}`;
  return { assunto: `Resultado da cobrança · ${d.rotulo} · recuperado ${moeda(d.recuperado)}`, html, texto };
}

/** Envia o resultado de um mês (padrão: o mês passado) para os e-mails do dono (ou os do resumo diário). */
export async function enviarResultado(ano?: number, mes?: number): Promise<string> {
  const hoje = new Date();
  const ref = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const d = await calcularResultado(ano ?? ref.getFullYear(), mes ?? ref.getMonth() + 1);
  const cfg = await lerAutomacao();
  const para = (d.emails || cfg.resumo.destinatarios).split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (!para.length) throw new Error('Informe o e-mail do dono na tela "Resultado gerencial" (ou os destinatários do resumo em Automação).');
  const e = htmlResultado(d);
  await enviarEmailHtml(para.join(', '), e.assunto, e.texto, e.html);
  return `Resultado de ${d.rotulo} enviado para ${para.join(', ')}.`;
}

/** Botão "Enviar por e-mail" da tela (mês escolhido). */
export async function enviarResultadoAgora(ano: number, mes: number): Promise<string> {
  exigirSupervisor();
  return enviarResultado(Number(ano), Number(mes));
}
