// ============================================================
// METAS DA EQUIPE
// Meta de recuperação (R$ no mês) e de ligações (por dia) de cada operador.
// Gravadas no grupo METAS da configuração: um valor padrão para todos e as exceções por nome
// (NOME=valor; NOME=valor), que é o mesmo formato que a tela de Configurações já usa.
// ============================================================
import { exigirSupervisor } from './usuarios';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { auditar } from './auditoria';
import { consultar, docHist, executar, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import { EXPR_RECEBIDO, sqlRecebidas } from '../erp';
import { operadoresDistribuicao } from './usuarios';
import { operadorElegivel } from '../core/regras';
import { lerMetasPorEmpresa } from './desempenho';

const K_REC = 'Meta de recuperação por operador (R$ no mês)';
const K_REC_OP = 'Metas de recuperação por operador';
const K_LIG = 'Meta de ligações por dia (por operador)';
const K_LIG_OP = 'Metas de ligações por operador';
const K_CART = 'Meta de recebimento do mês (R$)';

export interface ConfigMetas {
  metaCarteira: number;
  recPadrao: number; ligPadrao: number;
  recPorOperador: Record<string, number>; ligPorOperador: Record<string, number>;
}

const num = (v: unknown) => { const n = Number(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : 0; };
function lerLista(s: string): Record<string, number> {
  const r: Record<string, number> = {};
  for (const p of String(s ?? '').split(';')) { const i = p.indexOf('='); if (i > 0) r[p.slice(0, i).trim().toUpperCase()] = num(p.slice(i + 1)); }
  return r;
}
const escreverLista = (m: Record<string, number>, padrao: number) =>
  Object.entries(m).filter(([n, v]) => n.trim() && v !== padrao).map(([n, v]) => `${n.trim().toUpperCase()}=${v}`).join('; ');

export async function lerMetas(): Promise<ConfigMetas> {
  exigirSupervisor();
  const c = await lerConfiguracao('METAS');
  return {
    metaCarteira: num(c[K_CART]),
    recPadrao: num(c[K_REC]), ligPadrao: Math.round(num(c[K_LIG] ?? '40')),
    recPorOperador: lerLista(c[K_REC_OP] ?? ''), ligPorOperador: lerLista(c[K_LIG_OP] ?? ''),
  };
}

export async function salvarMetas(m: ConfigMetas): Promise<string> {
  const s = exigirSupervisor();
  const recPadrao = num(m.recPadrao), ligPadrao = Math.round(num(m.ligPadrao));
  const rec: Record<string, number> = {}, lig: Record<string, number> = {};
  for (const [n, v] of Object.entries(m.recPorOperador ?? {})) rec[n] = num(v);
  for (const [n, v] of Object.entries(m.ligPorOperador ?? {})) lig[n] = Math.round(num(v));
  await salvarGrupo('METAS', {
    [K_CART]: String(num(m.metaCarteira)),
    [K_REC]: String(recPadrao), [K_REC_OP]: escreverLista(rec, recPadrao),
    [K_LIG]: String(ligPadrao), [K_LIG_OP]: escreverLista(lig, ligPadrao),
  }, s.nome);
  await fotografarMesAtual(s.nome).catch(() => undefined);
  await auditar('METAS ALTERADAS', `carteira ${num(m.metaCarteira)} · recuperação padrão ${recPadrao} · ligações padrão ${ligPadrao}`, true, '', s.nome);
  return 'Metas salvas.';
}

// ============================================================
// HISTÓRICO DAS METAS
// A meta de cada mês fica gravada em Cob_MetasMes (foto tirada ao salvar as metas e ao abrir o
// histórico no mês corrente). O recebido de cada mês vem do ERP; o recuperado por operador é
// calculado como no mês atual (pagamento creditado ao último operador que cobrou o título).
// ============================================================

export interface LinhaMetaHist { nome: string; meta: number | null; manual: boolean; realizado: number; perc: number | null }
export interface MesMetaHist {
  mes: string;            // aaaa-mm
  rotulo: string;         // nov/2026
  atual: boolean;
  carteira: LinhaMetaHist;
  empresas: LinhaMetaHist[];
  operadores: LinhaMetaHist[];
}

const NOMES_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const chaveMes = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const rotuloMes = (k: string) => `${NOMES_MES[Number(k.slice(5, 7)) - 1]}/${k.slice(0, 4)}`;

/** Grava a meta do mês corrente (carteira, empresas e cada operador ativo) a partir da configuração. */
export async function fotografarMesAtual(usuario = 'sistema', somenteSeFaltar = false): Promise<void> {
  const mes = chaveMes(new Date());
  if (somenteSeFaltar) {
    const r = await consultar<{ N: number }>('SELECT COUNT(*) AS N FROM dbo.Cob_MetasMes WHERE Mes = @m', { m: mes });
    if ((r[0]?.N ?? 0) > 0) return;
  }
  const c = await lerConfiguracao('METAS');
  const recPadrao = num(c[K_REC]);
  const porOp = lerLista(c[K_REC_OP] ?? '');
  const linhas: { tipo: string; nome: string; meta: number }[] = [{ tipo: 'CARTEIRA', nome: '', meta: num(c[K_CART]) }];
  for (const [emp, v] of lerMetasPorEmpresa(String(c['Metas por empresa'] ?? ''))) linhas.push({ tipo: 'EMPRESA', nome: emp, meta: v });
  for (const u of await operadoresDistribuicao().catch(() => [])) {
    if (!operadorElegivel(u)) continue;
    linhas.push({ tipo: 'OPERADOR', nome: u.nome.trim().toUpperCase(), meta: porOp[u.nome.trim().toUpperCase()] ?? recPadrao });
  }
  // o mês corrente acompanha a configuração (refaz a foto); empresas sem meta saem
  await executar("DELETE FROM dbo.Cob_MetasMes WHERE Mes = @m AND Manual = 0", { m: mes });
  for (const l of linhas) {
    await executar(`MERGE dbo.Cob_MetasMes AS T USING (SELECT @m AS Mes, @t AS Tipo, @n AS Nome) AS O
      ON T.Mes = O.Mes AND T.Tipo = O.Tipo AND T.Nome = O.Nome
      WHEN MATCHED THEN UPDATE SET Meta = @v, Manual = 0, AlteradoEm = GETDATE(), AlteradoPor = @u
      WHEN NOT MATCHED THEN INSERT (Mes, Tipo, Nome, Meta, Manual, AlteradoPor) VALUES (@m, @t, @n, @v, 0, @u);`,
    { m: mes, t: l.tipo, n: l.nome, v: l.meta, u: usuario });
  }
}

/** Histórico dos últimos `meses` meses (o mais recente primeiro). */
export async function historicoMetas(meses = 12): Promise<MesMetaHist[]> {
  const s = exigirSupervisor();
  await fotografarMesAtual(s.nome).catch(() => undefined);
  const n = Math.max(1, Math.min(36, Math.round(meses)));
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth() - (n - 1), 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const cfg = await lerConfiguracao('METAS');
  const janela = Math.max(1, Math.round(Number(String(cfg['Dias para atribuir o recebimento ao operador'] ?? '30')) || 30));
  const recebidas = await sqlRecebidas();
  const [metas, recBase, recOp] = await Promise.all([
    consultar<{ Mes: string; Tipo: string; Nome: string; Meta: number; Manual: boolean }>(
      'SELECT Mes, Tipo, Nome, Meta, Manual FROM dbo.Cob_MetasMes WHERE Mes >= @a', { a: chaveMes(ini) }),
    consultar<{ Mes: string; Base: string; Valor: number }>(`
      SELECT CONVERT(CHAR(7), R.[DataPag], 120) AS Mes, R.[Base], ISNULL(SUM(${EXPR_RECEBIDO}), 0) AS Valor
      FROM ${recebidas} AS R WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim
      GROUP BY CONVERT(CHAR(7), R.[DataPag], 120), R.[Base]`, { ini, fim }),
    consultar<{ Mes: string; Usuario: string; Valor: number }>(`
      SELECT X.Mes, X.Usuario, SUM(X.V) AS Valor FROM (
        SELECT CONVERT(CHAR(7), R.[DataPag], 120) AS Mes, ${EXPR_RECEBIDO} AS V,
               (SELECT TOP 1 UPPER(LTRIM(RTRIM(H.Usuario))) FROM dbo.Cob_Historico H
                 WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                   AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))
                 ORDER BY H.DataHora DESC, H.Id DESC) AS Usuario
        FROM ${recebidas} AS R WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim
      ) X WHERE ISNULL(X.Usuario, '') <> '' GROUP BY X.Mes, X.Usuario`, { ini, fim, janela }),
  ]);
  const linha = (nome: string, meta: number | null, manual: boolean, realizado: number): LinhaMetaHist =>
    ({ nome, meta, manual, realizado, perc: meta && meta > 0 ? (realizado / meta) * 100 : null });
  const r: MesMetaHist[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const k = chaveMes(d);
    const ms = metas.filter((x) => x.Mes.trim() === k);
    const meta = (tipo: string, nome: string) => ms.find((x) => x.Tipo.trim() === tipo && x.Nome.trim().toUpperCase() === nome.toUpperCase());
    const bases = recBase.filter((x) => x.Mes.trim() === k);
    const total = bases.reduce((a, x) => a + num(x.Valor), 0);
    const mc = meta('CARTEIRA', '');
    const nomesEmp = [...new Set([...bases.map((x) => String(x.Base).trim().toUpperCase()), ...ms.filter((x) => x.Tipo.trim() === 'EMPRESA').map((x) => x.Nome.trim().toUpperCase())])].filter(Boolean);
    const ops = recOp.filter((x) => x.Mes.trim() === k);
    const nomesOp = [...new Set([...ops.map((x) => String(x.Usuario).trim().toUpperCase()), ...ms.filter((x) => x.Tipo.trim() === 'OPERADOR').map((x) => x.Nome.trim().toUpperCase())])].filter(Boolean);
    r.push({
      mes: k, rotulo: rotuloMes(k), atual: i === 0,
      carteira: linha('', mc ? num(mc.Meta) : null, !!mc?.Manual, total),
      empresas: nomesEmp.map((e) => { const me = meta('EMPRESA', e); return linha(e, me ? num(me.Meta) : null, !!me?.Manual, num(bases.find((x) => String(x.Base).trim().toUpperCase() === e)?.Valor)); })
        .sort((a, b) => b.realizado - a.realizado),
      operadores: nomesOp.map((o) => { const mo = meta('OPERADOR', o); return linha(o, mo ? num(mo.Meta) : null, !!mo?.Manual, num(ops.find((x) => String(x.Usuario).trim().toUpperCase() === o)?.Valor)); })
        .sort((a, b) => (b.perc ?? -1) - (a.perc ?? -1) || b.realizado - a.realizado),
    });
  }
  return r;
}

/** Meta de um mês que já passou, digitada à mão no histórico (vazio/0 apaga). */
export async function salvarMetaMes(mes: string, tipo: 'CARTEIRA' | 'EMPRESA' | 'OPERADOR', nome: string, valor: number): Promise<string> {
  const s = exigirSupervisor();
  if (!/^\d{4}-\d{2}$/.test(String(mes))) throw new Error('Mês inválido.');
  if (mes >= chaveMes(new Date())) throw new Error('A meta do mês atual é definida em Metas da equipe.');
  if (!['CARTEIRA', 'EMPRESA', 'OPERADOR'].includes(tipo)) throw new Error('Tipo inválido.');
  const n = tipo === 'CARTEIRA' ? '' : String(nome ?? '').trim().toUpperCase();
  const v = num(valor);
  if (v <= 0) await executar('DELETE FROM dbo.Cob_MetasMes WHERE Mes = @m AND Tipo = @t AND Nome = @n', { m: mes, t: tipo, n });
  else await executar(`MERGE dbo.Cob_MetasMes AS T USING (SELECT @m AS Mes, @t AS Tipo, @n AS Nome) AS O
      ON T.Mes = O.Mes AND T.Tipo = O.Tipo AND T.Nome = O.Nome
      WHEN MATCHED THEN UPDATE SET Meta = @v, Manual = 1, AlteradoEm = GETDATE(), AlteradoPor = @u
      WHEN NOT MATCHED THEN INSERT (Mes, Tipo, Nome, Meta, Manual, AlteradoPor) VALUES (@m, @t, @n, @v, 1, @u);`, { m: mes, t: tipo, n, v, u: s.nome });
  await auditar('META DO MÊS', `${rotuloMes(mes)} · ${tipo === 'CARTEIRA' ? 'carteira' : `${tipo.toLowerCase()} ${n}`}: ${v > 0 ? v : 'apagada'}`, true, '', s.nome);
  return 'Meta do mês gravada.';
}
