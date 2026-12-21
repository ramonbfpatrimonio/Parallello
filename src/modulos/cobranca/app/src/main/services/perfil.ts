// ============================================================
// PERFIL DE PAGAMENTO DO CLIENTE (últimos 12 meses de Contas Recebidas)
// Classe e nota de 0 a 100 = chance de receber. Recalculado todo dia de madrugada.
// ============================================================
import { consultar, docHist, transacao } from '../db';
import type { ClassePerfil, ClientePainel, PerfilCliente } from '../../shared/types';
import { codPadrao, fmtDataHora } from '../core/regras';
import { EXPR_RECEBIDO, sqlRecebidas, sqlRecebidasComCliente } from '../erp';

export const ROTULO_PERFIL: Record<ClassePerfil, string> = {
  BOM: 'Bom pagador', ATRASA_POUCO: 'Atrasa pouco', PAGA_COM_COBRANCA: 'Paga quando cobrado', REGULAR: 'Regular', DIFICIL: 'Difícil', SEM_HISTORICO: 'Sem histórico',
};

/** Pontos tirados pelo maior atraso: até 60 dias não tira nada; de 60 a 180 dias tira até 15; acima de 180, 15. */
export function descontoMaiorAtraso(maiorAtraso: number): number {
  if (maiorAtraso <= 60) return 0;
  return Math.round(Math.min(15, ((maiorAtraso - 60) / 120) * 15));
}

/** Regras da classe e da nota (simples de explicar para a equipe). */
export function classificar(qtd: number, pctEmDia: number, atrasoMedio: number, pctAposCobranca: number, maiorAtraso = 0): { classe: ClassePerfil; score: number } {
  if (qtd < 3) return { classe: 'SEM_HISTORICO', score: 50 };
  // nota: pontualidade 50%, tamanho do atraso 30%, histórico 20%; menos o desconto do maior atraso
  const base = Math.round(100 * (0.5 * (pctEmDia / 100) + 0.3 * Math.max(0, 1 - atrasoMedio / 60) + 0.2 * Math.min(1, qtd / 12)));
  const score = base - descontoMaiorAtraso(maiorAtraso);
  let classe: ClassePerfil;
  if (pctEmDia >= 80 && maiorAtraso <= 90) classe = 'BOM';
  else if (atrasoMedio > 30) classe = 'DIFICIL';
  else if (atrasoMedio <= 10) classe = 'ATRASA_POUCO';
  else if (pctAposCobranca >= 50) classe = 'PAGA_COM_COBRANCA';
  else classe = 'REGULAR';
  return { classe, score: Math.max(0, Math.min(100, score)) };
}

/**
 * Ajuste da nota pelo comportamento na cobrança (além do histórico de pagamento):
 * - não atende: 3 ou mais ligações nos últimos 90 dias e nenhuma atendida tira 15; atendimento abaixo de 25% tira 8;
 * - acordo quebrado (cancelado) nos últimos 180 dias: tira 10 por acordo, até 20.
 */
export function ajusteComportamento(ligacoes: number, atendidas: number, acordosQuebrados: number): number {
  let a = 0;
  if (ligacoes >= 3) {
    if (atendidas <= 0) a -= 15;
    else if (atendidas / ligacoes < 0.25) a -= 8;
  }
  a -= Math.min(20, Math.max(0, acordosQuebrados) * 10);
  return a;
}

export async function recalcularPerfis(): Promise<string> {
  let fonte: string;
  try { fonte = await sqlRecebidasComCliente(); await consultar(`SELECT TOP 1 R.Codigo FROM ${fonte} AS R`); }
  catch { throw new Error('A tabela de recebidas do ERP não informou o cliente: não dá para calcular o perfil.'); }
  void sqlRecebidas;
  // o EXISTS fica na consulta de dentro: o SQL Server não deixa somar uma subconsulta direto
  const r = await consultar<{ Codigo: string; N: number; EmDia: number; AtrasoMedio: number; Maior: number; AposCob: number; Valor: number; Ultimo: Date | null; ValorUltimo: number | null }>(`
    SELECT X.Codigo, COUNT(*) AS N, SUM(X.EmDia) AS EmDia, AVG(CAST(X.Atraso AS FLOAT)) AS AtrasoMedio, MAX(X.Atraso) AS Maior,
           SUM(X.AposCob) AS AposCob, ISNULL(SUM(X.V), 0) AS Valor,
           MAX(X.DiaPag) AS Ultimo, SUM(CASE WHEN X.DiaPag = X.UltDia THEN X.V END) AS ValorUltimo
    FROM (
      SELECT R.Codigo, CAST(R.[DataPag] AS DATE) AS DiaPag,
             MAX(CAST(R.[DataPag] AS DATE)) OVER (PARTITION BY R.Codigo) AS UltDia,
             CASE WHEN CAST(R.[DataPag] AS DATE) <= CAST(R.[DataVen] AS DATE) THEN 1 ELSE 0 END AS EmDia,
             CASE WHEN R.[DataPag] > R.[DataVen] THEN DATEDIFF(day, R.[DataVen], R.[DataPag]) ELSE 0 END AS Atraso,
             CASE WHEN EXISTS (SELECT 1 FROM dbo.Cob_Historico H WHERE ${docHist('H')} = R.[Doc] AND H.Tipo = 'REGISTRO' AND H.DataHora <= DATEADD(day, 1, R.[DataPag])) THEN 1 ELSE 0 END AS AposCob,
             ${EXPR_RECEBIDO} AS V
      FROM ${fonte} AS R
      WHERE R.[DataPag] >= DATEADD(day, -365, GETDATE()) AND R.[DataVen] IS NOT NULL AND R.Codigo IS NOT NULL
    ) X
    GROUP BY X.Codigo`);
  // comportamento na cobrança: ligações atendidas (90 dias) e acordos quebrados (180 dias), por cliente
  const [ligs, acs] = await Promise.all([
    consultar<{ Cod: string; N: number; A: number }>(`
      SELECT CodCliente AS Cod, COUNT(*) AS N, SUM(CASE WHEN UPPER(ISNULL(Status, '')) = 'ATENDIDA' THEN 1 ELSE 0 END) AS A
      FROM dbo.Cob_LogLigacoes WHERE DataHora >= DATEADD(day, -90, GETDATE()) AND ISNULL(CodCliente, '') <> '' GROUP BY CodCliente`).catch(() => []),
    consultar<{ Cod: string; N: number }>(`
      SELECT CodCliente AS Cod, COUNT(*) AS N FROM dbo.Cob_Acordos
      WHERE Status = 'CANCELADO' AND ISNULL(DataStatus, DataHora) >= DATEADD(day, -180, GETDATE()) GROUP BY CodCliente`).catch(() => []),
  ]);
  const ligDe = new Map<string, { n: number; a: number }>();
  for (const l of ligs) { const k = codPadrao(l.Cod); const v = ligDe.get(k) ?? { n: 0, a: 0 }; ligDe.set(k, { n: v.n + Number(l.N || 0), a: v.a + Number(l.A || 0) }); }
  const acDe = new Map<string, number>();
  for (const x of acs) { const k = codPadrao(x.Cod); acDe.set(k, (acDe.get(k) ?? 0) + Number(x.N || 0)); }
  // monta tudo antes e troca numa transação só: se der erro no meio (ou outro PC estiver
  // recalculando ao mesmo tempo), a tabela antiga fica como estava e a fila não perde a nota
  const lotes: { sql: string; p: Record<string, unknown> }[] = [];
  // 11 parâmetros por cliente: lotes de 150 (1.650 parâmetros); o SQL Server aceita no máximo 2.100 por comando
  for (let i = 0; i < r.length; i += 150) {
    const parte = r.slice(i, i + 150);
    const p: Record<string, unknown> = {};
    const valores = parte.map((x, j) => {
      const n = Number(x.N) || 0;
      const emDia = n ? (Number(x.EmDia) / n) * 100 : 0;
      const apos = n ? (Number(x.AposCob) / n) * 100 : 0;
      const at = Number(x.AtrasoMedio) || 0;
      const c = classificar(n, emDia, at, apos, Number(x.Maior) || 0);
      const lg = ligDe.get(codPadrao(x.Codigo));
      c.score = Math.max(0, Math.min(100, c.score + ajusteComportamento(lg?.n ?? 0, lg?.a ?? 0, acDe.get(codPadrao(x.Codigo)) ?? 0)));
      Object.assign(p, { [`c${j}`]: codPadrao(x.Codigo), [`k${j}`]: c.classe, [`s${j}`]: c.score, [`n${j}`]: n, [`e${j}`]: emDia, [`a${j}`]: at, [`m${j}`]: Number(x.Maior) || 0, [`p${j}`]: apos, [`v${j}`]: Number(x.Valor) || 0,
        [`u${j}`]: x.Ultimo ?? null, [`w${j}`]: x.ValorUltimo == null ? null : Number(x.ValorUltimo) });
      return `(@c${j}, @k${j}, @s${j}, @n${j}, @e${j}, @a${j}, @m${j}, @p${j}, @v${j}, @u${j}, @w${j}, GETDATE())`;
    });
    lotes.push({ sql: `INSERT INTO dbo.Cob_PerfilCliente (CodCliente, Classe, Score, Qtd, PctEmDia, AtrasoMedio, MaiorAtraso, PctAposCobranca, ValorPago, UltimoPag, ValorUltimo, AtualizadoEm) VALUES ${valores.join(',')}`, p });
  }
  if (!lotes.length) throw new Error('Nenhum pagamento encontrado nos últimos 12 meses: o perfil anterior foi mantido.');
  await transacao(async (tx) => {
    // trava a tabela até o fim: dois PCs recalculando ao mesmo tempo esperam um ao outro
    await tx.executar('DELETE FROM dbo.Cob_PerfilCliente WITH (TABLOCKX)');
    for (const l of lotes) await tx.executar(l.sql, l.p);
  });
  cache = null;
  return `Perfil de pagamento calculado para ${r.length.toLocaleString('pt-BR')} clientes.`;
}

let cache: { quando: number; mapa: Map<string, PerfilCliente> } | null = null;

export async function perfis(): Promise<Map<string, PerfilCliente>> {
  if (cache && Date.now() - cache.quando < 120000) return cache.mapa;
  const r = await consultar<Record<string, any>>('SELECT * FROM dbo.Cob_PerfilCliente').catch(() => []);
  const m = new Map<string, PerfilCliente>(r.map((x) => [String(x.CodCliente), {
    classe: x.Classe, score: Number(x.Score), qtd: Number(x.Qtd), pctEmDia: Number(x.PctEmDia), atrasoMedio: Number(x.AtrasoMedio), maiorAtraso: Number(x.MaiorAtraso),
    pctAposCobranca: Number(x.PctAposCobranca), valorPago: Number(x.ValorPago), atualizadoEm: fmtDataHora(new Date(x.AtualizadoEm)),
    ultimoPag: x.UltimoPag ? new Date(x.UltimoPag).toISOString().slice(0, 10) : '', valorUltimo: x.ValorUltimo == null ? null : Number(x.ValorUltimo),
  }]));
  cache = { quando: Date.now(), mapa: m };
  return m;
}

/** Tabela vazia (ex.: recálculo interrompido): recalcula sozinho, no máximo 1 vez a cada 30 min. */
let ultimaRecuperacao = 0;
async function recuperarPerfis(): Promise<Map<string, PerfilCliente>> {
  if (Date.now() - ultimaRecuperacao < 30 * 60000) return new Map();
  ultimaRecuperacao = Date.now();
  try {
    console.log('[perfil] tabela vazia, recalculando:', await recalcularPerfis());
    return await perfis();
  } catch (e) {
    console.error('[perfil] recálculo automático falhou:', (e as Error).message);
    return new Map();
  }
}

/** Coloca o perfil em cada cliente da fila. */
export async function anotarPerfil(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  let m = await perfis();
  if (!m.size) m = await recuperarPerfis();
  if (!m.size) return clientes;
  for (const c of clientes) { const p = m.get(c.codigo); if (p) c.perfil = p; }
  return clientes;
}
