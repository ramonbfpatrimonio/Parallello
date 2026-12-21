// ============================================================
// DESEMPENHO DO MÊS (supervisão)
// Meta de recebimento, promessas de pagamento (cumpridas/quebradas/abertas)
// e valor recuperado por operador.
// ============================================================
import { minhasPropostas } from './acordos';
import { consultar, docHist, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import type { LinhaRecuperado, RecuperadosMes } from '../../shared/types';
import type { DesempenhoMes, DesempenhoOperador, DiaPrevisao, ItemMeuDia, LinhaPromessa, MetaMes, MeuDia, PagamentoRecente, PrevisaoEntrada, ResumoOperador, StatusPromessa } from '../../shared/types';
import { ligacoesDoOperador } from './resumos';
import { addDias, codPadrao, codResultado, dataSemHora, fmtData, fmtDataHora } from '../core/regras';
import { EXPR_RECEBIDO, basesErp, sqlDocsAbertos, sqlReceber, sqlRecebidas, sqlRecebidasComCliente } from '../erp';
import { lerConfiguracao, metaLigacoes } from './configuracoes';
import { exigirSessao, exigirSupervisor, operadoresDistribuicao } from './usuarios';
import { operadorElegivel } from '../core/regras';
import { gruposSituacao } from './cadastros';
import { grupoDaSituacao, type GrupoSituacao } from '../core/painel';
import { acompanharAcordos } from './acordos';
import { contarNaoLidas } from './whatsEntrada';
import { totalAguardandoBaixa } from './comprovantes';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** "R$ 1.127,21" | "1127.21" | "1.127,21" -> 1127.21 */
export function valorTexto(v: unknown): number {
  let s = txt(v).replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function numeroCfg(v: unknown, padrao: number): number {
  const s = txt(v).replace(',', '.');
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? n : padrao;
}

/** Dias úteis de hoje (inclusive) até o fim do mês. */
export function diasUteisRestantes(hoje: Date, sabado: boolean): number {
  const d = dataSemHora(hoje);
  const mes = d.getMonth();
  let n = 0;
  for (let x = new Date(d); x.getMonth() === mes; x = addDias(x, 1)) {
    const w = x.getDay();
    if (w !== 0 && (w !== 6 || sabado)) n++;
  }
  return n;
}

/** "COMERCIO=300000; INDUSTRIA=200000" -> Map */
export function lerMetasPorEmpresa(texto: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of txt(texto).split(';')) {
    const i = p.indexOf('=');
    if (i <= 0) continue;
    const k = p.slice(0, i).trim().toUpperCase();
    const v = numeroCfg(p.slice(i + 1), 0);
    if (k && v > 0) m.set(k, v);
  }
  return m;
}

export function statusPromessa(dataPrometida: Date, pagamento: Date | null, toleranciaDias: number, hoje: Date): StatusPromessa {
  const limite = addDias(dataSemHora(dataPrometida), toleranciaDias).getTime();
  if (pagamento && dataSemHora(pagamento).getTime() <= limite) return 'CUMPRIDA';
  if (dataSemHora(hoje).getTime() > limite) return 'QUEBRADA';
  return 'ABERTA';
}

export async function desempenhoMes(): Promise<DesempenhoMes> {
  exigirSupervisor();
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const [cfg, recebidas, bases] = await Promise.all([lerConfiguracao('METAS'), sqlRecebidas(), basesErp()]);
  const codigos = new Set(txt(cfg['Códigos de promessa de pagamento']).split(',').map((c) => c.trim()).filter(Boolean).map((c) => c.padStart(2, '0')));
  const grupos = await gruposSituacao();
  const tolerancia = Math.max(0, Math.round(numeroCfg(cfg['Tolerância da promessa (dias)'], 1)));
  const janela = Math.max(1, Math.round(numeroCfg(cfg['Dias para atribuir o recebimento ao operador'], 30)));

  const [prom, recup, recRegua, recBase] = await Promise.all([
    // promessas registradas no mês e o primeiro pagamento do título a partir do registro
    consultar<{
      Id: number; DataHora: Date; Usuario: string; CodCliente: string; Cliente: string; Documento: string; Valor: string;
      ResultadoContato: string; DataPrevista: Date; DataPag: Date | null; ValorPago: number | null; Situacao: string;
    }>(`
      SELECT H.Id, H.DataHora, H.Usuario, H.CodCliente, H.Cliente, H.Documento, H.Valor, H.ResultadoContato, H.DataPrevista, H.Situacao,
             P.DataPag, P.ValorPago
      FROM dbo.Cob_Historico H
      OUTER APPLY (
        SELECT MIN(R.[DataPag]) AS DataPag, SUM(${EXPR_RECEBIDO}) AS ValorPago
        FROM ${recebidas} AS R
        WHERE R.[Doc] = ${docHist('H')} AND R.[DataPag] >= CAST(H.DataHora AS DATE)
      ) P
      WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND ISNULL(H.Documento, '') <> ''
        AND H.DataHora >= @ini AND H.DataHora < @fim
      ORDER BY H.DataPrevista, H.Id`, { ini, fim }),
    // recebimentos do mês creditados ao último operador que cobrou o título
    consultar<{ Usuario: string; Valor: number; Qtd: number }>(`
      SELECT X.Usuario, SUM(X.V) AS Valor, COUNT(*) AS Qtd FROM (
        SELECT ${EXPR_RECEBIDO} AS V,
               (SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) FROM dbo.Cob_Historico H
                 WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                   AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
                 ORDER BY H.DataHora DESC, H.Id DESC) AS Usuario
        FROM ${recebidas} AS R
        WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim
      ) X
      WHERE ISNULL(X.Usuario, '') <> ''
      GROUP BY X.Usuario`, { ini, fim, janela }),
    // recuperado pela régua automática: pago em atraso, sem cobrança de operador na janela, mas com envio da régua antes
    consultar<{ Valor: number; Qtd: number }>(`
      SELECT ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS Valor, COUNT(*) AS Qtd FROM ${recebidas} AS R
      WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim ${SO_EM_ATRASO('R')}
        AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Historico H WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${COBRANCA_VALIDA('H', 'R')}
              AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE)) AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE)))
        AND EXISTS (SELECT 1 FROM dbo.Cob_ReguaEnvios E WHERE E.Tipo = 'REGUA' AND E.Ok = 1 AND UPPER(LTRIM(RTRIM(E.Documento))) = UPPER(LTRIM(RTRIM(R.[Doc])))
              AND E.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE)) AND E.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE)))`, { ini, fim, janela }).catch(() => [] as { Valor: number; Qtd: number }[]),
    // recebido no mês por empresa (para a meta)
    consultar<{ Base: string; Valor: number }>(`
      SELECT R.[Base], ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS Valor
      FROM ${recebidas} AS R
      WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim
      GROUP BY R.[Base]`, { ini, fim }),
  ]);

  // ---------- promessas ----------
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    if (!m) return principal;
    return bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1];
  };
  const linhas: LinhaPromessa[] = [];
  for (const r of prom) {
    if (!ehPromessa(r.ResultadoContato, r.Situacao, codigos, grupos)) continue;
    const pag = r.DataPag ? new Date(r.DataPag) : null;
    const dataProm = new Date(r.DataPrevista);
    linhas.push({
      id: r.Id, dataHora: fmtDataHora(new Date(r.DataHora)), usuario: txt(r.Usuario), codigo: codPadrao(r.CodCliente), cliente: txt(r.Cliente),
      empresa: empresaDoDoc(txt(r.Documento)), documento: txt(r.Documento), valor: valorTexto(r.Valor),
      dataPrometida: fmtData(dataProm), status: statusPromessa(dataProm, pag, tolerancia, hoje),
      dataPagamento: pag ? fmtData(pag) : '', valorPago: num(r.ValorPago), resultado: txt(r.ResultadoContato),
    });
  }
  const soma = (st?: StatusPromessa) => {
    const l = st ? linhas.filter((x) => x.status === st) : linhas;
    return { qtd: l.length, valor: l.reduce((s, x) => s + x.valor, 0) };
  };
  const [f, c, q, a] = [soma(), soma('CUMPRIDA'), soma('QUEBRADA'), soma('ABERTA')];

  // ---------- por operador ----------
  const ops = new Map<string, DesempenhoOperador>();
  const op = (nome: string) => {
    const k = nome.trim().toUpperCase();
    let o = ops.get(k);
    if (!o) {
      o = { operador: nome.trim(), recuperado: 0, titulosRecuperados: 0, promessas: 0, cumpridas: 0, quebradas: 0, abertas: 0, taxaCumprimento: null,
        meta: 0, perc: 0, falta: 0, porDiaUtil: 0, projecao: 0, ritmo: 'SEM META' };
      ops.set(k, o);
    }
    return o;
  };
  for (const r of recup) { const o = op(txt(r.Usuario)); o.recuperado += num(r.Valor); o.titulosRecuperados += num(r.Qtd); }
  for (const l of linhas) {
    const o = op(l.usuario || '(sem usuário)');
    o.promessas++;
    if (l.status === 'CUMPRIDA') o.cumpridas++; else if (l.status === 'QUEBRADA') o.quebradas++; else o.abertas++;
  }
  for (const o of ops.values()) o.taxaCumprimento = o.cumpridas + o.quebradas > 0 ? (o.cumpridas / (o.cumpridas + o.quebradas)) * 100 : null;

  // ---------- metas ----------
  const sabado = txt(cfg['Trabalha aos sábados']).toUpperCase() === 'SIM';
  const dias = diasUteisRestantes(hoje, sabado);
  const diasMes = diasUteisRestantes(new Date(hoje.getFullYear(), hoje.getMonth(), 1), sabado);
  // dias já trabalhados (hoje conta como meio dia de manhã e como dia inteiro depois das 14h)
  const fracHoje = hoje.getHours() >= 14 ? 1 : 0.5;
  const passados = Math.max(0.5, diasMes - dias + fracHoje);
  const projetar = (realizado: number) => (diasMes > 0 ? (realizado / passados) * diasMes : realizado);
  const meta = (empresa: string, valorMeta: number, realizado: number): MetaMes => {
    const falta = Math.max(0, valorMeta - realizado);
    const projecao = projetar(realizado);
    return {
      empresa, meta: valorMeta, realizado, perc: valorMeta > 0 ? (realizado / valorMeta) * 100 : 0, falta, porDiaUtil: dias > 0 ? falta / dias : falta,
      projecao, percProjecao: valorMeta > 0 ? (projecao / valorMeta) * 100 : 0,
    };
  };

  // meta individual de recuperação
  const metaGeralOp = Math.max(0, numeroCfg(cfg['Meta de recuperação por operador (R$ no mês)'], 0));
  const metasOp = new Map<string, number>();
  for (const p of txt(cfg['Metas de recuperação por operador']).split(';')) {
    const i = p.indexOf('=');
    if (i > 0) metasOp.set(p.slice(0, i).trim().toUpperCase(), Math.max(0, numeroCfg(p.slice(i + 1), 0)));
  }
  for (const u of await operadoresDistribuicao().catch(() => [])) if (operadorElegivel(u)) op(u.nome);   // todos os operadores ativos aparecem
  for (const o of ops.values()) {
    o.meta = metasOp.get(o.operador.toUpperCase()) ?? metaGeralOp;
    o.perc = o.meta > 0 ? (o.recuperado / o.meta) * 100 : 0;
    o.falta = Math.max(0, o.meta - o.recuperado);
    o.porDiaUtil = dias > 0 ? o.falta / dias : o.falta;
    o.projecao = projetar(o.recuperado);
    o.ritmo = o.meta <= 0 ? 'SEM META' : o.recuperado >= o.meta ? 'BATIDA' : o.projecao >= o.meta ? 'NO RITMO' : 'ABAIXO';
  }
  const recPorBase = new Map(recBase.map((r) => [txt(r.Base).toUpperCase(), num(r.Valor)]));
  const totalMes = recBase.reduce((s, r) => s + num(r.Valor), 0);
  const metas: MetaMes[] = [meta('', numeroCfg(cfg['Meta de recebimento do mês (R$)'], 0), totalMes)];
  for (const [emp, v] of lerMetasPorEmpresa(txt(cfg['Metas por empresa']))) metas.push(meta(emp, v, recPorBase.get(emp) ?? 0));

  return {
    mes: `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`,
    diasUteisRestantes: dias,
    diasUteisMes: diasMes,
    diasUteisPassados: Math.round(passados * 10) / 10,
    metas,
    // todas as empresas ativas aparecem, mesmo as que ainda não receberam nada no mês
    recebidoPorEmpresa: [...new Set([...bases.filter((b) => b.ativa).map((b) => b.nome), ...recBase.map((r) => txt(r.Base)).filter(Boolean)])]
      .map((e) => ({ empresa: e, valor: recPorBase.get(e.toUpperCase()) ?? 0 })).sort((a, b) => b.valor - a.valor),
    promessas: {
      feitas: f.qtd, valorFeitas: f.valor, cumpridas: c.qtd, valorCumpridas: c.valor,
      quebradas: q.qtd, valorQuebradas: q.valor, abertas: a.qtd, valorAbertas: a.valor,
      taxa: c.qtd + q.qtd > 0 ? (c.qtd / (c.qtd + q.qtd)) * 100 : null,
    },
    recuperado: { valor: recup.reduce((s, r) => s + num(r.Valor), 0), titulos: recup.reduce((s, r) => s + num(r.Qtd), 0) },
    pagoAguardando: await totalAguardandoBaixa().catch(() => undefined),
    recuperadoRegua: { valor: num(recRegua[0]?.Valor), titulos: num(recRegua[0]?.Qtd) },
    porOperador: [...ops.values()].sort((x, y) => y.recuperado - x.recuperado),
    linhas,
    carregadoEm: new Date().toISOString(),
  };
}

// ============================================================
// PARTE DO OPERADOR: promessas a acompanhar, "meu mês" e pagamentos recentes
// ============================================================
async function parametrosPromessa() {
  const cfg = await lerConfiguracao('METAS');
  return {
    codigos: new Set(txt(cfg['Códigos de promessa de pagamento']).split(',').map((c) => c.trim()).filter(Boolean).map((c) => c.padStart(2, '0'))),
    tolerancia: Math.max(0, Math.round(numeroCfg(cfg['Tolerância da promessa (dias)'], 1))),
    janela: Math.max(1, Math.round(numeroCfg(cfg['Dias para atribuir o recebimento ao operador'], 30))),
    grupos: await gruposSituacao(),
  };
}

/** Registro conta como promessa: resultado de contato com código de promessa OU situação marcada como "Promessa de pagamento". */
function ehPromessa(resultado: unknown, situacao: unknown, codigos: Set<string>, grupos: Map<string, string>): boolean {
  return codigos.has(codResultado(txt(resultado))) || grupoDaSituacao(txt(situacao), grupos as Map<string, GrupoSituacao>) === 'PROMESSA';
}

/** Que tipo de retorno o registro marcou: promessa, acompanhamento de acordo ou agendamento comum. */
export type TipoAgenda = 'PROMESSA' | 'ACORDO' | 'AGENDAMENTO';
export async function classificadorAgenda(): Promise<(resultado: unknown, situacao: unknown) => TipoAgenda> {
  const { codigos, grupos } = await parametrosPromessa();
  return (resultado, situacao) => {
    if (ehPromessa(resultado, situacao, codigos, grupos)) return 'PROMESSA';
    return grupoDaSituacao(txt(situacao), grupos as Map<string, GrupoSituacao>) === 'ACORDO' ? 'ACORDO' : 'AGENDAMENTO';
  };
}

export interface PromessaAcompanhar { doc: string; codigo: string; dataPrometida: Date; hora: string; cliente: string }

/**
 * Promessas do operador que ainda pedem ação: o título continua em aberto e a promessa
 * é o último contato registrado no documento (se ele já ligou de novo ou renegociou, sai da lista).
 *  - hoje: a data prometida é hoje
 *  - quebradas: a data prometida + tolerância já passou
 */
export async function promessasParaAcompanhar(usuario: string): Promise<{ hoje: PromessaAcompanhar[]; quebradas: PromessaAcompanhar[] }> {
  const [{ codigos, tolerancia, grupos }, abertos] = await Promise.all([parametrosPromessa(), sqlDocsAbertos()]);
  const r = await consultar<{ Documento: string; CodCliente: string; ResultadoContato: string; DataPrevista: Date; Situacao: string; HoraPrevista: string | null; Cliente: string | null }>(`
    SELECT H.Documento, H.CodCliente, H.ResultadoContato, H.DataPrevista, H.Situacao, H.HoraPrevista, H.Cliente
    FROM dbo.Cob_Historico H
    WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND ISNULL(H.Documento, '') <> ''
      AND H.DataHora >= DATEADD(day, -120, GETDATE())
      AND UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@u)
      AND H.Id = (SELECT MAX(H2.Id) FROM dbo.Cob_Historico H2
                  WHERE H2.Tipo IN ('REGISTRO', 'AGENDA') AND ${docHist('H2')} = ${docHist('H')})
      AND EXISTS (SELECT 1 FROM ${abertos} AS C WHERE C.[Doc] = ${docHist('H')})`, { u: usuario.trim() });
  const hj = dataSemHora(new Date()).getTime();
  const hoje: PromessaAcompanhar[] = [];
  const quebradas: PromessaAcompanhar[] = [];
  for (const l of r) {
    if (!ehPromessa(l.ResultadoContato, l.Situacao, codigos, grupos)) continue;
    const dp = dataSemHora(new Date(l.DataPrevista));
    const item = { doc: txt(l.Documento).toUpperCase(), codigo: codPadrao(l.CodCliente), dataPrometida: dp, hora: txt(l.HoraPrevista).trim().slice(0, 5), cliente: txt(l.Cliente).trim() };
    if (dp.getTime() === hj) hoje.push(item);
    else if (addDias(dp, tolerancia).getTime() < hj) quebradas.push(item);
  }
  quebradas.sort((a, b) => a.dataPrometida.getTime() - b.dataPrometida.getTime());
  return { hoje, quebradas };
}

export async function resumoOperador(): Promise<ResumoOperador> {
  const s = exigirSessao();
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const desde = addDias(dataSemHora(hoje), -7);
  const [{ codigos, tolerancia, janela, grupos }, recebidas, bases, acompanhar] = await Promise.all([
    parametrosPromessa(), sqlRecebidas(), basesErp(), promessasParaAcompanhar(s.nome),
  ]);
  const u = s.nome.trim();
  const [prom, pagos] = await Promise.all([
    consultar<{ ResultadoContato: string; DataPrevista: Date; DataPag: Date | null; Situacao: string }>(`
      SELECT H.ResultadoContato, H.DataPrevista, P.DataPag, H.Situacao
      FROM dbo.Cob_Historico H
      OUTER APPLY (SELECT MIN(R.[DataPag]) AS DataPag FROM ${recebidas} AS R
                   WHERE R.[Doc] = ${docHist('H')} AND R.[DataPag] >= CAST(H.DataHora AS DATE)) P
      WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND ISNULL(H.Documento, '') <> ''
        AND H.DataHora >= @ini AND H.DataHora < @fim AND UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@u)`, { ini, fim, u }),
    // pagamentos do mês (e dos últimos 7 dias) creditados a este operador
    consultar<{ Doc: string; DataPag: Date; V: number; CodCliente: string; Cliente: string }>(`
      SELECT R.[Doc], R.[DataPag], ${EXPR_RECEBIDO} AS V, U.CodCliente, U.Cliente
      FROM ${recebidas} AS R
      CROSS APPLY (SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) AS Usuario, H.CodCliente, H.Cliente FROM dbo.Cob_Historico H
                   WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                     AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                     AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
                   ORDER BY H.DataHora DESC, H.Id DESC) U
      WHERE R.[DataPag] >= @ini2 AND R.[DataPag] < @fim AND UPPER(U.Usuario) = UPPER(@u)
      ORDER BY R.[DataPag] DESC`, { ini2: desde < ini ? desde : ini, fim, u, janela }),
  ]);

  let cumpridas = 0, quebradas = 0, abertas = 0;
  for (const l of prom) {
    if (!ehPromessa(l.ResultadoContato, l.Situacao, codigos, grupos)) continue;
    const st = statusPromessa(new Date(l.DataPrevista), l.DataPag ? new Date(l.DataPag) : null, tolerancia, hoje);
    if (st === 'CUMPRIDA') cumpridas++; else if (st === 'QUEBRADA') quebradas++; else abertas++;
  }
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    return m ? bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1] : principal;
  };
  const doMes = pagos.filter((p) => new Date(p.DataPag) >= ini);
  const pagamentos: PagamentoRecente[] = pagos.filter((p) => dataSemHora(new Date(p.DataPag)) >= desde).slice(0, 50).map((p) => ({
    codigo: codPadrao(p.CodCliente), cliente: txt(p.Cliente), documento: txt(p.Doc), empresa: empresaDoDoc(txt(p.Doc)),
    dataPagamento: fmtData(new Date(p.DataPag)), valor: num(p.V),
  }));
  return {
    mes: `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`,
    recuperado: doMes.reduce((x, p) => x + num(p.V), 0), titulosRecuperados: doMes.length,
    promessas: cumpridas + quebradas + abertas, cumpridas, quebradas, abertas,
    taxaCumprimento: cumpridas + quebradas > 0 ? (cumpridas / (cumpridas + quebradas)) * 100 : null,
    promessasHoje: new Set(acompanhar.hoje.map((x) => x.codigo)).size,
    promessasQuebradas: new Set(acompanhar.quebradas.map((x) => x.codigo)).size,
    pagamentos,
    avisarPagamentos: String((await lerConfiguracao('DISTRIBUICAO').catch(() => ({} as Record<string, string>)))['Avisar pagamentos dos clientes cobrados'] ?? 'SIM').toUpperCase() !== 'NÃO',
    ...(await (async () => {
      const acs = await acompanharAcordos({ usuario: s.nome });
      return {
        acordosAtrasados: new Set(acs.filter((a) => a.status === 'ATRASADO' || a.status === 'QUEBRADO').map((a) => a.codigo)).size,
        acordosHoje: new Set(acs.filter((a) => a.parcelas.some((p) => p.status === 'VENCE HOJE')).map((a) => a.codigo)).size,
      };
    })()),
    respostasNaoLidas: await contarNaoLidas(s.nome, s.ehSupervisor),
    propostas: await minhasPropostas().catch(() => []),
  };
}


// ---------------------------------------------------------------- detalhe do "Recuperado pela cobrança"
/**
 * Títulos pagos no mês e o operador que recebe o crédito: o último que registrou cobrança do título
 * até o dia do pagamento, dentro da janela "Dias para atribuir o recebimento ao operador" (mesma regra do card).
 */
export async function recuperadosMes(): Promise<RecuperadosMes> {
  exigirSupervisor();
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const [cfg, recebidas] = await Promise.all([lerConfiguracao('METAS'), sqlRecebidasComCliente()]);
  const janela = Math.max(1, Math.round(numeroCfg(cfg['Dias para atribuir o recebimento ao operador'], 30)));
  const valorR = EXPR_RECEBIDO.replace(/\[/g, 'R.[');
  const r = await consultar<{ DataPag: Date; DataVen: Date | null; Codigo: string; Nome_Fanta: string; Base: string; Doc: string; TipoRec: string | null; V: number; Usuario: string | null; DataHora: Date | null; Regua: Date | null }>(`
    SELECT R.[DataPag], R.[DataVen], R.[Codigo], R.[Nome_Fanta], R.[Base], R.[Doc], R.[TipoRec], ${valorR} AS V, U.Usuario, U.DataHora, G.Regua
    FROM ${recebidas} AS R
    OUTER APPLY (
      SELECT MAX(E.DataHora) AS Regua FROM dbo.Cob_ReguaEnvios E
      WHERE E.Tipo = 'REGUA' AND E.Ok = 1 AND UPPER(LTRIM(RTRIM(E.Documento))) = UPPER(LTRIM(RTRIM(R.[Doc])))
        AND E.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE)) AND E.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
        ${SO_EM_ATRASO('R')}) G
    OUTER APPLY (
      SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) AS Usuario, H.DataHora FROM dbo.Cob_Historico H
      WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
        AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
        AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
      ORDER BY H.DataHora DESC, H.Id DESC) U
    WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim AND (ISNULL(U.Usuario, '') <> '' OR G.Regua IS NOT NULL)
    ORDER BY R.[DataPag] DESC, R.[Nome_Fanta]`, { ini, fim, janela });
  const linhas: LinhaRecuperado[] = r.map((l) => ({
    dataPag: fmtData(new Date(l.DataPag)), codigo: codPadrao(l.Codigo), cliente: txt(l.Nome_Fanta).trim(), empresa: txt(l.Base),
    documento: txt(l.Doc).replace(/^[A-Z0-9]{1,6}:/i, '').trim(), tipoRec: txt(l.TipoRec).trim(),
    valor: Math.round(num(l.V) * 100) / 100,
    // sem cobrança de operador na janela: o crédito é da régua automática (aparece separado, não entra na meta dos operadores)
    operador: txt(l.Usuario).trim() || 'Régua automática',
    cobradoEm: l.DataHora ? fmtDataHora(new Date(l.DataHora)) : l.Regua ? fmtDataHora(new Date(l.Regua)) : '',
    vencimento: l.DataVen ? fmtData(new Date(l.DataVen)) : '',
    diasAtraso: l.DataVen ? Math.round((dataSemHora(new Date(l.DataPag)).getTime() - dataSemHora(new Date(l.DataVen)).getTime()) / 86400000) : 0,
  }));
  return { mes: `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`, janelaDias: janela, linhas };
}

/** Conferência da regra (dia piloto): pagamentos do mês em atraso que TINHAM registro de operador na janela,
 *  mas que as proteções tiraram do recuperado, com o motivo. Serve para ver se a regra não derrubou cobrança legítima. */
export async function conferenciaRegra(): Promise<{ dataPag: string; cliente: string; documento: string; valor: number; operador: string; registroEm: string; resultado: string; motivo: string }[]> {
  exigirSupervisor();
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const [cfg, recebidas] = await Promise.all([lerConfiguracao('METAS'), sqlRecebidasComCliente()]);
  const janela = Math.max(1, Math.round(numeroCfg(cfg['Dias para atribuir o recebimento ao operador'], 30)));
  const valorR = EXPR_RECEBIDO.replace(/\[/g, 'R.[');
  const doc = 'UPPER(LTRIM(RTRIM(R.[Doc])))';
  const r = await consultar<{ DataPag: Date; Nome_Fanta: string; Doc: string; V: number; Usuario: string; DataHora: Date; Res: string | null; NaoConta: number; Pix: number; Ret: number; Comp: number }>(`
    SELECT R.[DataPag], R.[Nome_Fanta], R.[Doc], ${valorR} AS V, U.Usuario, U.DataHora, U.Res,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.Cob_Resultados RS WHERE RS.Codigo = LEFT(LTRIM(ISNULL(U.Res, '')), 2) AND (RS.Tipo = 'NAO_ATENDIDO' OR RS.ContaRecuperado = 0)) THEN 1 ELSE 0 END AS NaoConta,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.Cob_Pix PX WHERE PX.PagoEm IS NOT NULL AND PX.PagoEm <= U.DataHora AND (',' + UPPER(REPLACE(ISNULL(PX.Documentos, ''), ' ', '')) + ',') LIKE '%,' + REPLACE(${doc}, ' ', '') + ',%') THEN 1 ELSE 0 END AS Pix,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.Cob_Retorno RT WHERE UPPER(LTRIM(RTRIM(RT.Documento))) = ${doc} AND RT.ImportadoEm <= U.DataHora) THEN 1 ELSE 0 END AS Ret,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.Cob_ComprovanteDoc CD INNER JOIN dbo.Cob_Comprovante CC ON CC.Id = CD.IdComprovante WHERE UPPER(LTRIM(RTRIM(CD.Documento))) = ${doc} AND CC.Status <> 'COBRAR' AND CC.CriadoEm <= U.DataHora) THEN 1 ELSE 0 END AS Comp
    FROM ${recebidas} AS R
    CROSS APPLY (
      SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) AS Usuario, H.DataHora, H.ResultadoContato AS Res FROM dbo.Cob_Historico H
      WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')}
        AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE)) AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
      ORDER BY H.DataHora DESC, H.Id DESC) U
    WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim
      AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Historico H WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
        AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE)) AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE)))
    ORDER BY R.[DataPag] DESC`, { ini, fim, janela });
  return r.map((l) => ({
    dataPag: fmtData(new Date(l.DataPag)), cliente: txt(l.Nome_Fanta).trim(), documento: txt(l.Doc).replace(/^[A-Z0-9]{1,6}:/i, '').trim(),
    valor: Math.round(num(l.V) * 100) / 100, operador: txt(l.Usuario), registroEm: fmtDataHora(new Date(l.DataHora)), resultado: txt(l.Res),
    motivo: [l.NaoConta ? 'resultado sem contato efetivo (não conta no recuperado)' : '', l.Pix ? 'registrado depois do PIX já pago' : '', l.Ret ? 'registrado depois do retorno do banco' : '', l.Comp ? 'registrado depois do ✓ Já pagou' : ''].filter(Boolean).join('; ') || 'outro registro mais antigo não valia',
  }));
}

// ============================================================
// MEU DIA (operador): resumo do dia e o que fica para amanhã
// ============================================================
function proximoDiaUtil(d: Date, sabado: boolean): Date {
  let x = addDias(d, 1);
  while (x.getDay() === 0 || (x.getDay() === 6 && !sabado)) x = addDias(x, 1);
  return x;
}

export async function meuDia(): Promise<MeuDia> {
  const s = exigirSessao();
  const u = s.nome.trim();
  const hoje = dataSemHora(new Date());
  const amanhaCal = addDias(hoje, 1);
  const cfg = await lerConfiguracao('METAS');
  const amanha = proximoDiaUtil(hoje, txt(cfg['Trabalha aos sábados']).toUpperCase() === 'SIM');
  const [{ codigos, janela, grupos }, recebidas, receber, tipo, metaLig] = await Promise.all([
    parametrosPromessa(), sqlRecebidas(), sqlReceber(), classificadorAgenda(), metaLigacoes(),
  ]);
  const [reg, tar, rec, promHoje, prox, ligs, acs] = await Promise.all([
    consultar<{ N: number; C: number }>(`
      SELECT COUNT(*) AS N, COUNT(DISTINCT CodCliente) AS C FROM dbo.Cob_Historico
      WHERE Tipo = 'REGISTRO' AND DataHora >= @hoje AND DataHora < @fim AND UPPER(LTRIM(RTRIM(Usuario))) = UPPER(@u)`, { hoje, fim: amanhaCal, u }),
    consultar<{ Concl: number | null; Pend: number | null }>(`
      SELECT SUM(CASE WHEN Status = 'CONCLUIDA' AND EncerradaEm >= @hoje THEN 1 ELSE 0 END) AS Concl,
             SUM(CASE WHEN Status = 'PENDENTE' THEN 1 ELSE 0 END) AS Pend
      FROM dbo.Cob_Tarefas WHERE UPPER(LTRIM(RTRIM(Operador))) = UPPER(@u)`, { hoje, u }),
    // pagamentos de hoje creditados a este operador (mesma regra do Recuperado)
    consultar<{ V: number }>(`
      SELECT ${EXPR_RECEBIDO} AS V
      FROM ${recebidas} AS R
      CROSS APPLY (SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) AS Usuario FROM dbo.Cob_Historico H
                   WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                     AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                     AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
                   ORDER BY H.DataHora DESC, H.Id DESC) U
      WHERE R.[DataPag] >= @hoje AND R.[DataPag] < @fim AND UPPER(U.Usuario) = UPPER(@u)`, { hoje, fim: amanhaCal, u, janela }),
    consultar<{ Valor: string; ResultadoContato: string; Situacao: string }>(`
      SELECT H.Valor, H.ResultadoContato, H.Situacao FROM dbo.Cob_Historico H
      WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND H.DataHora >= @hoje AND H.DataHora < @fim
        AND UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@u)`, { hoje, fim: amanhaCal, u }),
    // o que ele marcou para amanhã (último registro de cada título em aberto)
    consultar<{ CodCliente: string; Cliente: string; Documento: string; ValPre: number; HoraPrevista: string | null; ResultadoContato: string; Situacao: string }>(`
      SELECT H.CodCliente, ISNULL(R.Nome_Fanta, H.Cliente) AS Cliente, H.Documento, R.ValPre, H.HoraPrevista, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      INNER JOIN ${receber} AS R ON R.Doc = ${docHist('H')}
      WHERE H.Tipo IN ('REGISTRO', 'AGENDA') AND CAST(H.DataPrevista AS DATE) = @amanha
        AND UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@u)
        AND H.Id = (SELECT MAX(H2.Id) FROM dbo.Cob_Historico H2 WHERE H2.Tipo IN ('REGISTRO', 'AGENDA') AND ${docHist('H2')} = ${docHist('H')})`, { amanha, u }),
    ligacoesDoOperador(fmtData(hoje), fmtData(hoje), u).catch(() => []),
    acompanharAcordos({ usuario: u }).catch(() => []),
  ]);
  let feitas = 0, valorProm = 0;
  for (const p of promHoje) if (ehPromessa(p.ResultadoContato, p.Situacao, codigos, grupos)) { feitas++; valorProm += valorTexto(p.Valor); }
  const itens: ItemMeuDia[] = prox.map((p) => ({
    codigo: codPadrao(p.CodCliente), cliente: txt(p.Cliente), documento: txt(p.Documento), valor: num(p.ValPre),
    quando: txt(p.HoraPrevista).slice(0, 5), tipo: tipo(p.ResultadoContato, p.Situacao) === 'PROMESSA' ? 'PROMESSA' : 'RETORNO',
  }));
  const fa = fmtData(amanha);
  for (const a of acs) for (const p of a.parcelas) {
    if (p.status !== 'PAGA' && p.vencimento === fa) itens.push({ codigo: a.codigo, cliente: a.cliente, documento: `Acordo ${a.id} · parcela ${p.numero}`, valor: Math.max(0, p.valor - p.pago), quando: '', tipo: 'ACORDO' });
  }
  const ORD = { PROMESSA: 0, ACORDO: 1, RETORNO: 2 };
  itens.sort((a, b) => ORD[a.tipo] - ORD[b.tipo] || (a.quando || '99').localeCompare(b.quando || '99') || a.cliente.localeCompare(b.cliente));
  return {
    data: fmtData(hoje), amanha: fa,
    registros: num(reg[0]?.N), clientes: num(reg[0]?.C),
    ligacoes: ligs.length, atendidas: ligs.filter((l) => l.atendida).length, metaLigacoes: metaLig(u),
    tarefasConcluidas: num(tar[0]?.Concl), tarefasPendentes: num(tar[0]?.Pend),
    recebidoHoje: rec.reduce((a, r) => a + num(r.V), 0), titulosHoje: rec.length,
    promessasHoje: { feitas, valor: valorProm },
    amanhaItens: itens,
  };
}

// ============================================================
// PREVISÃO DE ENTRADA (supervisão): promessas e parcelas de acordo dia a dia,
// com o quanto costuma ser cumprido de verdade (últimos 90 dias).
// ============================================================
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const lerBR = (s: string) => { const [d, m, a] = s.split('/').map(Number); return new Date(a, m - 1, d); };

export async function previsaoEntrada(qtdDias: number): Promise<PrevisaoEntrada> {
  exigirSupervisor();
  const n = Math.min(60, Math.max(7, Math.round(num(qtdDias) || 30)));
  const hoje = dataSemHora(new Date());
  const ate = addDias(hoje, n);
  const [{ codigos, tolerancia, grupos }, recebidas, receber, tipo] = await Promise.all([parametrosPromessa(), sqlRecebidas(), sqlReceber(), classificadorAgenda()]);
  const [abertas, hist, acs] = await Promise.all([
    // promessas em aberto: último registro do título marcando uma data (de 60 dias atrás até o fim da previsão)
    consultar<{ DataPrevista: Date; CodCliente: string; Cliente: string; Usuario: string; Documento: string; ValPre: number; DataHora: Date; ResultadoContato: string; Situacao: string }>(`
      SELECT CAST(H.DataPrevista AS DATE) AS DataPrevista, H.CodCliente, ISNULL(R.Nome_Fanta, H.Cliente) AS Cliente, H.Usuario, H.Documento, R.ValPre, H.DataHora, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      INNER JOIN ${receber} AS R ON R.Doc = ${docHist('H')}
      WHERE H.Tipo IN ('REGISTRO', 'AGENDA') AND H.DataPrevista >= DATEADD(day, -60, @hoje) AND H.DataPrevista < @ate
        AND H.Id = (SELECT MAX(H2.Id) FROM dbo.Cob_Historico H2 WHERE H2.Tipo IN ('REGISTRO', 'AGENDA') AND ${docHist('H2')} = ${docHist('H')})`, { hoje, ate }),
    // histórico: promessas com data nos últimos 90 dias e se foram pagas
    consultar<{ DataPrevista: Date; Valor: string; DataPag: Date | null; ResultadoContato: string; Situacao: string }>(`
      SELECT H.DataPrevista, H.Valor, P.DataPag, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      OUTER APPLY (SELECT MIN(R.[DataPag]) AS DataPag FROM ${recebidas} AS R
                   WHERE R.[Doc] = ${docHist('H')} AND R.[DataPag] >= CAST(H.DataHora AS DATE)) P
      WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND ISNULL(H.Documento, '') <> ''
        AND H.DataPrevista >= DATEADD(day, -90, @hoje) AND H.DataPrevista < DATEADD(day, -@tol, @hoje)`, { hoje, tol: tolerancia + 1 }),
    acompanharAcordos().catch(() => []),
  ]);
  // taxa das promessas, pelo valor
  let vCump = 0, vQueb = 0, amostraP = 0;
  for (const h of hist) {
    if (!ehPromessa(h.ResultadoContato, h.Situacao, codigos, grupos)) continue;
    const st = statusPromessa(new Date(h.DataPrevista), h.DataPag ? new Date(h.DataPag) : null, tolerancia, hoje);
    const v = valorTexto(h.Valor);
    if (st === 'CUMPRIDA') { vCump += v; amostraP++; } else if (st === 'QUEBRADA') { vQueb += v; amostraP++; }
  }
  // taxa das parcelas de acordo que já venceram (90 dias), pelo valor
  let vParc = 0, vPago = 0, amostraA = 0;
  const ini90 = addDias(hoje, -90);
  const dias: DiaPrevisao[] = [];
  for (let i = 0; i < n; i++) { const d = addDias(hoje, i); dias.push({ data: fmtData(d), diaSemana: SEMANA[d.getDay()], promessas: 0, acordos: 0, esperado: 0, itens: [] }); }
  const doDia = new Map(dias.map((d) => [d.data, d]));
  const atrasadas = { promessas: 0, acordos: 0 };
  for (const a of acs) {
    for (const p of a.parcelas) {
      const venc = lerBR(p.vencimento);
      if (venc < hoje && venc >= ini90) { vParc += p.valor; vPago += Math.min(p.valor, p.pago); amostraA++; }
      if (p.status === 'PAGA') continue;
      const falta = Math.max(0, p.valor - p.pago);
      if (!falta) continue;
      if (venc < hoje) { if (a.status !== 'QUEBRADO' && a.status !== 'CANCELADO') atrasadas.acordos += falta; continue; }
      const d = doDia.get(p.vencimento);
      if (!d) continue;
      d.acordos += falta;
      d.itens.push({ tipo: 'ACORDO', codigo: a.codigo, cliente: a.cliente, operador: a.usuario, documento: `Acordo ${a.id}`, valor: falta, obs: `Parcela ${p.numero} de ${a.parcelas.length}` });
    }
  }
  for (const p of abertas) {
    if (tipo(p.ResultadoContato, p.Situacao) !== 'PROMESSA') continue;
    const dp = dataSemHora(new Date(p.DataPrevista));
    const v = num(p.ValPre);
    if (dp < hoje) { if (addDias(dp, tolerancia) >= addDias(hoje, -30)) atrasadas.promessas += v; continue; }
    const d = doDia.get(fmtData(dp));
    if (!d) continue;
    d.promessas += v;
    d.itens.push({ tipo: 'PROMESSA', codigo: codPadrao(p.CodCliente), cliente: txt(p.Cliente), operador: txt(p.Usuario), documento: txt(p.Documento), valor: v, obs: `Prometido em ${fmtData(new Date(p.DataHora))}` });
  }
  const taxaP = vCump + vQueb > 0 ? vCump / (vCump + vQueb) : 0.5;
  const taxaA = vParc > 0 ? vPago / vParc : 0.7;
  for (const d of dias) {
    d.esperado = Math.round((d.promessas * taxaP + d.acordos * taxaA) * 100) / 100;
    d.itens.sort((a, b) => b.valor - a.valor);
  }
  const soma = (f: (d: DiaPrevisao) => number) => Math.round(dias.reduce((a, d) => a + f(d), 0) * 100) / 100;
  return {
    dias, taxaPromessa: Math.round(taxaP * 1000) / 10, taxaAcordo: Math.round(taxaA * 1000) / 10, amostraPromessa: amostraP, amostraAcordo: amostraA,
    totalPromessas: soma((d) => d.promessas), totalAcordos: soma((d) => d.acordos), totalEsperado: soma((d) => d.esperado),
    atrasadas: { promessas: Math.round(atrasadas.promessas * 100) / 100, acordos: Math.round(atrasadas.acordos * 100) / 100 },
  };
}

// ============================================================
// NÚMEROS DE UM PERÍODO POR OPERADOR (relatório semanal)
// ============================================================
export interface OperadorPeriodo { operador: string; registros: number; clientes: number; recuperado: number; titulos: number; promessas: number; valorPromessas: number; cumpridas: number; quebradas: number }
export async function numerosDoPeriodo(ini: Date, fimExcl: Date): Promise<{ recebido: number; titulos: number; recuperado: number; operadores: OperadorPeriodo[]; quebradas: { qtd: number; valor: number } }> {
  const [{ codigos, janela, tolerancia, grupos }, recebidas] = await Promise.all([parametrosPromessa(), sqlRecebidas()]);
  const hoje = dataSemHora(new Date());
  const [tot, rec, reg, prom] = await Promise.all([
    consultar<{ V: number; Q: number }>(`SELECT ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS V, COUNT(*) AS Q FROM ${recebidas} AS R WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim`, { ini, fim: fimExcl }),
    consultar<{ Usuario: string; V: number; Q: number }>(`
      SELECT U.Usuario, SUM(X.V) AS V, COUNT(*) AS Q FROM (
        SELECT ${EXPR_RECEBIDO} AS V, R.[Doc], R.[DataPag] FROM ${recebidas} AS R WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim) X
      CROSS APPLY (SELECT TOP 1 UPPER(LTRIM(RTRIM(H.Usuario))) AS Usuario FROM dbo.Cob_Historico H
                   WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = X.[Doc]
                     AND H.DataHora < DATEADD(day, 1, CAST(X.[DataPag] AS DATE))
                     AND H.DataHora >= DATEADD(day, -@janela, CAST(X.[DataPag] AS DATE))
                   ORDER BY H.DataHora DESC, H.Id DESC) U
      GROUP BY U.Usuario`, { ini, fim: fimExcl, janela }),
    consultar<{ Usuario: string; N: number; C: number }>(`
      SELECT UPPER(LTRIM(RTRIM(Usuario))) AS Usuario, COUNT(*) AS N, COUNT(DISTINCT CodCliente) AS C FROM dbo.Cob_Historico
      WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim GROUP BY UPPER(LTRIM(RTRIM(Usuario)))`, { ini, fim: fimExcl }),
    // promessas feitas no período e promessas que venceram no período (para cumpridas/quebradas)
    consultar<{ Usuario: string; DataHora: Date; DataPrevista: Date; Valor: string; DataPag: Date | null; ResultadoContato: string; Situacao: string }>(`
      SELECT UPPER(LTRIM(RTRIM(H.Usuario))) AS Usuario, H.DataHora, H.DataPrevista, H.Valor, P.DataPag, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      OUTER APPLY (SELECT MIN(R.[DataPag]) AS DataPag FROM ${recebidas} AS R WHERE R.[Doc] = ${docHist('H')} AND R.[DataPag] >= CAST(H.DataHora AS DATE)) P
      WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista IS NOT NULL AND ISNULL(H.Documento, '') <> ''
        AND ((H.DataHora >= @ini AND H.DataHora < @fim) OR (H.DataPrevista >= DATEADD(day, -@tol, @ini) AND H.DataPrevista < DATEADD(day, -@tol, @fim)))`,
    { ini, fim: fimExcl, tol: tolerancia }),
  ]);
  const ops = new Map<string, OperadorPeriodo>();
  const op = (u: string) => { const k = txt(u).toUpperCase(); if (!ops.has(k)) ops.set(k, { operador: k, registros: 0, clientes: 0, recuperado: 0, titulos: 0, promessas: 0, valorPromessas: 0, cumpridas: 0, quebradas: 0 }); return ops.get(k)!; };
  for (const r of rec) { const o = op(r.Usuario); o.recuperado += num(r.V); o.titulos += num(r.Q); }
  for (const r of reg) { const o = op(r.Usuario); o.registros = num(r.N); o.clientes = num(r.C); }
  const quebradas = { qtd: 0, valor: 0 };
  for (const p of prom) {
    if (!ehPromessa(p.ResultadoContato, p.Situacao, codigos, grupos)) continue;
    const o = op(p.Usuario);
    const dh = new Date(p.DataHora);
    if (dh >= ini && dh < fimExcl) { o.promessas++; o.valorPromessas += valorTexto(p.Valor); }
    const dp = dataSemHora(new Date(p.DataPrevista));
    const limite = addDias(dp, tolerancia);
    if (limite >= ini && limite < fimExcl) {
      const st = statusPromessa(dp, p.DataPag ? new Date(p.DataPag) : null, tolerancia, hoje);
      if (st === 'CUMPRIDA') o.cumpridas++;
      else if (st === 'QUEBRADA') { o.quebradas++; quebradas.qtd++; quebradas.valor += valorTexto(p.Valor); }
    }
  }
  const lista = [...ops.values()].filter((o) => o.registros || o.recuperado || o.promessas).sort((a, b) => b.recuperado - a.recuperado || b.registros - a.registros);
  return { recebido: num(tot[0]?.V), titulos: num(tot[0]?.Q), recuperado: lista.reduce((a, o) => a + o.recuperado, 0), operadores: lista, quebradas };
}
