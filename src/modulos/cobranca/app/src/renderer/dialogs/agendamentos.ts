// Painel de acompanhamento de agendamentos (supervisão):
// quantos foram agendados, executados e não executados, por operador,
// e a lista dos não executados para reagendar ou direcionar.
import type { AlteracaoOperador, PassoAgendamento } from '../../shared/types.js';
import type { AgendaAcordos, AgendaNaoExecutada, ClienteAgendado, KpisAgenda, LinhaAgendaAcordo, ResumoAgendaAcordo, LinhaAgendaOperador, PainelAgendamentos } from '../../shared/types.js';
import { chamar } from '../api.js';
import {
  alerta, anexar, campo, card, comEspera, confirmar, h, hojeBR, imprimir, inteiro, limpar, mascaraData, mascaraHora,
  modal, moeda, pct, secao, selecao, tabela,
} from '../ui.js';

export const CORES_AGENDA = {
  agendados: '#2F6FA8', executados: '#1F7A5A', naoExecutados: '#B83B3B', pendentes: '#B98A12', reagendados: '#6B4E9B', taxa: '#1C2B45',
};

/** Cartões de resumo (usados no painel e na tela da supervisão). */
export function cartoesAgenda(k: KpisAgenda, aoClicarNaoExec?: () => void): HTMLElement {
  return h('div', { class: 'cards' },
    card('Agendados', inteiro(k.agendados), CORES_AGENDA.agendados, k.futuros ? `${inteiro(k.futuros)} ainda por vir` : undefined),
    card('Executados', inteiro(k.executados), CORES_AGENDA.executados, 'com novo registro'),
    card('Pendentes hoje', inteiro(k.pendentes), CORES_AGENDA.pendentes, 'ainda dá tempo'),
    card('Não executados', inteiro(k.naoExecutados), CORES_AGENDA.naoExecutados, aoClicarNaoExec ? 'clique para ver a lista' : 'data passou sem registro', aoClicarNaoExec),
    card('Reagendados', inteiro(k.reagendados), CORES_AGENDA.reagendados, k.pagos ? `${inteiro(k.pagos)} pago(s) antes da ligação` : 'pela supervisão'),
    card('Taxa de execução', pct(k.taxa, 0), CORES_AGENDA.taxa, 'executados ÷ (executados + não executados)'));
}

export async function painelAgendamentos(aoMudar: () => void, focarLista = false): Promise<void> {
  const ops = (await comEspera(() => chamar<string[]>('tarefas:operadores'))) ?? [];
  const m = modal('Acompanhamento de agendamentos', { largura: '1180px' });

  // ---------- período e resumo ----------
  const de = h('input', { class: 'campo', value: hojeBR(), style: 'width:120px' });
  const ate = h('input', { class: 'campo', value: hojeBR(), style: 'width:120px' });
  mascaraData(de); mascaraData(ate);
  const resumo = h('div', { class: 'agenda-resumo' });

  const periodo = (a: number, b: number) => { de.value = hojeBR(a); ate.value = hojeBR(b); void atualizarAba(); };
  const carregarResumo = async () => {
    const p = await comEspera(() => chamar<PainelAgendamentos>('agenda:painel', de.value, ate.value), 'Calculando agendamentos...');
    if (!p) return;
    const tab = tabela<LinhaAgendaOperador>([
      { titulo: 'Agendado por', valor: (l) => l.operador },
      { titulo: 'Agendados', valor: (l) => inteiro(l.agendados), classe: 'c' },
      { titulo: 'Executados', valor: (l) => inteiro(l.executados), classe: 'c' },
      { titulo: 'Não executados', valor: (l) => l.naoExecutados ? h('span', { class: 'status st-erro' }, inteiro(l.naoExecutados)) : '0', classe: 'c' },
      { titulo: 'Pendentes hoje', valor: (l) => inteiro(l.pendentes), classe: 'c' },
      { titulo: 'Reagendados', valor: (l) => inteiro(l.reagendados), classe: 'c' },
      { titulo: 'Futuros', valor: (l) => inteiro(l.futuros), classe: 'c' },
      { titulo: 'Taxa de execução', valor: (l) => barraTaxa(l.taxa, l.executados + l.naoExecutados), classe: 'c' },
    ], p.porOperador, { aoClicar: (l) => void clientesDoOperador(l.operador, p.de, p.ate), classeLinha: () => 'linha-clicavel' });
    anexar(limpar(resumo),
      cartoesAgenda(p.kpis),
      p.porOperador.length ? h('div', null, h('div', { class: 'dica-tabela' }, 'Clique no operador para ver os clientes que ele agendou no período.'), h('div', { class: 'rolagem', style: 'max-height:220px' }, tab)) : h('div', { class: 'vazio' }, 'Nenhum agendamento neste período.'),
      p.atrasadosTotal
        ? h('div', { class: 'aviso-agenda' }, `Há ${inteiro(p.atrasadosTotal)} cliente(s) com agendamento vencido sem registro (de qualquer data). Eles estão na lista abaixo.`)
        : null);
  };

  // ---------- lista dos não executados ----------
  const incluirHoje = h('input', { type: 'checkbox', checked: true });
  const areaLista = h('div', { class: 'rolagem', style: 'max-height:42vh' });
  const infoLista = h('div', { class: 'total-linha' });
  const marcados = new Set<string>();
  let dados: AgendaNaoExecutada[] = [];
  let tabLista: HTMLElement = h('div');

  const desenharLista = () => {
    tabLista = tabela<AgendaNaoExecutada>([
      { titulo: '', valor: (x) => {
        const c = h('input', { type: 'checkbox', checked: marcados.has(x.chave), 'aria-label': `Marcar ${x.cliente}` });
        c.addEventListener('change', () => { if (c.checked) marcados.add(x.chave); else marcados.delete(x.chave); atualizarInfo(); });
        return c;
      }, classe: 'c', largura: '34px' },
      { titulo: 'Agendado para', valor: (x) => `${x.dataPrevista.slice(0, 5)}${x.horaPrevista ? ` ${x.horaPrevista}` : ''}`, classe: 'c' },
      { titulo: 'Atraso', valor: (x) => x.diasAtraso > 0
        ? h('span', { class: 'status st-erro' }, `${x.diasAtraso} ${x.diasAtraso === 1 ? 'dia' : 'dias'}`)
        : h('span', { class: `status ${x.horaPassou ? 'st-aviso' : 'st-ok'}` }, x.horaPassou ? 'hoje, hora passou' : 'hoje'), classe: 'c' },
      { titulo: 'Cliente', valor: (x) => `${x.codigo} - ${x.cliente}` },
      { titulo: 'Títulos', valor: (x) => x.documentos.join(', ') },
      { titulo: 'Valor', valor: (x) => moeda(x.valor), classe: 'd' },
      { titulo: 'Agendado por', valor: (x) => x.agendadoPor },
      { titulo: 'Tarefa com', valor: (x) => x.tarefaCom || '-' },
      { titulo: 'Observação', valor: (x) => x.observacao.length > 90 ? `${x.observacao.slice(0, 90)}...` : x.observacao, classe: 'obs' },
    ], dados, { classeLinha: (x) => (x.diasAtraso >= 3 ? 'linha-vermelha' : '') });
    limpar(areaLista).appendChild(dados.length ? tabLista : h('div', { class: 'vazio' }, 'Nenhum agendamento sem execução. A equipe está em dia.'));
    atualizarInfo();
  };
  const atualizarInfo = () => {
    const sel = dados.filter((x) => marcados.has(x.chave));
    infoLista.textContent = `${inteiro(dados.length)} agendamento(s) sem execução · ${inteiro(sel.length)} marcado(s)${sel.length ? ` · ${moeda(sel.reduce((s, x) => s + x.valor, 0))}` : ''}`;
  };
  const carregarLista = async () => {
    const r = await comEspera(() => chamar<AgendaNaoExecutada[]>('agenda:naoExecutados', incluirHoje.checked), 'Buscando agendamentos sem execução...');
    if (!r) return;
    dados = r;
    for (const k of [...marcados]) if (!dados.some((x) => x.chave === k)) marcados.delete(k);
    desenharLista();
  };
  incluirHoje.addEventListener('change', () => void carregarLista());

  // ---------- ações ----------
  const op = selecao(ops, '', 'Não direcionar');
  const novaData = h('input', { class: 'campo', placeholder: 'dd/mm/aaaa', style: 'width:120px' });
  const novaHora = h('input', { class: 'campo', placeholder: 'hh:mm', style: 'width:80px' });
  const obs = h('input', { class: 'campo', placeholder: 'Motivo ou orientação para o operador', style: 'min-width:260px' });
  mascaraData(novaData); mascaraHora(novaHora);

  const idsMarcados = () => dados.filter((x) => marcados.has(x.chave)).flatMap((x) => x.ids);
  const depois = async (msg: string, titulo: string) => {
    await alerta(msg, titulo);
    marcados.clear();
    await carregarResumo();
    await carregarLista();
    aoMudar();
  };

  const reagendar = async () => {
    const ids = idsMarcados();
    if (!ids.length) return void alerta('Marque pelo menos um agendamento na lista.', 'Reagendar');
    if (!novaData.value.trim()) return void alerta('Informe a nova data.', 'Reagendar');
    if (!(await confirmar(`Reagendar ${marcados.size} cliente(s) para ${novaData.value}${novaHora.value ? ` às ${novaHora.value}` : ''}?`, 'Reagendar'))) return;
    const r = await comEspera(() => chamar<string>('agenda:reagendar', ids, novaData.value, novaHora.value, obs.value));
    if (r) await depois(r, 'Reagendar');
  };
  const direcionar = async () => {
    const ids = idsMarcados();
    if (!ids.length) return void alerta('Marque pelo menos um agendamento na lista.', 'Direcionar');
    if (!op.value) return void alerta('Escolha o operador que vai assumir.', 'Direcionar');
    const pergunta = novaData.value.trim()
      ? `Passar ${marcados.size} agendamento(s) para ${op.value}, agendados para ${novaData.value}${novaHora.value ? ` às ${novaHora.value}` : ''}?\n\nEles aparecem no "Agendados para hoje" de ${op.value} nesse dia (não vão para a lista de tarefas).`
      : `Criar tarefa para ${op.value} com ${marcados.size} cliente(s)?\n\nSem nova data o cliente vai para a lista de tarefas. Tarefas pendentes desses clientes com outros operadores serão substituídas.`;
    if (!(await confirmar(pergunta, 'Direcionar'))) return;
    const r = await comEspera(() => chamar<string>('agenda:direcionar', ids, op.value, novaData.value, novaHora.value, obs.value));
    if (r) await depois(r, 'Direcionar');
  };

  const listaSec = h('div', { class: 'agenda-lista' },
    secao('Agendamentos não executados'),
    h('div', { class: 'barra-acoes' },
      h('label', { class: 'check' }, incluirHoje, 'Incluir os de hoje que ainda estão pendentes'),
      h('span', { class: 'espaco' }),
      h('button', { class: 'btn', onclick: () => { dados.forEach((x) => marcados.add(x.chave)); desenharLista(); } }, 'Marcar todos'),
      h('button', { class: 'btn', onclick: () => { dados.filter((x) => x.diasAtraso > 0).forEach((x) => marcados.add(x.chave)); desenharLista(); } }, 'Marcar só atrasados'),
      h('button', { class: 'btn', onclick: () => { marcados.clear(); desenharLista(); } }, 'Desmarcar')),
    areaLista, infoLista,
    h('div', { class: 'agenda-acoes' },
      campo('Nova data', novaData), campo('Hora', novaHora), campo('Direcionar para', op), campo('Observação', obs),
      h('div', { class: 'agenda-botoes' },
        h('button', { class: 'btn', onclick: () => void reagendar(), title: 'Muda a data do agendamento. Não cria tarefa.' }, 'Reagendar'),
        h('button', { class: 'btn btn-verde', onclick: () => void direcionar(), title: 'Com nova data: vira agendamento do operador (Agendados para hoje). Sem data: cria tarefa.' }, 'Direcionar para operador'))),
    h('p', { class: 'ajuda' }, 'Reagendar muda só a data. Direcionar com nova data passa o agendamento para o operador escolhido: aparece no "Agendados para hoje" dele nesse dia, sem ir para a lista de tarefas. Direcionar sem data cria uma tarefa. O reagendamento fica no histórico do cliente e não conta como cobrança feita.'));

  // ---------- aba "Acordos": entradas e parcelas que vencem no período ----------
  let aba: 'AGENDA' | 'ACORDOS' = 'AGENDA';
  const areaAcordos = h('div');
  let tabAcordos: HTMLElement = h('div');
  let infoAcordos = '';
  const filtroAc = selecao(['Todas', 'Não pagas', 'Atrasadas sem cobrança', 'Pagas'], 'Todas');
  let dadosAc: AgendaAcordos | null = null;
  const COR_ST: Record<string, string> = { PAGA: 'st-ok', ATRASADA: 'st-erro', 'VENCE HOJE': 'st-aviso', PARCIAL: 'st-aviso', 'A VENCER': '' };
  const desenharAcordos = () => {
    if (!dadosAc) return;
    const k = dadosAc.kpis;
    const f = filtroAc.value;
    const ls = dadosAc.linhas.filter((l) => f === 'Todas' || (f === 'Pagas' ? l.status === 'PAGA'
      : f === 'Não pagas' ? l.status !== 'PAGA' : l.status === 'ATRASADA' && !l.cobrado));
    tabAcordos = tabela<LinhaAgendaAcordo>([
      { titulo: 'Vencimento', valor: (l) => l.vencimento, classe: 'c' },
      { titulo: 'Acordo', valor: (l) => `nº ${l.acordoId}`, classe: 'c' },
      { titulo: 'Cliente', valor: (l) => `${l.codigo} - ${l.cliente}` },
      { titulo: 'Empresa', valor: (l) => l.empresa || '-' },
      { titulo: 'Parcela', valor: (l) => l.parcela, classe: 'c' },
      { titulo: 'Valor', valor: (l) => moeda(l.valor), classe: 'd' },
      { titulo: 'Pago', valor: (l) => (l.pago ? moeda(l.pago) : '-'), classe: 'd' },
      { titulo: 'Situação', valor: (l) => h('span', { class: `status ${COR_ST[l.status] ?? ''}` }, l.status === 'ATRASADA' ? `ATRASADA ${l.diasAtraso}d` : l.status), classe: 'c' },
      { titulo: 'Cobrado depois do vencimento', valor: (l) => (l.status === 'PAGA' ? '-' : l.cobrado || (l.status === 'ATRASADA' ? h('span', { class: 'status st-erro' }, 'não cobrado') : '-')) },
      { titulo: 'Operador', valor: (l) => l.operador },
      { titulo: 'Acordo está', valor: (l) => l.statusAcordo, classe: 'c' },
    ], ls, { classeLinha: (l) => (l.status === 'ATRASADA' && !l.cobrado ? 'linha-vermelha' : '') });
    infoAcordos = `${inteiro(ls.length)} parcela(s) · previsto ${moeda(ls.reduce((x, l) => x + l.valor, 0))} · recebido ${moeda(ls.reduce((x, l) => x + l.pago, 0))}`;
    const tabOps = tabela<ResumoAgendaAcordo>([
      { titulo: 'Operador', valor: (l) => l.operador },
      { titulo: 'Parcelas', valor: (l) => inteiro(l.parcelas), classe: 'c' },
      { titulo: 'Pagas', valor: (l) => inteiro(l.pagas), classe: 'c' },
      { titulo: 'Vencem hoje', valor: (l) => inteiro(l.venceHoje), classe: 'c' },
      { titulo: 'Atrasadas', valor: (l) => (l.atrasadas ? h('span', { class: 'status st-erro' }, inteiro(l.atrasadas)) : '0'), classe: 'c' },
      { titulo: 'A vencer', valor: (l) => inteiro(l.aVencer), classe: 'c' },
      { titulo: 'Previsto', valor: (l) => moeda(l.previsto), classe: 'd' },
      { titulo: 'Recebido', valor: (l) => moeda(l.recebido), classe: 'd' },
      { titulo: 'Cumprimento', valor: (l) => barraTaxa(l.taxa, l.pagas + l.atrasadas), classe: 'c' },
    ], dadosAc.porOperador);
    anexar(limpar(areaAcordos),
      h('div', { class: 'cards' },
        card('Parcelas no período', inteiro(k.parcelas), CORES_AGENDA.agendados, 'entradas e parcelas de acordo'),
        card('Pagas', inteiro(k.pagas), CORES_AGENDA.executados, `${moeda(k.recebido)} recebido`),
        card('Vencem hoje', inteiro(k.venceHoje), CORES_AGENDA.pendentes, 'em "Acordos agendados"'),
        card('Atrasadas', inteiro(k.atrasadas), CORES_AGENDA.naoExecutados, `${inteiro(k.semCobranca)} sem cobrança depois do vencimento`),
        card('A vencer', inteiro(k.aVencer), CORES_AGENDA.reagendados, `previsto ${moeda(k.previsto)}`),
        card('Cumprimento', pct(k.taxa, 0), CORES_AGENDA.taxa, 'pagas ÷ (pagas + atrasadas)')),
      dadosAc.porOperador.length ? h('div', { class: 'rolagem', style: 'max-height:200px' }, tabOps) : null,
      secao('Entradas e parcelas'),
      h('div', { class: 'barra-acoes' }, campo('Mostrar', filtroAc)),
      ls.length ? h('div', { class: 'rolagem', style: 'max-height:42vh' }, tabAcordos) : h('div', { class: 'vazio' }, 'Nenhuma entrada ou parcela de acordo neste período.'),
      h('div', { class: 'total-linha' }, infoAcordos),
      h('p', { class: 'ajuda' }, 'O pagamento vem das baixas no ERP dos títulos do acordo. "Cobrado depois do vencimento" mostra o primeiro registro de cobrança do cliente a partir da data da parcela.'));
  };
  filtroAc.addEventListener('change', desenharAcordos);
  const carregarAcordos = async () => {
    const r = await comEspera(() => chamar<AgendaAcordos>('agenda:acordos', de.value, ate.value), 'Calculando parcelas dos acordos...');
    if (r) { dadosAc = r; desenharAcordos(); }
  };
  const corpoAgenda = h('div', null, resumo, listaSec);
  const abas = h('div', { class: 'hg-operadores', style: 'margin:4px 0 10px' });
  const desenharAbas = () => {
    limpar(abas).append(
      h('button', { class: `chip${aba === 'AGENDA' ? ' ativo' : ''}`, onclick: () => trocar('AGENDA') }, 'Agendamentos'),
      h('button', { class: `chip${aba === 'ACORDOS' ? ' ativo' : ''}`, onclick: () => trocar('ACORDOS') }, 'Acordos (entradas e parcelas)'));
    corpoAgenda.style.display = aba === 'AGENDA' ? '' : 'none';
    areaAcordos.style.display = aba === 'ACORDOS' ? '' : 'none';
    btnImprimir.textContent = aba === 'AGENDA' ? 'Imprimir lista' : 'Imprimir parcelas';
  };
  const trocar = (a: typeof aba) => { aba = a; desenharAbas(); void atualizarAba(); };
  const atualizarAba = () => (aba === 'AGENDA' ? carregarResumo() : carregarAcordos());
  const btnImprimir = h('button', { class: 'btn', onclick: () => (aba === 'AGENDA'
    ? imprimir('Agendamentos não executados', tabLista, infoLista.textContent ?? '')
    : imprimir(`Parcelas de acordo de ${de.value} a ${ate.value}`, tabAcordos, infoAcordos)) }, 'Imprimir lista');

  m.corpo.append(
    abas,
    h('div', { class: 'barra-acoes' },
      campo('De', de), campo('Até', ate),
      h('button', { class: 'btn btn-primario', style: 'align-self:flex-end', onclick: () => void atualizarAba() }, 'Atualizar'),
      h('span', { class: 'agenda-atalhos' },
        h('button', { class: 'btn', onclick: () => periodo(0, 0) }, 'Hoje'),
        h('button', { class: 'btn', onclick: () => periodo(-1, -1) }, 'Ontem'),
        h('button', { class: 'btn', onclick: () => periodo(-6, 0) }, 'Últimos 7 dias'),
        h('button', { class: 'btn', onclick: () => periodo(-29, 0) }, 'Últimos 30 dias'),
        h('button', { class: 'btn', onclick: () => periodo(0, 6), title: 'Hoje e os próximos 6 dias (útil na aba Acordos)' }, 'Próximos 7 dias'))),
    corpoAgenda, areaAcordos);
  desenharAbas();
  m.rodape.append(
    btnImprimir,
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));

  await carregarResumo();
  await carregarLista();
  if (focarLista) listaSec.scrollIntoView({ block: 'start' });
}

function barraTaxa(taxa: number, base: number): HTMLElement {
  if (!base) return h('span', { class: 'cinza' }, '-');
  const cor = taxa >= 80 ? '#1F7A5A' : taxa >= 50 ? '#B98A12' : '#B83B3B';
  return h('span', { class: 'taxa' },
    h('span', { class: 'taxa-barra' }, h('span', { style: `width:${Math.min(100, Math.round(taxa))}%;background:${cor}` })),
    pct(taxa, 0));
}

// ---------- clientes agendados por um operador ----------
const SIT_AGENDA: Record<ClienteAgendado['situacao'], [string, string]> = {
  EXECUTADO: ['Executado', 'st-ok'], NAO_EXECUTADO: ['Não executado', 'st-erro'], PENDENTE: ['Pendente hoje', 'st-aviso'],
  FUTURO: ['Futuro', 'st-azul'], REAGENDADO: ['Reagendado', 'st-reagendado'], PAGO: ['Pago antes da ligação', 'st-cancelada'],
};

const TIPO_PASSO: Record<PassoAgendamento['tipo'], [string, string]> = {
  AGENDOU: ['Agendou', 'st-azul'], REGISTRO: ['Registro sem agendamento', 'st-cancelada'],
  REAGENDADO_OPERADOR: ['Reagendado pelo operador', 'st-aviso'], REAGENDADO_SUPERVISAO: ['Reagendado pela supervisão', 'st-reagendado'],
};

/** Histórico de agendamento de um cliente/títulos: cada agendamento, reagendamento e registro. */
export async function historicoReagendamento(cliente: string, documentos: string[]): Promise<void> {
  const passos = await comEspera(() => chamar<PassoAgendamento[]>('agenda:historicoDocs', documentos), 'Buscando o histórico...');
  if (!passos) return;
  const porDoc = new Map<string, number>();
  for (const p of passos) if (p.tipo.startsWith('REAGENDADO')) porDoc.set(p.documento, (porDoc.get(p.documento) ?? 0) + 1);
  const vezes = Math.max(0, ...porDoc.values());
  const op = passos.filter((p) => p.tipo === 'REAGENDADO_OPERADOR').length;
  const sup = passos.filter((p) => p.tipo === 'REAGENDADO_SUPERVISAO').length;
  const m = modal(`Histórico de agendamento · ${cliente}`, { largura: '1050px' });
  m.corpo.append(
    h('div', { class: 'total-linha', style: 'margin-top:0' },
      `${documentos.length === 1 ? `Título ${documentos[0]}` : `${documentos.length} títulos: ${documentos.join(', ')}`} · `,
      h('b', null, vezes ? `reagendado ${vezes} vez(es)` : 'nunca foi reagendado'),
      vezes ? ` (${op} pelo operador, ${sup} pela supervisão${documentos.length > 1 ? ', somando os títulos' : ''})` : ''),
    h('div', { class: 'rolagem', style: 'max-height:60vh' }, passos.length
      ? tabela<PassoAgendamento>([
        { titulo: 'Quando', valor: (p) => p.quando },
        { titulo: 'Por', valor: (p) => p.por || '-' },
        ...(documentos.length > 1 ? [{ titulo: 'Título', valor: (p: PassoAgendamento) => p.documento }] : []),
        { titulo: 'O que foi feito', valor: (p) => h('span', { class: `status ${TIPO_PASSO[p.tipo][1]}` }, TIPO_PASSO[p.tipo][0]) },
        { titulo: 'Agendado para', valor: (p) => p.agendadoPara || '-' },
        { titulo: 'Resultado', valor: (p) => p.resultado || '-' },
        { titulo: 'Observação', valor: (p) => h('div', { class: 'obs-curta', title: p.observacao }, p.observacao || '-'), largura: '34%' },
      ], [...passos].reverse())
      : h('div', { class: 'vazio' }, 'Nenhum registro desses títulos.')));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}

/** Alerta da supervisão: agendamentos que os operadores alteraram (botão Editar) e você ainda não conferiu. */
export async function alteracoesOperadores(aoConferir: () => void): Promise<void> {
  const lista = await comEspera(() => chamar<AlteracaoOperador[]>('agenda:alteracoesOperador'), 'Buscando as alterações...');
  if (!lista) return;
  const m = modal('Agendamentos alterados pelos operadores', { largura: '1050px' });
  m.corpo.append(
    h('p', { class: 'cinza', style: 'margin-top:0' }, 'Cada vez que um operador muda a data, a hora, o resultado ou a situação de um agendamento dele pelo botão Editar, aparece aqui. Clique na linha para ver o histórico do título.'),
    h('div', { class: 'rolagem', style: 'max-height:60vh' }, lista.length
      ? tabela<AlteracaoOperador>([
        { titulo: 'Quando', valor: (a) => a.quando },
        { titulo: 'Operador', valor: (a) => a.por },
        { titulo: 'Cliente', valor: (a) => h('div', null, h('b', null, a.cliente), h('div', { class: 'cinza' }, `Cód. ${a.codigo}`)) },
        { titulo: 'Título', valor: (a) => a.documento },
        { titulo: 'O que mudou', valor: (a) => a.texto, largura: '45%' },
      ], lista, { aoClicar: (a) => void historicoReagendamento(a.cliente, [a.documento]) })
      : h('div', { class: 'vazio' }, 'Nenhuma alteração nova.')));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    lista.length ? h('button', { class: 'btn btn-primario', title: 'O alerta some até um operador alterar outro agendamento', onclick: async () => {
      const r = await comEspera(() => chamar<string>('agenda:conferirAlteracoes', Math.max(...lista.map((a) => a.id))));
      if (r === null || r === undefined) return;
      m.fechar(); aoConferir();
    } }, 'Conferido') : h('span'));
}

async function clientesDoOperador(operador: string, de: string, ate: string): Promise<void> {
  const lista = await comEspera(() => chamar<ClienteAgendado[]>('agenda:clientesOperador', de, ate, operador), 'Buscando os clientes...');
  if (!lista) return;
  const periodo = de === ate ? `em ${de}` : `de ${de} a ${ate}`;
  const m = modal(`Agendados por ${operador} ${periodo}`, { largura: '1150px' });
  let filtro: ClienteAgendado['situacao'] | '' = '';
  const area = h('div', { class: 'rolagem', style: 'max-height:58vh' });
  const total = h('div', { class: 'total-linha' });
  const chips = h('div', { class: 'chips-sit' });

  const contar = (s: ClienteAgendado['situacao']) => lista.filter((x) => x.situacao === s).length;
  const desenharChips = () => {
    const ops: [ClienteAgendado['situacao'] | '', string][] = [['', `Todos (${lista.length})`],
      ...(Object.keys(SIT_AGENDA) as ClienteAgendado['situacao'][]).filter((k) => contar(k)).map((k) => [k, `${SIT_AGENDA[k][0]} (${contar(k)})`] as [ClienteAgendado['situacao'], string])];
    chips.replaceChildren(...ops.map(([k, rot]) => h('button', { class: `chip${filtro === k ? ' ativo' : ''}`, onclick: () => { filtro = k; desenharChips(); desenhar(); } }, rot)));
  };
  let tab: HTMLElement = h('div');
  const desenhar = () => {
    const linhas = lista.filter((x) => !filtro || x.situacao === filtro);
    tab = tabela<ClienteAgendado>([
      { titulo: 'Agendado para', valor: (x) => h('div', null, x.dataPrevista, x.horaPrevista ? h('div', { class: 'cinza' }, x.horaPrevista) : null) },
      { titulo: 'Cliente', valor: (x) => h('div', null, h('b', null, x.cliente || '-'), h('div', { class: 'cinza' }, `Cód. ${x.codigo}`)) },
      { titulo: 'Títulos', valor: (x) => h('div', { title: x.documentos.join(', ') }, x.documentos.length === 1 ? x.documentos[0] : `${x.documentos.length} títulos`) },
      { titulo: 'Valor', valor: (x) => moeda(x.valor), classe: 'n' },
      { titulo: 'Situação', valor: (x) => h('div', null, h('span', { class: `status ${SIT_AGENDA[x.situacao][1]}` }, SIT_AGENDA[x.situacao][0]),
        x.reagendamentos ? h('div', { class: 'cinza', title: 'Quantas vezes foi reagendado. Clique na linha para ver o histórico' }, `↻ reagendado ${x.reagendamentos}x`) : null) },
      { titulo: 'O que aconteceu depois', valor: (x) => x.depoisEm
        ? h('div', null, x.depoisResultado || 'Novo registro', h('div', { class: 'cinza' }, `${x.depoisEm}${x.depoisPor ? ` · ${x.depoisPor}` : ''}`))
        : h('span', { class: 'cinza' }, x.situacao === 'PAGO' ? 'Título pago no ERP' : 'Nenhum registro ainda') },
      { titulo: 'Observação ao agendar', valor: (x) => h('div', { class: 'obs-curta', title: x.observacao }, x.observacao || '-'), largura: '26%' },
    ], linhas, { aoClicar: (x) => void historicoReagendamento(x.cliente, x.documentos) });
    tab.title = 'Clique no cliente para ver o histórico de agendamento';
    tab.classList.add('clicavel');
    area.replaceChildren(linhas.length ? tab : h('div', { class: 'vazio' }, 'Nenhum cliente nesta situação.'));
    total.textContent = `${inteiro(linhas.length)} cliente(s) · ${moeda(linhas.reduce((a, x) => a + x.valor, 0))}`;
  };
  desenharChips(); desenhar();
  m.corpo.append(chips, area, total);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => imprimir(`Agendados por ${operador}`, tab, periodo) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
