// ============================================================
// SUGESTÃO DE METAS (e metas automáticas no início do mês)
//
// Meta da carteira = carteira em aberto no início do mês, por faixa de atraso,
//   × quanto de cada faixa costuma ser recebido no mês (média dos últimos N meses),
//   × (1 + desafio).
// Meta do operador = o mesmo cálculo só com a carteira dele (clientes das tarefas dele no mês;
//   sem tarefas, uma parte igual das faixas que o perfil de cobrador dele atende),
//   × (1 + desafio) × (1 + ajuste do perfil de cobrador), limitada a ± teto sobre o que ele
//   recuperou em média nos últimos 3 meses (quando tiver histórico).
//
// Os parâmetros do modo automático ficam no grupo METAS_AUTO da configuração e começam vazios.
// ============================================================
import { consultar, docHist, executar, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import { EXPR_RECEBIDO, sqlReceber, sqlRecebidas, sqlRecebidasComCliente } from '../erp';
import { exigirSupervisor, operadoresDistribuicao } from './usuarios';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { operadorElegivel, podeAtender } from '../core/regras';
import { auditar } from './auditoria';
import { lerMetas, salvarMetas, fotografarMesAtual } from './metas';

export type Faixa = 'MES' | '1-30' | '31-60' | '61-90' | '+90';
const FAIXAS: Faixa[] = ['MES', '1-30', '31-60', '61-90', '+90'];
const DIAS_FAIXA: Record<Faixa, number> = { MES: 0, '1-30': 15, '31-60': 45, '61-90': 75, '+90': 120 };
export const ROTULO_FAIXA: Record<Faixa, string> = { MES: 'Vence no mês', '1-30': '1 a 30 dias', '31-60': '31 a 60 dias', '61-90': '61 a 90 dias', '+90': '+90 dias' };

export interface ParamsMeta {
  desafio: number | null;                 // % sobre a previsão (null = 0)
  ajustes: Record<string, number | null>; // perfil de cobrador -> %
  teto: number | null;                    // % para cima/baixo sobre a média dos últimos 3 meses do operador (null = sem limite)
  meses: number | null;                   // meses de histórico para a taxa de recebimento (null = 6)
}
export interface ConfigMetaAuto extends ParamsMeta { automatico: boolean; aplicadoEm: string }

export interface FaixaSug { faixa: Faixa; rotulo: string; carteira: number; taxa: number; previsto: number }
export interface OperadorSug {
  nome: string; nivel: string; base: 'TAREFAS' | 'PERFIL'; carteira: number; previsto: number;
  ajusteNivel: number; historico: number | null; limitado: '' | 'TETO' | 'PISO'; meta: number; explicacao: string;
}
export interface SugestaoMetas {
  mes: string; params: ParamsMeta; mesesUsados: number;
  faixas: FaixaSug[]; previsao: number; metaCarteira: number; mediaRecebida3: number;
  operadores: OperadorSug[]; somaOperadores: number; niveis: string[];
}

const G = 'METAS_AUTO' as const;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const n0 = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const lerPct = (v: unknown): number | null => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const arred = (n: number) => (n >= 10000 ? Math.round(n / 100) * 100 : Math.round(n));   // meta "redonda"

// ---------- configuração do modo automático ----------
export async function lerConfigAuto(): Promise<ConfigMetaAuto> {
  const c = await lerConfiguracao(G).catch(() => ({} as Record<string, string>));
  const ajustes: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(c)) if (k.startsWith('Ajuste: ')) ajustes[up(k.slice(8))] = lerPct(v);
  return {
    automatico: up(c['Automático']) === 'SIM',
    desafio: lerPct(c['Desafio (%)']), teto: lerPct(c['Teto sobre o histórico (%)']), meses: lerPct(c['Meses de histórico']),
    ajustes, aplicadoEm: String(c['Aplicado em'] ?? ''),
  };
}

export async function salvarConfigAuto(p: ConfigMetaAuto): Promise<string> {
  const s = exigirSupervisor();
  const f = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '' : String(v));
  if (p.automatico && (p.desafio === null || p.desafio === undefined)) throw new Error('Para ligar o automático, preencha pelo menos o desafio (pode ser 0).');
  const valores: Record<string, string> = {
    'Automático': p.automatico ? 'SIM' : 'NÃO', 'Desafio (%)': f(p.desafio), 'Teto sobre o histórico (%)': f(p.teto), 'Meses de histórico': f(p.meses),
  };
  for (const [k, v] of Object.entries(p.ajustes ?? {})) valores[`Ajuste: ${up(k)}`] = f(v);
  await salvarGrupo(G, valores, s.nome);
  await auditar('META AUTOMÁTICA', `${p.automatico ? 'ligada' : 'desligada'} · desafio ${f(p.desafio) || '-'}% · teto ${f(p.teto) || '-'}%`, true, '', s.nome);
  return 'Configuração da meta automática salva.';
}

// ---------- cálculo ----------
function faixaSql(colVen: string, ini: string): string {
  return `CASE WHEN ${colVen} >= ${ini} THEN 'MES'
    WHEN DATEDIFF(day, ${colVen}, ${ini}) <= 30 THEN '1-30'
    WHEN DATEDIFF(day, ${colVen}, ${ini}) <= 60 THEN '31-60'
    WHEN DATEDIFF(day, ${colVen}, ${ini}) <= 90 THEN '61-90' ELSE '+90' END`;
}

/** Taxa de recebimento de cada faixa nos últimos `meses` meses fechados. */
async function taxasHistoricas(meses: number): Promise<{ taxa: Record<Faixa, number>; usados: number }> {
  const [receber, recebidas] = await Promise.all([sqlReceber(), sqlRecebidas()]);
  const hoje = new Date();
  const soma: Record<Faixa, { base: number; rec: number }> = Object.fromEntries(FAIXAS.map((f) => [f, { base: 0, rec: 0 }])) as never;
  let usados = 0;
  for (let i = 1; i <= meses; i++) {
    const ini = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const fim = new Date(hoje.getFullYear(), hoje.getMonth() - i + 1, 1);
    // carteira no início do mês = ainda em aberto hoje + pago a partir do início do mês (vencimento antes do fim do mês)
    const r = await consultar<{ Faixa: Faixa; Base: number; Rec: number }>(`
      SELECT X.Faixa, SUM(X.Base) AS Base, SUM(X.Rec) AS Rec FROM (
        SELECT ${faixaSql('A.DataVen', '@ini')} AS Faixa, ISNULL(A.ValPre, 0) AS Base, 0 AS Rec
          FROM ${receber} AS A WHERE A.DataVen < @fim
        UNION ALL
        SELECT ${faixaSql('R.[DataVen]', '@ini')}, ISNULL(R.[ValPre], 0), CASE WHEN R.[DataPag] < @fim THEN ${EXPR_RECEBIDO} ELSE 0 END
          FROM ${recebidas} AS R WHERE R.[DataPag] >= @ini AND R.[DataVen] < @fim
      ) X GROUP BY X.Faixa`, { ini, fim });
    if (!r.some((x) => n0(x.Rec) > 0)) continue;   // mês sem recebimento no ERP: fica de fora
    usados++;
    for (const x of r) if (soma[x.Faixa]) { soma[x.Faixa].base += n0(x.Base); soma[x.Faixa].rec += n0(x.Rec); }
  }
  const taxa = Object.fromEntries(FAIXAS.map((f) => [f, soma[f].base > 0 ? Math.min(1, soma[f].rec / soma[f].base) : 0])) as Record<Faixa, number>;
  return { taxa, usados };
}

export async function sugerirMetas(p?: Partial<ParamsMeta>): Promise<SugestaoMetas> {
  exigirSupervisor();
  const cfg = await lerConfigAuto();
  const params: ParamsMeta = {
    desafio: p && 'desafio' in p ? p.desafio ?? null : cfg.desafio,
    teto: p && 'teto' in p ? p.teto ?? null : cfg.teto,
    meses: p && 'meses' in p ? p.meses ?? null : cfg.meses,
    ajustes: { ...cfg.ajustes, ...(p?.ajustes ?? {}) },
  };
  const meses = Math.max(1, Math.min(24, Math.round(params.meses ?? 6)));
  const desafio = (params.desafio ?? 0) / 100;
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const ini3 = new Date(hoje.getFullYear(), hoje.getMonth() - 3, 1);
  const [{ taxa, usados }, receber, recCli, recebidas, ops, metasCfg] = await Promise.all([
    taxasHistoricas(meses), sqlReceber(), sqlRecebidasComCliente(), sqlRecebidas(), operadoresDistribuicao(), lerConfiguracao('METAS'),
  ]);
  const janela = Math.max(1, Math.round(Number(String(metasCfg['Dias para atribuir o recebimento ao operador'] ?? '30')) || 30));

  // carteira do início deste mês, por cliente e faixa
  const cart = await consultar<{ Codigo: string; Faixa: Faixa; Base: number }>(`
    SELECT X.Codigo, X.Faixa, SUM(X.Base) AS Base FROM (
      SELECT UPPER(LTRIM(RTRIM(CAST(A.Codigo AS NVARCHAR(40))))) AS Codigo, ${faixaSql('A.DataVen', '@ini')} AS Faixa, ISNULL(A.ValPre, 0) AS Base
        FROM ${receber} AS A WHERE A.DataVen < @fim
      UNION ALL
      SELECT UPPER(LTRIM(RTRIM(CAST(R.Codigo AS NVARCHAR(40))))), ${faixaSql('R.[DataVen]', '@ini')}, ISNULL(R.[ValPre], 0)
        FROM ${recCli} AS R WHERE R.[DataPag] >= @ini AND R.[DataVen] < @fim
    ) X GROUP BY X.Codigo, X.Faixa`, { ini, fim });
  const porFaixa: Record<Faixa, number> = Object.fromEntries(FAIXAS.map((f) => [f, 0])) as never;
  for (const c of cart) if (porFaixa[c.Faixa] !== undefined) porFaixa[c.Faixa] += n0(c.Base);
  const faixas: FaixaSug[] = FAIXAS.map((f) => ({ faixa: f, rotulo: ROTULO_FAIXA[f], carteira: r2(porFaixa[f]), taxa: taxa[f], previsto: r2(porFaixa[f] * taxa[f]) }));
  const previsao = faixas.reduce((a, x) => a + x.previsto, 0);

  // recebido nos últimos 3 meses (carteira e por operador)
  const [rec3, recOp3, tarefas] = await Promise.all([
    consultar<{ Valor: number }>(`SELECT ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS Valor FROM ${recebidas} AS R WHERE R.[DataPag] >= @a AND R.[DataPag] < @b`, { a: ini3, b: ini }),
    consultar<{ Usuario: string; Valor: number }>(`
      SELECT X.Usuario, SUM(X.V) AS Valor FROM (
        SELECT ${EXPR_RECEBIDO} AS V,
               (SELECT TOP 1 UPPER(LTRIM(RTRIM(H.Usuario))) FROM dbo.Cob_Historico H
                 WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                   AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
                 ORDER BY H.DataHora DESC, H.Id DESC) AS Usuario
        FROM ${recebidas} AS R WHERE R.[DataPag] >= @a AND R.[DataPag] < @b
      ) X WHERE ISNULL(X.Usuario, '') <> '' GROUP BY X.Usuario`, { a: ini3, b: ini, janela }),
    // clientes das tarefas de cada operador neste mês (abertas ou criadas no mês)
    consultar<{ Operador: string; CodCliente: string }>(`SELECT DISTINCT UPPER(LTRIM(RTRIM(Operador))) AS Operador, UPPER(LTRIM(RTRIM(CodCliente))) AS CodCliente
      FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE' OR CriadaEm >= @ini`, { ini }).catch(() => []),
  ]);
  const hist3 = new Map(recOp3.map((x) => [up(x.Usuario), n0(x.Valor) / 3]));
  const cliDe = new Map<string, Set<string>>();
  for (const t of tarefas) { if (!cliDe.has(t.Operador)) cliDe.set(t.Operador, new Set()); cliDe.get(t.Operador)!.add(t.CodCliente); }
  const cartCli = new Map<string, Record<Faixa, number>>();
  for (const c of cart) { const k = up(c.Codigo); if (!cartCli.has(k)) cartCli.set(k, Object.fromEntries(FAIXAS.map((f) => [f, 0])) as never); cartCli.get(k)![c.Faixa] += n0(c.Base); }

  const elegiveis = ops.filter(operadorElegivel);
  const atende = (o: typeof elegiveis[number], f: Faixa) => f === 'MES' || podeAtender(o, f, DIAS_FAIXA[f]);
  const quantosAtendem = Object.fromEntries(FAIXAS.map((f) => [f, elegiveis.filter((o) => atende(o, f)).length])) as Record<Faixa, number>;
  const teto = params.teto === null ? null : Math.abs(params.teto) / 100;

  const operadores: OperadorSug[] = elegiveis.map((o) => {
    const nome = up(o.nome);
    const clis = cliDe.get(nome);
    let carteira = 0, previsto = 0, base: OperadorSug['base'];
    if (clis && clis.size) {
      base = 'TAREFAS';
      for (const c of clis) { const v = cartCli.get(c); if (!v) continue; for (const f of FAIXAS) { carteira += v[f]; previsto += v[f] * taxa[f]; } }
    } else {
      base = 'PERFIL';
      for (const f of FAIXAS) if (atende(o, f) && quantosAtendem[f] > 0) { const parte = porFaixa[f] / quantosAtendem[f]; carteira += parte; previsto += parte * taxa[f]; }
    }
    const nivel = up(o.nivel ?? '');
    const ajusteNivel = (nivel && params.ajustes[nivel] !== null && params.ajustes[nivel] !== undefined ? params.ajustes[nivel]! : 0) / 100;
    let meta = previsto * (1 + desafio) * (1 + ajusteNivel);
    const h = hist3.get(nome) ?? null;
    let limitado: OperadorSug['limitado'] = '';
    if (teto !== null && h !== null && h > 0) {
      if (meta > h * (1 + teto)) { meta = h * (1 + teto); limitado = 'TETO'; }
      else if (meta < h * (1 - teto)) { meta = h * (1 - teto); limitado = 'PISO'; }
    }
    meta = arred(Math.max(0, meta));
    const m = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
    const partes = [
      base === 'TAREFAS' ? `carteira das tarefas dele ${m(carteira)}` : `parte das faixas que o perfil atende ${m(carteira)}`,
      `previsão de recebimento ${m(previsto)}`,
      desafio ? `desafio ${params.desafio}%` : '',
      ajusteNivel ? `${nivel || 'sem perfil'} ${ajusteNivel > 0 ? '+' : ''}${Math.round(ajusteNivel * 100)}%` : '',
      h !== null ? `média dos últimos 3 meses ${m(h)}` : 'sem histórico',
      limitado === 'TETO' ? `limitada a +${params.teto}% do histórico` : limitado === 'PISO' ? `subiu para −${params.teto}% do histórico` : '',
    ].filter(Boolean);
    return { nome: o.nome, nivel, base, carteira: r2(carteira), previsto: r2(previsto), ajusteNivel: ajusteNivel * 100, historico: h === null ? null : r2(h), limitado, meta, explicacao: partes.join(' · ') };
  });

  const niveis = [...new Set((await consultar<{ Nome: string }>('SELECT Nome FROM dbo.Cob_NiveisCobrador').catch(() => [])).map((x) => up(x.Nome)).filter(Boolean))];
  return {
    mes: `${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`, params, mesesUsados: usados,
    faixas, previsao: r2(previsao), metaCarteira: arred(previsao * (1 + desafio)), mediaRecebida3: r2(n0(rec3[0]?.Valor) / 3),
    operadores, somaOperadores: operadores.reduce((a, o) => a + o.meta, 0), niveis,
  };
}

/** No começo do mês, com o automático ligado: calcula e grava as metas uma vez (chamado ao abrir a supervisão). */
export async function aplicarAutomaticoSePreciso(): Promise<void> {
  const cfg = await lerConfigAuto();
  const hoje = new Date();
  const mes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  if (!cfg.automatico || cfg.aplicadoEm === mes) return;
  const sug = await sugerirMetas();
  const atual = await lerMetas();
  const recPorOperador: Record<string, number> = {};
  for (const o of sug.operadores) recPorOperador[up(o.nome)] = o.meta;
  await salvarMetas({ ...atual, metaCarteira: sug.metaCarteira, recPadrao: 0, recPorOperador });
  await executar(`MERGE dbo.Cob_Config AS T USING (SELECT @g AS Grupo, @c AS Chave) AS O ON T.Grupo = O.Grupo AND T.Chave = O.Chave
    WHEN MATCHED THEN UPDATE SET Valor = @v, AlteradoEm = GETDATE(), AlteradoPor = 'automático'
    WHEN NOT MATCHED THEN INSERT (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES (@g, @c, @v, 0, GETDATE(), 'automático');`, { g: G, c: 'Aplicado em', v: mes });
  await fotografarMesAtual('automático').catch(() => undefined);
  await auditar('META AUTOMÁTICA', `metas de ${sug.mes} definidas sozinhas: carteira ${sug.metaCarteira}, ${sug.operadores.length} operador(es)`, true, '', 'automático');
}
