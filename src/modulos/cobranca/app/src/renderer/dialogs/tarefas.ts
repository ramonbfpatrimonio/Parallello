// Tarefas: ver, gerenciar (concluir/reatribuir/cancelar) e nova tarefa manual.
import type { ClasseSemCobranca, ClienteCarteira, FormaEncerramento, LinhaPainelTarefa, OperadorPainelTarefa, PainelTarefas, Tarefa } from '../../shared/types.js';
import { chamar } from '../api.js';
import { carregarClasses, classeDe, faixaTexto, tagClasse } from './classAtraso.js';
import { alerta, baixarCsv, campo, card, comEspera, confirmar, dataBR, h, imprimir, inteiro, limpar, modal, moeda, selecao, tabela } from '../ui.js';

const STATUS = ['PENDENTE', 'CONCLUIDA', 'CANCELADA', 'EXPIRADA', 'DEVOLVIDA'];

export async function verTarefas(statusInicial = 'PENDENTE'): Promise<void> {
  const [todas, classes] = await Promise.all([comEspera(() => chamar<Tarefa[]>('tarefas:listar')), carregarClasses()]);
  if (!todas) return;
  const m = modal('Tarefas de cobrança', { largura: '1200px' });
  const busca = h('input', { class: 'campo', placeholder: 'Pesquisar ID, código, cliente ou operador' });
  const status = selecao(['TODAS', ...STATUS], statusInicial);
  const area = h('div', { class: 'rolagem' });
  const detalhe = h('div', { class: 'detalhe' }, 'Clique numa tarefa para ver a observação completa.');
  const info = h('div', { class: 'total-linha' });
  let atual: HTMLElement = h('div');
  const desenhar = () => {
    const t = busca.value.trim().toUpperCase();
    const lista = todas.filter((x) => (status.value === 'TODAS' || x.status === status.value) &&
      (!t || `${x.id} ${x.codigo} ${x.cliente} ${x.operador}`.toUpperCase().includes(t)));
    atual = tabela<Tarefa>([
      { titulo: 'ID', valor: (x) => x.id, classe: 'c' },
      { titulo: 'Criada em', valor: (x) => x.criadaEm },
      { titulo: 'Código', valor: (x) => x.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (x) => x.cliente },
      { titulo: 'Títulos', valor: (x) => x.qtdTitulos, classe: 'c' },
      { titulo: 'Valor vencido', valor: (x) => moeda(x.valorVencido), classe: 'd' },
      { titulo: 'Atraso', valor: (x) => x.maiorAtraso, classe: 'c' },
      { titulo: 'Classificação', valor: (x) => tagClasse(classeDe(x.maiorAtraso, classes)), classe: 'c' },
      { titulo: 'Faixa', valor: (x) => x.faixa, classe: 'c' },
      { titulo: 'Operador', valor: (x) => x.operador },
      { titulo: 'Origem', valor: (x) => x.origem, classe: 'c' },
      { titulo: 'Status', valor: (x) => h('span', { class: `status st-${x.status.toLowerCase()}` }, x.status), classe: 'c' },
      { titulo: 'Prazo', valor: (x) => dataBR(x.prazo), classe: 'c' },
      { titulo: 'Encerrada', valor: (x) => x.encerradaEm ?? '' },
    ], lista, { aoClicar: (x) => { detalhe.textContent = `Tarefa ${x.id} - ${x.cliente}\nAtribuída por: ${x.atribuidoPor}\n\n${x.observacao}`; } });
    limpar(area).appendChild(atual);
    info.textContent = `${lista.length} tarefa(s) · ${moeda(lista.reduce((s, x) => s + x.valorVencido, 0))}`;
  };
  busca.addEventListener('input', desenhar);
  status.addEventListener('change', desenhar);
  m.corpo.append(h('div', { class: 'barra-acoes' }, busca, status), area, info, detalhe);
  m.rodape.append(h('button', { class: 'btn', onclick: () => imprimir('Tarefas de cobrança', atual, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

export async function gerenciarTarefas(modoInicial: 'CONCLUIR' | 'REATRIBUIR' | 'CANCELAR', aoTerminar: () => void): Promise<void> {
  const [todas, ops] = await Promise.all([
    comEspera(() => chamar<Tarefa[]>('tarefas:listar')),
    comEspera(() => chamar<string[]>('tarefas:operadores')),
  ]);
  if (!todas || !ops) return;
  let pend = todas.filter((t) => t.status === 'PENDENTE');
  const marcadas = new Set<number>();
  let modo = modoInicial;

  const m = modal('Gerenciar tarefas - Supervisão', { largura: '1100px' });
  const radios = h('div', { class: 'radios' });
  const filtroOp = selecao(['(Todos)', ...ops], '(Todos)');
  const busca = h('input', { class: 'campo', placeholder: 'Pesquisar código, cliente...' });
  const novoOp = selecao(ops, '', 'Escolha o novo operador');
  const linhaNovoOp = campo('Novo operador', novoOp);
  const obs = h('input', { class: 'campo', placeholder: 'Observação (opcional)' });
  const area = h('div', { class: 'rolagem', style: 'max-height:50vh' });
  const info = h('div', { class: 'total-linha' });
  const executar = h('button', { class: 'btn btn-primario' });

  const ajustarModo = () => {
    linhaNovoOp.style.display = modo === 'REATRIBUIR' ? '' : 'none';
    executar.textContent = modo === 'REATRIBUIR' ? 'Reatribuir marcadas' : modo === 'CANCELAR' ? 'Cancelar marcadas' : 'Concluir marcadas';
  };
  for (const [v, rot] of [['CONCLUIR', 'Concluir'], ['REATRIBUIR', 'Reatribuir'], ['CANCELAR', 'Cancelar']] as const) {
    const r = h('input', { type: 'radio', name: 'modo-tarefa', checked: v === modo });
    r.addEventListener('change', () => { modo = v; ajustarModo(); });
    radios.appendChild(h('label', { class: 'check' }, r, ` ${rot}`));
  }

  const visiveis = () => {
    const t = busca.value.trim().toUpperCase();
    return pend.filter((x) => (filtroOp.value === '(Todos)' || x.operador.toUpperCase() === filtroOp.value.toUpperCase()) &&
      (!t || `${x.id} ${x.codigo} ${x.cliente}`.toUpperCase().includes(t)));
  };
  const desenhar = () => {
    const lista = visiveis();
    const todos = h('input', { type: 'checkbox', checked: lista.length > 0 && lista.every((x) => marcadas.has(x.id)) });
    todos.addEventListener('change', () => { lista.forEach((x) => todos.checked ? marcadas.add(x.id) : marcadas.delete(x.id)); desenhar(); });
    const t = tabela<Tarefa>([
      { titulo: '', valor: (x) => {
        const c = h('input', { type: 'checkbox', checked: marcadas.has(x.id) });
        c.addEventListener('change', () => { if (c.checked) marcadas.add(x.id); else marcadas.delete(x.id); info.textContent = `${marcadas.size} marcada(s)`; });
        return c;
      }, classe: 'c' },
      { titulo: 'ID', valor: (x) => x.id, classe: 'c' },
      { titulo: 'Código', valor: (x) => x.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (x) => x.cliente },
      { titulo: 'Valor', valor: (x) => moeda(x.valorVencido), classe: 'd' },
      { titulo: 'Atraso', valor: (x) => x.maiorAtraso, classe: 'c' },
      { titulo: 'Operador', valor: (x) => x.operador },
      { titulo: 'Prazo', valor: (x) => dataBR(x.prazo), classe: 'c' },
      { titulo: 'Origem', valor: (x) => x.origem, classe: 'c' },
    ], lista);
    (t.querySelector('thead th') as HTMLElement).appendChild(todos);
    limpar(area).appendChild(t);
    info.textContent = `${lista.length} pendente(s) na lista · ${marcadas.size} marcada(s)`;
  };
  busca.addEventListener('input', desenhar);
  filtroOp.addEventListener('change', desenhar);

  executar.addEventListener('click', async () => {
    const ids = [...marcadas];
    if (!ids.length) return void alerta('Marque pelo menos uma tarefa.', 'Tarefas');
    if (modo === 'REATRIBUIR' && !novoOp.value) return void alerta('Escolha o novo operador.', 'Tarefas');
    const verbo = modo === 'REATRIBUIR' ? `reatribuir para ${novoOp.value}` : modo === 'CANCELAR' ? 'cancelar' : 'concluir';
    if (!(await confirmar(`Confirma ${verbo} ${ids.length} tarefa(s)?`))) return;
    const r = await comEspera(() => chamar<{ alteradas: number; total: number }>('tarefas:acao', ids, modo, novoOp.value, obs.value.trim()));
    if (!r) return;
    await alerta(`${r.alteradas} de ${r.total} tarefa(s) alterada(s).${r.alteradas < r.total ? '\n(Só tarefas PENDENTES podem ser alteradas; reatribuir para o mesmo operador é ignorado.)' : ''}`, 'Tarefas');
    const novas = await comEspera(() => chamar<Tarefa[]>('tarefas:listar'));
    if (novas) pend = novas.filter((t) => t.status === 'PENDENTE');
    marcadas.clear();
    desenhar();
    aoTerminar();
  });

  m.corpo.append(h('div', { class: 'barra-acoes' }, radios, filtroOp, busca), area, info, h('div', { class: 'grade-2' }, linhaNovoOp, campo('Observação', obs)));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), executar);
  ajustarModo();
  desenhar();
}

const CLASSES: [ClasseSemCobranca, string][] = [
  ['URGENTE', 'Urgente (mais de 13 dias)'], ['CRITICO', 'Crítico (8 a 13 dias)'], ['PRIORIDADE', 'Prioridade (6 a 7 dias)'],
  ['ATENCAO', 'Atenção (4 a 5 dias)'], ['NORMAL', 'Normal (0 a 3 dias)'], ['NUNCA', 'Nunca cobrado'],
];

export async function novaTarefaManual(aoTerminar: () => void): Promise<void> {
  const [clientes, ops, prazoPadrao, classes] = await Promise.all([
    comEspera(() => chamar<ClienteCarteira[]>('painel:carteira'), 'Lendo a carteira...'),
    comEspera(() => chamar<string[]>('tarefas:operadores')),
    comEspera(() => chamar<number>('tarefas:prazoPadrao')),
    carregarClasses(),
  ]);
  if (!clientes || !ops) return;
  const classeCli = (c: ClienteCarteira) => classeDe(c.maiorAtraso ?? 0, classes);
  const marcados = new Set<string>();
  const m = modal('Nova tarefa manual - Supervisão', { largura: '1100px' });
  const busca = h('input', { class: 'campo', placeholder: 'Pesquisar código ou nome' });
  const classe = h('select', { class: 'campo' }, h('option', { value: '' }, `TODOS (${clientes.length})`),
    CLASSES.map(([k, r]) => h('option', { value: k }, `${r} - ${clientes.filter((c) => c.semCobranca.classe === k).length}`)));
  const area = h('div', { class: 'rolagem', style: 'max-height:48vh' });
  const info = h('div', { class: 'total-linha' });
  const op = selecao(ops, '', 'Escolha o operador');
  const prazo = h('input', { class: 'campo', type: 'number', min: 0, value: String(prazoPadrao ?? 2), style: 'width:90px' });
  const obs = h('input', { class: 'campo', placeholder: 'Observação (opcional)' });
  const substituir = h('input', { type: 'checkbox' });

  // prioridade: por padrão, quem está mais atrasado primeiro
  const ORDENS: Record<string, (a: ClienteCarteira, b: ClienteCarteira) => number> = {
    'Maior atraso primeiro': (a, b) => (b.maiorAtraso ?? 0) - (a.maiorAtraso ?? 0) || (b.valorVencido ?? 0) - (a.valorVencido ?? 0),
    'Maior valor vencido primeiro': (a, b) => (b.valorVencido ?? 0) - (a.valorVencido ?? 0) || (b.maiorAtraso ?? 0) - (a.maiorAtraso ?? 0),
    'Maior valor esperado (valor × chance)': (a, b) => (b.valorVencido ?? 0) * ((b.chance ?? 50) / 100) - (a.valorVencido ?? 0) * ((a.chance ?? 50) / 100),
    'Mais tempo sem cobrança': (a, b) => (b.semCobranca.dias ?? 9999) - (a.semCobranca.dias ?? 9999),
  };
  const ordem = selecao(Object.keys(ORDENS), 'Maior atraso primeiro');
  const TODAS_CLASSES = 'Todas as classificações';
  const faixa = h('select', { class: 'campo' }, h('option', { value: TODAS_CLASSES }, `${TODAS_CLASSES} (${clientes.length})`),
    ...classes.map((k) => h('option', { value: k.nome }, `${k.nome} · ${faixaTexto(k)} (${clientes.filter((c) => classeCli(c)?.nome === k.nome).length})`)),
    h('option', { value: 'SEM' }, `Sem classificação (${clientes.filter((c) => !classeCli(c)).length})`)) as HTMLSelectElement;
  const soVencidos = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const lista = () => {
    const t = busca.value.trim().toUpperCase();
    const fx = faixa.value;
    return clientes.filter((c) => (!classe.value || c.semCobranca.classe === classe.value) && (!t || `${c.codigo} ${c.nome}`.toUpperCase().includes(t))
      && (!soVencidos.checked || (c.maiorAtraso ?? 0) > 0)
      && (fx === TODAS_CLASSES || (fx === 'SEM' ? !classeCli(c) : classeCli(c)?.nome === fx)))
      .sort(ORDENS[ordem.value]);
  };
  const corAtraso = (d: number) => (d > 90 ? 'at-90' : d > 60 ? 'at-60' : d > 30 ? 'at-30' : d > 0 ? 'at-1' : 'at-0');
  const desenhar = () => {
    const l = lista();
    const todos = h('input', { type: 'checkbox', checked: l.length > 0 && l.every((c) => marcados.has(c.codigo)) });
    todos.addEventListener('change', () => { l.forEach((c) => todos.checked ? marcados.add(c.codigo) : marcados.delete(c.codigo)); desenhar(); });
    const t = tabela<ClienteCarteira>([
      { titulo: '', valor: (c) => {
        const k = h('input', { type: 'checkbox', checked: marcados.has(c.codigo) });
        k.addEventListener('change', () => { if (k.checked) marcados.add(c.codigo); else marcados.delete(c.codigo); info.textContent = `${marcados.size} marcado(s)`; });
        return k;
      }, classe: 'c' },
      { titulo: '#', valor: (c) => String(l.indexOf(c) + 1), classe: 'c' },
      { titulo: 'Código', valor: (c) => c.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (c) => c.nome },
      { titulo: 'Atraso', valor: (c) => ((c.maiorAtraso ?? 0) > 0 ? h('span', { class: `tag-atraso ${corAtraso(c.maiorAtraso ?? 0)}`, title: c.faixa ?? '' }, `${c.maiorAtraso} dias`) : h('span', { class: 'cinza' }, 'a vencer')), classe: 'c' },
      { titulo: 'Classificação', valor: (c) => tagClasse(classeCli(c)), classe: 'c' },
      { titulo: 'Chance', valor: (c) => (c.chance === null || c.chance === undefined ? h('span', { class: 'cinza', title: 'Sem histórico de pagamento' }, '-') : `${c.chance}%`), classe: 'c' },
      { titulo: 'Dias s/ cobrança', valor: (c) => h('span', { class: `sc sc-${c.semCobranca.classe.toLowerCase()}` }, c.semCobranca.texto), classe: 'c' },
      { titulo: 'Títulos', valor: (c) => c.qtdTitulos, classe: 'c' },
      { titulo: 'Vencido', valor: (c) => moeda(c.valorVencido ?? 0), classe: 'd' },
      { titulo: 'Valor atual', valor: (c) => moeda(c.valorAtual), classe: 'd' },
      { titulo: 'Vendedor', valor: (c) => c.vendedor },
      { titulo: 'Tarefa pendente', valor: (c) => c.tarefaCom ? `SIM - ${c.tarefaCom}` : '' },
    ], l);
    (t.querySelector('thead th') as HTMLElement).appendChild(todos);
    limpar(area).appendChild(t);
    info.textContent = `${l.length} cliente(s) na lista · ${marcados.size} marcado(s)`;
  };
  busca.addEventListener('input', desenhar);
  classe.addEventListener('change', desenhar);
  [ordem, faixa, soVencidos].forEach((x) => x.addEventListener('change', desenhar));
  const marcarPrimeiros = (n: number) => { lista().slice(0, n).forEach((c) => marcados.add(c.codigo)); desenhar(); };

  const criar = h('button', { class: 'btn btn-primario' }, 'Criar tarefa(s)');
  criar.addEventListener('click', async () => {
    if (!marcados.size) return void alerta('Marque pelo menos um cliente.', 'Nova tarefa');
    if (!op.value) return void alerta('Escolha o operador.', 'Nova tarefa');
    const p = parseInt(prazo.value, 10);
    if (!Number.isFinite(p) || p < 0) return void alerta('Prazo inválido. Digite um número de dias.', 'Nova tarefa');
    if (!(await confirmar(`Criar ${marcados.size} tarefa(s) para ${op.value} com prazo de ${p} dia(s)?`))) return;
    const r = await comEspera(() => chamar<string>('tarefas:criarManuais', [...marcados], op.value, p, obs.value.trim(), substituir.checked));
    if (r) { await alerta(r, 'Resultado'); m.fechar(); aoTerminar(); }
  });

  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:8px;flex-wrap:wrap' }, busca, classe, faixa, campo('Prioridade', ordem),
      h('label', { class: 'check' }, soVencidos, ' Só quem tem título vencido'),
      h('span', { class: 'espaco' }),
      h('span', { class: 'cinza' }, 'Marcar os primeiros:'),
      ...[10, 20, 50].map((n) => h('button', { class: 'btn btn-mini', onclick: () => marcarPrimeiros(n) }, String(n))),
      h('button', { class: 'btn btn-mini', onclick: () => { marcados.clear(); desenhar(); } }, 'Desmarcar')),
    area, info,
    h('div', { class: 'grade-3' }, campo('Operador', op), campo('Prazo (dias)', prazo), campo('Observação', obs)),
    h('label', { class: 'check' }, substituir, ' Se o cliente já tiver tarefa pendente, cancelar a antiga e criar esta'));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), criar);
  desenhar();
}

export async function diasSemCobranca(): Promise<void> {
  const clientes = await comEspera(() => chamar<ClienteCarteira[]>('painel:carteira'), 'Lendo a carteira...');
  if (!clientes) return;
  const m = modal('Clientes por dias sem cobrança', { largura: '1100px' });
  const sel = h('select', { class: 'campo' }, h('option', { value: '' }, `TODOS (${clientes.length})`),
    CLASSES.map(([k, r]) => h('option', { value: k }, `${r}  -  ${clientes.filter((c) => c.semCobranca.classe === k).length} cliente(s)`)));
  sel.value = 'URGENTE';
  const area = h('div', { class: 'rolagem' });
  const info = h('div', { class: 'total-linha' });
  let atual: HTMLElement = h('div');
  const desenhar = () => {
    const l = clientes.filter((c) => !sel.value || c.semCobranca.classe === sel.value)
      .sort((a, b) => (b.semCobranca.dias ?? 9999) - (a.semCobranca.dias ?? 9999));
    atual = tabela<ClienteCarteira>([
      { titulo: 'Código', valor: (c) => c.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (c) => c.nome },
      { titulo: 'Dias s/ cobrança', valor: (c) => c.semCobranca.texto, classe: 'c' },
      { titulo: 'Últ. cobr.', valor: (c) => c.ultCobranca ?? '-', classe: 'c' },
      { titulo: 'Títulos', valor: (c) => c.qtdTitulos, classe: 'c' },
      { titulo: 'Valor atual', valor: (c) => moeda(c.valorAtual), classe: 'd' },
      { titulo: 'Vendedor', valor: (c) => c.vendedor },
      { titulo: 'Últ. usuário', valor: (c) => c.ultUsuario },
    ], l);
    limpar(area).appendChild(atual);
    info.textContent = `${l.length} cliente(s) | Valor atual: ${moeda(l.reduce((s, c) => s + c.valorAtual, 0))}`;
  };
  sel.addEventListener('change', desenhar);
  m.corpo.append(campo('Status', sel), area, info);
  m.rodape.append(h('button', { class: 'btn', onclick: () => imprimir('Clientes por dias sem cobrança', atual, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}


// ---------------------------------------------------------------- painel de tarefas (supervisor)
const FORMA: Record<FormaEncerramento, { rot: string; cls: string }> = {
  REGISTRO: { rot: 'Por registro', cls: 'fe-registro' },
  QUITACAO: { rot: 'Por quitação', cls: 'fe-quitacao' },
  MANUAL: { rot: 'Manual (supervisor)', cls: 'fe-manual' },
  EXPIRADA: { rot: 'Expirada', cls: 'fe-expirada' },
  DEVOLVIDA: { rot: 'Devolvida', cls: 'fe-devolvida' },
  CANCELADA: { rot: 'Cancelada', cls: 'fe-cancelada' },
};
const isoHoje = (somar = 0) => { const d = new Date(); d.setDate(d.getDate() + somar); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Concluídas por operador no dia: por registro (lista de tarefas), por quitação ou manual; mais as pendentes. */
export async function painelTarefas(dataInicial = isoHoje()): Promise<void> {
  const m = modal('Painel de tarefas', { largura: 'min(1280px, 97vw)' });
  const data = h('input', { class: 'campo', type: 'date', value: dataInicial, style: 'width:160px' }) as HTMLInputElement;
  const mudarDia = (n: number) => { const d = new Date(`${data.value || isoHoje()}T00:00:00`); d.setDate(d.getDate() + n); data.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; void carregar(); };
  const cards = h('div');
  const tabOps = h('div', { class: 'rolagem', style: 'max-height:32vh' });
  const tituloDet = h('div', { class: 'secao-titulo', style: 'margin-top:12px' });
  const chips = h('div', { class: 'hg-operadores', style: 'margin:6px 0' });
  const tabDet = h('div', { class: 'rolagem', style: 'max-height:30vh' });
  let p: PainelTarefas | null = null;
  let operador = '';
  let forma: FormaEncerramento | '' = '';
  let visiveis: LinhaPainelTarefa[] = [];

  const desenharDetalhe = () => {
    if (!p) return;
    const base = operador ? p.linhas.filter((l) => l.operador.toUpperCase() === operador.toUpperCase()) : p.linhas;
    visiveis = forma ? base.filter((l) => l.forma === forma) : base;
    tituloDet.textContent = `Tarefas encerradas em ${p.data}${operador ? ` · ${operador}` : ' · todos os operadores'}`;
    const conta = (f?: FormaEncerramento) => base.filter((l) => !f || l.forma === f).length;
    limpar(chips).append(...([['', 'Todas'], ...Object.entries(FORMA).map(([k, v]) => [k, v.rot])] as [FormaEncerramento | '', string][])
      .filter(([k]) => !k || conta(k) > 0 || forma === k)
      .map(([k, rot]) => h('button', { class: `chip${forma === k ? ' ativo' : ''}`, onclick: () => { forma = k; desenharDetalhe(); } }, rot, h('span', { class: 'chip-num' }, inteiro(conta(k || undefined))))),
      operador ? h('button', { class: 'chip', onclick: () => { operador = ''; desenharOps(); desenharDetalhe(); } }, '✕ Mostrar todos os operadores') : h('span'));
    limpar(tabDet).append(visiveis.length ? tabela<LinhaPainelTarefa>([
      { titulo: 'Encerrada em', valor: (l) => l.encerradaEm },
      { titulo: 'Operador', valor: (l) => l.operador },
      { titulo: 'Cliente', valor: (l) => `${l.codigo} - ${l.cliente}` },
      { titulo: 'Valor', valor: (l) => moeda(l.valor), classe: 'd' },
      { titulo: 'Atraso', valor: (l) => l.maiorAtraso, classe: 'c' },
      { titulo: 'Como terminou', valor: (l) => h('span', { class: `forma-enc ${FORMA[l.forma].cls}` }, FORMA[l.forma].rot), classe: 'c' },
      { titulo: 'Motivo', valor: (l) => l.motivo },
      { titulo: 'Criada em', valor: (l) => l.criadaEm },
    ], visiveis) : h('div', { class: 'vazio' }, 'Nenhuma tarefa encerrada neste dia com esse filtro.'));
  };

  const desenharOps = () => {
    if (!p) return;
    const soma = (f: (o: OperadorPainelTarefa) => number) => p!.operadores.reduce((a, o) => a + f(o), 0);
    const reg = soma((o) => o.registro), qui = soma((o) => o.quitacao), man = soma((o) => o.manual);
    const perd = soma((o) => o.expiradas + o.devolvidas + o.canceladas);
    limpar(cards).append(h('div', { class: 'cards' },
      card('Concluídas por registro', inteiro(reg), '#1F7A5A', 'operador registrou pela lista de tarefas', () => { forma = 'REGISTRO'; desenharDetalhe(); }),
      card('Concluídas por quitação', inteiro(qui), '#2563EB', 'cliente pagou tudo', () => { forma = 'QUITACAO'; desenharDetalhe(); }),
      card('Concluídas manualmente', inteiro(man), '#7C3AED', 'pelo supervisor', () => { forma = 'MANUAL'; desenharDetalhe(); }),
      card('Expiradas / devolvidas', inteiro(perd), '#B45309', 'saíram sem conclusão', () => { forma = ''; desenharDetalhe(); }),
      card('Pendentes agora', inteiro(soma((o) => o.pendentes)), '#64748B', moeda(soma((o) => o.valorPendente))),
    ));
    limpar(tabOps).append(p.operadores.length ? tabela<OperadorPainelTarefa>([
      { titulo: 'Operador', valor: (o) => h('b', null, o.operador) },
      { titulo: 'Por registro', valor: (o) => o.registro || '-', classe: 'c' },
      { titulo: 'Por quitação', valor: (o) => o.quitacao || '-', classe: 'c' },
      { titulo: 'Manual', valor: (o) => o.manual || '-', classe: 'c' },
      { titulo: 'Total concluídas', valor: (o) => h('b', null, String(o.registro + o.quitacao + o.manual)), classe: 'c' },
      { titulo: 'Valor concluído', valor: (o) => moeda(o.valorConcluido), classe: 'd' },
      { titulo: 'Expiradas', valor: (o) => o.expiradas || '-', classe: 'c' },
      { titulo: 'Devolvidas', valor: (o) => o.devolvidas || '-', classe: 'c' },
      { titulo: 'Pendentes agora', valor: (o) => o.pendentes || '-', classe: 'c' },
      { titulo: 'Valor pendente', valor: (o) => moeda(o.valorPendente), classe: 'd' },
    ], p.operadores, {
      aoClicar: (o) => { operador = operador.toUpperCase() === o.operador.toUpperCase() ? '' : o.operador; desenharOps(); desenharDetalhe(); },
      classeLinha: (o) => (operador && o.operador.toUpperCase() === operador.toUpperCase() ? 'linha-sel' : ''),
    }) : h('div', { class: 'vazio' }, 'Nenhuma tarefa neste dia.'));
  };

  const carregar = async () => {
    const r = await comEspera(() => chamar<PainelTarefas>('tarefas:painel', data.value), 'Buscando as tarefas...');
    if (!r) return;
    p = r; forma = '';
    if (operador && !r.operadores.some((o) => o.operador.toUpperCase() === operador.toUpperCase())) operador = '';
    desenharOps(); desenharDetalhe();
  };
  data.addEventListener('change', () => void carregar());

  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:6px;margin-bottom:8px' },
      h('button', { class: 'btn', title: 'Dia anterior', onclick: () => mudarDia(-1) }, '◀'), data,
      h('button', { class: 'btn', title: 'Dia seguinte', onclick: () => mudarDia(1) }, '▶'),
      h('button', { class: 'btn', onclick: () => { data.value = isoHoje(); void carregar(); } }, 'Hoje'),
      h('span', { class: 'cinza', style: 'margin-left:8px' }, 'Clique num operador para ver só as tarefas dele. "Pendentes agora" é sempre o momento atual.')),
    cards, tabOps, tituloDet, chips, tabDet);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => p && baixarCsv(`tarefas-${data.value}.csv`,
      ['Encerrada em', 'Operador', 'Código', 'Cliente', 'Valor', 'Atraso', 'Como terminou', 'Motivo', 'Criada em'],
      visiveis.map((l) => [l.encerradaEm, l.operador, l.codigo, l.cliente, l.valor.toFixed(2).replace('.', ','), l.maiorAtraso, FORMA[l.forma].rot, l.motivo, l.criadaEm])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => p && imprimir('Painel de tarefas', h('div', null, tabOps.cloneNode(true) as HTMLElement, h('h3', null, tituloDet.textContent ?? ''), tabDet.cloneNode(true) as HTMLElement), p.data) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregar();
}
