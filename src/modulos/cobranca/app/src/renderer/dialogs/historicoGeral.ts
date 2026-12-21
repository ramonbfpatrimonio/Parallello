// Histórico de cobranças da equipe: quem foi cobrado no dia (ou período), por quem e com qual resultado.
import { chamar } from '../api.js';
import { anexar, baixarCsv, campo, card, comEspera, docTela, h, hojeBR, imprimir, inteiro, limpar, mascaraData, modal, selecao, tabela, docEl } from '../ui.js';
import { abrirHistorico } from './historico.js';

interface LinhaHistoricoGeral {
  id: number; dataHora: string; usuario: string; tipo: string; codigo: string; cliente: string; empresa: string;
  documento: string; valor: string; resultado: string; situacao: string; observacao: string; proxima: string; origem: string;
  tarefa: number | null; tarefaDe: string;
}
interface HistoricoGeral { de: string; ate: string; linhas: LinhaHistoricoGeral[]; usuarios: string[]; limitado: boolean }

const TIPOS: Record<string, string> = {
  '': 'Todos os tipos', REGISTRO: 'Registros de cobrança', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', AGENDA: 'Reagendados pela supervisão',
};
const ROTULO_TIPO: Record<string, string> = { REGISTRO: 'Registro', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', AGENDA: 'Reagendado (supervisão)' };

export async function historicoCobrancas(): Promise<void> {
  const m = modal('Histórico de cobranças', { largura: 'min(1440px, 97vw)' });
  const de = h('input', { class: 'campo', value: hojeBR(), style: 'width:120px' });
  const ate = h('input', { class: 'campo', value: hojeBR(), style: 'width:120px' });
  mascaraData(de); mascaraData(ate);
  const usuario = h('select', { class: 'campo', style: 'min-width:180px' });
  const tipo = selecao(Object.values(TIPOS), TIPOS.REGISTRO);
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar cliente, documento ou observação', style: 'min-width:260px' });
  const ESCOPOS = ['Todas as cobranças', 'Só dentro de tarefa', 'Só fora de tarefa'];
  const escopo = selecao(ESCOPOS, ESCOPOS[0]);
  const resumo = h('div', { class: 'hg-resumo' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:52vh' });
  const info = h('div', { class: 'total-linha' });
  let dados: HistoricoGeral | null = null;
  let visiveis: LinhaHistoricoGeral[] = [];
  let tab: HTMLElement = h('div');
  let soReag = false;   // card "Vindos de reagendamento" clicado

  const desenhar = () => {
    if (!dados) return;
    const f = busca.value.trim().toUpperCase();
    visiveis = f
      ? dados.linhas.filter((l) => `${l.codigo} ${l.cliente} ${l.documento} ${l.observacao} ${l.resultado}`.toUpperCase().includes(f))
      : dados.linhas;
    const ehReag = (l: LinhaHistoricoGeral) => l.origem.startsWith('AGENDAMENTO');
    if (soReag) visiveis = visiveis.filter(ehReag);
    if (escopo.value === ESCOPOS[1]) visiveis = visiveis.filter((l) => l.tarefa !== null);
    else if (escopo.value === ESCOPOS[2]) visiveis = visiveis.filter((l) => l.tarefa === null);
    const naTarefa = visiveis.filter((l) => l.tarefa !== null);
    const multi = true;   // sempre mostra de que empresa é o título

    // resumo: totais e por operador
    const clientes = new Set(visiveis.map((l) => l.codigo)).size;
    const agend = visiveis.filter((l) => l.origem.startsWith('AGENDAMENTO')).length;
    const porUsuario = new Map<string, { n: number; clientes: Set<string> }>();
    for (const l of visiveis) {
      const u = porUsuario.get(l.usuario) ?? { n: 0, clientes: new Set<string>() };
      u.n++; u.clientes.add(l.codigo); porUsuario.set(l.usuario, u);
    }
    anexar(limpar(resumo),
      h('div', { class: 'cards' },
        card('Registros', inteiro(visiveis.length), '#2F6FA8', `de ${dados.de} a ${dados.ate}`),
        card('Clientes cobrados', inteiro(clientes), '#1F7A5A', 'clientes diferentes'),
        card('Vindos de reagendamento', inteiro(agend), '#B98A12',
          soReag ? 'mostrando só estes · clique para ver todos' : visiveis.length ? `${Math.round((agend / visiveis.length) * 100)}% dos registros · clique para ver só estes` : undefined,
          () => { soReag = !soReag; desenhar(); }),
        card('Dentro de tarefa', inteiro(naTarefa.length), '#6B4E9B',
          `${inteiro(new Set(naTarefa.map((l) => l.codigo)).size)} cliente(s) · ${escopo.value === ESCOPOS[1] ? 'clique para ver todos' : 'clique para ver só estes'}`,
          () => { escopo.value = escopo.value === ESCOPOS[1] ? ESCOPOS[0] : ESCOPOS[1]; desenhar(); }),
        card('Operadores', inteiro(porUsuario.size), '#5B6B7F')),
      porUsuario.size
        ? h('div', { class: 'hg-operadores' }, [...porUsuario.entries()].sort((a, b) => b[1].n - a[1].n).map(([u, x]) =>
            h('button', { class: `chip${usuario.value === u ? ' ativo' : ''}`, title: 'Mostrar só este operador',
              onclick: () => { usuario.value = usuario.value === u ? '' : u; void carregar(); } },
              u || '(sem usuário)', h('span', { class: 'chip-num' }, `${inteiro(x.n)} reg. · ${inteiro(x.clientes.size)} cli.`))))
        : null);

    tab = tabela<LinhaHistoricoGeral>([
      dados.de === dados.ate
        ? { titulo: 'Hora', valor: (l: LinhaHistoricoGeral) => l.dataHora.slice(11), classe: 'c' }
        : { titulo: 'Data / hora', valor: (l: LinhaHistoricoGeral) => l.dataHora },
      { titulo: 'Operador', valor: (l) => l.usuario },
      { titulo: 'Tipo', valor: (l) => h('span', { class: `status tipo-hist-${l.tipo.toLowerCase()}` }, ROTULO_TIPO[l.tipo] ?? l.tipo), classe: 'c' },
      { titulo: 'Cliente', classe: 'cli', valor: (l) => h('span', null,
        h('a', { class: 'link-discreto', title: 'Ver o histórico completo do cliente', onclick: () => void abrirHistorico(l.codigo, l.cliente) }, `${l.codigo} - ${l.cliente}`),
        ehReag(l) ? h('span', { class: 'tag-reag', title: l.origem.replace('AGENDAMENTO', 'Reagendado para') }, 'reagendamento') : null) },
      ...(multi ? [{ titulo: 'Empresa', valor: (l: LinhaHistoricoGeral) => (l.empresa ? h('span', { class: 'tag-base' }, l.empresa) : '') }] : []),
      { titulo: 'Documento', valor: (l) => docEl(l.documento) },
      { titulo: 'Valor', valor: (l) => l.valor, classe: 'd' },
      { titulo: 'Resultado', valor: (l) => l.resultado },
      { titulo: 'Observação', valor: (l) => h('div', { class: 'obs-texto', title: l.observacao }, l.observacao.length > 160 ? `${l.observacao.slice(0, 160)}...` : l.observacao), classe: 'obs' },
      { titulo: 'Próx. cobrança', valor: (l) => l.proxima, classe: 'c' },
      { titulo: 'Tarefa', valor: (l) => (l.tarefa !== null ? h('span', { class: 'tag-grupo prom', title: `Cliente estava na tarefa nº ${l.tarefa} de ${l.tarefaDe}` }, `nº ${l.tarefa}`) : ''), classe: 'c' },
      { titulo: 'Origem', valor: (l) => (ehReag(l) ? h('span', { class: 'tag-agenda', title: l.origem.replace('AGENDAMENTO', 'Reagendado para') }, `reagendamento ${l.origem.slice(12, 17)}`) : ''), classe: 'c' },
    ], visiveis, { classeLinha: (l) => (ehReag(l) ? 'linha-reag' : '') });
    limpar(area).appendChild(visiveis.length ? tab : h('div', { class: 'vazio' }, 'Nenhuma cobrança registrada neste período com esses filtros.'));
    info.textContent = `${inteiro(visiveis.length)} registro(s) · ${inteiro(clientes)} cliente(s)${dados.limitado ? ' · mostrando os 5.000 mais recentes; diminua o período para ver todos' : ''}`;
  };

  const carregar = async () => {
    const t = Object.entries(TIPOS).find(([, v]) => v === tipo.value)?.[0] ?? '';
    const r = await comEspera(() => chamar<HistoricoGeral>('hist:geral', de.value, ate.value, usuario.value, t), 'Buscando o histórico...');
    if (!r) return;
    dados = r;
    const atual = usuario.value;
    limpar(usuario).appendChild(h('option', { value: '' }, 'Todos os operadores'));
    for (const u of r.usuarios) usuario.appendChild(h('option', { value: u }, u));
    if (atual && !r.usuarios.includes(atual)) usuario.appendChild(h('option', { value: atual }, atual));
    usuario.value = atual;
    desenhar();
  };
  const periodo = (a: number, b: number) => { de.value = hojeBR(a); ate.value = hojeBR(b); void carregar(); };

  usuario.addEventListener('change', () => void carregar());
  tipo.addEventListener('change', () => void carregar());
  busca.addEventListener('input', desenhar);
  escopo.addEventListener('change', desenhar);
  [de, ate].forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') void carregar(); }));

  m.corpo.append(
    h('div', { class: 'barra-acoes hg-filtros' },
      campo('De', de), campo('Até', ate), campo('Operador', usuario), campo('Tipo', tipo),
      h('button', { class: 'btn btn-primario', onclick: () => void carregar() }, 'Buscar'),
      h('span', { class: 'agenda-atalhos' },
        h('button', { class: 'btn', onclick: () => periodo(0, 0) }, 'Hoje'),
        h('button', { class: 'btn', onclick: () => periodo(-1, -1) }, 'Ontem'),
        h('button', { class: 'btn', onclick: () => periodo(-6, 0) }, '7 dias'))),
    resumo,
    h('div', { class: 'barra-acoes', style: 'margin:8px 0 6px;align-items:center;gap:10px' }, busca, escopo),
    area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv(`historico-cobrancas-${(dados?.de ?? '').replace(/\//g, '-')}.csv`,
      ['Data/hora', 'Operador', 'Tipo', 'Código', 'Cliente', 'Empresa', 'Documento', 'Valor', 'Resultado', 'Situação', 'Observação', 'Próxima cobrança', 'Origem', 'Tarefa'],
      visiveis.map((l) => [l.dataHora, l.usuario, ROTULO_TIPO[l.tipo] ?? l.tipo, l.codigo, l.cliente, l.empresa, docTela(l.documento), l.valor, l.resultado, l.situacao, l.observacao, l.proxima, l.origem.replace('AGENDAMENTO', 'REAGENDAMENTO'), l.tarefa !== null ? `${l.tarefa} (${l.tarefaDe})` : ''])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir('Histórico de cobranças', tab, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregar();
}
