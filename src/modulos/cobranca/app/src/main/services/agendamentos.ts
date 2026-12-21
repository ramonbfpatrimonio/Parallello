// ============================================================
// ACOMPANHAMENTO DE AGENDAMENTOS (supervisão)
// Um agendamento é um registro (ou reagendamento) com Data Prevista.
// A situação dele sai do que aconteceu DEPOIS com o mesmo documento:
//   - novo registro de cobrança      -> executado
//   - reagendado pela supervisão     -> reagendado
//   - nada, e o título foi pago      -> pago
//   - nada, data já passou           -> não executado
//   - nada, data é hoje              -> pendente
//   - nada, data futura              -> futuro
// A contagem é por cliente e dia (vários títulos do mesmo cliente
// agendados para o mesmo dia contam como um agendamento).
// ============================================================
import { consultar, docHist, executar } from '../db';
import { codPadrao, dataSemHora, fmtData, fmtDataHora, lerData, normalizarHora, valorParaNumero } from '../core/regras';
import { exigirSessao, exigirSupervisor } from './usuarios';
import { sqlDocsAbertos } from '../erp';
import { concluirTarefasAutomatico, configDistribuicao, criarTarefasManuais } from './tarefas';
import { classificadorAgenda } from './desempenho';
import { gravarValorSistema, lerConfiguracao, lerValorSistema } from './configuracoes';
import { marcasRegistro } from './cadastros';
import { cadeiasDeEdicao, PREFIXO_ALTERACAO } from './resumos';
import { lerHistLocal } from './painel';
import { agendamentosDoDia, PREFIXO_DIRECIONADO as PREF_DIR } from '../core/agenda';
import type { AlteracaoOperador, LembreteAgenda, LembretesAgenda, PassoAgendamento } from '../../shared/types';

export type SituacaoAgenda = 'EXECUTADO' | 'NAO_EXECUTADO' | 'PENDENTE' | 'FUTURO' | 'REAGENDADO' | 'PAGO';

export interface KpisAgenda {
  agendados: number; executados: number; naoExecutados: number; pendentes: number;
  futuros: number; reagendados: number; pagos: number; taxa: number;
}

export interface LinhaAgendaOperador extends KpisAgenda { operador: string }

export interface PainelAgendamentos {
  de: string; ate: string;
  kpis: KpisAgenda;
  porOperador: LinhaAgendaOperador[];
  atrasadosTotal: number;          // não executados de qualquer data (pendência acumulada)
  carregadoEm: string;
}

export interface AgendaNaoExecutada {
  chave: string;                   // código|data
  ids: number[];                   // registros que marcaram o agendamento (um por título)
  codigo: string; cliente: string;
  documentos: string[];
  valor: number;
  dataPrevista: string;            // dd/mm/aaaa
  horaPrevista: string;
  diasAtraso: number;              // 0 = hoje
  horaPassou: boolean;
  agendadoPor: string;
  observacao: string;
  tarefaCom: string;
}

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const DOC = (alias: string) => `UPPER(LTRIM(RTRIM(${alias}.Documento)))`;

function dataSql(s: string, rotulo: string): Date {
  const d = lerData(String(s ?? '').trim());
  if (!d) throw new Error(`${rotulo} inválida. Use dd/mm/aaaa.`);
  return d;
}

const PRIORIDADE: SituacaoAgenda[] = ['EXECUTADO', 'NAO_EXECUTADO', 'PENDENTE', 'FUTURO', 'REAGENDADO', 'PAGO'];

function kpisVazios(): KpisAgenda {
  return { agendados: 0, executados: 0, naoExecutados: 0, pendentes: 0, futuros: 0, reagendados: 0, pagos: 0, taxa: 0 };
}

function somar(k: KpisAgenda, s: SituacaoAgenda): void {
  k.agendados++;
  if (s === 'EXECUTADO') k.executados++;
  else if (s === 'NAO_EXECUTADO') k.naoExecutados++;
  else if (s === 'PENDENTE') k.pendentes++;
  else if (s === 'FUTURO') k.futuros++;
  else if (s === 'REAGENDADO') k.reagendados++;
  else k.pagos++;
}

function fecharTaxa(k: KpisAgenda): KpisAgenda {
  const base = k.executados + k.naoExecutados;
  k.taxa = base ? (k.executados / base) * 100 : 0;
  return k;
}

// ---------- painel ----------
export async function painelAgendamentos(de: string, ate: string): Promise<PainelAgendamentos> {
  exigirSupervisor();
  const dDe = dataSql(de, 'Data inicial');
  const dAte = dataSql(ate, 'Data final');
  if (dAte < dDe) throw new Error('A data final é anterior à data inicial.');

  const r = await consultar<{
    Id: number; CodCliente: string; DataPrevista: Date; Usuario: string; NTipo: string | null; Aberto: number;
  }>(`
    SELECT A.Id, A.CodCliente, A.DataPrevista, A.Usuario, N.Tipo AS NTipo,
           CASE WHEN EXISTS (SELECT 1 FROM ${await sqlDocsAbertos()} AS C WHERE C.[Doc] = ${DOC('A')})
                THEN 1 ELSE 0 END AS Aberto
    FROM dbo.Cob_Historico A
    OUTER APPLY (
      SELECT TOP 1 X.Tipo FROM dbo.Cob_Historico X
      WHERE X.Tipo IN ('REGISTRO', 'AGENDA') AND X.Id > A.Id AND ${DOC('X')} = ${DOC('A')}
      ORDER BY X.Id
    ) N
    WHERE A.Tipo IN ('REGISTRO', 'AGENDA') AND ISNULL(A.Documento, '') <> ''
      AND A.DataPrevista BETWEEN @de AND @ate`, { de: dDe, ate: dAte });

  const hoje = dataSemHora(new Date()).getTime();
  // agrupa por cliente + dia
  const grupos = new Map<string, { operador: string; situacoes: Set<SituacaoAgenda> }>();
  for (const l of r) {
    const dia = dataSemHora(new Date(l.DataPrevista)).getTime();
    let s: SituacaoAgenda;
    if (l.NTipo === 'REGISTRO') s = 'EXECUTADO';
    else if (l.NTipo === 'AGENDA') s = 'REAGENDADO';
    else if (!l.Aberto) s = 'PAGO';
    else if (dia < hoje) s = 'NAO_EXECUTADO';
    else if (dia === hoje) s = 'PENDENTE';
    else s = 'FUTURO';
    const k = `${codPadrao(l.CodCliente)}|${dia}`;
    const g = grupos.get(k) ?? { operador: txt(l.Usuario) || '-', situacoes: new Set<SituacaoAgenda>() };
    g.situacoes.add(s);
    grupos.set(k, g);
  }

  const total = kpisVazios();
  const ops = new Map<string, KpisAgenda>();
  for (const g of grupos.values()) {
    const s = PRIORIDADE.find((p) => g.situacoes.has(p)) ?? 'PAGO';
    somar(total, s);
    const k = ops.get(g.operador) ?? kpisVazios();
    somar(k, s);
    ops.set(g.operador, k);
  }

  const atrasados = await agendaNaoExecutada(false);
  return {
    de: fmtData(dDe), ate: fmtData(dAte),
    kpis: fecharTaxa(total),
    porOperador: [...ops.entries()].map(([operador, k]) => ({ operador, ...fecharTaxa(k) }))
      .sort((a, b) => b.agendados - a.agendados || a.operador.localeCompare(b.operador)),
    atrasadosTotal: atrasados.filter((a) => a.diasAtraso > 0).length,
    carregadoEm: new Date().toISOString(),
  };
}

// ---------- clientes agendados por um operador (clique na linha do painel) ----------
export interface ClienteAgendado {
  codigo: string; cliente: string; documentos: string[]; valor: number;
  dataPrevista: string; horaPrevista: string; situacao: SituacaoAgenda;
  observacao: string;              // o que o operador escreveu ao agendar
  agendadoEm: string;              // quando o agendamento foi feito
  depoisEm: string; depoisPor: string; depoisResultado: string;   // o que aconteceu depois (registro ou reagendamento)
  reagendamentos: number;          // quantas vezes o agendamento desses títulos foi alterado
}

export async function clientesAgendados(de: string, ate: string, operador: string): Promise<ClienteAgendado[]> {
  exigirSupervisor();
  const dDe = dataSql(de, 'Data inicial');
  const dAte = dataSql(ate, 'Data final');
  if (dAte < dDe) throw new Error('A data final é anterior à data inicial.');
  const op = txt(operador);
  const r = await consultar<{
    Id: number; DataHora: Date; CodCliente: string; Cliente: string; Documento: string; Valor: string; DataPrevista: Date; HoraPrevista: string | null;
    Usuario: string; Observacao: string | null; NTipo: string | null; NData: Date | null; NUsuario: string | null; NResultado: string | null; NObs: string | null; Aberto: number;
  }>(`
    SELECT A.Id, A.DataHora, A.CodCliente, A.Cliente, A.Documento, A.Valor, A.DataPrevista, A.HoraPrevista, A.Usuario,
           LEFT(ISNULL(A.Observacao, ''), 400) AS Observacao,
           N.Tipo AS NTipo, N.DataHora AS NData, N.Usuario AS NUsuario, N.ResultadoContato AS NResultado, LEFT(ISNULL(N.Observacao, ''), 60) AS NObs,
           CASE WHEN EXISTS (SELECT 1 FROM ${await sqlDocsAbertos()} AS C WHERE C.[Doc] = ${DOC('A')})
                THEN 1 ELSE 0 END AS Aberto
    FROM dbo.Cob_Historico A
    OUTER APPLY (
      SELECT TOP 1 X.Tipo, X.DataHora, X.Usuario, X.ResultadoContato, X.Observacao FROM dbo.Cob_Historico X
      WHERE X.Tipo IN ('REGISTRO', 'AGENDA') AND X.Id > A.Id AND ${DOC('X')} = ${DOC('A')}
      ORDER BY X.Id
    ) N
    WHERE A.Tipo IN ('REGISTRO', 'AGENDA') AND ISNULL(A.Documento, '') <> ''
      AND A.DataPrevista BETWEEN @de AND @ate
      AND ${op === '-' ? "ISNULL(LTRIM(RTRIM(A.Usuario)), '') = ''" : 'LTRIM(RTRIM(A.Usuario)) = @op'}
    ORDER BY A.DataPrevista, A.HoraPrevista, A.Id`, { de: dDe, ate: dAte, op });

  const hoje = dataSemHora(new Date()).getTime();
  // quem reagendou: o botão Editar usado por quem marcou o agendamento = operador; pela supervisão
  // (Editar em agendamento de outro, Reagendar ou Direcionar) = supervisão
  const reags = r.filter((l) => l.NTipo === 'AGENDA');
  const donos = await cadeiasDeEdicao(reags.map((l) => ({ id: Number(l.Id), documento: txt(l.Documento) })));
  const quemReagendou = (l: (typeof r)[number]) => {
    const por = txt(l.NUsuario).trim();
    const dono = (donos.get(Number(l.Id))?.dono || txt(l.Usuario)).trim();
    const peloEditar = txt(l.NObs).toUpperCase().startsWith(PREFIXO_ALTERACAO);
    return peloEditar && por.toUpperCase() === dono.toUpperCase() ? 'Reagendado pelo operador' : 'Reagendado pela supervisão';
  };
  const grupos = new Map<string, ClienteAgendado & { sits: Set<SituacaoAgenda> }>();
  for (const l of r) {
    const dia = dataSemHora(new Date(l.DataPrevista));
    let s: SituacaoAgenda;
    if (l.NTipo === 'REGISTRO') s = 'EXECUTADO';
    else if (l.NTipo === 'AGENDA') s = 'REAGENDADO';
    else if (!l.Aberto) s = 'PAGO';
    else if (dia.getTime() < hoje) s = 'NAO_EXECUTADO';
    else if (dia.getTime() === hoje) s = 'PENDENTE';
    else s = 'FUTURO';
    const cod = codPadrao(l.CodCliente);
    const chave = `${cod}|${dia.getTime()}`;
    const hora = normalizarHora(txt(l.HoraPrevista)) || txt(l.HoraPrevista);
    let g = grupos.get(chave);
    if (!g) {
      g = { codigo: cod, cliente: txt(l.Cliente), documentos: [], valor: 0, dataPrevista: fmtData(dia), horaPrevista: hora, situacao: s,
        observacao: '', agendadoEm: fmtDataHora(new Date(l.DataHora)), depoisEm: '', depoisPor: '', depoisResultado: '', reagendamentos: 0, sits: new Set() };
      grupos.set(chave, g);
    }
    g.sits.add(s);
    g.documentos.push(txt(l.Documento));
    g.valor += valorParaNumero(txt(l.Valor));
    if (txt(l.Observacao)) g.observacao = txt(l.Observacao);
    if (hora && (!g.horaPrevista || hora < g.horaPrevista)) g.horaPrevista = hora;
    if (l.NData && !g.depoisEm) {
      g.depoisEm = fmtDataHora(new Date(l.NData)); g.depoisPor = txt(l.NUsuario);
      g.depoisResultado = l.NTipo === 'AGENDA' ? quemReagendou(l) : txt(l.NResultado);
    }
  }
  // quantas vezes cada título foi reagendado (registros AGENDA); o grupo mostra o título mais reagendado
  const vezes = await contarReagendamentos([...new Set(r.map((l) => txt(l.Documento).trim().toUpperCase()))]);
  for (const g of grupos.values()) g.reagendamentos = Math.max(0, ...g.documentos.map((d) => vezes.get(d.trim().toUpperCase()) ?? 0));
  return [...grupos.values()].map(({ sits, ...g }) => ({ ...g, situacao: PRIORIDADE.find((p) => sits.has(p)) ?? g.situacao }));
}

/** Registros de cobrança/agendamento dos títulos, em ordem (lotes de 300 documentos). */
async function registrosDosDocs(docs: string[]): Promise<{ Id: number; DataHora: Date; Usuario: string; Documento: string; Tipo: string;
  Observacao: string | null; ResultadoContato: string | null; DataPrevista: Date | null; HoraPrevista: string | null; Proxima: string | null; CodCliente: string; Cliente: string }[]> {
  const limpos = [...new Set(docs.map((d) => String(d ?? '').trim().toUpperCase()).filter(Boolean))];
  const saida: Awaited<ReturnType<typeof registrosDosDocs>> = [];
  for (let i = 0; i < limpos.length; i += 300) {
    const lote = limpos.slice(i, i + 300);
    const params: Record<string, string> = {};
    lote.forEach((d, k) => { params[`d${k}`] = d; });
    saida.push(...await consultar<(typeof saida)[number]>(`
      SELECT Id, DataHora, Usuario, Documento, Tipo, LEFT(ISNULL(Observacao, ''), 400) AS Observacao, ResultadoContato,
             DataPrevista, HoraPrevista, Proxima, CodCliente, Cliente
      FROM dbo.Cob_Historico
      WHERE Tipo IN ('REGISTRO', 'AGENDA') AND ${DOC('Cob_Historico')} IN (${lote.map((_, k) => `@d${k}`).join(',')})
      ORDER BY Id`, params));
  }
  return saida;
}

async function contarReagendamentos(docs: string[]): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const x of await registrosDosDocs(docs)) {
    if (txt(x.Tipo).toUpperCase() !== 'AGENDA') continue;
    const d = txt(x.Documento).trim().toUpperCase();
    m.set(d, (m.get(d) ?? 0) + 1);
  }
  return m;
}

/**
 * Histórico de agendamento dos títulos: quem agendou, cada reagendamento (pelo operador ou pela supervisão)
 * e os registros de cobrança. Reagendado pelo operador = o botão Editar usado por quem marcou o agendamento.
 */
export async function historicoAgendamento(documentos: string[]): Promise<PassoAgendamento[]> {
  exigirSessao();
  const regs = await registrosDosDocs((documentos ?? []).map(String));
  const dono = new Map<string, string>();
  const saida: PassoAgendamento[] = [];
  for (const x of regs) {
    const d = txt(x.Documento).trim().toUpperCase();
    const por = txt(x.Usuario).trim();
    const obs = txt(x.Observacao);
    const para = x.DataPrevista && !/^N[ÃA]O$/i.test(txt(x.Proxima).trim())
      ? `${fmtData(new Date(x.DataPrevista))}${txt(x.HoraPrevista).trim() ? ` ${txt(x.HoraPrevista).trim()}` : ''}` : '';
    let tipo: PassoAgendamento['tipo'];
    if (txt(x.Tipo).toUpperCase() === 'AGENDA') {
      const peloEditar = obs.toUpperCase().startsWith(PREFIXO_ALTERACAO);
      tipo = peloEditar && por.toUpperCase() === (dono.get(d) ?? '').toUpperCase() ? 'REAGENDADO_OPERADOR' : 'REAGENDADO_SUPERVISAO';
      if (obs.toUpperCase().startsWith(PREFIXO_DIRECIONADO)) dono.set(d, por);   // direcionado: o operador que recebeu vira o dono
    } else {
      tipo = para ? 'AGENDOU' : 'REGISTRO';
      dono.set(d, por);
    }
    saida.push({ quando: fmtDataHora(new Date(x.DataHora)).slice(0, 16), por, documento: txt(x.Documento).trim(), tipo,
      agendadoPara: para, resultado: txt(x.ResultadoContato).trim(), observacao: obs });
  }
  return saida;
}

// ---------- alerta: agendamento alterado pelo operador ----------
const CHAVE_CONFERIDO = 'Agendamentos alterados pelo operador: conferido até';

/** Edições feitas pelo próprio operador (botão Editar) que a supervisão ainda não conferiu (últimos 30 dias). */
export async function alteracoesDoOperador(): Promise<AlteracaoOperador[]> {
  exigirSupervisor();
  const ate = Number(await lerValorSistema(CHAVE_CONFERIDO).catch(() => '')) || 0;
  const r = await consultar<{ Id: number; DataHora: Date; Usuario: string; CodCliente: string; Cliente: string; Documento: string; Observacao: string }>(`
    SELECT Id, DataHora, Usuario, CodCliente, Cliente, Documento, LEFT(ISNULL(Observacao, ''), 400) AS Observacao
    FROM dbo.Cob_Historico
    WHERE Tipo = 'AGENDA' AND Id > @ate AND DataHora >= DATEADD(DAY, -30, GETDATE())
      AND UPPER(ISNULL(Observacao, '')) LIKE @pref
    ORDER BY Id`, { ate, pref: `${PREFIXO_ALTERACAO}%` }).catch(() => []);
  if (!r.length) return [];
  const cad = await cadeiasDeEdicao(r.map((x) => ({ id: Number(x.Id), documento: txt(x.Documento) })));
  return r.filter((x) => txt(x.Usuario).trim().toUpperCase() === (cad.get(Number(x.Id))?.dono ?? '').trim().toUpperCase())
    .map((x) => ({
      id: Number(x.Id), quando: fmtDataHora(new Date(x.DataHora)).slice(0, 16), por: txt(x.Usuario).trim(),
      codigo: codPadrao(x.CodCliente), cliente: txt(x.Cliente).trim(), documento: txt(x.Documento).trim(),
      texto: txt(x.Observacao).slice(PREFIXO_ALTERACAO.length).replace(/^[^:]*:\s*/, ''),
    }));
}

/** A supervisão viu as alterações: o alerta só volta com alterações novas. */
export async function conferirAlteracoes(ateId: number): Promise<string> {
  exigirSupervisor();
  const atual = Number(await lerValorSistema(CHAVE_CONFERIDO).catch(() => '')) || 0;
  const novo = Math.max(atual, Math.trunc(Number(ateId)) || 0);
  await gravarValorSistema(CHAVE_CONFERIDO, String(novo));
  return 'Alterações conferidas.';
}

// ---------- lista dos não executados ----------
/** Agendamentos em aberto (sem novo registro) de títulos ainda não pagos, até hoje. */
export async function agendaNaoExecutada(incluirHoje: boolean): Promise<AgendaNaoExecutada[]> {
  exigirSupervisor();
  const r = await consultar<{
    Id: number; CodCliente: string; Cliente: string; Documento: string; Valor: string;
    DataPrevista: Date; HoraPrevista: string | null; Usuario: string; Observacao: string | null;
  }>(`
    SELECT A.Id, A.CodCliente, A.Cliente, A.Documento, A.Valor, A.DataPrevista, A.HoraPrevista, A.Usuario,
           LEFT(ISNULL(A.Observacao, ''), 300) AS Observacao
    FROM dbo.Cob_Historico A
    WHERE A.Tipo IN ('REGISTRO', 'AGENDA') AND ISNULL(A.Documento, '') <> '' AND A.DataPrevista IS NOT NULL
      AND A.DataPrevista ${incluirHoje ? '<=' : '<'} CAST(GETDATE() AS DATE)
      AND NOT EXISTS (
        SELECT 1 FROM dbo.Cob_Historico X
        WHERE X.Tipo IN ('REGISTRO', 'AGENDA') AND X.Id > A.Id AND ${DOC('X')} = ${DOC('A')})
      AND EXISTS (SELECT 1 FROM ${await sqlDocsAbertos()} AS C WHERE C.[Doc] = ${DOC('A')})
    ORDER BY A.DataPrevista, A.HoraPrevista, A.Id`);

  const tarefas = await consultar<{ CodCliente: string; Operador: string }>(
    "SELECT CodCliente, Operador FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE'");
  const comTarefa = new Map(tarefas.map((t) => [codPadrao(t.CodCliente), txt(t.Operador)]));

  const agora = new Date();
  const hoje = dataSemHora(agora).getTime();
  const horaAgora = `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;
  const grupos = new Map<string, AgendaNaoExecutada>();
  for (const l of r) {
    const cod = codPadrao(l.CodCliente);
    const dia = dataSemHora(new Date(l.DataPrevista));
    const chave = `${cod}|${dia.getTime()}`;
    const hora = normalizarHora(txt(l.HoraPrevista)) || txt(l.HoraPrevista);
    let g = grupos.get(chave);
    if (!g) {
      const diasAtraso = Math.round((hoje - dia.getTime()) / 86400000);
      g = {
        chave, ids: [], codigo: cod, cliente: txt(l.Cliente), documentos: [], valor: 0,
        dataPrevista: fmtData(dia), horaPrevista: hora, diasAtraso,
        horaPassou: diasAtraso > 0 || (!!hora && hora <= horaAgora),
        agendadoPor: txt(l.Usuario), observacao: '', tarefaCom: comTarefa.get(cod) ?? '',
      };
      grupos.set(chave, g);
    }
    g.ids.push(l.Id);
    g.documentos.push(txt(l.Documento));
    g.valor += valorParaNumero(txt(l.Valor));
    if (txt(l.Observacao)) g.observacao = txt(l.Observacao);
    if (hora && (!g.horaPrevista || hora < g.horaPrevista)) g.horaPrevista = hora;
  }
  return [...grupos.values()];
}

// ---------- ações ----------
interface LinhaAgenda {
  Id: number; CodCliente: string; Cliente: string; Documento: string; Valor: string; Vendedor: string; Parcela: string;
  DataPrevista: Date | null; HoraPrevista: string | null; Situacao: string | null; ResultadoContato?: string | null; Vencimento?: Date | null;
}

/** Só agendamentos que continuam em aberto (ninguém registrou nem reagendou depois). */
async function agendasEmAberto(ids: number[]): Promise<LinhaAgenda[]> {
  const limpos = [...new Set(ids.map((i) => Math.trunc(Number(i))).filter((i) => Number.isFinite(i) && i > 0))];
  if (!limpos.length) throw new Error('Marque pelo menos um agendamento.');
  const saida: LinhaAgenda[] = [];
  for (let i = 0; i < limpos.length; i += 500) {
    const lote = limpos.slice(i, i + 500);
    saida.push(...await consultar<LinhaAgenda>(`
      SELECT A.Id, A.CodCliente, A.Cliente, A.Documento, A.Valor, A.Vendedor, A.Parcela, A.DataPrevista, A.HoraPrevista, A.Situacao, A.ResultadoContato, A.Vencimento
      FROM dbo.Cob_Historico A
      WHERE A.Id IN (${lote.join(',')}) AND A.Tipo IN ('REGISTRO', 'AGENDA')
        AND NOT EXISTS (
          SELECT 1 FROM dbo.Cob_Historico X
          WHERE X.Tipo IN ('REGISTRO', 'AGENDA') AND X.Id > A.Id AND ${DOC('X')} = ${DOC('A')})`));
  }
  return saida;
}

/** Grava um reagendamento (Tipo AGENDA) para cada título. Não conta como cobrança feita. */
export async function reagendarAgendamentos(ids: number[], data: string, hora: string, obs: string): Promise<string> {
  const s = exigirSupervisor();
  const nova = dataSql(data, 'Nova data');
  if (nova.getTime() < dataSemHora(new Date()).getTime()) throw new Error('A nova data não pode ser anterior a hoje.');
  const h = String(hora ?? '').trim() ? normalizarHora(hora) : '';
  if (String(hora ?? '').trim() && !h) throw new Error('Hora inválida. Use hh:mm.');
  const linhas = await agendasEmAberto(ids);
  if (!linhas.length) throw new Error('Esses agendamentos já foram atendidos ou reagendados por outra pessoa. Clique em Atualizar.');

  for (const l of linhas) {
    const antes = `${l.DataPrevista ? fmtData(new Date(l.DataPrevista)) : '-'}${txt(l.HoraPrevista) ? ` ${txt(l.HoraPrevista)}` : ''}`;
    const depois = `${fmtData(nova)}${h ? ` ${h}` : ''}`;
    const nota = `REAGENDADO POR ${s.nome.toUpperCase()}: DE ${antes} PARA ${depois}${obs?.trim() ? ` - ${obs.trim().toUpperCase()}` : ''}`;
    await executar(`
      INSERT INTO dbo.Cob_Historico
        (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, ResultadoContato, Proxima, DataPrevista, HoraPrevista, Situacao, Usuario, Tipo, Vencimento)
      VALUES (GETDATE(), @cod, @cli, @doc, @valor, @vend, @parc, @obs, @res, 'SIM', @data, @hora, @sit, @usuario, 'AGENDA', @venc)`,
    {
      cod: codPadrao(l.CodCliente), cli: txt(l.Cliente), doc: txt(l.Documento), valor: txt(l.Valor), vend: txt(l.Vendedor),
      parc: txt(l.Parcela), obs: nota, res: txt(l.ResultadoContato), data: nova, hora: h, sit: txt(l.Situacao), usuario: s.nome,
      venc: l.Vencimento ?? null,
    });
  }
  const clientes = new Set(linhas.map((l) => codPadrao(l.CodCliente))).size;
  return `${clientes} cliente(s) reagendado(s) para ${fmtData(nova)}${h ? ` às ${h}` : ''} (${linhas.length} título(s)).`;
}

/**
 * Resumo dos Agendamentos → Editar: muda a data/hora de um agendamento que ainda não passou.
 * Só se continua em aberto (ninguém registrou nem remarcou depois) e a data é de hoje em diante.
 * O operador só edita os que ele marcou; a supervisão edita qualquer um. Grava um registro AGENDA
 * (como o reagendamento da supervisão), que não conta como cobrança feita.
 */
export async function editarAgendamento(id: number, data: string, hora: string, obs: string, resultado = '', situacao = ''): Promise<string> {
  const s = exigirSessao();
  const [l] = await agendasEmAberto([id]);
  if (!l) throw new Error('Esse agendamento já foi atendido ou remarcado. Clique em Filtrar para atualizar a lista.');
  const hoje = dataSemHora(new Date()).getTime();
  if (!l.DataPrevista || dataSemHora(new Date(l.DataPrevista)).getTime() < hoje) {
    throw new Error('A data desse agendamento já passou: ele não pode mais ser editado.');
  }
  // dono = quem marcou o agendamento original (as edições não mudam o dono)
  const dono = (await cadeiasDeEdicao([{ id: Number(l.Id), documento: txt(l.Documento) }])).get(Number(l.Id))?.dono
    || txt((await consultar<{ U: string }>('SELECT Usuario AS U FROM dbo.Cob_Historico WHERE Id = @id', { id: l.Id }))[0]?.U);
  if (!s.ehSupervisor && dataSemHora(new Date(l.DataPrevista)).getTime() === hoje) {
    throw new Error('Agendamento com a data de hoje não pode ser remarcado pelo operador: faça a ligação ou peça para a supervisão remarcar.');
  }
  if (!s.ehSupervisor && dono.trim().toUpperCase() !== s.nome.trim().toUpperCase()) {
    throw new Error(`Esse agendamento foi marcado por ${dono || 'outro usuário'}. Só quem marcou ou a supervisão pode editar.`);
  }
  const nova = dataSql(data, 'Nova data');
  if (nova.getTime() < hoje) throw new Error('A nova data não pode ser anterior a hoje.');
  const h = String(hora ?? '').trim() ? normalizarHora(hora) : '';
  if (String(hora ?? '').trim() && !h) throw new Error('Hora inválida. Use hh:mm.');
  const antes = `${fmtData(new Date(l.DataPrevista))}${txt(l.HoraPrevista) ? ` ${txt(l.HoraPrevista)}` : ''}`;
  const depois = `${fmtData(nova)}${h ? ` ${h}` : ''}`;
  // resultado de contato e situação: em branco = mantém o que estava no agendamento
  const resAntes = txt(l.ResultadoContato), sitAntes = txt(l.Situacao);
  const resNovo = String(resultado ?? '').trim() || resAntes;
  const sitNova = String(situacao ?? '').trim() || sitAntes;
  if (sitNova !== sitAntes) {
    const { situacoes } = await marcasRegistro();
    const cod = /\(([^()]+)\)\s*$/.exec(sitNova)?.[1]?.trim().toUpperCase() ?? '';
    if (cod && situacoes[cod] === 'ACORDO') throw new Error('Situação de acordo só pelo botão "Simular acordo".');
  }
  const mudancas: string[] = [];
  if (antes !== depois) mudancas.push(`DE ${antes} PARA ${depois}`);
  if (resNovo !== resAntes) mudancas.push(`RESULTADO: ${resNovo.toUpperCase()}`);
  if (sitNova !== sitAntes) mudancas.push(`SITUAÇÃO: ${sitNova.toUpperCase()}`);
  if (!mudancas.length) throw new Error('Nada foi alterado: a data, a hora, o resultado e a situação são os mesmos do agendamento.');
  const nota = `AGENDAMENTO ALTERADO POR ${s.nome.toUpperCase()}: ${mudancas.join(' | ')}${obs?.trim() ? ` - ${obs.trim().toUpperCase()}` : ''}`;
  await executar(`
    INSERT INTO dbo.Cob_Historico
      (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, ResultadoContato, Proxima, DataPrevista, HoraPrevista, Situacao, Usuario, Tipo, Vencimento)
    VALUES (GETDATE(), @cod, @cli, @doc, @valor, @vend, @parc, @obs, @res, 'SIM', @data, @hora, @sit, @usuario, 'AGENDA', @venc)`,
  {
    cod: codPadrao(l.CodCliente), cli: txt(l.Cliente), doc: txt(l.Documento), valor: txt(l.Valor), vend: txt(l.Vendedor),
    parc: txt(l.Parcela), obs: nota, res: resNovo, data: nova, hora: h, sit: sitNova, usuario: s.nome, venc: l.Vencimento ?? null,
  });
  // cliente que estava na tarefa do operador: reagendado, sai da tarefa e vai para o Agendados na data nova
  try { await concluirTarefasAutomatico(); } catch { /* não impede a alteração */ }
  return `Agendamento de ${txt(l.Cliente)} (${txt(l.Documento)}) alterado: ${mudancas.join(' | ').toLowerCase()}.`;
}

/** Observação do agendamento direcionado: o operador que recebe passa a ser o dono do agendamento. */
export const PREFIXO_DIRECIONADO = PREF_DIR;

/**
 * Direcionar não executados para um operador.
 * Com nova data: vira agendamento do operador escolhido (aparece no "Agendados para hoje" dele na data),
 * sem tarefa. Sem data: cria tarefa para o operador, como antes.
 */
export async function direcionarAgendamentos(ids: number[], operador: string, data: string, hora: string, obs: string): Promise<string> {
  const s = exigirSupervisor();
  if (!operador) throw new Error('Escolha o operador.');
  const linhas = await agendasEmAberto(ids);
  if (!linhas.length) throw new Error('Esses agendamentos já foram atendidos ou reagendados por outra pessoa. Clique em Atualizar.');

  if (String(data ?? '').trim()) {
    const nova = dataSql(data, 'Nova data');
    if (nova.getTime() < dataSemHora(new Date()).getTime()) throw new Error('A nova data não pode ser anterior a hoje.');
    const h = String(hora ?? '').trim() ? normalizarHora(hora) : '';
    if (String(hora ?? '').trim() && !h) throw new Error('Hora inválida. Use hh:mm.');
    const op = String(operador).trim();
    for (const l of linhas) {
      const antes = `${l.DataPrevista ? fmtData(new Date(l.DataPrevista)) : '-'}${txt(l.HoraPrevista) ? ` ${txt(l.HoraPrevista)}` : ''}`;
      const depois = `${fmtData(nova)}${h ? ` ${h}` : ''}`;
      const nota = `${PREFIXO_DIRECIONADO}${s.nome.toUpperCase()} PARA ${op.toUpperCase()}: DE ${antes} PARA ${depois}${obs?.trim() ? ` - ${obs.trim().toUpperCase()}` : ''}`;
      // Usuario = operador que recebe: ele passa a ser o dono do agendamento (quem direcionou fica na observação)
      await executar(`
        INSERT INTO dbo.Cob_Historico
          (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, ResultadoContato, Proxima, DataPrevista, HoraPrevista, Situacao, Usuario, Tipo, Vencimento)
        VALUES (GETDATE(), @cod, @cli, @doc, @valor, @vend, @parc, @obs, @res, 'SIM', @data, @hora, @sit, @usuario, 'AGENDA', @venc)`,
      {
        cod: codPadrao(l.CodCliente), cli: txt(l.Cliente), doc: txt(l.Documento), valor: txt(l.Valor), vend: txt(l.Vendedor),
        parc: txt(l.Parcela), obs: nota, res: txt(l.ResultadoContato), data: nova, hora: h, sit: txt(l.Situacao), usuario: op,
        venc: l.Vencimento ?? null,
      });
    }
    const clientes = new Set(linhas.map((l) => codPadrao(l.CodCliente))).size;
    return `${clientes} cliente(s) direcionado(s) para ${op} e agendado(s) para ${fmtData(nova)}${h ? ` às ${h}` : ''} (${linhas.length} título(s)). `
      + `Aparecem no "Agendados para hoje" de ${op} nesse dia (não vão para a lista de tarefas).`;
  }

  let rel = '';
  const cfg = await configDistribuicao();
  const prazo = Math.max(1, parseInt(cfg['Prazo da tarefa (dias)'] ?? '2', 10) || 1);
  const porCliente = new Map<string, LinhaAgenda[]>();
  for (const l of linhas) {
    const cod = codPadrao(l.CodCliente);
    porCliente.set(cod, [...(porCliente.get(cod) ?? []), l]);
  }
  for (const [cod, ls] of porCliente) {
    const datas = [...new Set(ls.map((l) => (l.DataPrevista ? fmtData(new Date(l.DataPrevista)) : '-')))].join(', ');
    const docs = ls.map((l) => txt(l.Documento)).join(', ');
    const nota = `AGENDAMENTO NÃO EXECUTADO (${datas}) - TÍTULOS ${docs}${obs?.trim() ? ` - ${obs.trim()}` : ''} | Direcionado por ${s.nome} em ${fmtDataHora(new Date())}`;
    rel += await criarTarefasManuais([cod], operador, prazo, nota, true);
  }
  return rel.trim();
}


// ---------------------------------------------------------------- lembrete na tela do operador
/**
 * Agendamentos de hoje que o operador logado marcou e ainda não registrou (o último registro do título
 * continua marcando hoje) e cujo título segue em aberto. Agrupa por cliente + hora.
 */
export async function lembretesAgenda(): Promise<LembretesAgenda> {
  const s = exigirSessao();
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const ativo = String(cfg['Lembrete de agendamento na tela do operador'] ?? 'SIM').toUpperCase() !== 'NÃO';
  const minutosAntes = Math.max(0, Math.min(120, parseInt(String(cfg['Lembrete: minutos antes do horário'] ?? '5'), 10) || 0));
  const semHora = String(cfg['Lembrete de agendamento sem hora'] ?? 'AO ABRIR O SISTEMA').toUpperCase() !== 'NÃO AVISAR';
  const repetirMin = Math.max(0, Math.min(240, parseInt(String(cfg['Lembrete: repetir a cada (minutos)'] ?? '10'), 10) || 0));
  if (!ativo) return { ativo, minutosAntes, repetirMin, semHora, itens: [] };
  // mesma regra da lista "Agendados para hoje" (core/agenda): último registro do título marcando hoje e dono = este operador
  const pend = agendamentosDoDia(await lerHistLocal(), new Date(), s.nome);
  const ids = pend.map((a) => a.ultimo.id);
  const abertos = await sqlDocsAbertos();
  const r: { CodCliente: string; Cliente: string; Documento: string; HoraPrevista: string | null; Observacao: string | null; ResultadoContato: string | null; Situacao: string | null }[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    r.push(...await consultar<(typeof r)[number]>(`
      SELECT H.CodCliente, H.Cliente, H.Documento, H.HoraPrevista, H.Observacao, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      WHERE H.Id IN (${ids.slice(i, i + 500).join(',')})
        AND EXISTS (SELECT 1 FROM ${abertos} AS C WHERE C.[Doc] = ${docHist('H')})`));
  }
  const tipo = await classificadorAgenda();
  const grupos = new Map<string, LembreteAgenda>();
  for (const l of r) {
    if (tipo(l.ResultadoContato, l.Situacao) !== 'AGENDAMENTO') continue;   // promessa e acordo têm lembrete próprio
    const codigo = codPadrao(l.CodCliente);
    const hora = normalizarHora(String(l.HoraPrevista ?? '')) || '';
    const chave = `${codigo}|${hora}`;
    let g = grupos.get(chave);
    if (!g) { g = { chave, codigo, cliente: String(l.Cliente ?? '').trim(), documentos: [], hora, observacao: String(l.Observacao ?? '').trim() }; grupos.set(chave, g); }
    const doc = String(l.Documento ?? '').trim();
    if (doc && !g.documentos.includes(doc)) g.documentos.push(doc);
  }
  const itens = [...grupos.values()].sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
  return { ativo, minutosAntes, repetirMin, semHora, itens };
}
