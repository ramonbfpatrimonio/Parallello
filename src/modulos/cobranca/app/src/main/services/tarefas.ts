// ============================================================
// TAREFAS DE COBRANÇA E DISTRIBUIÇÃO (porta do modSupervisao)
// ============================================================
import { perfis } from './perfil';
import type { CoberturaCarteira } from '../../shared/types';
import { souResponsavel } from './lider';
import { SQL_SEM_COMPROVANTE } from './comprovantes';
import { sqlReceber } from '../erp';
import { codigosTerceirizados } from './terceirizacao';
import { codigosSemContato } from './semContato';
import { consultar, executar, transacao } from '../db';
import type { FormaEncerramento, LinhaPainelTarefa, OperadorPainelTarefa, PainelTarefas, ResumoDistribuicao, StatusTarefa, Tarefa } from '../../shared/types';
import {
  addDias, codPadrao, dataSemHora, EntradaCandidato, escolherOperador, podeAtender, faixaPorDias, filtrarCandidatos, fmtData, fmtDataHora,
  isoData, juntarObs, operadorElegivel, RegrasDist,
} from '../core/regras';
import { gravarValorSistema, lerConfiguracao, lerValorSistema, metaLigacoes } from './configuracoes';
import { codigosEmAberto, lerHistLocal } from './painel';
import { agendamentosDoDia } from '../core/agenda';
import {
  capacidadeDoDia, CHAVE_REGRA, configDaEquipe, escolherPadrao, EXPLICA_PADRAO, ROTULO_PADRAO, travaDaTarefa,
  usaMetaNaQuantidade, usaRegraEquipe, ordenarParaCobertura, type MotivoLista, modoQuantidade, quantidadePelaCarteira, calcularCobertura, calcularCiclo, type EscolhaPadrao,
} from '../core/padraoTarefas';
import { exigirSupervisor, operadoresDistribuicao, sessaoAtual } from './usuarios';

const num = (v: unknown) => Number(v ?? 0) || 0;
const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v));

interface RowTarefa {
  Id: number; CriadaEm: Date; CodCliente: string; Cliente: string; QtdTitulos: number; ValorVencido: number;
  MaiorAtraso: number; Faixa: string; Operador: string; Origem: string; Status: string; Prazo: Date | null;
  EncerradaEm: Date | null; AtribuidoPor: string; Observacao: string;
}

// ---------- regra de distribuição: da empresa (de sempre) ou pela quantidade de operadores ----------
let cachePadrao: { quando: number; v: EscolhaPadrao | null } | null = null;

/** Padrão da regra pela quantidade de operadores (null = vale a regra da empresa). Guarda por 1 minuto. */
export async function padraoAtual(): Promise<EscolhaPadrao | null> {
  if (cachePadrao && Date.now() - cachePadrao.quando < 60000) return cachePadrao.v;
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  let v: EscolhaPadrao | null = null;
  if (usaRegraEquipe(cfg[CHAVE_REGRA])) v = await escolhaDaEquipe(cfg);
  cachePadrao = { quando: Date.now(), v };
  return v;
}

async function escolhaDaEquipe(cfg: Record<string, string>): Promise<EscolhaPadrao> {
  const ops = (await operadoresDistribuicao()).filter(operadorElegivel);
  const lim = parseInt(String(cfg['Equipe: operadores na equipe pequena (até)'] ?? '5'), 10) || 5;
  return escolherPadrao(ops.length, ops.filter((o) => !!o.nivel).length, lim);
}

/**
 * Configuração que vale para a distribuição: na regra da empresa, os campos de sempre; na regra pela
 * quantidade de operadores, só os campos "Equipe: ..." (montados com os nomes que a distribuição usa).
 */
export async function configDistribuicao(): Promise<Record<string, string>> {
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const p = await padraoAtual();
  return p ? { ...cfg, ...configDaEquipe(cfg, p.padrao) } : cfg;
}

/** Trava "o cliente da tarefa só se registra pela lista de tarefas" (desligada com um operador só). */
export async function travaTarefaLigada(): Promise<boolean> {
  return travaDaTarefa((await padraoAtual())?.padrao ?? null);
}

const CHAVE_RESUMO_DIST = 'Ultima distribuicao automatica: resultado';
export interface DescricaoPadrao { equipe: boolean; padrao: string; operadores: number; explicacao: string; aviso: string; ultima: string; comoFica: string[] }

/** Para a tela: qual padrão a equipe de hoje teria na regra pela quantidade de operadores. */
export async function descreverPadrao(): Promise<DescricaoPadrao> {
  cachePadrao = null;
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const p = await escolhaDaEquipe(cfg);
  const ultima = await lerValorSistema(CHAVE_RESUMO_DIST).catch(() => '');
  // "como fica hoje", em frases simples, com os números da equipe e da carteira
  const c = { ...cfg, ...configDaEquipe(cfg, p.padrao) };
  const modo = modoQuantidade(c);
  const ops = (await operadoresDistribuicao()).filter(operadorElegivel);
  let tamanho = '';
  try {
    if (modo === 'CARTEIRA') {
      const cob = await coberturaCarteira();
      tamanho = `${cob.necessarioPorOperador} clientes por operador, pela carteira (faltam ${cob.faltam} no ciclo ÷ ${Math.max(1, cob.operadores)} operador(es) ÷ ${cob.diasRestantes} dias de cobrança até ${cob.fimCiclo}), sem passar da meta de ligações menos os agendados`;
    } else if (modo === 'FIXA') {
      tamanho = `${c['Capacidade padrão por operador']} clientes por operador (quantidade fixa)`;
    } else {
      const caps = await capacidadesDoDia(ops);
      const ex = ops[0] ? `${caps.get(ops[0].nome.trim().toUpperCase()) ?? ops[0].cap} para ${ops[0].nome}` : '';
      tamanho = `a meta de ligações de cada operador menos os agendados do dia${ex ? ` (hoje: ${ex})` : ''}`;
    }
  } catch { tamanho = 'não deu para calcular agora'; }
  const pct = Math.min(100, Math.max(0, parseFloat(String(cfg['Equipe: parte da lista para os urgentes (%)'] ?? '60').replace(',', '.')) || 60));
  const comoFica = [
    `Todo dia às ${c['Horário da distribuição automática']} o sistema monta a lista de cada operador.`,
    `Equipe hoje: ${p.operadores} operador(es) ativo(s) → ${ROTULO_PADRAO[p.padrao]}.${p.padrao === 'LISTA_DO_DIA' ? ' O operador registra o cliente por qualquer lista.' : ''}`,
    `Tamanho da lista: ${tamanho}.`,
    `Quem entra: ${pct}% urgentes (maior valor × chance de pagar) e ${100 - pct}% rodízio (há mais tempo sem contato, para ninguém ficar esquecido), intercalados.`,
    'Ordem na tela do operador: a mesma da lista (agendados de hoje sempre no topo). Cada cliente mostra a etiqueta "urgente" ou "rodízio".',
    `Prazo: ${c['Prazo da tarefa (dias)']} dia(s). O que não for feito volta e entra na próxima lista.`,
  ];
  return { equipe: usaRegraEquipe(cfg[CHAVE_REGRA]), padrao: ROTULO_PADRAO[p.padrao], operadores: p.operadores, explicacao: EXPLICA_PADRAO[p.padrao], aviso: p.aviso, ultima, comoFica };
}

/**
 * Tarefas pendentes de quem não existe mais no cadastro de usuários (usuário excluído):
 * são devolvidas, e os clientes voltam para a próxima distribuição.
 */
export async function devolverTarefasDeExcluidos(): Promise<number> {
  const r = await consultar<{ Id: number }>(`
    SELECT T.Id FROM dbo.Cob_Tarefas T
    WHERE T.Status = 'PENDENTE' AND ISNULL(T.Operador, '') <> ''
      AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Usuarios U WHERE UPPER(LTRIM(RTRIM(U.Nome))) = UPPER(LTRIM(RTRIM(T.Operador))))`).catch(() => []);
  for (const t of r) await encerrar(t.Id, 'DEVOLVIDA', 'Usuário excluído do cadastro');
  return r.length;
}

/**
 * Quantas tarefas cada operador comporta hoje: na regra pela quantidade de operadores com
 * "meta menos agendados", é a meta dele menos os agendados de hoje; senão, a capacidade do cadastro.
 */
export async function capacidadesDoDia(ops: { nome: string; cap: number }[]): Promise<Map<string, number>> {
  const m = new Map(ops.map((o) => [o.nome.trim().toUpperCase(), o.cap]));
  if (!(await padraoAtual())) return m;
  const cfg = await configDistribuicao();
  const fixa = parseInt(cfg['Capacidade padrão por operador'] ?? '30', 10) || 30;
  if (!usaMetaNaQuantidade(cfg)) { for (const k of m.keys()) m.set(k, fixa); return m; }
  const [meta, agend] = await Promise.all([metaLigacoes(), agendadosHojePorOperador().catch(() => new Map<string, number>())]);
  for (const o of ops) m.set(o.nome.trim().toUpperCase(), capacidadeDoDia(meta(o.nome), agend.get(o.nome.trim().toUpperCase()) ?? 0, fixa));
  return m;
}

/**
 * Plano de cobertura: quantos inadimplentes a carteira tem, quantos já receberam ligação dentro do ciclo,
 * em quantos dias úteis a equipe passa por todos e se isso cabe na meta. Também lista quem está há mais
 * tempo sem contato.
 */
let cacheCob: { quando: number; v: CoberturaCarteira } | null = null;
export async function coberturaCarteira(forcar = false): Promise<CoberturaCarteira> {
  // a Visão do dia atualiza sozinha: guarda 5 minutos (a tela da cobertura sempre recalcula)
  if (!forcar && cacheCob && Date.now() - cacheCob.quando < 300000) return cacheCob.v;
  const v = await calcularCoberturaCarteira();
  cacheCob = { quando: Date.now(), v };
  return v;
}

async function calcularCoberturaCarteira(): Promise<CoberturaCarteira> {
  const cfgBase = await lerConfiguracao('DISTRIBUICAO');
  const ativo = usaRegraEquipe(cfgBase[CHAVE_REGRA]);
  const cfg = ativo ? { ...cfgBase, ...configDaEquipe(cfgBase, (await escolhaDaEquipe(cfgBase)).padrao) } : cfgBase;
  const hoje = new Date();
  // ciclo configurado (ex.: dia 1 a 31), tirando domingos, sábados (se não cobra) e os dias sem cobrança
  const ciclo = calcularCiclo(cfgBase, hoje);
  const diasMin = parseFloat(String(cfg['Dias mínimos de atraso'] ?? '1').replace(',', '.')) || 0;
  const valMin = parseFloat(String(cfg['Valor mínimo vencido (R$)'] ?? '0').replace(',', '.')) || 0;
  const [lista, hist, ops, pend] = await Promise.all([
    candidatos(true), lerHistoricoParaTarefas(), operadoresDistribuicao(),
    consultar<{ CodCliente: string; Operador: string }>("SELECT CodCliente, Operador FROM dbo.Cob_Tarefas WHERE Status='PENDENTE'"),
  ]);
  const desde = ciclo.inicio;
  const carteira = lista.filter((c) => c.dias >= diasMin && c.valor >= valMin);
  const cobertos = carteira.filter((c) => { const u = hist.ult.get(c.cod); return !!u && u >= desde; }).length;
  const eleg = ops.filter(operadorElegivel);
  const caps = await capacidadesDoDia(eleg);
  const capDia = eleg.reduce((a, o) => a + (caps.get(o.nome.trim().toUpperCase()) ?? o.cap), 0);
  const tarefaDe = new Map(pend.map((p) => [codPadrao(p.CodCliente), txt(p.Operador).trim()]));
  const semContato = (cod: string) => { const u = hist.ult.get(cod); return u ? Math.floor((hoje.getTime() - u.getTime()) / 86400000) : null; };
  const esquecidos = carteira
    .map((c) => ({ codigo: c.cod, cliente: c.nome, valor: c.valor, diasAtraso: c.dias, diasSemContato: semContato(c.cod), tarefaCom: tarefaDe.get(c.cod) ?? '' }))
    .sort((a, b) => (b.diasSemContato ?? 1e9) - (a.diasSemContato ?? 1e9) || b.valor - a.valor)
    .slice(0, 50);
  return {
    ativo, ...calcularCobertura(carteira.length, cobertos, capDia, eleg.length, ciclo.diasCiclo, ciclo.diasRestantes,
      ativo && modoQuantidade(cfg) === 'CARTEIRA'
        ? eleg.reduce((a, o) => a + Math.max(1, Math.min(caps.get(o.nome.trim().toUpperCase()) ?? o.cap,
          quantidadePelaCarteira(carteira.length - cobertos, eleg.length, ciclo.diasRestantes))), 0)
        : undefined),
    desde: fmtData(desde), fimCiclo: fmtData(ciclo.fim), diasTirados: ciclo.tirados, nuncaContatados: carteira.filter((c) => !hist.ult.has(c.cod)).length, esquecidos,
    modoQuantidade: modoQuantidade(cfg),
  };
}

/**
 * Tamanho da lista do dia de cada operador, como a distribuição usa: a capacidade de hoje e,
 * no modo PELA CARTEIRA, no máximo inadimplentes ÷ operadores ÷ dias do ciclo.
 */
export async function tamanhoDaListaDoDia(ops: { nome: string; cap: number }[]): Promise<Map<string, number>> {
  const m = await capacidadesDoDia(ops);
  if (!(await padraoAtual())) return m;
  const cfg = await configDistribuicao();
  if (modoQuantidade(cfg) !== 'CARTEIRA') return m;
  const por = (await coberturaCarteira()).necessarioPorOperador;
  if (por > 0) for (const [k, v] of m) m.set(k, Math.max(1, Math.min(v, por)));
  return m;
}

/** Agendados de hoje (clientes) de cada operador, para descontar da lista do dia. */
async function agendadosHojePorOperador(): Promise<Map<string, number>> {
  const porOp = new Map<string, Set<string>>();
  for (const a of agendamentosDoDia(await lerHistLocal(), new Date())) {
    const k = a.dono.trim().toUpperCase();
    if (!k) continue;
    porOp.set(k, (porOp.get(k) ?? new Set<string>()).add(codPadrao(a.ultimo.cod)));
  }
  return new Map([...porOp].map(([k, v]) => [k, v.size]));
}

function paraTarefa(r: RowTarefa): Tarefa {
  return {
    id: r.Id, criadaEm: fmtDataHora(new Date(r.CriadaEm)), codigo: txt(r.CodCliente), cliente: txt(r.Cliente),
    qtdTitulos: num(r.QtdTitulos), valorVencido: num(r.ValorVencido), maiorAtraso: num(r.MaiorAtraso), faixa: txt(r.Faixa),
    operador: txt(r.Operador), origem: txt(r.Origem), status: txt(r.Status).toUpperCase() as StatusTarefa,
    prazo: r.Prazo ? isoData(new Date(r.Prazo)) : null, encerradaEm: r.EncerradaEm ? fmtDataHora(new Date(r.EncerradaEm)) : null,
    atribuidoPor: txt(r.AtribuidoPor), observacao: txt(r.Observacao),
  };
}

export async function listarTarefas(): Promise<Tarefa[]> {
  exigirSupervisor();
  const r = await consultar<RowTarefa>('SELECT * FROM dbo.Cob_Tarefas ORDER BY Id DESC');
  return r.map(paraTarefa);
}

export async function minhasTarefas(usuario: string): Promise<Tarefa[]> {
  const r = await consultar<RowTarefa>(
    "SELECT * FROM dbo.Cob_Tarefas WHERE Status='PENDENTE' AND UPPER(LTRIM(RTRIM(Operador))) = UPPER(@u) ORDER BY Prazo, Id",
    { u: usuario.trim() });
  return r.map(paraTarefa);
}

async function encerrar(id: number, status: StatusTarefa, motivo: string): Promise<void> {
  await executar(`
    UPDATE dbo.Cob_Tarefas SET Status=@st, EncerradaEm=GETDATE(),
      Observacao = CASE WHEN ISNULL(Observacao,'') = '' THEN @m WHEN @m = '' THEN Observacao ELSE Observacao + ' | ' + @m END
    WHERE Id=@id AND Status='PENDENTE'`, { st: status, m: motivo, id });
}

/** Última cobrança por cliente (ignora o disparo em massa "Diversos") e agenda futura. */
async function lerHistoricoParaTarefas(): Promise<{ ult: Map<string, Date>; ag: Map<string, boolean> }> {
  const hoje = dataSemHora(new Date());
  const [u, a] = await Promise.all([
    consultar<{ CodCliente: string; Ult: Date }>(`
      SELECT CodCliente, MAX(DataHora) AS Ult FROM dbo.Cob_Historico
      WHERE ISNULL(CodCliente,'') <> '' AND UPPER(ISNULL(Documento,'')) <> 'DIVERSOS' GROUP BY CodCliente`),
    consultar<{ CodCliente: string; DataPrevista: Date }>(`
      SELECT CodCliente, DataPrevista FROM (
        SELECT CodCliente, DataPrevista, ROW_NUMBER() OVER (PARTITION BY CodCliente ORDER BY Id DESC) rn
        FROM dbo.Cob_Historico WHERE DataPrevista IS NOT NULL AND ISNULL(CodCliente,'') <> '') x WHERE rn = 1`),
  ]);
  const ult = new Map<string, Date>();
  for (const l of u) ult.set(codPadrao(l.CodCliente), new Date(l.Ult));
  const ag = new Map<string, boolean>();
  for (const l of a) ag.set(codPadrao(l.CodCliente), dataSemHora(new Date(l.DataPrevista)) > hoje);
  return { ult, ag };
}

/** Mensagem quando o operador registra um cliente da própria tarefa fora da lista "Minhas tarefas". */
export const MSG_FORA_DA_TAREFA = 'Não é possível registrar a cobrança desse cliente, pois o cliente está na lista de tarefa. Acesse a lista de tarefa para registrar.';

/** O cliente está numa tarefa pendente deste operador? */
export async function clienteNaTarefaDe(codCliente: string, operador: string): Promise<boolean> {
  const r = await consultar<{ N: number }>(
    "SELECT COUNT(*) AS N FROM dbo.Cob_Tarefas WHERE Status='PENDENTE' AND CodCliente = @c AND UPPER(LTRIM(RTRIM(Operador))) = @o",
    { c: codPadrao(codCliente), o: operador.trim().toUpperCase() });
  return (r[0]?.N ?? 0) > 0;
}

/** Conclui sozinho: cliente quitado ou cobrança registrada pelo operador da tarefa depois da criação dela. */
// A supervisão chama a conclusão automática a cada atualização; ela lê títulos e histórico, então roda no máximo 1 vez por minuto.
let ultimaConclusaoAuto = 0;
let concluindo: Promise<number> | null = null;
export async function concluirTarefasDeTempoEmTempo(ms = 60000): Promise<void> {
  if (concluindo) { await concluindo.catch(() => 0); return; }
  if (Date.now() - ultimaConclusaoAuto < ms) return;
  ultimaConclusaoAuto = Date.now();
  concluindo = concluirTarefasAutomatico().finally(() => { concluindo = null; });
  await concluindo.catch(() => 0);
}

export async function concluirTarefasAutomatico(): Promise<number> {
  const pend = await consultar<{ Id: number; CodCliente: string; CriadaEm: Date; Operador: string }>(
    "SELECT Id, CodCliente, CriadaEm, Operador FROM dbo.Cob_Tarefas WHERE Status='PENDENTE'");
  if (!pend.length) return 0;
  let abertos: Set<string> | null = null;
  try {
    // mesma leitura de títulos do painel (fica em memória por alguns segundos)
    abertos = await codigosEmAberto();
  } catch { abertos = null; }
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const concl = String(cfg['Concluir tarefa ao registrar cobrança'] ?? 'SIM').toUpperCase() !== 'NÃO';
  // só conta o registro de cobrança feito pelo próprio operador da tarefa (pela lista "Minhas tarefas");
  // envio automático, registro de outro usuário ou reagendamento não concluem a tarefa
  const regs = await consultar<{ CodCliente: string; Usuario: string; Ult: Date }>(`
    SELECT H.CodCliente, UPPER(LTRIM(RTRIM(H.Usuario))) AS Usuario, MAX(H.DataHora) AS Ult
    FROM dbo.Cob_Historico H
    WHERE H.Tipo = 'REGISTRO' AND ISNULL(H.CodCliente,'') <> ''
      AND H.DataHora >= (SELECT MIN(CriadaEm) FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE')
    GROUP BY H.CodCliente, UPPER(LTRIM(RTRIM(H.Usuario)))`);
  const ult = new Map<string, Date>();
  for (const l of regs) ult.set(`${codPadrao(l.CodCliente)}|${l.Usuario}`, new Date(l.Ult));
  // o operador da tarefa reagendou o cliente (botão Editar do Resumo dos Agendamentos): o cliente
  // sai da tarefa e segue pelo botão "Agendados para hoje" na data marcada
  const reags = await consultar<{ CodCliente: string; Usuario: string; Ult: Date; DataPrevista: Date }>(`
    SELECT H.CodCliente, UPPER(LTRIM(RTRIM(H.Usuario))) AS Usuario, MAX(H.DataHora) AS Ult, MAX(H.DataPrevista) AS DataPrevista
    FROM dbo.Cob_Historico H
    WHERE H.Tipo = 'AGENDA' AND ISNULL(H.CodCliente,'') <> '' AND H.DataPrevista >= CAST(GETDATE() AS DATE)
      AND H.DataHora >= (SELECT MIN(CriadaEm) FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE')
    GROUP BY H.CodCliente, UPPER(LTRIM(RTRIM(H.Usuario)))`).catch(() => []);
  const reag = new Map<string, { quando: Date; para: Date }>();
  for (const l of reags) reag.set(`${codPadrao(l.CodCliente)}|${l.Usuario}`, { quando: new Date(l.Ult), para: new Date(l.DataPrevista) });
  // tarefas do "Direcionar" de agendamentos não executados que também foram reagendadas: o cliente fica
  // só no "Agendados para hoje" (o reagendamento entra junto com a tarefa, alguns minutos antes)
  const direcReag = new Set((await consultar<{ Id: number }>(`
    SELECT T.Id FROM dbo.Cob_Tarefas T
    WHERE T.Status = 'PENDENTE' AND UPPER(ISNULL(T.Observacao, '')) LIKE '%AGENDAMENTO N_O EXECUTADO%'
      AND EXISTS (SELECT 1 FROM dbo.Cob_Historico H
                  WHERE H.Tipo = 'AGENDA' AND H.CodCliente = T.CodCliente
                    AND H.DataPrevista >= CAST(GETDATE() AS DATE) AND H.DataHora >= DATEADD(MINUTE, -10, T.CriadaEm))`).catch(() => [])).map((x) => Number(x.Id)));
  let n = 0;
  for (const t of pend) {
    const cod = codPadrao(t.CodCliente);
    let motivo = '';
    if (abertos && !abertos.has(cod)) motivo = 'Cliente sem títulos em aberto (quitado)';
    else if (concl) {
      const u = ult.get(`${cod}|${String(t.Operador ?? '').trim().toUpperCase()}`);
      if (u && u > new Date(t.CriadaEm)) motivo = `Cobrança registrada pela lista de tarefas em ${fmtDataHora(u)}`;
    }
    if (!motivo && direcReag.has(Number(t.Id))) motivo = 'Agendamento não executado reagendado pela supervisão: segue só pelo "Agendados para hoje"';
    if (!motivo) {
      const rg = reag.get(`${cod}|${String(t.Operador ?? '').trim().toUpperCase()}`);
      if (rg && rg.quando > new Date(t.CriadaEm)) motivo = `Cliente reagendado pelo operador em ${fmtDataHora(rg.quando)} para ${fmtData(rg.para)}: segue pelo "Agendados para hoje"`;
    }
    if (motivo) { await encerrar(t.Id, 'CONCLUIDA', motivo); n++; }
  }
  return n;
}

async function devolverTarefas(): Promise<void> {
  const cfg = await configDistribuicao();
  const expira = String(cfg['Devolver tarefas com prazo vencido'] ?? 'SIM').toUpperCase() !== 'NÃO';
  const inativo = String(cfg['Devolver tarefas de operador inativo'] ?? 'SIM').toUpperCase() !== 'NÃO';
  const ops = await operadoresDistribuicao();
  const pend = await consultar<{ Id: number; Operador: string; Prazo: Date | null }>(
    "SELECT Id, Operador, Prazo FROM dbo.Cob_Tarefas WHERE Status='PENDENTE'");
  const hoje = dataSemHora(new Date());
  for (const t of pend) {
    if (expira && t.Prazo && dataSemHora(new Date(t.Prazo)) < hoje) {
      await encerrar(t.Id, 'EXPIRADA', 'Prazo vencido sem cobrança');
      continue;
    }
    if (inativo) {
      const op = ops.find((o) => o.nome.toUpperCase() === txt(t.Operador).trim().toUpperCase());
      if (!op || !operadorElegivel(op)) await encerrar(t.Id, 'DEVOLVIDA', 'Operador inativo ou sem perfil');
    }
  }
}

function regras(cfg: Record<string, string>): RegrasDist & { prazo: number; ignProt: boolean } {
  const n = (k: string, p: string) => parseFloat(String(cfg[k] ?? p).replace(',', '.')) || 0;
  return {
    diasMin: n('Dias mínimos de atraso', '1'),
    diasMax: n('Dias máximos de atraso (0 = sem limite)', '0'),
    valMin: n('Valor mínimo vencido (R$)', '0'),
    faixasInc: String(cfg['Faixas incluídas'] ?? '1-30,31-60,61-90,+90'),
    semCob: n('Mínimo de dias sem cobrança', '0'),
    ignAg: String(cfg['Ignorar clientes com agendamento futuro'] ?? 'SIM').toUpperCase() !== 'NÃO',
    ignProt: String(cfg['Ignorar títulos protestados'] ?? 'SIM').toUpperCase() !== 'NÃO',
    maxNovas: n('Máximo de tarefas novas por distribuição (0 = sem limite)', '0'),
    prazo: n('Prazo da tarefa (dias)', '2'),
    rodizio: String(cfg['Modo de distribuição'] ?? 'MENOR CARGA').toUpperCase() === 'RODIZIO',
    porValor: String(cfg['Prioridade de distribuição'] ?? 'ATRASO').toUpperCase() === 'VALOR',
  };
}

let ultimoSemContato = 0;
async function candidatos(ignProt: boolean): Promise<EntradaCandidato[]> {
  const r = await consultar<{ Codigo: string; Nome: string; Qtd: number; Valor: number; MaxDias: number }>(`
    SELECT V.[Codigo], MAX(V.[Nome_Fanta]) AS Nome, COUNT(*) AS Qtd,
           SUM(CAST(V.[ValPre] AS DECIMAL(18,2))) AS Valor,
           MAX(DATEDIFF(day, CAST(V.[DataVen] AS DATE), CAST(GETDATE() AS DATE))) AS MaxDias
    FROM ${await sqlReceber()} AS V
    WHERE CAST(V.[DataVen] AS DATE) < CAST(GETDATE() AS DATE)
    ${ignProt ? 'AND ISNULL(V.[Protestado], 0) = 0' : ''}
    ${SQL_SEM_COMPROVANTE('V')}
    GROUP BY V.[Codigo]`);
  const [terc, sem] = await Promise.all([codigosTerceirizados(), codigosSemContato().catch(() => new Set<string>())]);
  ultimoSemContato = r.filter((x) => sem.has(codPadrao(x.Codigo)) && !terc.has(codPadrao(x.Codigo))).length;
  // sem telefone e sem e-mail: não vai para operador (fica em Supervisão → Clientes sem contato)
  return r.filter((x) => !terc.has(codPadrao(x.Codigo)) && !sem.has(codPadrao(x.Codigo))).map((x) => ({ cod: codPadrao(x.Codigo), nome: txt(x.Nome).trim(), qtd: num(x.Qtd), valor: num(x.Valor), dias: num(x.MaxDias) }));
}

/** Distribuição automática. origem: AUTO. porQuem: nome do supervisor ou "Sistema". */
export async function executarDistribuicao(origem = 'AUTO'): Promise<ResumoDistribuicao> {
  const ops = await operadoresDistribuicao();
  if (!ops.length) throw new Error('Cadastre os operadores em Usuários.');
  if (!ops.some(operadorElegivel)) throw new Error('Nenhum operador ativo com perfil OPERADOR ou AMBOS.');

  await concluirTarefasAutomatico();
  await devolverTarefas();

  cachePadrao = null;   // conta a equipe de novo a cada distribuição
  const padrao = await padraoAtual();
  const cfg = await configDistribuicao();
  const rg = regras(cfg);
  // padrão automático: cada operador recebe a meta de ligações dele menos os agendados de hoje
  // regra pela quantidade de operadores: quantidade = meta de ligações menos agendados de hoje, ou fixa
  if (padrao) {
    const fixa = parseInt(cfg['Capacidade padrão por operador'] ?? '30', 10) || 30;
    if (usaMetaNaQuantidade(cfg)) {
      const [meta, agend] = await Promise.all([metaLigacoes(), agendadosHojePorOperador().catch(() => new Map<string, number>())]);
      for (const o of ops) o.cap = capacidadeDoDia(meta(o.nome), agend.get(o.nome.trim().toUpperCase()) ?? 0, fixa);
    } else {
      for (const o of ops) o.cap = fixa;
    }
  }
  const [lista, hist, pend] = await Promise.all([
    candidatos(rg.ignProt), lerHistoricoParaTarefas(),
    consultar<{ CodCliente: string; Operador: string }>("SELECT CodCliente, Operador FROM dbo.Cob_Tarefas WHERE Status='PENDENTE'"),
  ]);
  // PELA CARTEIRA: cada um recebe inadimplentes ÷ operadores ÷ dias do ciclo, sem passar da meta menos agendados
  if (padrao && modoQuantidade(cfg) === 'CARTEIRA') {
    // os que ainda não receberam ligação no ciclo ÷ operadores ÷ dias de cobrança que restam no ciclo
    const ciclo = calcularCiclo(cfg, new Date());
    const faltam = lista.filter((c) => c.dias >= rg.diasMin && c.valor >= rg.valMin)
      .filter((c) => { const u = hist.ult.get(c.cod); return !u || u < ciclo.inicio; }).length;
    const por = quantidadePelaCarteira(faltam, ops.filter(operadorElegivel).length, ciclo.diasRestantes);
    for (const o of ops) o.cap = Math.max(1, Math.min(o.cap, por));
  }
  const comTarefa = new Set(pend.map((p) => codPadrao(p.CodCliente)));
  const abertasOp = new Map<string, number>();
  for (const p of pend) { const k = txt(p.Operador).trim().toUpperCase(); abertasOp.set(k, (abertasOp.get(k) ?? 0) + 1); }
  const aberto = ops.map((o) => abertasOp.get(o.nome.toUpperCase()) ?? 0);
  const novasOp = ops.map(() => 0);

  const hoje = new Date();
  let fila = filtrarCandidatos(lista, rg, comTarefa, hist.ag, hist.ult, hoje);
  const motivoDe = new Map<string, MotivoLista>();   // por que entrou na lista (automático): urgente ou rodízio
  // regra pela quantidade de operadores: lista do dia = urgentes + rodízio pela carteira (ninguém fica esquecido)
  if (padrao) {
    const pf = await perfis().catch(() => new Map<string, { score: number }>());
    const pct = parseFloat(String(cfg['Equipe: parte da lista para os urgentes (%)'] ?? '60').replace(',', '.'));
    const ord = ordenarParaCobertura(fila, (cod) => pf.get(cod)?.score ?? 50, (cod) => hist.ult.get(cod), hoje, Number.isFinite(pct) ? pct : 60);
    for (const c of ord) motivoDe.set(c.cod, c.motivoLista);
    fila = ord;
  }
  const prazo = addDias(hoje, rg.prazo);
  const obs = padrao ? `Distribuição pela quantidade de operadores · ${ROTULO_PADRAO[padrao.padrao]} (${padrao.operadores} operador(es))` : `Distribuição automática (${rg.rodizio ? 'rodízio' : 'menor carga'})`;
  const rr = { pos: -1 };
  let novas = 0, semVaga = 0;
  // para explicar quem ficou sem operador: classificação do cliente e se faltou vaga ou ninguém atende a faixa
  const classes = await consultar<{ Nome: string; DiasDe: number; DiasAte: number | null }>('SELECT Nome, DiasDe, DiasAte FROM dbo.Cob_ClassAtraso ORDER BY DiasDe').catch(() => []);
  const rotuloFaixa = (dias: number) => {
    const c = classes.find((x) => dias >= x.DiasDe && (x.DiasAte === null || dias <= x.DiasAte));
    return c ? `${txt(c.Nome).trim()} (${c.DiasAte === null ? `${c.DiasDe}+ dias` : `${c.DiasDe} a ${c.DiasAte} dias`})` : `${faixaPorDias(dias)} dias`;
  };
  const semVagaMapa = new Map<string, { qtd: number; motivo: 'CHEIO' | 'NINGUEM' }>();
  const inserir: { cod: string; nome: string; qtd: number; valor: number; dias: number; op: string }[] = [];
  for (const c of fila) {
    if (rg.maxNovas > 0 && novas >= rg.maxNovas) break;
    const j = escolherOperador(ops, aberto, faixaPorDias(c.dias), rg.rodizio, rr, c.dias);
    if (j < 0) {
      semVaga++;
      const k = rotuloFaixa(c.dias);
      const alguem = ops.some((o) => operadorElegivel(o) && podeAtender(o, faixaPorDias(c.dias), c.dias));
      const x = semVagaMapa.get(k) ?? { qtd: 0, motivo: alguem ? 'CHEIO' as const : 'NINGUEM' as const };
      x.qtd++; semVagaMapa.set(k, x);
      continue;
    }
    inserir.push({ cod: c.cod, nome: c.nome, qtd: c.qtd, valor: c.valor, dias: c.dias, op: ops[j].nome });
    aberto[j]++; novasOp[j]++; novas++;
  }

  await transacao(async (tx) => {
    // trava para dois supervisores não distribuírem ao mesmo tempo
    await tx.executar("EXEC sp_getapplock @Resource = 'Cob_Distribuicao', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 30000");
    for (const t of inserir) {
      await tx.executar(`
        IF NOT EXISTS (SELECT 1 FROM dbo.Cob_Tarefas WHERE CodCliente=@cod AND Status='PENDENTE')
        INSERT INTO dbo.Cob_Tarefas (CriadaEm, CodCliente, Cliente, QtdTitulos, ValorVencido, MaiorAtraso, Faixa, Operador, Origem, Status, Prazo, AtribuidoPor, Observacao)
        VALUES (GETDATE(), @cod, @nome, @qtd, @valor, @dias, @faixa, @op, @origem, 'PENDENTE', @prazo, 'Sistema', @obs)`,
      // a observação diz por que entrou (a tela do operador mostra "urgente" ou "rodízio")
      { cod: t.cod, nome: t.nome, qtd: t.qtd, valor: t.valor, dias: t.dias, faixa: faixaPorDias(t.dias), op: t.op, origem, prazo,
        obs: motivoDe.has(t.cod) ? `${obs} · ${motivoDe.get(t.cod) === 'URGENTE' ? 'URGENTE' : 'RODÍZIO'}` : obs });
    }
  });

  return {
    elegiveis: fila.length, criadas: novas, semVaga, semContato: ultimoSemContato,
    porOperador: ops.map((o, i) => ({ nome: o.nome, novas: novasOp[i], abertas: aberto[i], capacidade: o.cap, nivel: o.nivel, atende: o.atende }))
      .filter((_, i) => operadorElegivel(ops[i])),
    semVagaPorFaixa: [...semVagaMapa.entries()].map(([faixa, x]) => ({ faixa, ...x })).sort((a, b) => b.qtd - a.qtd),
  };
}

export async function distribuirAgora(): Promise<ResumoDistribuicao> {
  exigirSupervisor();
  return executarDistribuicao('AUTO');
}

export async function redistribuirPendentes(): Promise<ResumoDistribuicao> {
  const s = exigirSupervisor();
  const ids = await consultar<{ Id: number }>("SELECT Id FROM dbo.Cob_Tarefas WHERE Status='PENDENTE' AND Origem='AUTO'");
  for (const r of ids) await encerrar(r.Id, 'DEVOLVIDA', `Redistribuição solicitada por ${s.nome}`);
  return executarDistribuicao('AUTO');
}

/** Cria tarefas manuais para uma lista de códigos. Devolve o relatório. */
export async function criarTarefasManuais(
  codigos: string[], operador: string, prazoDias: number, obs: string, substituir: boolean,
): Promise<string> {
  const s = exigirSupervisor();
  if (!operador) throw new Error('Escolha o operador.');
  if (!Number.isFinite(prazoDias) || prazoDias < 0) throw new Error('Prazo inválido. Digite um número de dias.');
  const prazo = addDias(new Date(), Math.round(prazoDias));
  let rel = '';
  for (const c of codigos) {
    const cod = codPadrao(c);
    if (!cod) continue;
    const pend = await consultar<{ Id: number; Operador: string }>(
      "SELECT Id, Operador FROM dbo.Cob_Tarefas WHERE CodCliente=@cod AND Status='PENDENTE'", { cod });
    if (pend.length) {
      if (!substituir) { rel += `${cod}: mantida com ${pend[0].Operador}\n`; continue; }
      for (const p of pend) await encerrar(p.Id, 'CANCELADA', `Substituída por tarefa manual de ${s.nome}`);
    }
    const r = await consultar<{ Nome: string; Qtd: number; Valor: number; MaxDias: number }>(`
      SELECT MAX(V.[Nome_Fanta]) AS Nome, COUNT(*) AS Qtd, SUM(CAST(V.[ValPre] AS DECIMAL(18,2))) AS Valor,
             MAX(DATEDIFF(day, CAST(V.[DataVen] AS DATE), CAST(GETDATE() AS DATE))) AS MaxDias
      FROM ${await sqlReceber()} AS V
      WHERE V.[Codigo] = @cod OR V.[Codigo] = @codSem`, { cod, codSem: String(parseInt(cod, 10) || cod) });
    const d = r[0];
    if (!d || !num(d.Qtd)) { rel += `${cod}: sem títulos em aberto (ignorado)\n`; continue; }
    const dias = num(d.MaxDias);
    await executar(`
      INSERT INTO dbo.Cob_Tarefas (CriadaEm, CodCliente, Cliente, QtdTitulos, ValorVencido, MaiorAtraso, Faixa, Operador, Origem, Status, Prazo, AtribuidoPor, Observacao)
      VALUES (GETDATE(), @cod, @nome, @qtd, @valor, @dias, @faixa, @op, 'MANUAL', 'PENDENTE', @prazo, @por, @obs)`,
    { cod, nome: txt(d.Nome).trim(), qtd: num(d.Qtd), valor: num(d.Valor), dias, faixa: faixaPorDias(dias), op: operador, prazo, por: s.nome, obs: juntarObs('Atribuição manual', obs) });
    rel += `${cod} - ${txt(d.Nome).trim()}: atribuída a ${operador}\n`;
  }
  return rel || 'Nenhuma tarefa criada.';
}

/** Concluir, cancelar ou reatribuir tarefas pendentes. */
export async function aplicarAcaoTarefas(
  ids: number[], acao: 'CONCLUIR' | 'CANCELAR' | 'REATRIBUIR', operador: string, obs: string,
): Promise<{ alteradas: number; total: number }> {
  const s = exigirSupervisor();
  if (acao === 'REATRIBUIR' && !operador) throw new Error('Escolha o novo operador.');
  let ok = 0;
  const agora = fmtDataHora(new Date());
  for (const id of ids) {
    const r = await consultar<{ Operador: string; Status: string }>('SELECT Operador, Status FROM dbo.Cob_Tarefas WHERE Id=@id', { id });
    if (!r[0] || txt(r[0].Status).toUpperCase() !== 'PENDENTE') continue;
    if (acao === 'REATRIBUIR') {
      const anterior = txt(r[0].Operador).trim();
      if (anterior.toUpperCase() === operador.trim().toUpperCase()) continue;
      let nota = `Reatribuída de ${anterior} por ${s.nome} em ${agora}`;
      if (obs) nota += ` - ${obs}`;
      await executar(`
        UPDATE dbo.Cob_Tarefas SET Operador=@op, Origem='MANUAL', AtribuidoPor=@por,
          Observacao = CASE WHEN ISNULL(Observacao,'')='' THEN @n ELSE Observacao + ' | ' + @n END
        WHERE Id=@id AND Status='PENDENTE'`, { op: operador, por: s.nome, n: nota, id });
    } else {
      let nota = acao === 'CONCLUIR' ? `Concluída manualmente por ${s.nome}` : `Cancelada por ${s.nome}`;
      if (obs) nota += ` - ${obs}`;
      await encerrar(id, acao === 'CONCLUIR' ? 'CONCLUIDA' : 'CANCELADA', nota);
    }
    ok++;
  }
  return { alteradas: ok, total: ids.length };
}

export async function mapaTarefasPendentes(): Promise<Map<string, string>> {
  const r = await consultar<{ CodCliente: string; Operador: string }>("SELECT CodCliente, Operador FROM dbo.Cob_Tarefas WHERE Status='PENDENTE'");
  return new Map(r.map((x) => [codPadrao(x.CodCliente), txt(x.Operador)]));
}

// ---------- distribuição automática por horário ----------
let timer: NodeJS.Timeout | null = null;

/** Agenda a próxima execução no modo HORARIO (só roda com supervisor logado). */
export async function agendarDistribuicaoAutomatica(aoTerminar?: (msg: string) => void): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const s = sessaoAtual();
  if (!s || !s.ehSupervisor) return;
  // na regra pela quantidade de operadores a distribuição diária é sempre ligada (campo "Equipe: horário da distribuição")
  cachePadrao = null;
  const cfg = await configDistribuicao();
  if (String(cfg['Distribuição automática'] ?? '').toUpperCase() !== 'HORARIO') return;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(cfg['Horário da distribuição automática'] ?? '08:00').trim());
  if (!m) return;
  const agora = new Date();
  const alvo = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate(), +m[1], +m[2], 0);
  // marca "já rodou" = dia + horário: se o supervisor muda o horário no mesmo dia, roda de novo no horário novo
  const horario = `${m[1].padStart(2, '0')}:${m[2]}`;
  const marca = (d: Date) => `${isoData(d) ?? ''} ${horario}`;
  if (alvo <= agora) {
    // AUTOMÁTICO: o horário de hoje já passou e ainda não distribuiu hoje (sistema aberto depois do horário,
    // ou o horário foi mudado para antes de agora): distribui já, em vez de esperar o dia seguinte
    const ja = await consultar<{ Valor: string }>("SELECT Valor FROM dbo.Cob_Config WHERE Grupo='SISTEMA' AND Chave='Ultima distribuicao automatica'").catch(() => []);
    if (await padraoAtual() && !String(ja[0]?.Valor ?? '').startsWith(isoData(agora) ?? '-')) alvo.setTime(agora.getTime() + 5000);
    else alvo.setDate(alvo.getDate() + 1);
  }
  timer = setTimeout(async () => {
    try {
      // modo programa: só o computador das automações distribui
      if (!(await souResponsavel())) { void agendarDistribuicaoAutomatica(aoTerminar); return; }
      // roda uma vez por dia na equipe inteira
      const hoje = marca(new Date());
      const ja = await consultar<{ Valor: string }>("SELECT Valor FROM dbo.Cob_Config WHERE Grupo='SISTEMA' AND Chave='Ultima distribuicao automatica'");
      if (ja[0]?.Valor !== hoje) {
        await executar(`
          UPDATE dbo.Cob_Config SET Valor=@v, AlteradoEm=GETDATE() WHERE Grupo='SISTEMA' AND Chave='Ultima distribuicao automatica';
          IF @@ROWCOUNT = 0 INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, AlteradoEm) VALUES ('SISTEMA','Ultima distribuicao automatica',@v,GETDATE())`, { v: hoje });
        const r = await executarDistribuicao('AUTO');
        await gravarValorSistema(CHAVE_RESUMO_DIST, `${fmtDataHora(new Date()).slice(0, 16)} · ${r.criadas} tarefa(s) criada(s) · ${r.elegiveis} cliente(s) que podiam entrar`).catch(() => undefined);
        aoTerminar?.(`Distribuição automática: ${r.criadas} tarefa(s) criada(s).`);
      }
    } catch (e) {
      await gravarValorSistema(CHAVE_RESUMO_DIST, `${fmtDataHora(new Date()).slice(0, 16)} · falhou: ${(e as Error).message}`).catch(() => undefined);
      aoTerminar?.(`Distribuição automática falhou: ${(e as Error).message}`);
    }
    void agendarDistribuicaoAutomatica(aoTerminar);
  }, alvo.getTime() - agora.getTime());
}

export function pararAgendamento(): void {
  if (timer) { clearTimeout(timer); timer = null; }
}


// ---------------------------------------------------------------- painel de tarefas do supervisor
/** O último motivo gravado na observação diz como a tarefa terminou. */
export function formaEncerramento(status: string, observacao: string): FormaEncerramento {
  const st = String(status ?? '').toUpperCase();
  if (st === 'EXPIRADA') return 'EXPIRADA';
  if (st === 'DEVOLVIDA') return 'DEVOLVIDA';
  if (st === 'CANCELADA') return 'CANCELADA';
  const partes = String(observacao ?? '').split(' | ');
  const ult = (partes[partes.length - 1] ?? '').toLowerCase();
  if (ult.includes('quitado') || ult.includes('sem títulos em aberto')) return 'QUITACAO';
  if (ult.includes('cobrança registrada')) return 'REGISTRO';
  return 'MANUAL';
}

/** Tarefas encerradas no dia (por operador e como terminaram) e as pendentes de agora. */
export async function painelTarefas(dataIso: string): Promise<PainelTarefas> {
  exigirSupervisor();
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(dataIso ?? '')) ? new Date(`${dataIso}T00:00:00`) : dataSemHora(new Date());
  const fim = addDias(dia, 1);
  const [enc, pend] = await Promise.all([
    consultar<{ Id: number; Operador: string; CodCliente: string; Cliente: string; ValorVencido: number; MaiorAtraso: number; CriadaEm: Date; EncerradaEm: Date; Status: string; Observacao: string }>(`
      SELECT Id, Operador, CodCliente, Cliente, ValorVencido, MaiorAtraso, CriadaEm, EncerradaEm, Status, Observacao
      FROM dbo.Cob_Tarefas WHERE Status <> 'PENDENTE' AND EncerradaEm >= @ini AND EncerradaEm < @fim
      ORDER BY EncerradaEm DESC`, { ini: dia, fim }),
    consultar<{ Operador: string; N: number; V: number }>(`
      SELECT LTRIM(RTRIM(Operador)) AS Operador, COUNT(*) AS N, ISNULL(SUM(ValorVencido), 0) AS V
      FROM dbo.Cob_Tarefas WHERE Status = 'PENDENTE' GROUP BY LTRIM(RTRIM(Operador))`),
  ]);
  const ops = new Map<string, OperadorPainelTarefa>();
  const op = (nome: string) => {
    const k = nome.trim().toUpperCase();
    let o = ops.get(k);
    if (!o) { o = { operador: nome.trim(), pendentes: 0, valorPendente: 0, registro: 0, quitacao: 0, manual: 0, expiradas: 0, devolvidas: 0, canceladas: 0, valorConcluido: 0 }; ops.set(k, o); }
    return o;
  };
  for (const p of pend) { const o = op(txt(p.Operador)); o.pendentes = Number(p.N) || 0; o.valorPendente = Number(p.V) || 0; }
  const linhas: LinhaPainelTarefa[] = enc.map((t) => {
    const forma = formaEncerramento(t.Status, txt(t.Observacao));
    const o = op(txt(t.Operador));
    const valor = Number(t.ValorVencido) || 0;
    if (forma === 'REGISTRO') o.registro++;
    else if (forma === 'QUITACAO') o.quitacao++;
    else if (forma === 'MANUAL') o.manual++;
    else if (forma === 'EXPIRADA') o.expiradas++;
    else if (forma === 'DEVOLVIDA') o.devolvidas++;
    else o.canceladas++;
    if (forma === 'REGISTRO' || forma === 'QUITACAO' || forma === 'MANUAL') o.valorConcluido += valor;
    const partes = txt(t.Observacao).split(' | ');
    return {
      id: t.Id, operador: txt(t.Operador).trim(), codigo: codPadrao(t.CodCliente), cliente: txt(t.Cliente), valor, maiorAtraso: Number(t.MaiorAtraso) || 0,
      criadaEm: fmtDataHora(new Date(t.CriadaEm)), encerradaEm: fmtDataHora(new Date(t.EncerradaEm)), forma, motivo: partes[partes.length - 1] ?? '',
    };
  });
  const operadores = [...ops.values()].sort((a, b) => (b.registro + b.quitacao + b.manual) - (a.registro + a.quitacao + a.manual) || a.operador.localeCompare(b.operador));
  const d = `${String(dia.getDate()).padStart(2, '0')}/${String(dia.getMonth() + 1).padStart(2, '0')}/${dia.getFullYear()}`;
  return { data: d, operadores, linhas };
}
