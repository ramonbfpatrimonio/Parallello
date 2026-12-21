// ============================================================
// RELATÓRIOS GERENCIAIS e COMISSÃO
// - Foto diária da carteira (Cob_Snapshot) para comparar a carteira de hoje com a de 30 dias atrás.
// - Vencimentos x recebimentos por mês, prazo médio de recebimento, concentração nos maiores devedores.
// - Comissão da equipe por faixa de atraso do título no dia do pagamento.
// ============================================================
import { consultar, docHist, executar, transacao, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import type { FaixaComissao, FaixaRelatorio, MesRelatorio, RelatorioComissao, RelatorioGerencial } from '../../shared/types';
import { montarPainel } from '../core/painel';
import { fmtData, fmtDataHora, round2 } from '../core/regras';
import { EXPR_RECEBIDO, sqlReceber, sqlRecebidas } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { lerEntrada } from './painel';
import { empresasPermitidas, exigirSupervisor } from './usuarios';

const FAIXAS = ['A VENCER', 'PRÓXIMOS 7', 'VENCE HOJE', 'VENCIDO 1-30', 'VENCIDO 31-60', 'VENCIDO 61-90', 'VENCIDO +90'];
const vencida = (f: string) => f.startsWith('VENCIDO');
const n = (v: unknown) => Number(v) || 0;
const mesTxt = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

// ---------------------------------------------------------------- foto diária
export async function tirarFoto(): Promise<string> {
  const painel = montarPainel(await lerEntrada('', undefined, { incluirTerceirizados: true }), 'TODOS', new Date(), false);
  const ag = new Map<string, { qtd: number; cli: Set<string>; valor: number }>();
  for (const c of painel.clientes) for (const t of c.titulos) {
    for (const base of ['(TODAS)', t.base || '(TODAS)']) {
      const k = `${base}|${t.faixa}`;
      const g = ag.get(k) ?? { qtd: 0, cli: new Set(), valor: 0 };
      g.qtd++; g.cli.add(c.codigo); g.valor += t.valor;
      ag.set(k, g);
      if (!t.base) break;
    }
  }
  const hoje = new Date(); const dia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  await transacao(async (tx) => {
    await tx.executar('DELETE FROM dbo.Cob_Snapshot WHERE Dia = @d', { d: dia });
    for (const [k, g] of ag) {
      const [base, faixa] = k.split('|');
      await tx.executar('INSERT INTO dbo.Cob_Snapshot (Dia, Base, Faixa, Qtd, Clientes, Valor) VALUES (@d, @b, @f, @q, @c, @v)',
        { d: dia, b: base.slice(0, 60), f: faixa, q: g.qtd, c: g.cli.size, v: round2(g.valor) });
    }
  });
  await executar('DELETE FROM dbo.Cob_Snapshot WHERE Dia < DATEADD(day, -800, GETDATE())');
  const tot = [...ag.entries()].filter(([k]) => k.startsWith('(TODAS)|')).reduce((s, [, g]) => s + g.valor, 0);
  return `Foto da carteira de ${fmtData(dia)} gravada (${tot.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`;
}

// ---------------------------------------------------------------- relatório gerencial
export async function relatorioGerencial(empresa: string): Promise<RelatorioGerencial> {
  exigirSupervisor();
  const perm = await empresasPermitidas();
  const hoje = new Date();
  const entrada = await lerEntrada('', undefined, { incluirTerceirizados: true });
  const empresas = [...new Set(entrada.titulos.map((t) => t.base ?? '').filter(Boolean))].sort();
  const emp = empresa && empresas.includes(empresa) ? empresa : '';
  const ent = emp ? { ...entrada, titulos: entrada.titulos.filter((t) => t.base === emp) } : entrada;
  const painel = montarPainel(ent, 'TODOS', hoje, false);

  // aging de hoje
  const ag = new Map<string, FaixaRelatorio>(FAIXAS.map((f) => [f, { faixa: f, qtd: 0, clientes: 0, valor: 0, antes: null }]));
  const cliFx = new Map<string, Set<string>>();
  for (const c of painel.clientes) for (const t of c.titulos) {
    const g = ag.get(t.faixa)!; g.qtd++; g.valor += t.valor;
    const s = cliFx.get(t.faixa) ?? new Set(); s.add(c.codigo); cliFx.set(t.faixa, s);
  }
  for (const [f, s] of cliFx) ag.get(f)!.clientes = s.size;

  // comparação com a foto de ~30 dias atrás (a mais próxima até essa data)
  const baseFoto = emp || '(TODAS)';
  const foto = await consultar<{ Dia: Date }>('SELECT MAX(Dia) AS Dia FROM dbo.Cob_Snapshot WHERE Base = @b AND Dia <= DATEADD(day, -28, CAST(GETDATE() AS DATE))', { b: baseFoto }).catch(() => []);
  let dataComparacao = '';
  if (foto[0]?.Dia) {
    dataComparacao = fmtData(new Date(foto[0].Dia));
    const r = await consultar<{ Faixa: string; Valor: number }>('SELECT Faixa, Valor FROM dbo.Cob_Snapshot WHERE Base = @b AND Dia = @d', { b: baseFoto, d: foto[0].Dia });
    for (const f of ag.values()) f.antes = 0;
    for (const x of r) { const g = ag.get(x.Faixa); if (g) g.antes = n(x.Valor); }
  }
  const evolucao = (await consultar<{ Dia: Date; Faixa: string; Valor: number }>(
    'SELECT Dia, Faixa, Valor FROM dbo.Cob_Snapshot WHERE Base = @b AND Dia >= DATEADD(day, -90, CAST(GETDATE() AS DATE)) ORDER BY Dia', { b: baseFoto }).catch(() => []))
    .reduce((m, x) => {
      const k = fmtData(new Date(x.Dia));
      const e = m.get(k) ?? { dia: k, vencido: 0, aVencer: 0 };
      if (vencida(x.Faixa)) e.vencido += n(x.Valor); else e.aVencer += n(x.Valor);
      return m.set(k, e);
    }, new Map<string, { dia: string; vencido: number; aVencer: number }>());

  // vencimentos x recebimentos dos últimos 12 meses
  const ini = new Date(hoje.getFullYear(), hoje.getMonth() - 11, 1);
  const filtroBase = emp ? 'AND R.[Base] = @emp' : perm ? `AND UPPER(R.[Base]) IN (${perm.map((_, i) => `@pe${i}`).join(',')})` : '';
  const pPerm: Record<string, unknown> = { ini, emp };
  perm?.forEach((x, i) => { pPerm[`pe${i}`] = x; });
  const [rec, abertos] = await Promise.all([
    consultar<{ A: number; M: number; Total: number; EmDia: number; DoVencido: number; DiasPond: number; VencNoMes: number }>(`
      SELECT YEAR(R.[DataPag]) AS A, MONTH(R.[DataPag]) AS M, SUM(X.V) AS Total,
             SUM(CASE WHEN R.[DataPag] <= R.[DataVen] THEN X.V ELSE 0 END) AS EmDia,
             SUM(CASE WHEN R.[DataPag] > R.[DataVen] THEN X.V ELSE 0 END) AS DoVencido,
             SUM(X.V * CASE WHEN R.[DataPag] > R.[DataVen] THEN DATEDIFF(day, R.[DataVen], R.[DataPag]) ELSE 0 END) AS DiasPond,
             0 AS VencNoMes
      FROM ${await sqlRecebidas()} AS R CROSS APPLY (SELECT ${EXPR_RECEBIDO} AS V) X
      WHERE R.[DataPag] >= @ini AND R.[DataVen] IS NOT NULL ${filtroBase}
      GROUP BY YEAR(R.[DataPag]), MONTH(R.[DataPag])`, pPerm),
    // o que venceu em cada mês: os que ainda estão abertos + os que foram pagos (pela data de vencimento)
    consultar<{ A: number; M: number; Valor: number }>(`
      SELECT A, M, SUM(V) AS Valor FROM (
        SELECT YEAR(R.[DataVen]) AS A, MONTH(R.[DataVen]) AS M, ISNULL(R.[ValPre], 0) AS V FROM ${await sqlReceber()} AS R WHERE R.[DataVen] >= @ini AND R.[DataVen] < CAST(GETDATE() + 1 AS DATE) ${filtroBase}
        UNION ALL
        SELECT YEAR(R.[DataVen]), MONTH(R.[DataVen]), ISNULL(R.[ValPre], 0) FROM ${await sqlRecebidas()} AS R WHERE R.[DataVen] >= @ini AND R.[DataVen] < CAST(GETDATE() + 1 AS DATE) ${filtroBase}
      ) Z GROUP BY A, M`, pPerm),
  ]);
  const meses: MesRelatorio[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(ini.getFullYear(), ini.getMonth() + i, 1);
    const r = rec.find((x) => n(x.A) === d.getFullYear() && n(x.M) === d.getMonth() + 1);
    const v = abertos.find((x) => n(x.A) === d.getFullYear() && n(x.M) === d.getMonth() + 1);
    const total = n(r?.Total);
    meses.push({
      mes: mesTxt(d), venceu: round2(n(v?.Valor)), pagoEmDia: round2(n(r?.EmDia)), recebidoVencido: round2(n(r?.DoVencido)), recebidoTotal: round2(total),
      prazoMedio: n(r?.DoVencido) ? Math.round((n(r?.DiasPond) / n(r?.DoVencido)) * 10) / 10 : 0,
      pctEmDia: total ? Math.round((n(r?.EmDia) / total) * 1000) / 10 : 0,
    });
  }

  // concentração: maiores devedores do vencido
  const devedores = painel.clientes.map((c) => {
    const ts = c.titulos.filter((t) => vencida(t.faixa));
    return { codigo: c.codigo, cliente: c.nome, valor: round2(ts.reduce((s, t) => s + t.valorAtual, 0)), maiorAtraso: Math.max(0, ...ts.map((t) => t.dias)) };
  }).filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
  const totalVencido = round2(devedores.reduce((s, x) => s + x.valor, 0));
  let acum = 0;
  const concentracao = devedores.slice(0, 10).map((x) => { acum += x.valor; return { ...x, pct: totalVencido ? (x.valor / totalVencido) * 100 : 0, acumulado: totalVencido ? (acum / totalVencido) * 100 : 0 }; });

  const aging = [...ag.values()].map((f) => ({ ...f, valor: round2(f.valor) }));
  return {
    geradoEm: fmtDataHora(hoje), empresas, empresa: emp, aging, dataComparacao, evolucao: [...evolucao.values()], meses, concentracao,
    totalVencido: round2(aging.filter((f) => vencida(f.faixa)).reduce((s, f) => s + f.valor, 0)),
    totalAVencer: round2(aging.filter((f) => !vencida(f.faixa)).reduce((s, f) => s + f.valor, 0)),
  };
}

// ---------------------------------------------------------------- comissão
export const FAIXAS_COMISSAO_PADRAO = '1-30:1; 31-60:2; 61-90:3; 91-180:4; 181+:5';

export function lerFaixasComissao(texto: string): FaixaComissao[] {
  const r: FaixaComissao[] = [];
  for (const p of String(texto || '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*(?:-\s*(\d+)|\+)\s*:\s*([\d.,]+)$/.exec(p);
    if (!m) throw new Error(`Faixa de comissão inválida: "${p}". Use por exemplo 1-30:1; 31-60:2; 181+:5`);
    r.push({ de: Number(m[1]), ate: m[2] === undefined ? null : Number(m[2]), perc: Number(m[3].replace(',', '.')) });
  }
  r.sort((a, b) => a.de - b.de);
  for (let i = 1; i < r.length; i++) if (r[i - 1].ate === null || r[i].de <= (r[i - 1].ate as number)) throw new Error('As faixas de comissão se sobrepõem.');
  return r;
}
const rotuloFaixa = (f: FaixaComissao) => (f.ate === null ? `${f.de}+ dias` : `${f.de} a ${f.ate} dias`);

export async function configComissao(): Promise<{ faixas: string; janelaDias: number; pagarEmDia: boolean }> {
  const c = await lerConfiguracao('COMISSAO');
  const m = await lerConfiguracao('METAS');
  return {
    faixas: String(c['Faixas'] ?? '').trim() || FAIXAS_COMISSAO_PADRAO,
    janelaDias: Math.max(1, parseInt(String(m['Dias para atribuir o recebimento ao operador'] ?? '30'), 10) || 30),
    pagarEmDia: false,
  };
}

export async function salvarComissao(faixas: string): Promise<string> {
  const s = exigirSupervisor();
  lerFaixasComissao(faixas);
  await salvarGrupo('COMISSAO', { 'Faixas': faixas.trim() }, s.nome);
  return 'Faixas de comissão salvas.';
}

/** mes = 'MM/AAAA' (vazio = mês atual). */
export async function relatorioComissao(mes: string): Promise<RelatorioComissao> {
  exigirSupervisor();
  const hoje = new Date();
  const [mm, aa] = String(mes || '').split('/').map(Number);
  const ini = aa ? new Date(aa, mm - 1, 1) : new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = new Date(ini.getFullYear(), ini.getMonth() + 1, 1);
  const cfg = await configComissao();
  const faixas = lerFaixasComissao(cfg.faixas);
  const r = await consultar<{ Usuario: string; Dias: number; Valor: number; Qtd: number }>(`
    SELECT X.Usuario, X.Dias, SUM(X.V) AS Valor, COUNT(*) AS Qtd FROM (
      SELECT ${EXPR_RECEBIDO} AS V, CASE WHEN R.[DataPag] > R.[DataVen] THEN DATEDIFF(day, R.[DataVen], R.[DataPag]) ELSE 0 END AS Dias,
             (SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) FROM dbo.Cob_Historico H
               WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                 AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                 AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
               ORDER BY H.DataHora DESC, H.Id DESC) AS Usuario
      FROM ${await sqlRecebidas()} AS R
      WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim AND R.[DataVen] IS NOT NULL
    ) X
    WHERE ISNULL(X.Usuario, '') <> '' AND UPPER(X.Usuario) <> 'SISTEMA'
    GROUP BY X.Usuario, X.Dias`, { ini, fim, janela: cfg.janelaDias });
  const porOp = new Map<string, { operador: string; mapa: Map<string, { valor: number; qtd: number; perc: number }> }>();
  for (const x of r) {
    const dias = n(x.Dias);
    const f = faixas.find((k) => dias >= k.de && (k.ate === null || dias <= k.ate));
    if (!f) continue;   // pago em dia ou fora das faixas: sem comissão
    const k = String(x.Usuario).toUpperCase();
    const o = porOp.get(k) ?? { operador: String(x.Usuario), mapa: new Map() };
    const g = o.mapa.get(rotuloFaixa(f)) ?? { valor: 0, qtd: 0, perc: f.perc };
    g.valor += n(x.Valor); g.qtd += n(x.Qtd);
    o.mapa.set(rotuloFaixa(f), g);
    porOp.set(k, o);
  }
  const linhas = [...porOp.values()].map((o) => {
    const fx = faixas.map((f) => { const g = o.mapa.get(rotuloFaixa(f)); const valor = round2(g?.valor ?? 0); return { rotulo: rotuloFaixa(f), valor, qtd: g?.qtd ?? 0, comissao: round2(valor * f.perc / 100) }; });
    return { operador: o.operador, faixas: fx, recuperado: round2(fx.reduce((s, x) => s + x.valor, 0)), comissao: round2(fx.reduce((s, x) => s + x.comissao, 0)) };
  }).sort((a, b) => b.comissao - a.comissao);
  return {
    mes: mesTxt(ini), faixas, janelaDias: cfg.janelaDias, linhas,
    total: round2(linhas.reduce((s, l) => s + l.recuperado, 0)), totalComissao: round2(linhas.reduce((s, l) => s + l.comissao, 0)),
  };
}
