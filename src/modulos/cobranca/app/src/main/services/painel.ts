// ============================================================
// PAINEL DO OPERADOR: leitura do banco + montagem (core/painel.ts)
// ============================================================
import { concluirTarefasAutomatico, travaTarefaLigada } from './tarefas';
import { agendamentosDoDia } from '../core/agenda';
import { anotarNotas } from './notas';
import { anotarContatos } from './contatos';
import { consultar, docHist, histAlteradoEm } from '../db';
import type { LembreteDia } from '../../shared/types';
import type {
  ClienteCarteira, ClientePainel, Filtro, KpisBase, KpisOperador, KpisPainel, ResultadoPainel,
} from '../../shared/types';
import {
  chaveTitulo, doTitulo, EntradaPainel, HistErpCliente, LinhaCR, LinhaHistLocal, montarPainel, ContagensPainel,
} from '../core/painel';
import { chaveDoc, codPadrao, dataSemHora, fmtData, isoData, normalizarHora } from '../core/regras';
import { classificadorAgenda, promessasParaAcompanhar } from './desempenho';
import { acompanharAcordos } from './acordos';
import { docsComPixPago } from './pix';
import { docsComComprovante, docsParciais } from './comprovantes';
import { anotarPerfil } from './perfil';
import { mapaVendedores } from './cadVendedores';
import { codigosTerceirizados } from './terceirizacao';
import { lerDadosEmpresa } from './dadosEmpresa';
import { gruposSituacao } from './cadastros';
import { lerConfiguracao, metaLigacoes } from './configuracoes';
import { EXPR_RECEBIDO, basesErp, sqlClientes, sqlDocsAbertos, sqlReceber, sqlRecebidas } from '../erp';
import { situacoesAtivas } from './cadastros';
import { empresasPermitidas, exigirSessao } from './usuarios';

async function sqlTitulos(): Promise<string> {
  return `
SELECT V.[Codigo], V.[CodigoErp], V.[Nome_Fanta], V.[NroInsc], V.[Tel], V.[Doc] AS DocPag, V.[Abrev_Doc], V.[NroNF], V.[NroParc],
       V.[Vendedor], V.[DataEmi], V.[DataVen], V.[Protestado], V.[Base],
       CAST(V.[ValPre] AS DECIMAL(18,2)) AS ValPreNum, CAST(V.[Juros_Dia] AS DECIMAL(18,2)) AS JurosNum,
       CAST(V.[ValorMulta] AS DECIMAL(18,2)) AS MultaNum, V.[email]
FROM ${await sqlReceber()} AS V`;
}

interface RowCR {
  Codigo: string | number; CodigoErp?: string | number | null; Nome_Fanta: string; NroInsc: string; Tel: string; DocPag: string; Abrev_Doc: string;
  NroNF: string | number; Vendedor: string; DataEmi: Date | null; DataVen: Date; Protestado: boolean | number | null;
  ValPreNum: number; JurosNum: number; MultaNum: number; email: string; Base: string;
}

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v) || 0);

function paraLinhaCR(r: RowCR): LinhaCR {
  return {
    codigo: txt(r.Codigo).trim(), nome: txt(r.Nome_Fanta).trim(), cnpj: txt(r.NroInsc).trim(), tel: txt(r.Tel).trim(),
    email: txt(r.email).trim(), doc: txt(r.DocPag).trim(), abrevDoc: txt(r.Abrev_Doc).trim(), nf: txt(r.NroNF).trim(),
    vendedor: txt(r.Vendedor).trim(), emissao: r.DataEmi ? new Date(r.DataEmi) : null, vencimento: new Date(r.DataVen),
    valor: num(r.ValPreNum), taxaJuros: num(r.JurosNum), multa: num(r.MultaNum), protestado: !!Number(r.Protestado ?? 0),
    base: txt(r.Base).trim(), codigoErp: txt(r.CodigoErp).trim(),
  };
}

export async function lerTitulos(where = '', params?: Record<string, unknown>): Promise<LinhaCR[]> {
  const [r, vend] = await Promise.all([
    consultar<RowCR>(`${await sqlTitulos()} ${where} ORDER BY V.[Nome_Fanta] ASC, V.[Codigo], V.[DataVen] ASC, V.[Ordem]`, params),
    mapaVendedores(),
  ]);
  return r.filter((x) => x.DataVen).map((x) => {
    const l = paraLinhaCR(x);
    // no ERP vem só o código; o nome é o do cadastro de vendedores do sistema
    l.codVendedor = l.vendedor;
    l.vendedor = l.vendedor ? (vend.get(`${l.base?.toUpperCase()}|${l.vendedor.toUpperCase()}`)?.nome ?? `CÓD. ${l.vendedor}`) : '';
    return l;
  });
}

/**
 * Último registro de cobrança de cada cliente, lido do histórico do próprio
 * sistema (dbo.Cob_Historico). A tabela HistoricoCobrancas do ERP não é mais usada.
 */
export async function lerHistErp(): Promise<Map<string, HistErpCliente>> {
  // Antes: um ROW_NUMBER() sobre a tabela inteira a cada abertura do painel. Agora usa o histórico
  // que já fica em memória (lerHistLocal só busca no banco os registros novos).
  const linhas = await lerHistLocal();
  const ult = new Map<string, LinhaHistLocal>();
  for (const l of linhas) {
    if (l.tipo !== 'REGISTRO' || !String(l.cod ?? '').trim()) continue;
    const k = codPadrao(l.cod), a = ult.get(k);
    const t = l.dataHora ? l.dataHora.getTime() : -Infinity, ta = a && a.dataHora ? a.dataHora.getTime() : -Infinity;
    if (!a || t > ta || (t === ta && l.id > a.id)) ult.set(k, l);
  }
  const m = new Map<string, HistErpCliente>();
  for (const [k, l] of ult) {
    m.set(k, {
      ultimaData: l.dataHora,
      usuario: txt(l.usuario).trim(),
      // "ACORDO (3)" -> "ACORDO"
      situacao: txt(l.situacao).replace(/\s*\([^)]*\)\s*$/, '').trim(),
      proxContato: l.dataPrevista,
    });
  }
  return m;
}

// ---------- histórico local em memória ----------
// Antes o histórico inteiro era lido do banco a cada abertura do painel (pesado depois de meses de uso).
// Agora fica em memória: a cada consulta só vêm os registros novos. Uma "assinatura" (quantidade + soma de
// verificação) dos registros já lidos detecta edição ou exclusão no banco; se mudar, relê tudo.
type RowHist = {
  Id: number; DataHora: Date | null; CodCliente: string; Documento: string; Obs: string; Proxima: string;
  DataPrevista: Date | null; HoraPrevista: string; Situacao: string; Tipo: string; Vencimento: Date | null; Resultado: string; Usuario: string;
};
const COLS_HIST = `Id, DataHora, CodCliente, Documento, LEFT(ISNULL(Observacao,''), 80) AS Obs, Proxima, DataPrevista,
  HoraPrevista, Situacao, Tipo, Vencimento, LEFT(ISNULL(ResultadoContato,''), 60) AS Resultado, LEFT(ISNULL(Usuario,''), 60) AS Usuario`;
const ASSINATURA_HIST = `SELECT COUNT(*) AS N, ISNULL(CHECKSUM_AGG(BINARY_CHECKSUM(Id, DataHora, CodCliente, Documento,
  CAST(LEFT(ISNULL(Observacao,''), 80) AS NVARCHAR(80)), Proxima, DataPrevista, HoraPrevista, Situacao, Tipo, Vencimento,
  CAST(LEFT(ISNULL(ResultadoContato,''), 60) AS NVARCHAR(60)), CAST(LEFT(ISNULL(Usuario,''), 60) AS NVARCHAR(60)))), 0) AS C
  FROM dbo.Cob_Historico WHERE Id <= @id`;
const paraHist = (l: RowHist): LinhaHistLocal => ({
  venc: l.Vencimento ? (isoData(new Date(l.Vencimento)) ?? '') : '',
  id: l.Id, dataHora: l.DataHora ? new Date(l.DataHora) : null, cod: txt(l.CodCliente), doc: txt(l.Documento),
  obs: txt(l.Obs), proxima: txt(l.Proxima), dataPrevista: l.DataPrevista ? new Date(l.DataPrevista) : null,
  horaPrevista: txt(l.HoraPrevista), situacao: txt(l.Situacao), tipo: txt(l.Tipo) || 'REGISTRO', resultado: txt(l.Resultado), usuario: txt(l.Usuario),
});
let cacheHist: { linhas: LinhaHistLocal[]; ultimoId: number; idAssinado: number; assinatura: string } | null = null;
let lendoHist: Promise<LinhaHistLocal[]> | null = null;

async function assinaturaHist(id: number): Promise<string> {
  const r = await consultar<{ N: number; C: number }>(ASSINATURA_HIST, { id });
  return `${r[0]?.N ?? 0}|${r[0]?.C ?? 0}`;
}

// A conferência completa (assinatura) passa pela tabela inteira: é feita no máximo a cada 30 s,
// ou na hora se este servidor editou/apagou algum registro do histórico. No intervalo vêm só os registros novos.
const CONFERIR_HIST_MS = 30000;
let histConferidoEm = 0;
let conferindoHist: Promise<void> | null = null;
async function atualizarCacheHist(): Promise<LinhaHistLocal[]> {
  if (!cacheHist) return lerHistInteiro();
  // a conferência (passa pela tabela inteira) roda em segundo plano: a tela não espera por ela
  if ((Date.now() - histConferidoEm >= CONFERIR_HIST_MS || histAlteradoEm() >= histConferidoEm) && !conferindoHist) {
    conferindoHist = conferirHist().catch((e) => { console.error('[histórico]', (e as Error).message); }).finally(() => { conferindoHist = null; });
  }
  // se este servidor editou o histórico, espera a conferência (para a tela mostrar a edição)
  if (histAlteradoEm() >= histConferidoEm && conferindoHist) await conferindoHist;
  const c = cacheHist;
  if (!c) return lerHistInteiro();
  const novos = await consultar<RowHist>(`SELECT ${COLS_HIST} FROM dbo.Cob_Historico WHERE Id > @id ORDER BY Id`, { id: c.ultimoId });
  if (novos.length && cacheHist === c) cacheHist = { ...c, linhas: [...c.linhas, ...novos.map(paraHist)], ultimoId: novos[novos.length - 1].Id };
  return (cacheHist ?? c).linhas;
}

async function conferirHist(): Promise<void> {
  const agora = Date.now();
  const c = cacheHist;
  if (!c) return;
  if (await assinaturaHist(c.idAssinado) === c.assinatura) {
    // até idAssinado nada mudou; os registros depois dele são relidos (podem ter sido editados nesse meio tempo)
    const ate = c.idAssinado;
    const novos = await consultar<RowHist>(`SELECT ${COLS_HIST} FROM dbo.Cob_Historico WHERE Id > @id ORDER BY Id`, { id: ate });
    const ultimoId = novos.length ? novos[novos.length - 1].Id : ate;
    const base = cacheHist ?? c;
    const linhas = base.linhas.filter((l) => l.id <= ate);
    for (const n of novos) linhas.push(paraHist(n));
    cacheHist = { linhas, ultimoId, idAssinado: ultimoId, assinatura: await assinaturaHist(ultimoId) };
    histConferidoEm = agora;
    return;
  }
  await lerHistInteiro(agora);   // algo foi editado/apagado: lê tudo
}

async function lerHistInteiro(agora = Date.now()): Promise<LinhaHistLocal[]> {
  const r = await consultar<RowHist>(`SELECT ${COLS_HIST} FROM dbo.Cob_Historico ORDER BY Id`);
  const ultimoId = r.length ? r[r.length - 1].Id : 0;
  cacheHist = { linhas: r.map(paraHist), ultimoId, idAssinado: ultimoId, assinatura: await assinaturaHist(ultimoId) };
  histConferidoEm = agora;
  return cacheHist.linhas;
}

/** Histórico de cobrança do sistema (ordem de Id). Não altere a lista devolvida: ela é compartilhada. */
export async function lerHistLocal(): Promise<LinhaHistLocal[]> {
  if (!lendoHist) lendoHist = atualizarCacheHist().finally(() => { lendoHist = null; });
  try {
    return await lendoHist;
  } catch (e) {
    cacheHist = null;   // erro no meio: na próxima vez relê tudo
    throw e;
  }
}

/** Para a troca de banco: esquece o histórico em memória. */
export function esquecerHistLocal(): void { cacheHist = null; cacheTitulos = null; }

// ---------- títulos em aberto (consulta mais pesada do painel) ----------
// As telas usam a leitura que está em memória e não esperam o banco: com mais de 20 s, ela é refeita
// em segundo plano (a próxima tela já pega a nova). Só espera se não houver leitura ou se ela tiver mais de 10 min.
const TITULOS_MS = 20000, TITULOS_MAX_MS = 10 * 60000;
let cacheTitulos: { em: number; lista: LinhaCR[] } | null = null;
let lendoTitulos: Promise<LinhaCR[]> | null = null;
function lerTitulosAgora(): Promise<LinhaCR[]> {
  if (!lendoTitulos) {
    lendoTitulos = lerTitulos()
      .then((lista) => { cacheTitulos = { em: Date.now(), lista }; return lista; })
      .finally(() => { lendoTitulos = null; });
  }
  return lendoTitulos;
}
async function titulosEmAberto(): Promise<LinhaCR[]> {
  const c = cacheTitulos, idade = c ? Date.now() - c.em : Infinity;
  if (c && idade < TITULOS_MS) return c.lista;
  if (c && idade < TITULOS_MAX_MS) { void lerTitulosAgora().catch(() => undefined); return c.lista; }
  return lerTitulosAgora();
}

/** Códigos (padronizados) dos clientes com título em aberto, da mesma leitura do painel. */
export async function codigosEmAberto(): Promise<Set<string>> {
  return new Set((await titulosEmAberto()).map((t) => codPadrao(t.codigo)));
}

/** Deixa pronto o que o painel usa (histórico e títulos): chamado ao ligar o servidor e no login. */
let timerAquecer: NodeJS.Timeout | null = null;
export function preaquecerPainel(): void {
  void lerHistLocal().catch(() => undefined);
  void titulosEmAberto().catch(() => undefined);
  // mantém os dados em memória sempre recentes, mesmo sem ninguém na tela
  if (!timerAquecer) {
    timerAquecer = setInterval(() => {
      void lerHistLocal().catch(() => undefined);
      void lerTitulosAgora().catch(() => undefined);
    }, 45000);
    timerAquecer.unref();
  }
}

export async function lerTarefasPendentes(): Promise<Map<string, string>> {
  const r = await consultar<{ CodCliente: string; Operador: string }>(
    "SELECT CodCliente, Operador FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE' ORDER BY Id");
  const m = new Map<string, string>();
  for (const l of r) m.set(codPadrao(l.CodCliente), txt(l.Operador));
  return m;
}

export async function lerEntrada(where = '', params?: Record<string, unknown>, opcoes: { incluirTerceirizados?: boolean } = {}): Promise<EntradaPainel> {
  const [todos, histErp, histLocal, tarefasPendentes, perm, terc, grupos, cancelados] = await Promise.all([
    where ? lerTitulos(where, params) : titulosEmAberto().then((l) => l.map((t) => ({ ...t }))), lerHistErp(), lerHistLocal(), lerTarefasPendentes(), empresasPermitidas(),
    opcoes.incluirTerceirizados ? Promise.resolve(new Set<string>()) : codigosTerceirizados(),
    gruposSituacao(), acordosCancelados(),
  ]);
  // usuário restrito a algumas empresas só enxerga os títulos delas;
  // clientes com assessoria/jurídico ficam fora da cobrança interna
  const titulos = todos.filter((t) => (!perm || perm.includes(String(t.base ?? '').toUpperCase())) && !terc.has(codPadrao(t.codigo)));
  return { titulos, histErp, histLocal, tarefasPendentes, gruposSituacao: grupos, acordosCancelados: cancelados };
}

/** Documentos de acordos cancelados e a data do cancelamento (o mais recente, se houver mais de um). */
async function acordosCancelados(): Promise<Map<string, Date>> {
  const m = new Map<string, Date>();
  try {
    const r = await consultar<{ Documentos: string; Quando: Date | null }>(
      "SELECT Documentos, ISNULL(DataStatus, DataHora) AS Quando FROM dbo.Cob_Acordos WHERE Status = 'CANCELADO'");
    for (const x of r) {
      if (!x.Quando) continue;
      const q = new Date(x.Quando);
      for (const d of String(x.Documentos ?? '').split(',').map((v) => chaveDoc(v)).filter(Boolean)) {
        const a = m.get(d);
        if (!a || q > a) m.set(d, q);
      }
    }
  } catch { /* tabela de acordos ainda não criada */ }
  return m;
}

/** Situações do formulário de registro: vêm do cadastro do sistema (Cob_Situacoes), não mais do ERP. */
export async function situacoesErp(): Promise<string[]> {
  return situacoesAtivas();
}

export async function empresa(): Promise<{ nome: string; email: string }> {
  // cadastro próprio do sistema (Supervisão → Dados da empresa) tem prioridade sobre o ERP
  try {
    const d = await lerDadosEmpresa();
    if (d.nome) return { nome: d.nome, email: d.email };
  } catch { /* sem cadastro: segue para o ERP */ }
  try {
    const r = await consultar<{ NomeFanta: string; email: string }>('SELECT TOP 1 [NomeFanta], [email] FROM [dbo].[Empresas]');
    if (r[0]) return { nome: txt(r[0].NomeFanta).trim(), email: txt(r[0].email).trim() };
  } catch { /* tabela pode não existir em bases de teste */ }
  return { nome: 'Departamento Financeiro', email: '' };
}


/** usuario: conta só os agendamentos de hoje desse operador (painel do operador); sem ele, conta todos (supervisão). */
/** Quais destes documentos continuam em aberto no ERP (lotes de 500). */
async function docsEmAberto(docs: string[], abertos: string): Promise<Set<string>> {
  const unicos = [...new Set(docs.filter(Boolean))];
  const saida = new Set<string>();
  for (let i = 0; i < unicos.length; i += 500) {
    const lote = unicos.slice(i, i + 500);
    const p: Record<string, string> = {};
    lote.forEach((d, k) => { p[`d${k}`] = d; });
    const r = await consultar<{ Doc: string }>(`SELECT DISTINCT C.[Doc] AS Doc FROM ${abertos} AS C WHERE C.[Doc] IN (${lote.map((_, k) => `@d${k}`).join(',')})`, p);
    for (const x of r) saida.add(chaveDoc(x.Doc));
  }
  return saida;
}

async function indicadoresBanco(usuario?: string) {
  const [recebidas, abertos] = await Promise.all([sqlRecebidas(), sqlDocsAbertos()]);
  const [rec, prazo, cobrado, lig, hoje] = await Promise.all([
    consultar<{ TotalGeral: number; TotalMes: number; MesAnt: number }>(`
      SELECT ISNULL(SUM(${EXPR_RECEBIDO}),0) AS TotalGeral,
             ISNULL(SUM(CASE WHEN YEAR([DataPag]) = YEAR(GETDATE()) AND MONTH([DataPag]) = MONTH(GETDATE()) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS TotalMes,
             ISNULL(SUM(CASE WHEN CAST([DataPag] AS DATE) >= DATEADD(month, -1, DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1)) AND CAST([DataPag] AS DATE) <= DATEADD(month, -1, CAST(GETDATE() AS DATE)) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS MesAnt
      FROM ${recebidas} AS V`),
    consultar<{ MediaDias: number }>(`
      SELECT ISNULL(AVG(CAST(DATEDIFF(day, [DataVen], [DataPag]) AS FLOAT)), 0) AS MediaDias
      FROM ${recebidas} AS V WHERE [DataPag] IS NOT NULL AND CAST([DataPag] AS DATE) >= CAST([DataVen] AS DATE)`),
    // "Cobrado recebido": títulos que passaram pela cobrança e já saíram do Contas a Receber
    consultar<{ TotalGeral: number; TotalMes: number }>(`
      SELECT ISNULL(SUM(${EXPR_RECEBIDO}),0) AS TotalGeral,
             ISNULL(SUM(CASE WHEN YEAR([DataPag]) = YEAR(GETDATE()) AND MONTH([DataPag]) = MONTH(GETDATE()) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS TotalMes
      FROM ${recebidas} AS R
      WHERE R.[Doc] IN (
        SELECT DISTINCT ${docHist('H')} FROM dbo.Cob_Historico H
        WHERE ISNULL(H.Documento,'') <> '' AND H.Tipo = 'REGISTRO'
          AND NOT EXISTS (SELECT 1 FROM ${abertos} AS C WHERE C.[Doc] = ${docHist('H')}))`),
    consultar<{ Status: string; Qtd: number }>(`
      SELECT Status, COUNT(*) AS Qtd FROM dbo.Cob_LogLigacoes
      WHERE CAST(DataHora AS DATE) = CAST(GETDATE() AS DATE) GROUP BY Status`),
    consultar<{ Tot: number; Qtd: number }>(`
      SELECT ISNULL(SUM(${EXPR_RECEBIDO}),0) AS Tot, COUNT(*) AS Qtd FROM ${recebidas} AS V
      WHERE [DataPag] IS NOT NULL AND CAST([DataPag] AS DATE) = CAST(GETDATE() AS DATE)`),
  ]);
  // Agendados de hoje ainda pendentes: mesma regra da lista "Agendados para hoje" (core/agenda), contando
  // por cliente só os títulos ainda em aberto. Promessa e acordo têm botões próprios: não contam.
  const tipo = await classificadorAgenda();
  const pend = agendamentosDoDia(await lerHistLocal(), new Date(), usuario).filter((a) => tipo(a.ultimo.resultado, a.ultimo.situacao) === 'AGENDAMENTO');
  const abertosHoje = await docsEmAberto(pend.map((a) => chaveDoc(a.ultimo.doc)), abertos);
  // mesmo cliente com o código gravado de jeitos diferentes (1468 / 01468) conta uma vez, como na lista
  const cliAgenda = new Set(pend.filter((a) => abertosHoje.has(chaveDoc(a.ultimo.doc))).map((a) => codPadrao(a.ultimo.cod)));
  let at = 0, na = 0;
  for (const l of lig) if (String(l.Status).toUpperCase() === 'ATENDIDA') at += l.Qtd; else na += l.Qtd;
  return {
    recebidoGeral: num(rec[0]?.TotalGeral), recebidoMes: num(rec[0]?.TotalMes), recebidoMesAnt: num(rec[0]?.MesAnt), prazoMedio: num(prazo[0]?.MediaDias),
    cobradoGeral: num(cobrado[0]?.TotalGeral), cobradoMes: num(cobrado[0]?.TotalMes),
    atendidas: at, naoAtendidas: na, recebidoHoje: num(hoje[0]?.Tot), recebidoHojeQtd: num(hoje[0]?.Qtd),
    agendamentosHoje: cliAgenda.size,
  };
}

export function montarKpis(c: ContagensPainel, b: Awaited<ReturnType<typeof indicadoresBanco>>): KpisPainel {
  const lig = b.atendidas + b.naoAtendidas;
  return {
    totalReceber: c.totalReceber,
    totalVencido: c.totalVencido,
    aVencer: c.aVencer,
    percVencida: c.totalReceber > 0 ? (c.totalVencido / c.totalReceber) * 100 : 0,
    qtdClientes: c.qtdClientes,
    qtdDocumentos: c.qtdDocumentos,
    mediaDiasAtraso: c.titulosVencidos > 0 ? c.somaDiasAtraso / c.titulosVencidos : 0,
    valorMedioTitulo: c.qtdDocumentos > 0 ? c.totalReceber / c.qtdDocumentos : 0,
    perdaEstimada: c.perdaEstimada,
    percMais90: c.qtdDocumentos > 0 ? (c.titulosMais90 / c.qtdDocumentos) * 100 : 0,
    prazoMedioReceb: b.prazoMedio,
    recebidoGeral: b.recebidoGeral,
    recebidoMes: b.recebidoMes,
    recebidoMesAnt: b.recebidoMesAnt,
    cobradoGeral: b.cobradoGeral,
    cobradoMes: b.cobradoMes,
    juros: c.juros,
    multas: c.multas,
    maiorDevedor: c.maiorDevedor,
    clientesVencidos: c.clientesVencidos,
    titulosVencidos: c.titulosVencidos,
    ligacoesHoje: lig,
    atendidasHoje: b.atendidas,
    naoAtendidasHoje: b.naoAtendidas,
    taxaAtendimento: lig > 0 ? (b.atendidas / lig) * 100 : 0,
    recebidoHoje: b.recebidoHoje,
    recebidoHojeQtd: b.recebidoHojeQtd,
    filtros: c.filtros,
    agendamentosHoje: b.agendamentosHoje,
  };
}

/** Recebimentos e prazo médio separados por empresa (coluna Base das recebidas). */
async function indicadoresPorBase(): Promise<Map<string, { recebidoGeral: number; recebidoMes: number; recebidoMesAnt: number; prazoMedio: number; cobradoGeral: number; cobradoMes: number; recebidoHoje: number; recebidoHojeQtd: number }>> {
  const [recebidas, abertos] = await Promise.all([sqlRecebidas(), sqlDocsAbertos()]);
  const [rec, prazo, cobrado] = await Promise.all([
    consultar<{ Base: string; TotalGeral: number; TotalMes: number; Hoje: number; HojeQtd: number; MesAnt: number }>(`
      SELECT V.[Base], ISNULL(SUM(${EXPR_RECEBIDO}),0) AS TotalGeral,
             ISNULL(SUM(CASE WHEN YEAR([DataPag]) = YEAR(GETDATE()) AND MONTH([DataPag]) = MONTH(GETDATE()) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS TotalMes,
             ISNULL(SUM(CASE WHEN CAST([DataPag] AS DATE) >= DATEADD(month, -1, DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1)) AND CAST([DataPag] AS DATE) <= DATEADD(month, -1, CAST(GETDATE() AS DATE)) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS MesAnt,
             ISNULL(SUM(CASE WHEN CAST([DataPag] AS DATE) = CAST(GETDATE() AS DATE) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS Hoje,
             SUM(CASE WHEN CAST([DataPag] AS DATE) = CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END) AS HojeQtd
      FROM ${recebidas} AS V GROUP BY V.[Base]`),
    consultar<{ Base: string; MediaDias: number }>(`
      SELECT V.[Base], ISNULL(AVG(CAST(DATEDIFF(day, [DataVen], [DataPag]) AS FLOAT)), 0) AS MediaDias
      FROM ${recebidas} AS V WHERE [DataPag] IS NOT NULL AND CAST([DataPag] AS DATE) >= CAST([DataVen] AS DATE)
      GROUP BY V.[Base]`),
    consultar<{ Base: string; TotalGeral: number; TotalMes: number }>(`
      SELECT R.[Base], ISNULL(SUM(${EXPR_RECEBIDO}),0) AS TotalGeral,
             ISNULL(SUM(CASE WHEN YEAR([DataPag]) = YEAR(GETDATE()) AND MONTH([DataPag]) = MONTH(GETDATE()) THEN ${EXPR_RECEBIDO} ELSE 0 END),0) AS TotalMes
      FROM ${recebidas} AS R
      WHERE R.[Doc] IN (
        SELECT DISTINCT ${docHist('H')} FROM dbo.Cob_Historico H
        WHERE ISNULL(H.Documento,'') <> '' AND H.Tipo = 'REGISTRO'
          AND NOT EXISTS (SELECT 1 FROM ${abertos} AS C WHERE C.[Doc] = ${docHist('H')}))
      GROUP BY R.[Base]`),
  ]);
  const m = new Map<string, { recebidoGeral: number; recebidoMes: number; recebidoMesAnt: number; prazoMedio: number; cobradoGeral: number; cobradoMes: number; recebidoHoje: number; recebidoHojeQtd: number }>();
  const item = (b: unknown) => {
    const k = txt(b).trim();
    let x = m.get(k);
    if (!x) { x = { recebidoGeral: 0, recebidoMes: 0, recebidoMesAnt: 0, prazoMedio: 0, cobradoGeral: 0, cobradoMes: 0, recebidoHoje: 0, recebidoHojeQtd: 0 }; m.set(k, x); }
    return x;
  };
  for (const r of rec) { const x = item(r.Base); x.recebidoGeral = num(r.TotalGeral); x.recebidoMes = num(r.TotalMes); x.recebidoMesAnt = num(r.MesAnt); x.recebidoHoje = num(r.Hoje); x.recebidoHojeQtd = num(r.HojeQtd); }
  for (const r of prazo) item(r.Base).prazoMedio = num(r.MediaDias);
  for (const r of cobrado) { const x = item(r.Base); x.cobradoGeral = num(r.TotalGeral); x.cobradoMes = num(r.TotalMes); }
  return m;
}

/** KPIs da carteira inteira e de cada empresa separada (supervisão). */
export async function kpisCarteiraPorBase(): Promise<{ geral: KpisPainel; porBase: KpisBase[] }> {
  const [entrada, banco, porBanco, bases] = await Promise.all([lerEntrada(), indicadoresBanco(), indicadoresPorBase(), empresasNaCarteira()]);
  const hoje = new Date();
  const geral = montarKpis(montarPainel(entrada, 'TODOS', hoje).contagens, banco);
  if (bases.length < 2) return { geral, porBase: [] };
  const vazio = { recebidoGeral: 0, recebidoMes: 0, recebidoMesAnt: 0, prazoMedio: 0, cobradoGeral: 0, cobradoMes: 0, recebidoHoje: 0, recebidoHojeQtd: 0 };
  const porBase = bases.map((b) => {
    const e = { ...entrada, titulos: entrada.titulos.filter((t) => (t.base ?? '') === b) };
    return { base: b, kpis: montarKpis(montarPainel(e, 'TODOS', hoje).contagens, { ...banco, ...(porBanco.get(b) ?? vazio) }) };
  });
  return { geral, porBase };
}

/** KPIs da carteira inteira (usados também na supervisão). */
export async function kpisCarteira(): Promise<KpisPainel> {
  const entrada = await lerEntrada();
  const r = montarPainel(entrada, 'TODOS', new Date());
  return montarKpis(r.contagens, await indicadoresBanco());
}

export async function kpisOperador(usuario: string): Promise<KpisOperador> {
  const [t, l, meta] = await Promise.all([
    consultar<{ Pend: number; ValPend: number; VenceHoje: number; ConclHoje: number }>(`
      SELECT
        SUM(CASE WHEN Status='PENDENTE' THEN 1 ELSE 0 END) AS Pend,
        ISNULL(SUM(CASE WHEN Status='PENDENTE' THEN ValorVencido ELSE 0 END),0) AS ValPend,
        SUM(CASE WHEN Status='PENDENTE' AND Prazo = CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END) AS VenceHoje,
        SUM(CASE WHEN Status='CONCLUIDA' AND CAST(EncerradaEm AS DATE) = CAST(GETDATE() AS DATE) THEN 1 ELSE 0 END) AS ConclHoje
      FROM dbo.Cob_Tarefas WHERE UPPER(LTRIM(RTRIM(Operador))) = UPPER(@u)`, { u: usuario.trim() }),
    consultar<{ Status: string; Qtd: number }>(`
      SELECT Status, COUNT(*) AS Qtd FROM dbo.Cob_LogLigacoes
      WHERE CAST(DataHora AS DATE) = CAST(GETDATE() AS DATE) AND UPPER(LTRIM(RTRIM(Operador))) = UPPER(@u)
      GROUP BY Status`, { u: usuario.trim() }),
    metaLigacoes(),
  ]);
  let at = 0, na = 0;
  for (const x of l) if (String(x.Status).toUpperCase() === 'ATENDIDA') at += x.Qtd; else na += x.Qtd;
  return {
    pendentes: num(t[0]?.Pend), valorPendente: num(t[0]?.ValPend), prazoVenceHoje: num(t[0]?.VenceHoje),
    concluidasHoje: num(t[0]?.ConclHoje), atendidas: at, naoAtendidas: na, taxa: at + na > 0 ? (at / (at + na)) * 100 : 0,
    metaLigacoes: meta(usuario),
  };
}

/** Painel principal. */
/** Nomes das empresas cuja carteira está ativa (a tela usa para montar a coluna Empresa). */
async function empresasNaCarteira(): Promise<string[]> {
  return (await basesErp()).filter((b) => b.ativa).map((b) => b.nome);
}

export async function carregarPainel(filtro: Filtro): Promise<ResultadoPainel> {
  const [r, trava] = await Promise.all([carregarPainelBase(filtro), travaTarefaLigada().catch(() => true)]);
  r.travaTarefa = trava;
  r.clientes = await anotarTarefas(r.clientes).catch(() => r.clientes);
  r.clientes = await anotarPerfil(r.clientes);
  r.clientes = await anotarNotas(r.clientes).catch(() => r.clientes);
  r.clientes = await anotarContatos(r.clientes).catch(() => r.clientes);
  return r;
}

/**
 * Ordem e motivo de cada cliente na lista de tarefas: a tela do operador mostra as tarefas na mesma ordem
 * em que a distribuição escolheu (Id da tarefa) e diz por que o cliente está ali.
 */
async function anotarTarefas(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  if (!clientes.some((c) => c.tarefaCom)) return clientes;
  const r = await consultar<{ Id: number; CodCliente: string; Origem: string | null; Observacao: string | null }>(
    "SELECT Id, CodCliente, Origem, Observacao FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE'");
  const m = new Map(r.map((t) => {
    const obs = txt(t.Observacao).toUpperCase();
    const motivo: ClientePainel['tarefaMotivo'] = obs.includes('· URGENTE') ? 'URGENTE' : obs.includes('· RODÍZIO') ? 'RODIZIO'
      : txt(t.Origem).toUpperCase() === 'MANUAL' ? 'MANUAL' : 'DISTRIBUICAO';
    return [codPadrao(t.CodCliente), { ordem: Number(t.Id), motivo }] as const;
  }));
  return clientes.map((c) => {
    const t = c.tarefaCom ? m.get(codPadrao(c.codigo)) : undefined;
    return t ? { ...c, tarefaOrdem: t.ordem, tarefaMotivo: t.motivo } : c;
  });
}

let ultimaConclusao = 0;
async function carregarPainelBase(filtro: Filtro): Promise<ResultadoPainel> {
  const s = exigirSessao();
  // tarefas que já viraram agendamento (reagendadas) saem da lista "Minhas tarefas" (no máximo a cada 2 min)
  if (Date.now() - ultimaConclusao > 120000) {
    ultimaConclusao = Date.now();
    try { await concluirTarefasAutomatico(); } catch { /* não impede o painel */ }
  }
  if (filtro === 'AGENDADOS') return carregarAgendadosHoje();
  if (filtro === 'PROMESSAS HOJE' || filtro === 'PROMESSAS QUEBRADAS') return carregarPromessas(filtro);
  if (filtro === 'ACORDOS ATRASADOS') return carregarAcordosAtrasados();
  if (filtro === 'ACORDOS AGENDADOS') return carregarAcordosAgendados();
  const [entrada, banco, sits, emp, meus, cfgDist] = await Promise.all([
    lerEntrada(), indicadoresBanco(s.nome), situacoesErp(), empresa(), kpisOperador(s.nome), lerConfiguracao('DISTRIBUICAO'),
  ]);
  const r = montarPainel(entrada, filtro, new Date());
  const ocultar = String(cfgDist['Ocultar cards de supervisão no painel do operador'] ?? 'SIM').toUpperCase() !== 'NÃO';
  return {
    filtro,
    clientes: await anotarCodigos(await anotarPix(r.clientes)),
    kpis: montarKpis(r.contagens, banco),
    meus,
    mostrarKpisGerais: s.ehSupervisor || !ocultar,
    bases: await empresasNaCarteira().then(async (b) => { const p = await empresasPermitidas(); return p ? b.filter((x) => p.includes(x.toUpperCase())) : b; }),
    situacoes: sits,
    empresa: emp,
    mensagem: filtro === 'TOP10' ? topMensagem(r.clientes) : undefined,
    carregadoEm: new Date().toISOString(),
  };
}

// ---------- código do cliente em cada base ----------
// O mesmo CNPJ pode estar nas duas bases (COMERCIO e INDUSTRIA, por causa da inscrição estadual) com código interno
// diferente. O painel mostra os códigos de todas as bases do cadastro; se forem iguais, mostra um só.
let cacheCodigos: { em: number; mapa: Map<string, { base: string; codigo: string }[]> } | null = null;
async function codigosPorBase(): Promise<Map<string, { base: string; codigo: string }[]>> {
  if (cacheCodigos && Date.now() - cacheCodigos.em < 10 * 60 * 1000) return cacheCodigos.mapa;
  const cl = await sqlClientes();
  const [linhas, bases] = await Promise.all([
    consultar<{ Chave: string; Ordem: number; CodigoErp: string }>(
      `SELECT K.Chave, K.Ordem, K.CodigoErp FROM ${cl} AS K WHERE K.Chave IN (SELECT K2.Chave FROM ${cl} AS K2 GROUP BY K2.Chave HAVING COUNT(DISTINCT K2.Ordem) > 1) ORDER BY K.Chave, K.Ordem`),
    basesErp(),
  ]);
  const mapa = new Map<string, { base: string; codigo: string }[]>();
  for (const l of linhas) {
    const k = codPadrao(String(l.Chave));
    const base = bases.find((b) => b.ordem === Number(l.Ordem))?.nome ?? String(l.Ordem);
    const lista = mapa.get(k) ?? [];
    if (!lista.some((x) => x.base === base)) lista.push({ base, codigo: String(l.CodigoErp ?? '').trim() });
    mapa.set(k, lista);
  }
  cacheCodigos = { em: Date.now(), mapa };
  return mapa;
}

async function anotarCodigos(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  const mapa = await codigosPorBase().catch(() => null);
  if (!mapa) return clientes;
  for (const c of clientes) { const l = mapa.get(codPadrao(c.codigo)); if (l) c.codigosErp = l; }
  return clientes;
}

/** Marca os títulos que já têm PIX pago (aguardando baixa no ERP). */
async function anotarPix(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  const [pagos, comps, parc] = await Promise.all([docsComPixPago(), docsComComprovante().catch(() => new Map<string, { id: number; texto: string }>()), docsParciais().catch(() => new Map<string, string>())]);
  if (parc.size) for (const c of clientes) for (const t of c.titulos) { const p = parc.get(t.documento.toUpperCase()); if (p) t.parcialInfo = p; }
  if (!pagos.size) return clientes;
  for (const c of clientes) for (const t of c.titulos) {
    const k = t.documento.toUpperCase();
    const cp = comps.get(k);
    if (cp) { t.comprovante = cp; continue; }
    const p = pagos.get(k);
    if (p) t.pixPago = p;
  }
  return clientes;
}

function topMensagem(c: ClientePainel[]): string {
  if (!c.length) return 'Nenhum cliente com títulos vencidos.';
  const p = c[0];
  const maxDias = p.titulos.reduce((m, t) => Math.max(m, t.dias), 0);
  return `Top 10 aplicado. Maior devedor (vencido): ${p.codigo} - ${p.nome} | R$ ${p.totalAtual.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | maior atraso ${maxDias} dias`;
}

/** Botão "Agendamentos": títulos com Data Prevista = hoje, em ordem de horário. */
export async function carregarAgendadosHoje(): Promise<ResultadoPainel> {
  const s = exigirSessao();
  const hoje = new Date();
  const hj = dataSemHora(hoje).getTime();
  const hist = await lerHistLocal();
  const horas = new Map<string, string>();
  const obs = new Map<string, string>();
  const idsHoje: number[] = [];
  // regra única (core/agenda): último registro de cada título marcando hoje, e só os que são deste operador
  const tipo = await classificadorAgenda();
  for (const a of agendamentosDoDia(hist, hoje, s.nome)) {
    const l = a.ultimo;
    if (tipo(l.resultado, l.situacao) !== 'AGENDAMENTO') continue;   // promessa e acordo ficam nos botões deles
    horas.set(a.chave, normalizarHora(l.horaPrevista) || l.horaPrevista);
    idsHoje.push(l.id);
  }
  const [sits, emp, meus] = await Promise.all([situacoesErp(), empresa(), kpisOperador(s.nome)]);
  const base: ResultadoPainel = {
    filtro: 'AGENDADOS', clientes: [], kpis: null, meus, mostrarKpisGerais: false, situacoes: sits, empresa: emp,
    bases: await empresasNaCarteira(),
    carregadoEm: new Date().toISOString(),
  };
  if (!horas.size) return { ...base, mensagem: 'Você não tem cobrança agendada para hoje (aqui aparecem só os agendamentos que você marcou; promessas e acordos ficam nos botões deles).' };

  // observação completa dos agendamentos de hoje
  if (idsHoje.length) {
    const lotes: number[][] = [];
    for (let i = 0; i < idsHoje.length; i += 500) lotes.push(idsHoje.slice(i, i + 500));
    for (const lote of lotes) {
      const r = await consultar<{ Documento: string; Observacao: string; Vencimento: Date | null }>(
        `SELECT Documento, Observacao, Vencimento FROM dbo.Cob_Historico WHERE Id IN (${lote.join(',')}) ORDER BY Id`);
      for (const l of r) obs.set(chaveTitulo(chaveDoc(l.Documento), l.Vencimento ? isoData(new Date(l.Vencimento)) : ''), txt(l.Observacao));
    }
  }

  const docs = [...new Set([...horas.keys()].map((k) => k.split('#')[0]))];
  const params: Record<string, unknown> = {};
  const nomes = docs.map((d, i) => { params[`d${i}`] = d; return `@d${i}`; });
  const entrada: EntradaPainel = {
    titulos: [], histErp: await lerHistErp(), histLocal: hist, tarefasPendentes: await lerTarefasPendentes(), gruposSituacao: await gruposSituacao(),
  };
  for (let i = 0; i < nomes.length; i += 1000) {
    const parte = nomes.slice(i, i + 1000);
    const p: Record<string, unknown> = {};
    for (const n of parte) p[n.slice(1)] = params[n.slice(1)];
    entrada.titulos.push(...await lerTitulos(`WHERE V.[Doc] IN (${parte.join(',')})`, p));
  }
  const r = montarPainel(entrada, 'TODOS', hoje, false);
  // ordena pelos horários e acrescenta hora / observação
  const linhas: { c: ClientePainel; hora: string }[] = [];
  for (const c of r.clientes) {
    for (const t of c.titulos) {
      t.horaAgendada = doTitulo(horas, chaveDoc(t.documento), t.vencimento) ?? '';
      t.obsAgendada = doTitulo(obs, chaveDoc(t.documento), t.vencimento) ?? '';
    }
    // outro título com o mesmo número de documento, mas sem agendamento para hoje
    c.titulos = c.titulos.filter((t) => doTitulo(horas, chaveDoc(t.documento), t.vencimento) !== undefined);
    if (!c.titulos.length) continue;
    c.titulos.sort((a, b) => (a.horaAgendada ?? '').localeCompare(b.horaAgendada ?? ''));
    linhas.push({ c, hora: c.titulos[0]?.horaAgendada ?? '' });
  }
  linhas.sort((a, b) => a.hora.localeCompare(b.hora));
  return { ...base, clientes: linhas.map((l) => l.c) };
}

/** Chips "Promessas para hoje" / "Promessas quebradas": só os títulos prometidos pelo operador logado. */
async function carregarPromessas(filtro: 'PROMESSAS HOJE' | 'PROMESSAS QUEBRADAS'): Promise<ResultadoPainel> {
  const s = exigirSessao();
  const hoje = new Date();
  const p = await promessasParaAcompanhar(s.nome);
  const lista = filtro === 'PROMESSAS HOJE' ? p.hoje : p.quebradas;
  const datas = new Map(lista.map((x) => [chaveDoc(x.doc), x.dataPrometida]));
  const horasProm = new Map(lista.map((x) => [chaveDoc(x.doc), x.hora]));
  const [sits, emp, meus, bases] = await Promise.all([situacoesErp(), empresa(), kpisOperador(s.nome), empresasNaCarteira()]);
  const base: ResultadoPainel = {
    filtro, clientes: [], kpis: null, meus, mostrarKpisGerais: false, situacoes: sits, empresa: emp, bases,
    carregadoEm: new Date().toISOString(),
  };
  if (!datas.size) {
    return { ...base, mensagem: filtro === 'PROMESSAS HOJE' ? 'Nenhum cliente seu prometeu pagar hoje.' : 'Nenhuma promessa sua quebrada sem novo contato.' };
  }
  const docs = [...datas.keys()];
  const entrada: EntradaPainel = { titulos: [], histErp: await lerHistErp(), histLocal: await lerHistLocal(), tarefasPendentes: await lerTarefasPendentes(), gruposSituacao: await gruposSituacao() };
  for (let i = 0; i < docs.length; i += 1000) {
    const parte = docs.slice(i, i + 1000);
    const prm: Record<string, unknown> = {};
    const nomes = parte.map((d, j) => { prm[`d${j}`] = d; return `@d${j}`; });
    entrada.titulos.push(...await lerTitulos(`WHERE V.[Doc] IN (${nomes.join(',')})`, prm));
  }
  const r = montarPainel(entrada, 'TODOS', hoje, false);
  const menor = (c: ClientePainel) => Math.min(...c.titulos.map((t) => datas.get(chaveDoc(t.documento))?.getTime() ?? Infinity));
  for (const c of r.clientes) {
    for (const t of c.titulos) {
      const d = datas.get(chaveDoc(t.documento));
      if (!d) continue;
      t.promessa = fmtData(d);
      // promessa de hoje: registra por aqui mesmo (igual ao Agendados para hoje)
      if (filtro === 'PROMESSAS HOJE') t.horaAgendada = horasProm.get(chaveDoc(t.documento)) ?? '';
    }
  }
  const horaCli = (c: ClientePainel) => c.titulos.map((t) => t.horaAgendada || '99').sort()[0] ?? '99';
  if (filtro === 'PROMESSAS HOJE') r.clientes.sort((a, b) => horaCli(a).localeCompare(horaCli(b)));
  else r.clientes.sort((a, b) => menor(a) - menor(b));
  return { ...base, clientes: r.clientes };
}

/** Chip "Acordos atrasados": títulos dos acordos do operador com parcela atrasada ou quebrados. */
async function carregarAcordosAtrasados(): Promise<ResultadoPainel> {
  const s = exigirSessao();
  const hoje = new Date();
  const acs = (await acompanharAcordos({ usuario: s.nome })).filter((a) => a.status === 'ATRASADO' || a.status === 'QUEBRADO');
  const info = new Map<string, { atraso: number; texto: string }>();
  for (const a of acs) {
    const p = a.parcelas.find((x) => x.status === 'ATRASADA');
    const texto = `Acordo nº ${a.id} ${a.status === 'QUEBRADO' ? 'QUEBRADO' : 'atrasado'}: ${p ? `${p.numero === 0 ? 'entrada' : `parcela ${p.numero}`} de ${p.vencimento} (${p.diasAtraso} dia(s))` : ''} · saldo ${a.saldo.toFixed(2).replace('.', ',')}`;
    for (const d of a.documentos) info.set(chaveDoc(d), { atraso: a.diasAtraso, texto });
  }
  const [sits, emp, meus, bases] = await Promise.all([situacoesErp(), empresa(), kpisOperador(s.nome), empresasNaCarteira()]);
  const base: ResultadoPainel = {
    filtro: 'ACORDOS ATRASADOS', clientes: [], kpis: null, meus, mostrarKpisGerais: false, situacoes: sits, empresa: emp, bases,
    carregadoEm: new Date().toISOString(),
  };
  if (!info.size) return { ...base, mensagem: 'Nenhum acordo seu com parcela atrasada.' };
  const docs = [...info.keys()];
  const entrada: EntradaPainel = { titulos: [], histErp: await lerHistErp(), histLocal: await lerHistLocal(), tarefasPendentes: await lerTarefasPendentes(), gruposSituacao: await gruposSituacao() };
  for (let i = 0; i < docs.length; i += 1000) {
    const parte = docs.slice(i, i + 1000);
    const prm: Record<string, unknown> = {};
    const nomes = parte.map((d, j) => { prm[`d${j}`] = d; return `@d${j}`; });
    entrada.titulos.push(...await lerTitulos(`WHERE V.[Doc] IN (${nomes.join(',')})`, prm));
  }
  const r = montarPainel(entrada, 'TODOS', hoje, false);
  for (const c of r.clientes) for (const t of c.titulos) { const x = info.get(chaveDoc(t.documento)); if (x) t.acordoInfo = x.texto; }
  const atraso = (c: ClientePainel) => Math.max(...c.titulos.map((t) => info.get(chaveDoc(t.documento))?.atraso ?? 0));
  r.clientes.sort((a, b) => atraso(b) - atraso(a));
  return { ...base, clientes: r.clientes };
}

/** Botão "Acordos agendados": acordos do operador com entrada ou parcela vencendo hoje (cobrança pela data de pagamento do acordo). */
async function carregarAcordosAgendados(): Promise<ResultadoPainel> {
  const s = exigirSessao();
  const hoje = new Date();
  const info = new Map<string, string>();
  for (const a of await acompanharAcordos({ usuario: s.nome })) {
    const p = a.parcelas.find((x) => x.status === 'VENCE HOJE');
    if (!p) continue;
    const qtd = a.parcelas.filter((x) => x.numero > 0).length;
    const falta = Math.round((p.valor - p.pago) * 100) / 100;
    const texto = `Acordo nº ${a.id}: cobrar ${p.numero === 0 ? 'a ENTRADA' : `a ${p.numero}ª parcela de ${qtd}`} de R$ ${falta.toFixed(2).replace('.', ',')} — vence hoje`;
    for (const d of a.documentos) info.set(chaveDoc(d), texto);
  }
  const [sits, emp, meus, bases] = await Promise.all([situacoesErp(), empresa(), kpisOperador(s.nome), empresasNaCarteira()]);
  const base: ResultadoPainel = {
    filtro: 'ACORDOS AGENDADOS', clientes: [], kpis: null, meus, mostrarKpisGerais: false, situacoes: sits, empresa: emp, bases,
    carregadoEm: new Date().toISOString(),
  };
  if (!info.size) return { ...base, mensagem: 'Nenhum acordo seu com entrada ou parcela vencendo hoje.' };
  const docs = [...info.keys()];
  const entrada: EntradaPainel = { titulos: [], histErp: await lerHistErp(), histLocal: await lerHistLocal(), tarefasPendentes: await lerTarefasPendentes(), gruposSituacao: await gruposSituacao() };
  for (let i = 0; i < docs.length; i += 1000) {
    const parte = docs.slice(i, i + 1000);
    const prm: Record<string, unknown> = {};
    const nomes = parte.map((d, j) => { prm[`d${j}`] = d; return `@d${j}`; });
    entrada.titulos.push(...await lerTitulos(`WHERE V.[Doc] IN (${nomes.join(',')})`, prm));
  }
  const r = montarPainel(entrada, 'TODOS', hoje, false);
  for (const c of r.clientes) for (const t of c.titulos) { const x = info.get(chaveDoc(t.documento)); if (x) { t.acordoInfo = x; t.viaAcordos = true; } }
  return { ...base, clientes: r.clientes };
}

/** Lista de clientes da carteira (Nova tarefa manual / Dias sem cobrança). */
export async function listarCarteira(): Promise<ClienteCarteira[]> {
  exigirSessao();
  const entrada = await lerEntrada();
  const r = montarPainel(entrada, 'TODOS', new Date(), false);
  const clientes = await anotarContatos(await anotarNotas(await anotarPerfil(r.clientes).catch(() => r.clientes)).catch(() => r.clientes)).catch(() => r.clientes);
  return clientes.map((c) => {
    const t0 = c.titulos[0];
    const usu = c.titulos.find((t) => t.ultUsuario && t.ultUsuario !== '-')?.ultUsuario ?? '';
    const pior = c.titulos.reduce((a, b) => (b.dias > a.dias ? b : a), t0);
    return {
      codigo: c.codigo, nome: c.nome, semCobranca: t0.semCobranca, ultCobranca: t0.ultCobranca,
      qtdTitulos: c.titulos.length, valorAtual: c.totalAtual, vendedor: t0.vendedor, ultUsuario: usu, tarefaCom: c.tarefaCom,
      maiorAtraso: Math.max(0, pior.dias), faixa: pior.faixa,
      valorVencido: Math.round(c.titulos.filter((t) => t.dias > 0).reduce((x, t) => x + t.valorAtual, 0) * 100) / 100,
      chance: c.perfil ? c.perfil.score : null,
    };
  });
}


// ---------------------------------------------------------------- lembrete do dia (promessas e acordos)
/** Promessas que vencem hoje, parcelas de acordo vencendo hoje e acordos atrasados do operador logado. */
export async function lembreteDia(): Promise<LembreteDia> {
  const s = exigirSessao();
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const ativo = String(cfg['Lembrete de promessas e acordos do dia'] ?? 'SIM').toUpperCase() !== 'NÃO';
  const repetirAs = normalizarHora(String(cfg['Lembrete de promessas e acordos: avisar de novo às'] ?? '14:00')) || '';
  const vazio: LembreteDia = { ativo, repetirAs, promessas: [], acordosHoje: [], acordosAtrasados: [] };
  if (!ativo) return vazio;
  const [prom, acs] = await Promise.all([promessasParaAcompanhar(s.nome).catch(() => ({ hoje: [], quebradas: [] })), acompanharAcordos({ usuario: s.nome }).catch(() => [])]);
  // promessas de hoje agrupadas por cliente (nome pelo último registro)
  const porCli = new Map<string, string[]>();
  const horaCli = new Map<string, string>();
  for (const p of prom.hoje) {
    const l = porCli.get(p.codigo) ?? []; if (!l.includes(p.doc)) l.push(p.doc); porCli.set(p.codigo, l);
    const hAnt = horaCli.get(p.codigo); if (p.hora && (!hAnt || p.hora < hAnt)) horaCli.set(p.codigo, p.hora);
  }
  const nomes = new Map<string, string>();
  const cods = [...porCli.keys()];
  for (let i = 0; i < cods.length; i += 500) {
    const prm: Record<string, unknown> = {};
    const lista = cods.slice(i, i + 500).map((c, j) => { prm[`c${j}`] = c; return `@c${j}`; });
    const r = await consultar<{ CodCliente: string; Cliente: string }>(
      `SELECT CodCliente, MAX(Cliente) AS Cliente FROM dbo.Cob_Historico WHERE CodCliente IN (${lista.join(',')}) GROUP BY CodCliente`, prm);
    for (const l of r) nomes.set(codPadrao(l.CodCliente), String(l.Cliente ?? '').trim());
  }
  const promessas = [...porCli].map(([codigo, documentos]) => ({ codigo, cliente: nomes.get(codigo) ?? '', documentos, hora: horaCli.get(codigo) ?? '' }))
    .sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
  const acordosHoje: LembreteDia['acordosHoje'] = [];
  const acordosAtrasados: LembreteDia['acordosAtrasados'] = [];
  for (const a of acs) {
    const p = a.parcelas.find((x) => x.status === 'VENCE HOJE');
    if (p) {
      const falta = Math.round((p.valor - p.pago) * 100) / 100;
      acordosHoje.push({ id: a.id, codigo: a.codigo, cliente: a.cliente, valor: falta, texto: p.numero === 0 ? 'entrada' : `${p.numero}ª parcela de ${a.parcelas.filter((x) => x.numero > 0).length}` });
    }
    if (a.status === 'ATRASADO' || a.status === 'QUEBRADO') acordosAtrasados.push({ id: a.id, codigo: a.codigo, cliente: a.cliente, diasAtraso: a.diasAtraso, saldo: a.saldo });
  }
  return { ativo, repetirAs, promessas, acordosHoje, acordosAtrasados };
}
