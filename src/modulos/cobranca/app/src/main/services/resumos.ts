// ============================================================
// RESUMOS, NÃO ATENDIDOS, SUPERVISÃO E PRESENÇA
// ============================================================
import { PREFIXO_ALTERACAO } from '../core/agenda';
import { pausasDeHoje } from './pausas';
import * as os from 'os';
import { consultar, executar } from '../db';
import type { ResumoDistribuicao, RitmoDia, RitmoOperador,
  LinhaAgendamento, LinhaOperadorSup, NaoAtendido, PainelSupervisao, ResumoLigacoes,
} from '../../shared/types';
import {
  addDias, analisarNaoAtendidos, CODIGOS_ATENDIDO, CODIGOS_NAO_ATENDIDO_PADRAO, codPadrao, dataSemHora, fmtData, fmtDataHora, lerData,
  ligacaoNaoAtendidaPorTexto, moeda, valorParaNumero,
} from '../core/regras';
import { lerConfiguracao, metaLigacoes, temposSupervisao } from './configuracoes';
import { codigosPorTipo } from './cadastros';
import { sqlDocsAbertos } from '../erp';
import { kpisCarteiraPorBase } from './painel';
import { tamanhoDaListaDoDia, concluirTarefasAutomatico, concluirTarefasDeTempoEmTempo, criarTarefasManuais, devolverTarefasDeExcluidos, mapaTarefasPendentes } from './tarefas';
import { exigirSessao, exigirSupervisor, maquinaAtual, operadoresDistribuicao, sessaoAtual } from './usuarios';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function periodo(de: string, ate: string): { ini: Date; fimExcl: Date } {
  const hoje = dataSemHora(new Date());
  const ini = lerData(de) ?? hoje;
  const fim = lerData(ate) ?? hoje;
  return { ini, fimExcl: addDias(fim, 1) };
}

/** Resumo das ligações (frmResumo, tipo LIGACOES). Só registros feitos pelo botão Registrar. */
export async function resumoLigacoes(de: string, ate: string): Promise<ResumoLigacoes> {
  exigirSessao();
  const { ini, fimExcl } = periodo(de, ate);
  const r = await consultar<{ Usuario: string; ResultadoContato: string; Proxima: string }>(`
    SELECT Usuario, ResultadoContato, Proxima FROM dbo.Cob_Historico
    WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim`, { ini, fim: fimExcl });
  const porOp = new Map<string, { ligacoes: number; atendidas: number; naoAtendidas: number; agendou: number }>();
  const porRes = new Map<string, number>();
  for (const l of r) {
    const usr = txt(l.Usuario).trim() || '(sem usuário)';
    const res = txt(l.ResultadoContato).trim() || '(sem resultado)';
    const a = porOp.get(usr) ?? { ligacoes: 0, atendidas: 0, naoAtendidas: 0, agendou: 0 };
    a.ligacoes++;
    if (ligacaoNaoAtendidaPorTexto(res)) a.naoAtendidas++; else a.atendidas++;
    if (txt(l.Proxima).trim().toUpperCase() === 'SIM') a.agendou++;
    porOp.set(usr, a);
    porRes.set(res, (porRes.get(res) ?? 0) + 1);
  }
  const ops = [...porOp.entries()].map(([operador, a]) => ({ operador, ...a, taxa: a.ligacoes ? (a.atendidas / a.ligacoes) * 100 : 0 }))
    .sort((a, b) => b.ligacoes - a.ligacoes);
  const tot = ops.reduce((s, o) => ({
    ligacoes: s.ligacoes + o.ligacoes, atendidas: s.atendidas + o.atendidas, naoAtendidas: s.naoAtendidas + o.naoAtendidas, agendou: s.agendou + o.agendou,
  }), { ligacoes: 0, atendidas: 0, naoAtendidas: 0, agendou: 0 });
  return {
    porOperador: ops,
    total: { ...tot, taxa: tot.ligacoes ? (tot.atendidas / tot.ligacoes) * 100 : 0 },
    porResultado: [...porRes.entries()].map(([resultado, qtd]) => ({ resultado, qtd })).sort((a, b) => a.resultado.localeCompare(b.resultado)),
  };
}

/** Ligações de um operador no período (clique no operador do Resumo das Ligações). */
export async function ligacoesDoOperador(de: string, ate: string, operador: string): Promise<{
  dataHora: string; operador: string; codigo: string; cliente: string; documento: string; valor: string; resultado: string; atendida: boolean; observacao: string; proxima: string; origem: string;
  tarefa: number | null; tarefaDe: string; naTarefa: boolean;
}[]> {
  exigirSessao();
  const { ini, fimExcl } = periodo(de, ate);
  const semUsuario = operador === '(sem usuário)';
  const todos = !String(operador ?? '').trim();   // vazio = toda a equipe
  const r = await consultar<{ DataHora: Date; Usuario: string; CodCliente: string; Cliente: string; Documento: string; Valor: string; ResultadoContato: string; Observacao: string; DataPrevista: Date | null; HoraPrevista: string; Origem: string | null; TarefaId: number | null; TarefaOp: string | null }>(`
    SELECT H.DataHora, H.Usuario, H.CodCliente, H.Cliente, H.Documento, H.Valor, H.ResultadoContato, H.Observacao, H.DataPrevista, H.HoraPrevista, H.Origem,
           T.Id AS TarefaId, T.Operador AS TarefaOp
    FROM dbo.Cob_Historico H
    -- tarefa do cliente aberta na hora da ligação (a que foi concluída por este registro também conta)
    OUTER APPLY (
      SELECT TOP 1 T.Id, T.Operador FROM dbo.Cob_Tarefas T
      WHERE LTRIM(RTRIM(T.CodCliente)) = LTRIM(RTRIM(H.CodCliente)) AND T.CriadaEm <= H.DataHora
        AND (T.EncerradaEm IS NULL OR T.EncerradaEm >= DATEADD(MINUTE, -2, H.DataHora))
      ORDER BY T.Id DESC
    ) T
    WHERE H.Tipo = 'REGISTRO' AND H.DataHora >= @ini AND H.DataHora < @fim
      ${todos ? '' : semUsuario ? "AND ISNULL(LTRIM(RTRIM(H.Usuario)), '') = ''" : 'AND UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@op)'}
    ORDER BY H.DataHora DESC, H.Id DESC`, { ini, fim: fimExcl, op: String(operador ?? '').trim() });
  // vários títulos registrados juntos (mesmo operador, cliente, resultado e observação, em até 2 minutos) = uma ligação só
  type Lig = { dataHora: string; operador: string; codigo: string; cliente: string; documento: string; valor: string; resultado: string; atendida: boolean; observacao: string; proxima: string; origem: string; tarefa: number | null; tarefaDe: string; naTarefa: boolean };
  const saida: (Lig & { quando: number; chave: string; soma: number })[] = [];
  for (const l of r) {
    const res = txt(l.ResultadoContato).trim();
    const quando = new Date(l.DataHora).getTime();
    const chave = `${txt(l.Usuario).trim().toUpperCase()}|${txt(l.CodCliente).trim()}|${res}|${txt(l.Observacao).trim()}`;
    const ant = saida[saida.length - 1];
    const v = valorParaNumero(txt(l.Valor));
    if (ant && ant.chave === chave && Math.abs(ant.quando - quando) <= 120000) {
      ant.documento += `, ${txt(l.Documento)}`;
      ant.soma += v;
      ant.valor = moeda(ant.soma);
      continue;
    }
    saida.push({
      quando, chave, soma: v,
      dataHora: fmtDataHora(new Date(l.DataHora)).slice(0, 16), operador: txt(l.Usuario).trim(), codigo: txt(l.CodCliente), cliente: txt(l.Cliente), documento: txt(l.Documento),
      valor: txt(l.Valor), resultado: res, atendida: !ligacaoNaoAtendidaPorTexto(res), observacao: txt(l.Observacao),
      proxima: l.DataPrevista ? `${fmtData(new Date(l.DataPrevista))} ${txt(l.HoraPrevista)}`.trim() : '', origem: txt(l.Origem),
      // dentro da tarefa = o cliente estava numa tarefa DESTE operador na hora da ligação
      tarefa: l.TarefaId ?? null, tarefaDe: txt(l.TarefaOp).trim(),
      naTarefa: !!l.TarefaId && txt(l.TarefaOp).trim().toUpperCase() === txt(l.Usuario).trim().toUpperCase(),
    });
  }
  return saida.map(({ quando: _q, chave: _c, soma: _s, ...l }) => l);
}

/** Observação gravada pelo botão Editar do Resumo dos Agendamentos. */
export { PREFIXO_ALTERACAO };
const ehAlteracao = (tipo: string | null, obs: string | null) => txt(tipo).toUpperCase() === 'AGENDA' && txt(obs).toUpperCase().startsWith(PREFIXO_ALTERACAO);

export interface CadeiaAgendamento {
  dono: string;              // quem marcou o agendamento original
  reagendamento: boolean;    // o original já era um reagendamento
  alteracoes: { quando: string; por: string; texto: string }[];
}

/**
 * Para cada registro, volta pelas edições do mesmo título até o agendamento original:
 * quem marcou, se era reagendamento e a lista de alterações (mais antiga primeiro).
 */
export async function cadeiasDeEdicao(itens: { id: number; documento: string }[]): Promise<Map<number, CadeiaAgendamento>> {
  const saida = new Map<number, CadeiaAgendamento>();
  const docs = [...new Set(itens.map((i) => i.documento.trim().toUpperCase()).filter(Boolean))];
  const porDoc = new Map<string, { Id: number; DataHora: Date; Usuario: string; Observacao: string | null; Tipo: string; DataPrevista: Date | null }[]>();
  for (let i = 0; i < docs.length; i += 300) {
    const lote = docs.slice(i, i + 300);
    const params: Record<string, string> = {};
    lote.forEach((d, k) => { params[`d${k}`] = d; });
    const r = await consultar<{ Id: number; Documento: string; DataHora: Date; Usuario: string; Observacao: string | null; Tipo: string; DataPrevista: Date | null }>(`
      SELECT Id, Documento, DataHora, Usuario, Observacao, Tipo, DataPrevista FROM dbo.Cob_Historico
      WHERE Tipo IN ('REGISTRO', 'AGENDA') AND UPPER(LTRIM(RTRIM(Documento))) IN (${lote.map((_, k) => `@d${k}`).join(',')})
      ORDER BY Id`, params);
    for (const x of r) { const d = txt(x.Documento).toUpperCase(); porDoc.set(d, [...(porDoc.get(d) ?? []), x]); }
  }
  for (const it of itens) {
    const regs = porDoc.get(it.documento.trim().toUpperCase()) ?? [];
    let k = regs.findIndex((x) => Number(x.Id) === Number(it.id));
    if (k < 0) continue;
    const alteracoes: CadeiaAgendamento['alteracoes'] = [];
    while (k > 0 && ehAlteracao(regs[k].Tipo, regs[k].Observacao)) {
      const o = txt(regs[k].Observacao);
      const texto = o.slice(PREFIXO_ALTERACAO.length).replace(/^[^:]*:\s*/, '');
      alteracoes.unshift({ quando: fmtDataHora(new Date(regs[k].DataHora)).slice(0, 16), por: txt(regs[k].Usuario).trim(), texto });
      k--;
    }
    const orig = regs[k];
    saida.set(it.id, {
      dono: txt(orig.Usuario).trim(),
      reagendamento: txt(orig.Tipo).toUpperCase() === 'AGENDA' || (k > 0 && !!regs[k - 1].DataPrevista),
      alteracoes,
    });
  }
  return saida;
}

/** Resumo dos agendamentos (Próxima = SIM, pela data prevista). */
export async function resumoAgendamentos(de: string, ate: string): Promise<{ linhas: LinhaAgendamento[]; total: number }> {
  const sessao = exigirSessao();
  const { ini, fimExcl } = periodo(de, ate);
  // Todo registro com data prevista é um agendamento (o campo "Próxima cobrança?" pode ter ficado em branco).
  // A situação sai do que aconteceu depois com o mesmo documento.
  const r = await consultar<{
    Id: number; DataPrevista: Date; HoraPrevista: string; CodCliente: string; Cliente: string; Documento: string; Valor: string;
    ResultadoContato: string; Situacao: string | null; Usuario: string; NTipo: string | null; NUsuario: string | null; Aberto: number;
    Tipo: string; Reagendou: number; Obs: string | null; NObs: string | null;
  }>(`
    SELECT A.Id, A.DataPrevista, A.HoraPrevista, A.CodCliente, A.Cliente, A.Documento, A.Valor, A.ResultadoContato, A.Situacao, A.Usuario,
           N.Tipo AS NTipo, N.Usuario AS NUsuario, N.Observacao AS NObs, A.Observacao AS Obs, A.Tipo,
           CASE WHEN P.DataPrevista IS NOT NULL THEN 1 ELSE 0 END AS Reagendou,
           CASE WHEN EXISTS (SELECT 1 FROM ${await sqlDocsAbertos()} AS C
                             WHERE C.[Doc] = UPPER(LTRIM(RTRIM(A.Documento)))) THEN 1 ELSE 0 END AS Aberto
    FROM dbo.Cob_Historico A
    OUTER APPLY (
      SELECT TOP 1 X.Tipo, X.Usuario, X.Observacao FROM dbo.Cob_Historico X
      WHERE X.Tipo IN ('REGISTRO', 'AGENDA') AND X.Id > A.Id
        AND UPPER(LTRIM(RTRIM(X.Documento))) = UPPER(LTRIM(RTRIM(A.Documento)))
      ORDER BY X.Id
    ) N
    OUTER APPLY (
      -- registro anterior do mesmo título: se ele já tinha data, este é um reagendamento
      SELECT TOP 1 Y.DataPrevista FROM dbo.Cob_Historico Y
      WHERE Y.Tipo IN ('REGISTRO', 'AGENDA') AND Y.Id < A.Id
        AND UPPER(LTRIM(RTRIM(Y.Documento))) = UPPER(LTRIM(RTRIM(A.Documento)))
      ORDER BY Y.Id DESC
    ) P
    WHERE A.Tipo IN ('REGISTRO', 'AGENDA') AND A.DataPrevista IS NOT NULL
      AND UPPER(ISNULL(A.Proxima, '')) NOT IN ('NÃO', 'NAO')
      AND A.DataPrevista >= @ini AND A.DataPrevista < @fim
    ORDER BY A.DataPrevista, A.HoraPrevista, A.Id`, { ini, fim: fimExcl });
  const hoje = dataSemHora(new Date()).getTime();
  // o agendamento editado pelo botão Editar não vira outra linha: fica só a versão atual, com as alterações dentro
  const visiveis = r.filter((l) => !ehAlteracao(l.NTipo, l.NObs));
  const cadeias = await cadeiasDeEdicao(visiveis.filter((l) => ehAlteracao(l.Tipo, l.Obs)).map((l) => ({ id: Number(l.Id), documento: txt(l.Documento) })));
  let total = 0;
  const linhas = visiveis.map((l) => {
    const v = txt(l.Valor);
    const n = parseFloat(v.replace(/R\$/g, '').replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
    if (Number.isFinite(n)) total += n;
    const dia = dataSemHora(new Date(l.DataPrevista)).getTime();
    const cad = cadeias.get(Number(l.Id));
    const dono = cad?.dono || txt(l.Usuario);
    const reag = cad ? cad.reagendamento : l.Tipo === 'AGENDA' || !!l.Reagendou;
    // editar: só agendamento ainda em aberto (ninguém registrou nem remarcou depois) e título em aberto.
    // supervisão: qualquer um de hoje em diante; operador: só os que ele marcou e com data futura
    // (o agendamento do dia é para ligar hoje: só a supervisão remarca)
    const podeEditar = !l.NTipo && !!l.Aberto && dia >= hoje
      && (sessao.ehSupervisor || (dia > hoje && dono.toUpperCase() === sessao.nome.toUpperCase()));
    return {
      id: Number(l.Id), podeEditar,
      data: fmtData(new Date(l.DataPrevista)), hora: txt(l.HoraPrevista), codigo: txt(l.CodCliente), cliente: txt(l.Cliente).slice(0, 40),
      documento: txt(l.Documento), valor: v, resultado: txt(l.ResultadoContato), usuario: dono, situacaoReg: txt(l.Situacao),
      alteracoes: cad?.alteracoes ?? [],
      situacao: situacaoAgendamento(l.NTipo, !!l.Aberto, dia, hoje, txt(l.NUsuario), reag),
    };
  });
  return { linhas, total };
}

/**
 * Situação de um agendamento. "reagendamento" = o título já tinha uma data
 * marcada antes deste registro (ligou e marcou de novo) ou a supervisão mudou a data.
 */
function situacaoAgendamento(proximo: string | null, aberto: boolean, dia: number, hoje: number, quem: string, reagendamento: boolean): string {
  if (proximo === 'REGISTRO') return quem ? `Executado (${quem.split(' ')[0]})` : 'Executado';
  if (proximo === 'AGENDA') return quem ? `Remarcado (${quem.split(' ')[0]})` : 'Remarcado';
  if (!aberto) return 'Pago';
  if (dia < hoje) return 'Não executado';
  if (dia === hoje) return reagendamento ? 'Pendente hoje (reagendado)' : 'Pendente hoje';
  return reagendamento ? 'Reagendado' : 'Agendado';
}

/** Clientes com tentativas sem atendimento depois do último atendimento. */
export async function naoAtendidos(minimo: number, diasPeriodo: number): Promise<NaoAtendido[]> {
  exigirSupervisor();
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  // códigos vêm do cadastro de resultados (tipo); a configuração antiga, se preenchida, ainda vale
  const codigos = (cfg['Codigos de nao atendimento'] ?? '').trim() || (await codigosPorTipo('NAO_ATENDIDO')) || CODIGOS_NAO_ATENDIDO_PADRAO;
  const atendidos = (await codigosPorTipo('ATENDIDO')) || CODIGOS_ATENDIDO;
  const r = await consultar<{ CodCliente: string; Cliente: string; DataHora: Date; ResultadoContato: string; Usuario: string }>(`
    SELECT CodCliente, Cliente, DataHora, ResultadoContato, Usuario FROM dbo.Cob_Historico
    WHERE Tipo = 'REGISTRO' AND ISNULL(ResultadoContato,'') <> '' ORDER BY Id`);
  const linhas = r.map((l) => ({
    cod: codPadrao(l.CodCliente), cliente: txt(l.Cliente), quando: new Date(l.DataHora), resultado: txt(l.ResultadoContato), usuario: txt(l.Usuario),
  }));
  const desde = diasPeriodo > 0 ? addDias(new Date(), -diasPeriodo) : null;
  const pend = await mapaTarefasPendentes();
  return analisarNaoAtendidos(linhas, Math.max(1, minimo), desde, codigos, atendidos).map((x) => ({
    codigo: x.codigo, cliente: x.cliente, tentativas: x.tentativas, ultimaTentativa: fmtDataHora(x.ultima),
    ultimoOperador: x.operador, tarefaCom: pend.get(x.codigo) ?? '',
  }));
}

export async function direcionarNaoAtendidos(itens: { codigo: string; tentativas: number }[], operador: string): Promise<string> {
  const s = exigirSupervisor();
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const prazo = Math.max(1, parseInt(cfg['Prazo da tarefa (dias)'] ?? '2', 10) || 1);
  let rel = '';
  for (const it of itens) {
    const obs = `RETENTAR CONTATO - ${it.tentativas} tentativas sem atendimento | Direcionado por ${s.nome} em ${fmtDataHora(new Date())}`;
    rel += await criarTarefasManuais([it.codigo], operador, prazo, obs, true);
  }
  return rel;
}

/** Painel da supervisão: KPIs da carteira, tarefas e tabela de operadores. */
export async function painelSupervisao(): Promise<PainelSupervisao> {
  exigirSupervisor();
  await concluirTarefasDeTempoEmTempo();
  await devolverTarefasDeExcluidos();   // usuário excluído não fica na tela da equipe com tarefas presas
  const meta = await metaLigacoes();
  const [carteira, tar, ops, ligs, online] = await Promise.all([
    kpisCarteiraPorBase(),
    consultar<{ Operador: string; Status: string; ValorVencido: number; Prazo: Date | null; EncerradaEm: Date | null }>(
      'SELECT Operador, Status, ValorVencido, Prazo, EncerradaEm FROM dbo.Cob_Tarefas'),
    operadoresDistribuicao(),
    consultar<{ Operador: string; Status: string; Qtd: number }>(`
      SELECT Operador, Status, COUNT(*) AS Qtd FROM dbo.Cob_LogLigacoes
      WHERE CAST(DataHora AS DATE) = CAST(GETDATE() AS DATE) GROUP BY Operador, Status`),
    equipeOnline(),
  ]);
  const hoje = dataSemHora(new Date()).getTime();
  const ehHoje = (d: Date | null) => !!d && dataSemHora(new Date(d)).getTime() === hoje;
  const cards = { pendentes: 0, valorPendente: 0, concluidasHoje: 0, vencemHoje: 0, devolvidasHoje: 0 };

  const linhas = new Map<string, LinhaOperadorSup>();
  const linha = (nome: string) => {
    const k = nome.trim().toUpperCase();
    let l = linhas.get(k);
    if (!l) {
      l = { operador: nome.trim(), capacidade: null, pendentes: 0, ocupacao: null, concluidasHoje: 0, valorPendente: 0, atendidas: 0, naoAtendidas: 0, totalLigacoes: 0, taxa: 0, metaLigacoes: meta(nome) };
      linhas.set(k, l);
    }
    return l;
  };
  // tamanho da lista do dia (o mesmo da distribuição): meta menos agendados, ou pela carteira
  const capHoje = await tamanhoDaListaDoDia(ops).catch(() => new Map<string, number>());
  for (const o of ops) if (o.perfil !== 'SUPERVISOR') linha(o.nome).capacidade = capHoje.get(o.nome.trim().toUpperCase()) ?? o.cap;

  for (const t of tar) {
    const st = txt(t.Status).toUpperCase();
    const op = txt(t.Operador).trim();
    if (st === 'PENDENTE') {
      cards.pendentes++; cards.valorPendente += Number(t.ValorVencido) || 0;
      if (ehHoje(t.Prazo)) cards.vencemHoje++;
      if (op) { const l = linha(op); l.pendentes++; l.valorPendente += Number(t.ValorVencido) || 0; }
    } else if (st === 'CONCLUIDA' && ehHoje(t.EncerradaEm)) {
      cards.concluidasHoje++;
      if (op) linha(op).concluidasHoje++;
    } else if ((st === 'EXPIRADA' || st === 'DEVOLVIDA') && ehHoje(t.EncerradaEm)) {
      cards.devolvidasHoje++;
    }
  }
  for (const g of ligs) {
    const op = txt(g.Operador).trim();
    if (!op) continue;
    const l = linha(op);
    if (txt(g.Status).toUpperCase() === 'ATENDIDA') l.atendidas += g.Qtd; else l.naoAtendidas += g.Qtd;
  }
  for (const l of linhas.values()) {
    l.totalLigacoes = l.atendidas + l.naoAtendidas;
    l.taxa = l.totalLigacoes ? (l.atendidas / l.totalLigacoes) * 100 : 0;
    l.ocupacao = l.capacidade ? l.pendentes / l.capacidade : null;
  }
  return {
    kpis: carteira.geral, kpisPorBase: carteira.porBase, tarefas: cards,
    operadores: [...linhas.values()].sort((a, b) => a.operador.localeCompare(b.operador)),
    online, carregadoEm: new Date().toISOString(),
  };
}

// ---------- presença (quem está com o sistema aberto) ----------
export async function marcarPresenca(): Promise<void> {
  const s = sessaoAtual();
  if (!s) return;
  await executar(`
    UPDATE dbo.Cob_Presenca SET Perfil=@p, Maquina=@m, AtualizadoEm=GETDATE() WHERE Usuario=@u;
    IF @@ROWCOUNT = 0 INSERT INTO dbo.Cob_Presenca (Usuario, Perfil, Maquina, AtualizadoEm) VALUES (@u, @p, @m, GETDATE())`,
  { u: s.nome, p: s.perfil, m: maquinaAtual() });
}

export async function equipeOnline(): Promise<{ usuario: string; minutos: number; perfil: string }[]> {
  const r = await consultar<{ Usuario: string; Perfil: string; Min: number }>(`
    SELECT Usuario, Perfil, DATEDIFF(MINUTE, AtualizadoEm, GETDATE()) AS Min FROM dbo.Cob_Presenca
    WHERE AtualizadoEm > DATEADD(MINUTE, -10, GETDATE()) ORDER BY Usuario`);
  return r.map((x) => ({ usuario: txt(x.Usuario), minutos: x.Min, perfil: txt(x.Perfil) }));
}

export function textoResumoDistribuicao(r: ResumoDistribuicao): string {
  const ops = r.porOperador.map((o) => {
    const quem = o.nivel ? `${o.nome} · ${o.nivel}` : `${o.nome} · sem perfil`;
    const cheio = o.abertas >= o.capacidade ? ' · capacidade cheia' : '';
    return `${quem}\n• atende: ${o.atende || 'todas as faixas'}\n• recebeu +${o.novas} · abertas ${o.abertas}/${o.capacidade}${cheio}`;
  });
  const sem = (r.semVagaPorFaixa ?? []).map((x) => `• ${x.faixa}: ${x.qtd} — ${x.motivo === 'NINGUEM' ? 'nenhum operador atende essa faixa' : 'os operadores dessa faixa estão com a capacidade cheia'}`);
  return `Clientes elegíveis pelas regras: ${r.elegiveis}\nTarefas criadas: ${r.criadas}\n\n` +
    `POR OPERADOR\n${ops.join('\n\n')}` +
    (r.semVaga ? `\n\nFICARAM SEM OPERADOR: ${r.semVaga}\n${sem.join('\n')}` : '\n\nTodos os clientes elegíveis foram distribuídos.') +
    (r.semContato ? `\n\nSEM CONTATO: ${r.semContato} cliente(s) sem telefone não foram para os operadores. Veja em Tarefas → Clientes sem contato.` : '');
}


// ============================================================
// RITMO DE TRABALHO DO DIA (supervisão)
// Primeiro e último registro de cada operador, registros por hora,
// maior pausa entre dois registros e há quanto tempo está sem registrar.
// ============================================================
const HORA_INI = 7, HORA_FIM = 19;   // faixa mostrada (7h às 19h)

export async function ritmoDoDia(): Promise<RitmoDia> {
  exigirSupervisor();
  const hoje = dataSemHora(new Date());
  const [r, ops, pres, pausas, tempos] = await Promise.all([
    consultar<{ Usuario: string; DataHora: Date }>(`
      SELECT LTRIM(RTRIM(Usuario)) AS Usuario, DataHora FROM dbo.Cob_Historico
      WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim AND ISNULL(Usuario, '') <> ''
      ORDER BY Usuario, DataHora`, { ini: hoje, fim: addDias(hoje, 1) }),
    operadoresDistribuicao().catch(() => []),
    consultar<{ Usuario: string; Min: number }>('SELECT Usuario, DATEDIFF(MINUTE, AtualizadoEm, GETDATE()) AS Min FROM dbo.Cob_Presenca').catch(() => []),
    pausasDeHoje().catch(() => []),
    temposSupervisao(),
  ]);
  const online = new Set(pres.filter((p) => Number(p.Min) <= 5).map((p) => String(p.Usuario).trim().toUpperCase()));
  const porOp = new Map<string, { nome: string; horas: Date[] }>();
  for (const o of ops) if (o.ativo && o.perfil !== 'SUPERVISOR') porOp.set(o.nome.toUpperCase(), { nome: o.nome, horas: [] });
  for (const l of r) {
    const k = String(l.Usuario).toUpperCase();
    const e = porOp.get(k) ?? { nome: String(l.Usuario), horas: [] };
    e.horas.push(new Date(l.DataHora));
    porOp.set(k, e);
  }
  const agora = new Date();
  const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const totalHora = new Array(HORA_FIM - HORA_INI + 1).fill(0);
  const operadores: RitmoOperador[] = [...porOp.values()].map(({ nome, horas }) => {
    const porHora = new Array(HORA_FIM - HORA_INI + 1).fill(0);
    for (const d of horas) {
      const i = Math.min(Math.max(d.getHours(), HORA_INI), HORA_FIM) - HORA_INI;
      porHora[i]++; totalHora[i]++;
    }
    // maior pausa entre dois registros seguidos (o almoço aparece aqui)
    let maior = 0, maiorDe = '', maiorIni = 0, maiorFim = 0;
    for (let i = 1; i < horas.length; i++) {
      const min = Math.round((horas[i].getTime() - horas[i - 1].getTime()) / 60000);
      if (min > maior) { maior = min; maiorDe = `${hm(horas[i - 1])} às ${hm(horas[i])}`; maiorIni = horas[i - 1].getTime(); maiorFim = horas[i].getTime(); }
    }
    // pausas declaradas (almoço, reunião...): mostra o motivo e não conta como "parado"
    const minhas = pausas.filter((p) => p.usuario.toUpperCase() === nome.toUpperCase());
    const aberta = minhas.find((p) => !p.fim);
    const cobre = minhas.filter((p) => p.inicio.getTime() < maiorFim && (p.fim ?? agora).getTime() > maiorIni)
      .sort((a, b) => ((b.fim ?? agora).getTime() - b.inicio.getTime()) - ((a.fim ?? agora).getTime() - a.inicio.getTime()))[0];
    const ini = horas[0], fim = horas[horas.length - 1];
    const horasTrab = ini && fim ? Math.max(1, (Math.max(fim.getTime(), ini.getTime() + 3600000) - ini.getTime()) / 3600000) : 0;
    return {
      operador: nome, inicio: ini ? hm(ini) : '', ultimo: fim ? hm(fim) : '',
      minutosSemRegistro: fim ? Math.round((agora.getTime() - fim.getTime()) / 60000) : null,
      registros: horas.length, porHora, mediaPorHora: horas.length ? Math.round((horas.length / horasTrab) * 10) / 10 : 0,
      maiorPausa: maior, maiorPausaDe: maiorDe, online: online.has(nome.toUpperCase()),
      pausaAtual: aberta ? { motivo: aberta.motivo, desde: hm(aberta.inicio) } : null,
      pausas: minhas.map((p) => ({ motivo: p.motivo, de: hm(p.inicio), ate: p.fim ? hm(p.fim) : '', minutos: Math.round(((p.fim ?? agora).getTime() - p.inicio.getTime()) / 60000) })),
      maiorPausaMotivo: maior >= tempos.minPausa && cobre ? cobre.motivo : '',
    };
  }).sort((a, b) => b.registros - a.registros || a.operador.localeCompare(b.operador));
  const max = Math.max(...totalHora);
  return {
    horas: totalHora.map((_, i) => HORA_INI + i), operadores,
    picoHora: max > 0 ? HORA_INI + totalHora.indexOf(max) : null, carregadoEm: agora.toISOString(), ...tempos,
  };
}
