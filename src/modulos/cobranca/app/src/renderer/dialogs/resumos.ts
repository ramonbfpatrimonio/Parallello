// Resumo das ligações e dos agendamentos (antigo frmResumo).
import type { AgendaAcordos, LinhaAgendaAcordo, LinhaAgendamento, ResumoLigacoes } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, campo, comEspera, h, hojeBR, imprimir, limpar, mascaraData, modal, moeda, num, selecao, tabela, docEl, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';
import { comboResultados } from './registro.js';

function periodo(de: string, ate: string, aoFiltrar: (de: string, ate: string) => void) {
  const iDe = h('input', { class: 'campo', value: de, maxlength: 10, style: 'width:110px' });
  const iAte = h('input', { class: 'campo', value: ate, maxlength: 10, style: 'width:110px' });
  mascaraData(iDe); mascaraData(iAte);
  const barra = h('div', { class: 'barra-acoes' }, campo('De', iDe), campo('Até', iAte),
    h('button', { class: 'btn btn-primario', style: 'align-self:flex-end', onclick: () => aoFiltrar(iDe.value, iAte.value) }, 'Filtrar'));
  return { barra, de: () => iDe.value, ate: () => iAte.value };
}

export async function resumoLigacoes(): Promise<void> {
  const m = modal('Resumo das Ligações', { largura: '900px' });
  const area = h('div', { class: 'rolagem' });
  const total = h('div', { class: 'total-linha' });
  let atual: HTMLElement = h('div');
  const carregar = async (de: string, ate: string) => {
    const r = await comEspera(() => chamar<ResumoLigacoes>('resumo:ligacoes', de, ate));
    if (!r) return;
    const t1 = tabela([
      { titulo: 'Operador', valor: (l: ResumoLigacoes['porOperador'][0]) => l.operador },
      { titulo: 'Ligações', valor: (l) => l.ligacoes, classe: 'c' },
      { titulo: 'Atendidas', valor: (l) => l.atendidas, classe: 'c' },
      { titulo: 'Não atend.', valor: (l) => l.naoAtendidas, classe: 'c' },
      { titulo: 'Agendou', valor: (l) => l.agendou, classe: 'c' },
      { titulo: '% Atendimento', valor: (l) => num(l.taxa, 0) + '%', classe: 'c' },
    ], [...r.porOperador, { operador: 'TOTAL', ...r.total }], {
      classeLinha: (l) => l.operador === 'TOTAL' ? 'linha-total' : 'linha-clicavel',
      aoClicar: (l) => { if (l.operador !== 'TOTAL') void ligacoesDoOperador(l.operador, de, ate); },
    });
    const t2 = tabela([
      { titulo: 'Resultado do contato', valor: (l: { resultado: string; qtd: number }) => l.resultado },
      { titulo: 'Qtd', valor: (l) => l.qtd, classe: 'c' },
    ], r.porResultado);
    atual = h('div', null, h('p', { class: 'ajuda', style: 'margin:0 0 6px' }, 'Clique num operador para ver para quem ele ligou.'), t1, h('h4', null, 'Por resultado do contato'), t2);
    limpar(area).appendChild(atual);
    total.textContent = `Período ${de} a ${ate} | ${r.total.ligacoes} ligações, ${r.total.atendidas} atendidas, ${r.total.agendou} agendamentos`;
  };
  const p = periodo(hojeBR(), hojeBR(), (a, b) => void carregar(a, b));
  m.corpo.append(p.barra, area, total);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => imprimir('Resumo das Ligações', atual, total.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregar(p.de(), p.ate());
}

type LigacaoOp = { dataHora: string; operador: string; codigo: string; cliente: string; documento: string; valor: string; resultado: string; atendida: boolean; observacao: string; proxima: string; origem: string; tarefa: number | null; tarefaDe: string; naTarefa: boolean };

/** Lista das ligações de um operador (ou da equipe toda, com operador vazio) no período. */
export async function ligacoesDoOperador(operador: string, de: string, ate: string): Promise<void> {
  const r = await comEspera(() => chamar<LigacaoOp[]>('resumo:ligacoesOperador', de, ate, operador), 'Buscando as ligações...');
  if (!r) return;
  const todos = !operador;
  const m = modal(`${todos ? 'Ligações da equipe' : `Ligações de ${operador}`} · ${de === ate ? de : `${de} a ${ate}`}`, { largura: 'min(1250px, 96vw)' });
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar cliente, documento ou observação', style: 'min-width:280px' }) as HTMLInputElement;
  const escopo = h('select', { class: 'campo', 'aria-label': 'Dentro ou fora da tarefa' },
    h('option', { value: '' }, 'Dentro e fora da tarefa'), h('option', { value: 'DENTRO' }, 'Só dentro da tarefa'), h('option', { value: 'FORA' }, 'Só fora da tarefa')) as HTMLSelectElement;
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:60vh' });
  const info = h('div', { class: 'total-linha' });
  let visiveis = r;
  const desenhar = () => {
    const f = busca.value.trim().toUpperCase();
    visiveis = r.filter((l) => (!f || `${l.operador} ${l.codigo} ${l.cliente} ${l.documento} ${l.observacao} ${l.resultado}`.toUpperCase().includes(f))
      && (!escopo.value || (escopo.value === 'DENTRO') === l.naTarefa));
    limpar(area).appendChild(visiveis.length ? tabela<LigacaoOp>([
      { titulo: de === ate ? 'Hora' : 'Data / hora', valor: (l) => (de === ate ? l.dataHora.slice(11) : l.dataHora), classe: 'c' },
      ...(todos ? [{ titulo: 'Operador', valor: (l: LigacaoOp) => l.operador || '-' }] : []),
      { titulo: 'Cliente', classe: 'cli', valor: (l) => h('a', { class: 'link-discreto', title: 'Ver o histórico completo do cliente', onclick: () => void abrirHistorico(l.codigo, l.cliente) }, `${l.codigo} - ${l.cliente}`) },
      { titulo: 'Documento(s)', valor: (l) => docEl(l.documento) },
      { titulo: 'Valor', valor: (l) => l.valor, classe: 'd' },
      { titulo: 'Resultado', valor: (l) => h('span', { class: `status ${l.atendida ? 'st-ok' : 'st-erro'}` }, l.resultado || '-') },
      { titulo: 'Observação', valor: (l) => l.observacao, classe: 'obs' },
      { titulo: 'Próx. cobrança', valor: (l) => l.proxima || '-', classe: 'c' },
      { titulo: 'Tarefa', valor: (l) => tagTarefa(l), classe: 'c' },
      { titulo: 'Origem', valor: (l) => (l.origem.startsWith('AGENDAMENTO') ? h('span', { class: 'tag-agenda', title: l.origem }, 'reagendamento') : ''), classe: 'c' },
    ], visiveis, { classeLinha: (l) => (l.origem.startsWith('AGENDAMENTO') ? 'linha-reag' : '') }) : h('div', { class: 'vazio' }, 'Nenhuma ligação.'));
    const clientes = new Set(visiveis.map((l) => l.codigo)).size;
    const at = visiveis.filter((l) => l.atendida).length;
    const dentro = visiveis.filter((l) => l.naTarefa).length;
    info.textContent = `${visiveis.length} ligação(ões) · ${clientes} cliente(s) · ${at} atendida(s) · ${visiveis.length - at} não atendida(s) · ${dentro} dentro da tarefa · ${visiveis.length - dentro} fora da tarefa`;
  };
  busca.addEventListener('input', desenhar);
  escopo.addEventListener('change', desenhar);
  m.corpo.append(h('div', { class: 'barra-acoes', style: 'margin-bottom:6px' }, busca, escopo), area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv(`ligacoes-${operador || 'equipe'}.csv`, ['Data/hora', 'Operador', 'Código', 'Cliente', 'Documento', 'Valor', 'Resultado', 'Observação', 'Próxima cobrança', 'Tarefa'],
      visiveis.map((l) => [l.dataHora, l.operador, l.codigo, l.cliente, l.documento, l.valor, l.resultado, l.observacao, l.proxima, textoTarefa(l)])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(todos ? 'Ligações da equipe' : `Ligações de ${operador}`, area, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

/** Dentro da tarefa = o cliente estava numa tarefa deste operador na hora da ligação. */
function textoTarefa(l: LigacaoOp): string {
  if (l.naTarefa) return `Dentro da tarefa nº ${l.tarefa}`;
  if (l.tarefa) return `Fora da tarefa (cliente na tarefa nº ${l.tarefa} de ${l.tarefaDe || '-'})`;
  return 'Fora da tarefa';
}
function tagTarefa(l: LigacaoOp): HTMLElement {
  if (l.naTarefa) return h('span', { class: 'status st-ok', title: `Ligação feita pela tarefa nº ${l.tarefa}` }, `Dentro · nº ${l.tarefa}`);
  if (l.tarefa) return h('span', { class: 'status st-aviso', title: `O cliente estava na tarefa nº ${l.tarefa} de ${l.tarefaDe || '-'}` }, 'Fora · tarefa de outro');
  return h('span', { class: 'status st-cancelada', title: 'O cliente não estava em nenhuma tarefa' }, 'Fora da tarefa');
}

function classeSituacao(s: string): string {
  if (s.startsWith('Executado')) return 'st-ok';
  if (s.startsWith('Pendente')) return 'st-aviso';
  if (s === 'Reagendado') return 'st-reagendado';
  if (s.startsWith('Não executado')) return 'st-erro';
  return 'st-cancelada';
}

/** Alterações feitas pelo botão Editar, dentro do agendamento. */
function verAlteracoes(l: LinhaAgendamento): void {
  const m = modal(`Alterações do agendamento · ${l.cliente}`, { largura: '720px' });
  m.corpo.append(
    h('p', { class: 'cinza', style: 'margin-top:0' }, `Documento ${l.documento} · agendado por ${l.usuario} · agora para ${l.data}${l.hora ? ` às ${l.hora}` : ''}.`),
    tabela<LinhaAgendamento['alteracoes'][number] & { n: number }>([
      { titulo: 'Nº', valor: (a) => String(a.n), classe: 'c' },
      { titulo: 'Quando', valor: (a) => a.quando, classe: 'c' },
      { titulo: 'Alterado por', valor: (a) => a.por },
      { titulo: 'O que mudou', valor: (a) => a.texto },
    ], l.alteracoes.map((a, i) => ({ ...a, n: i + 1 }))));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}

/** Editar um agendamento que ainda não passou: nova data, hora, resultado de contato, situação e motivo. */
async function editarAgendamento(l: LinhaAgendamento, aoSalvar: () => void): Promise<void> {
  const [resultados, situacoes, marcas] = await comEspera(() => Promise.all([
    chamar<string[]>('painel:resultados').catch(() => [] as string[]),
    chamar<string[]>('painel:situacoes').catch(() => [] as string[]),
    chamar<{ situacoes: Record<string, string>; promessa: string[] }>('painel:marcasRegistro').catch(() => null),
  ])) ?? [[], [], null];
  const gruposSit = marcas?.situacoes ?? {};
  const codPromessa = new Set(marcas?.promessa ?? []);
  const grupoSit = (v: string) => { const g = /\(([^()]+)\)\s*$/.exec(v.trim()); return g ? gruposSit[g[1].trim().toUpperCase()] ?? '' : ''; };
  const ehResPromessa = (v: string) => { const t = v.trim(); const c = /^\d\d/.test(t) ? t.slice(0, 2) : /^\d$/.test(t) ? '0' + t : ''; return !!c && codPromessa.has(c); };

  const m = modal(`Editar agendamento · ${l.cliente}`, { largura: '620px' });
  const iData = h('input', { class: 'campo', value: l.data, maxlength: 10, style: 'width:120px' }) as HTMLInputElement;
  const iHora = h('input', { class: 'campo', value: l.hora, placeholder: 'hh:mm', maxlength: 5, style: 'width:80px' }) as HTMLInputElement;
  const iObs = h('input', { class: 'campo', placeholder: 'Motivo (opcional)', style: 'width:100%' }) as HTMLInputElement;
  mascaraData(iData);

  // 1. Resultado de contato (mesma lista do registro, já com o resultado atual)
  const iRes = h('input', { class: 'campo res-entrada', autocomplete: 'off', value: l.resultado, placeholder: 'Digite para filtrar (ex.: 25, atendido, whatsapp...)' }) as HTMLInputElement;
  const listaRes = comboResultados(iRes, resultados ?? [], ehResPromessa);
  // 2. Situação (a atual vem marcada; situação de acordo só pelo Simular acordo, a não ser a que já estava)
  const opcoesSit = [...(situacoes ?? [])];
  if (l.situacaoReg && !opcoesSit.includes(l.situacaoReg)) opcoesSit.unshift(l.situacaoReg);
  const iSit = selecao(opcoesSit, l.situacaoReg, 'Selecione...');
  for (const o of Array.from(iSit.options)) {
    const g = o.value ? grupoSit(o.value) : '';
    if (g === 'ACORDO' && o.value !== l.situacaoReg) { o.textContent = `${o.value}   (use o botão Simular acordo)`; o.disabled = true; }
  }
  const msg = h('div', { class: 'erro-texto' });

  m.corpo.append(
    h('p', { class: 'cinza', style: 'margin-top:0' }, `Documento ${l.documento} · agendado por ${l.usuario} para ${l.data}${l.hora ? ` às ${l.hora}` : ''}.`),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '1. Resultado de contato'), listaRes),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '2. Situação'), iSit),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '3. Nova data e hora'), h('div', { class: 'barra-acoes' }, campo('Nova data', iData), campo('Hora', iHora))),
    campo('Motivo', iObs),
    msg,
    h('p', { class: 'cinza' }, 'A mudança fica no histórico do título ("AGENDAMENTO ALTERADO POR ..."). Agendamento com a data já passada não pode ser editado; o de hoje, só a supervisão remarca.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      msg.textContent = '';
      if (!iRes.value.trim()) { msg.textContent = 'Escolha o Resultado de contato.'; iRes.focus(); return; }
      if (!iSit.value) { msg.textContent = 'Selecione a Situação.'; iSit.focus(); return; }
      const r = await comEspera(() => chamar<string>('agenda:editar', l.id, iData.value.trim(), iHora.value.trim(), iObs.value.trim(), iRes.value.trim(), iSit.value), 'Salvando...');
      if (!r) return;
      toast(r, 'ok'); m.fechar(); aoSalvar();
    } }, 'Salvar'));
  iData.focus();
}

export async function resumoAgendamentos(): Promise<void> {
  const m = modal('Resumo dos Agendamentos', { largura: '1000px' });
  const area = h('div', { class: 'rolagem' });
  const total = h('div', { class: 'total-linha' });
  let aba: 'AGENDA' | 'ACORDOS' = 'AGENDA';
  let linhas: LinhaAgendamento[] = [];
  let linhasAc: LinhaAgendaAcordo[] = [];
  let atual: HTMLElement = h('div');

  const carregarAgenda = async (de: string, ate: string) => {
    const r = await comEspera(() => chamar<{ linhas: LinhaAgendamento[]; total: number }>('resumo:agendamentos', de, ate));
    if (!r) return;
    linhas = r.linhas;
    atual = tabela<LinhaAgendamento>([
      // colunas enxutas (a tabela tinha rolagem para o lado): data+hora, código+cliente, resultado+quem agendou
      { titulo: 'Agendado para', valor: (l) => h('div', null, l.data, l.hora ? h('div', { class: 'cinza' }, l.hora) : null), classe: 'c' },
      { titulo: 'Cliente', valor: (l) => h('div', null, h('b', null, l.cliente), h('div', { class: 'cinza' }, `Cód. ${l.codigo}`)) },
      { titulo: 'Documento', valor: (l) => docEl(l.documento) },
      { titulo: 'Valor', valor: (l) => l.valor, classe: 'd' },
      { titulo: 'Resultado', valor: (l) => h('div', null, l.resultado || '-', h('div', { class: 'cinza' }, `por ${l.usuario || '-'}`)) },
      { titulo: 'Situação', valor: (l) => h('span', { class: `status ${classeSituacao(l.situacao)}` }, l.situacao), classe: 'c' },
      { titulo: 'Alterações', valor: (l) => (l.alteracoes.length
        ? h('button', { class: 'btn btn-mini', title: 'Ver quando, quem e o que foi alterado', onclick: (e: Event) => { e.stopPropagation(); verAlteracoes(l); } }, `✎ ${l.alteracoes.length}x`)
        : ''), classe: 'c' },
      { titulo: '', valor: (l) => (l.podeEditar
        ? h('button', { class: 'btn btn-mini', title: 'Mudar a data ou a hora deste agendamento', onclick: (e: Event) => { e.stopPropagation(); void editarAgendamento(l, () => void carregarAgenda(de, ate)); } }, 'Editar')
        : ''), classe: 'c' },
    ], linhas);
    limpar(area).appendChild(atual);
    const conta = (p: string) => linhas.filter((l) => l.situacao.startsWith(p)).length;
    total.textContent = linhas.length
      ? `Período ${de} a ${ate} | ${linhas.length} agendamento(s) | ${moeda(r.total)} | executados ${conta('Executado')} · pendentes hoje ${conta('Pendente')} · não executados ${conta('Não executado')} · reagendados ${conta('Reagendado')}`
      : `Período ${de} a ${ate} | nenhum agendamento encontrado.`;
  };

  const COR_AC: Record<string, string> = { PAGA: 'st-ok', ATRASADA: 'st-erro', 'VENCE HOJE': 'st-aviso', PARCIAL: 'st-aviso', 'A VENCER': '' };
  const situacaoAc = (l: LinhaAgendaAcordo) => (l.status === 'ATRASADA' ? `ATRASADA ${l.diasAtraso}d` : l.status);
  const carregarAcordos = async (de: string, ate: string) => {
    const r = await comEspera(() => chamar<AgendaAcordos>('agenda:acordos', de, ate), 'Calculando parcelas dos acordos...');
    if (!r) return;
    linhasAc = r.linhas;
    atual = tabela<LinhaAgendaAcordo>([
      { titulo: 'Vencimento', valor: (l) => l.vencimento, classe: 'c' },
      { titulo: 'Acordo', valor: (l) => `nº ${l.acordoId}`, classe: 'c' },
      { titulo: 'Cód', valor: (l) => l.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (l) => l.cliente },
      { titulo: 'Empresa', valor: (l) => l.empresa || '-' },
      { titulo: 'Parcela', valor: (l) => l.parcela, classe: 'c' },
      { titulo: 'Valor', valor: (l) => moeda(l.valor), classe: 'd' },
      { titulo: 'Pago', valor: (l) => (l.pago ? moeda(l.pago) : '-'), classe: 'd' },
      { titulo: 'Acordo de', valor: (l) => l.operador },
      { titulo: 'Situação', valor: (l) => h('span', { class: `status ${COR_AC[l.status] ?? ''}` }, situacaoAc(l)), classe: 'c' },
    ], linhasAc, { classeLinha: (l) => (l.status === 'ATRASADA' && !l.cobrado ? 'linha-vermelha' : '') });
    limpar(area).appendChild(atual);
    const k = r.kpis;
    total.textContent = linhasAc.length
      ? `Período ${de} a ${ate} | ${k.parcelas} entrada(s)/parcela(s) | previsto ${moeda(k.previsto)} · recebido ${moeda(k.recebido)} | pagas ${k.pagas} · vencem hoje ${k.venceHoje} · atrasadas ${k.atrasadas} · a vencer ${k.aVencer}`
      : `Período ${de} a ${ate} | nenhuma entrada ou parcela de acordo.`;
  };

  const carregar = (de: string, ate: string) => (aba === 'AGENDA' ? carregarAgenda(de, ate) : carregarAcordos(de, ate));
  const p = periodo(hojeBR(), hojeBR(30), (a, b) => void carregar(a, b));
  const abas = h('div', { class: 'hg-operadores', style: 'margin:0 0 8px' });
  const desenharAbas = () => limpar(abas).append(
    h('button', { class: `chip${aba === 'AGENDA' ? ' ativo' : ''}`, onclick: () => { aba = 'AGENDA'; desenharAbas(); void carregar(p.de(), p.ate()); } }, 'Agendamentos'),
    h('button', { class: `chip${aba === 'ACORDOS' ? ' ativo' : ''}`, onclick: () => { aba = 'ACORDOS'; desenharAbas(); void carregar(p.de(), p.ate()); } }, 'Acordos (entradas e parcelas)'));
  desenharAbas();
  m.corpo.append(abas, p.barra, area, total);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => (aba === 'AGENDA'
      ? baixarCsv('agendamentos.csv', ['Data', 'Hora', 'Código', 'Cliente', 'Documento', 'Valor', 'Resultado', 'Agendado por', 'Situação', 'Alterações'],
        linhas.map((l) => [l.data, l.hora, l.codigo, l.cliente, l.documento, l.valor, l.resultado, l.usuario, l.situacao, l.alteracoes.map((a) => `${a.quando} ${a.por}: ${a.texto}`).join(' / ')]))
      : baixarCsv('acordos-parcelas.csv', ['Vencimento', 'Acordo', 'Código', 'Cliente', 'Empresa', 'Parcela', 'Valor', 'Pago', 'Acordo de', 'Situação', 'Cobrado depois do vencimento'],
        linhasAc.map((l) => [l.vencimento, String(l.acordoId), l.codigo, l.cliente, l.empresa, l.parcela, l.valor.toFixed(2).replace('.', ','), l.pago.toFixed(2).replace('.', ','), l.operador, situacaoAc(l), l.cobrado]))) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(aba === 'AGENDA' ? 'Resumo dos Agendamentos' : 'Resumo dos Acordos (entradas e parcelas)', atual, total.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregar(p.de(), p.ate());
}
