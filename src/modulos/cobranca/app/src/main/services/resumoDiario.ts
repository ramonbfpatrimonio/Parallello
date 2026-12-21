// ============================================================
// RESUMO DIÁRIO POR E-MAIL PARA A SUPERVISÃO
// Recebido ontem, meta do mês, promessas, acordos, agendamentos e ligações por operador.
// ============================================================
import { consultar } from '../db';
import { fmtData, moeda } from '../core/regras';
import { EXPR_RECEBIDO, sqlRecebidas } from '../erp';
import { acompanharAcordos } from './acordos';
import { agendaNaoExecutada } from './agendamentos';
import { lerAutomacao } from './automacao';
import { desempenhoMes, numerosDoPeriodo, previsaoEntrada } from './desempenho';
import { enviarEmailHtml } from './email';
import { metaLigacoes } from './configuracoes';
import { pendenciasNegativacao } from './negativacao';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pct = (v: number) => `${v.toFixed(0)}%`;

export async function montarResumoDiario(): Promise<{ assunto: string; html: string; texto: string }> {
  const hoje = new Date();
  const ontem = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1);
  const recebidas = await sqlRecebidas();
  const [rec, ligs, dm, acs, nao] = await Promise.all([
    consultar<{ Base: string; Qtd: number; Valor: number }>(`
      SELECT R.[Base], COUNT(*) AS Qtd, ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS Valor FROM ${recebidas} AS R
      WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim GROUP BY R.[Base]`, { ini: ontem, fim: new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()) }),
    consultar<{ Usuario: string; Registros: number; Clientes: number }>(`
      SELECT LTRIM(RTRIM(Usuario)) AS Usuario, COUNT(*) AS Registros, COUNT(DISTINCT CodCliente) AS Clientes
      FROM dbo.Cob_Historico WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim
      GROUP BY LTRIM(RTRIM(Usuario)) ORDER BY COUNT(*) DESC`, { ini: ontem, fim: new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()) }),
    desempenhoMes(),
    acompanharAcordos(),
    agendaNaoExecutada(false).catch(() => []),
  ]);
  const metaLig = await metaLigacoes();
  const neg = await pendenciasNegativacao().catch(() => ({ baixar: 0, prontos: 0 }));
  const totRec = rec.reduce((s, r) => s + Number(r.Valor), 0);
  const qtdRec = rec.reduce((s, r) => s + Number(r.Qtd), 0);
  const meta = dm.metas[0];
  const quebradasOntem = dm.linhas.filter((l) => l.status === 'QUEBRADA');
  const promHoje = dm.linhas.filter((l) => l.status === 'ABERTA' && l.dataPrometida === fmtData(hoje));
  const acQuebrados = acs.filter((a) => a.status === 'QUEBRADO');
  const acAtrasados = acs.filter((a) => a.status === 'ATRASADO');

  const bloco = (titulo: string, corpo: string) =>
    `<h3 style="margin:22px 0 8px;font-size:15px;color:#1C2B45;border-bottom:1px solid #E2E7EE;padding-bottom:4px">${esc(titulo)}</h3>${corpo}`;
  const linha = (rot: string, val: string, destaque = false) =>
    `<tr><td style="padding:3px 16px 3px 0;color:#5B6B7F">${esc(rot)}</td><td style="padding:3px 0;text-align:right;${destaque ? 'font-weight:600;' : ''}">${esc(val)}</td></tr>`;
  const tabela = (cab: string[], linhas: string[][]) => linhas.length
    ? `<table style="border-collapse:collapse;font-size:13px;min-width:420px"><tr>${cab.map((c, i) => `<th style="text-align:${i ? 'right' : 'left'};padding:4px 10px;background:#F1F4F8;font-weight:600">${esc(c)}</th>`).join('')}</tr>`
      + linhas.map((l) => `<tr>${l.map((c, i) => `<td style="padding:4px 10px;border-bottom:1px solid #EEF1F5;text-align:${i ? 'right' : 'left'}">${esc(c)}</td>`).join('')}</tr>`).join('') + '</table>'
    : '<p style="color:#5B6B7F;margin:0">Nada a mostrar.</p>';

  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1F2A37;max-width:720px">
  <h2 style="margin:0 0 4px;font-size:19px">Resumo da cobrança · ${fmtData(hoje)}</h2>
  <p style="margin:0;color:#5B6B7F">Movimento de ${fmtData(ontem)} e situação do mês ${esc(dm.mes)}.</p>
  ${bloco('Recebimentos', `<table style="font-size:14px">${linha(`Recebido em ${fmtData(ontem)}`, `${moeda(totRec)} (${qtdRec} título(s))`, true)}
    ${rec.length > 1 ? rec.map((r) => linha(`  ${r.Base}`, moeda(Number(r.Valor)))).join('') : ''}
    ${linha('Recebido no mês', moeda(meta.realizado), true)}
    ${meta.meta > 0 ? linha('Meta do mês', `${moeda(meta.meta)} · ${pct(meta.perc)} atingido`) + linha('Falta', `${moeda(meta.falta)} · ${moeda(meta.porDiaUtil)} por dia útil (${dm.diasUteisRestantes} dia(s))`) : ''}
    ${linha('Recuperado pela cobrança no mês', moeda(dm.recuperado.valor))}</table>`)}
  ${bloco('Promessas de pagamento (mês)', `<table style="font-size:14px">
    ${linha('Feitas', `${dm.promessas.feitas} · ${moeda(dm.promessas.valorFeitas)}`)}
    ${linha('Cumpridas', `${dm.promessas.cumpridas} · ${moeda(dm.promessas.valorCumpridas)}`)}
    ${linha('Quebradas', `${dm.promessas.quebradas} · ${moeda(dm.promessas.valorQuebradas)}`, dm.promessas.quebradas > 0)}
    ${linha('Vencem hoje', `${promHoje.length} · ${moeda(promHoje.reduce((s, l) => s + l.valor, 0))}`)}
    ${linha('Taxa de cumprimento', dm.promessas.taxa === null ? '-' : pct(dm.promessas.taxa))}</table>
    ${quebradasOntem.length ? '<p style="margin:10px 0 4px;font-weight:600">Promessas quebradas</p>' + tabela(['Cliente', 'Operador', 'Prometido para', 'Valor'],
      quebradasOntem.slice(0, 15).map((l) => [l.cliente, l.usuario, l.dataPrometida, moeda(l.valor)])) : ''}`)}
  ${bloco('Acordos', `<table style="font-size:14px">
    ${linha('Ativos', String(acs.filter((a) => a.status === 'EM DIA' || a.status === 'ATRASADO' || a.status === 'QUEBRADO').length))}
    ${linha('Com parcela atrasada', String(acAtrasados.length), acAtrasados.length > 0)}
    ${linha('Quebrados', String(acQuebrados.length), acQuebrados.length > 0)}</table>
    ${acQuebrados.length ? tabela(['Cliente', 'Operador', 'Atraso', 'Saldo'], acQuebrados.slice(0, 15).map((a) => [a.cliente, a.usuario, `${a.diasAtraso} dias`, moeda(a.saldo)])) : ''}`)}
  ${bloco(`Ligações em ${fmtData(ontem)}`, tabela(['Operador', 'Registros', 'Clientes', 'Meta', '% da meta'], ligs.map((l) => {
    const mt = metaLig(l.Usuario || '');
    return [l.Usuario || '-', String(l.Registros), String(l.Clientes), mt ? String(mt) : '-', mt ? pct((l.Registros / mt) * 100) : '-'];
  })))}
  ${bloco('Agendamentos não executados', nao.length
    ? `<p style="margin:0 0 6px">${nao.length} agendamento(s) passaram da data sem ligação.</p>` + tabela(['Cliente', 'Agendado para', 'Agendado por'], nao.slice(0, 15).map((a) => [a.cliente, a.dataPrevista, a.agendadoPor]))
    : '<p style="color:#5B6B7F;margin:0">Nenhum. Todos os agendamentos foram executados.</p>')}
  ${neg.baixar || neg.prontos ? bloco('Negativação e protesto', `<table style="font-size:14px">${neg.baixar ? linha('Pagos e ainda negativados/protestados (retirar o nome)', String(neg.baixar), true) : ''}${neg.prontos ? linha('Prazo do aviso prévio vencido (prontos para negativar)', String(neg.prontos)) : ''}</table>`) : ''}
  <p style="margin:26px 0 0;color:#8A96A6;font-size:12px">Enviado automaticamente pelo sistema de cobrança. Para mudar o horário ou os destinatários: Supervisão → Automação.</p>
</div>`;
  const texto = `Resumo da cobrança ${fmtData(hoje)}\n\nRecebido em ${fmtData(ontem)}: ${moeda(totRec)} (${qtdRec} títulos)\nRecebido no mês: ${moeda(meta.realizado)}`
    + (meta.meta > 0 ? ` (${pct(meta.perc)} da meta)` : '')
    + `\nPromessas quebradas no mês: ${dm.promessas.quebradas}\nAcordos quebrados: ${acQuebrados.length}\nAgendamentos não executados: ${nao.length}`;
  return { assunto: `Resumo da cobrança · ${fmtData(hoje)} · recebido ontem ${moeda(totRec)}`, html, texto };
}

export async function enviarResumoDiario(): Promise<string> {
  const cfg = await lerAutomacao();
  const para = cfg.resumo.destinatarios.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (!para.length) throw new Error('Informe os destinatários do resumo diário em Supervisão → Automação.');
  const r = await montarResumoDiario();
  await enviarEmailHtml(para.join(', '), r.assunto, r.texto, r.html);
  return `Resumo enviado para ${para.join(', ')}.`;
}

// ============================================================
// RELATÓRIO SEMANAL (toda segunda): a semana passada, o ranking da equipe e a previsão da semana que começa
// ============================================================
export async function montarResumoSemanal(): Promise<{ assunto: string; html: string; texto: string }> {
  const hoje = new Date();
  const h0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const dow = (h0.getDay() + 6) % 7;                         // 0 = segunda
  const iniSemana = new Date(h0.getFullYear(), h0.getMonth(), h0.getDate() - dow - 7);   // segunda passada
  const fimSemana = new Date(iniSemana.getFullYear(), iniSemana.getMonth(), iniSemana.getDate() + 7);
  const iniAnt = new Date(iniSemana.getFullYear(), iniSemana.getMonth(), iniSemana.getDate() - 7);
  const domingo = new Date(fimSemana.getTime() - 86400000);
  const [sem, ant, dm, acs, prev, qual] = await Promise.all([
    numerosDoPeriodo(iniSemana, fimSemana),
    numerosDoPeriodo(iniAnt, iniSemana),
    desempenhoMes(),
    acompanharAcordos().catch(() => []),
    previsaoEntrada(7).catch(() => null),
    consultar<{ Usuario: string; Nota: number; N: number }>(`
      SELECT UPPER(LTRIM(RTRIM(Usuario))) AS Usuario, AVG(CAST(Nota AS FLOAT)) AS Nota, COUNT(*) AS N FROM dbo.Cob_LigacaoTranscrita
      WHERE Nota IS NOT NULL AND DataHora >= @ini AND DataHora < @fim GROUP BY UPPER(LTRIM(RTRIM(Usuario)))`, { ini: iniSemana, fim: fimSemana }).catch(() => []),
  ]);
  const notaDe = new Map(qual.map((q) => [q.Usuario, q]));
  const meta = dm.metas[0];
  const varia = (a: number, b: number) => (b > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs(((a - b) / b) * 100).toFixed(0)}% vs. semana anterior` : '');
  const bloco = (titulo: string, corpo: string) =>
    `<h3 style="margin:22px 0 8px;font-size:15px;color:#1C2B45;border-bottom:1px solid #E2E7EE;padding-bottom:4px">${esc(titulo)}</h3>${corpo}`;
  const linha = (rot: string, val: string, destaque = false) =>
    `<tr><td style="padding:3px 16px 3px 0;color:#5B6B7F">${esc(rot)}</td><td style="padding:3px 0;text-align:right;${destaque ? 'font-weight:600;' : ''}">${esc(val)}</td></tr>`;
  const tabela = (cab: string[], linhas: string[][]) => linhas.length
    ? `<table style="border-collapse:collapse;font-size:13px;min-width:520px"><tr>${cab.map((c, i) => `<th style="text-align:${i ? 'right' : 'left'};padding:4px 8px;background:#F1F4F8;font-weight:600">${esc(c)}</th>`).join('')}</tr>`
      + linhas.map((l) => `<tr>${l.map((c, i) => `<td style="padding:4px 8px;border-bottom:1px solid #EEF1F5;text-align:${i ? 'right' : 'left'}">${esc(c)}</td>`).join('')}</tr>`).join('') + '</table>'
    : '<p style="color:#5B6B7F;margin:0">Nada a mostrar.</p>';
  const novos = acs.filter((a) => { const [d, m, y] = a.dataHora.slice(0, 10).split('/').map(Number); const dt = new Date(y, m - 1, d); return dt >= iniSemana && dt < fimSemana; });
  const quebradosAc = acs.filter((a) => a.status === 'QUEBRADO');
  const periodo = `${fmtData(iniSemana)} a ${fmtData(domingo)}`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1F2A37;max-width:760px">
  <h2 style="margin:0 0 4px;font-size:19px">Relatório da semana · ${periodo}</h2>
  <p style="margin:0;color:#5B6B7F">Resultado da cobrança na semana passada e o que está previsto para esta semana.</p>
  ${bloco('Recebimentos', `<table style="font-size:14px">
    ${linha('Recebido na semana', `${moeda(sem.recebido)} (${sem.titulos} título(s)) ${varia(sem.recebido, ant.recebido)}`, true)}
    ${linha('Recuperado pela cobrança', `${moeda(sem.recuperado)} ${varia(sem.recuperado, ant.recuperado)}`)}
    ${meta && meta.meta > 0 ? linha(`Meta de ${dm.mes}`, `${moeda(meta.realizado)} de ${moeda(meta.meta)} · ${pct(meta.perc)} atingido`) : ''}
    ${linha('Promessas quebradas na semana', `${sem.quebradas.qtd} · ${moeda(sem.quebradas.valor)}`, sem.quebradas.qtd > 0)}
    ${linha('Acordos novos', String(novos.length))}
    ${linha('Acordos quebrados (em aberto)', String(quebradosAc.length), quebradosAc.length > 0)}</table>`)}
  ${bloco('Equipe na semana', tabela(['Operador', 'Registros', 'Clientes', 'Recuperado', 'Promessas', 'Cumpridas', 'Quebradas', 'Nota das ligações'],
    sem.operadores.map((o) => { const q = notaDe.get(o.operador); return [o.operador, String(o.registros), String(o.clientes), moeda(o.recuperado), String(o.promessas), String(o.cumpridas), String(o.quebradas), q ? `${Number(q.Nota).toFixed(1)} (${q.N})` : '-']; })))}
  ${prev ? bloco('Previsão para esta semana', `<table style="font-size:14px">
    ${linha('Promessas com data nesta semana', moeda(prev.totalPromessas))}
    ${linha('Parcelas de acordo desta semana', moeda(prev.totalAcordos))}
    ${linha('Deve entrar (pelo que costuma ser cumprido)', moeda(prev.totalEsperado), true)}</table>
    <p style="margin:6px 0 0;color:#8A96A6;font-size:12px">Costumam ser cumpridas ${prev.taxaPromessa.toFixed(0)}% das promessas e pagas ${prev.taxaAcordo.toFixed(0)}% das parcelas de acordo (últimos 90 dias).</p>`) : ''}
  <p style="margin:26px 0 0;color:#8A96A6;font-size:12px">Enviado automaticamente toda segunda pelo sistema de cobrança. Para desligar: Supervisão → Automação → Resumo diário por e-mail.</p>
</div>`;
  const texto = `Relatório da semana ${periodo}\n\nRecebido: ${moeda(sem.recebido)}\nRecuperado pela cobrança: ${moeda(sem.recuperado)}\nPromessas quebradas: ${sem.quebradas.qtd}\n\n`
    + sem.operadores.map((o) => `${o.operador}: ${o.registros} registros, ${moeda(o.recuperado)} recuperado`).join('\n');
  return { assunto: `Relatório da semana · ${periodo} · recebido ${moeda(sem.recebido)}`, html, texto };
}

export async function enviarResumoSemanal(): Promise<string> {
  const cfg = await lerAutomacao();
  const para = cfg.resumo.destinatarios.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (!para.length) throw new Error('Informe os destinatários do resumo em Supervisão → Automação.');
  const r = await montarResumoSemanal();
  await enviarEmailHtml(para.join(', '), r.assunto, r.texto, r.html);
  return `Relatório da semana enviado para ${para.join(', ')}.`;
}
