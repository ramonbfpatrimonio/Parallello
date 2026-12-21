// Lista das promessas de pagamento do mês: cumpridas, quebradas e em aberto.
import type { DesempenhoMes, LinhaPromessa, StatusPromessa } from '../../shared/types.js';
import { baixarCsv, docTela, h, imprimir, inteiro, limpar, modal, moeda, tabela, docEl } from '../ui.js';
import { abrirHistorico } from './historico.js';

const ROTULO: Record<StatusPromessa, string> = { CUMPRIDA: 'Cumprida', QUEBRADA: 'Quebrada', ABERTA: 'Em aberto' };

export function listaPromessas(d: DesempenhoMes, inicial: StatusPromessa | '' = ''): void {
  const m = modal(`Promessas de pagamento · ${d.mes}`, { largura: 'min(1320px, 97vw)' });
  let status: StatusPromessa | '' = inicial;
  let operador = '';
  const chips = h('div', { class: 'hg-operadores' });
  const selOp = h('select', { class: 'campo', style: 'min-width:180px' },
    h('option', { value: '' }, 'Todos os operadores'),
    ...[...new Set(d.linhas.map((l) => l.usuario))].sort().map((u) => h('option', { value: u }, u)));
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:56vh' });
  const info = h('div', { class: 'total-linha' });
  const multi = true;   // sempre mostra de que empresa é o título
  let visiveis: LinhaPromessa[] = [];
  let tab: HTMLElement = h('div');

  const desenhar = () => {
    const base = operador ? d.linhas.filter((l) => l.usuario === operador) : d.linhas;
    visiveis = status ? base.filter((l) => l.status === status) : base;
    const conta = (s?: StatusPromessa) => base.filter((l) => !s || l.status === s).length;
    limpar(chips).append(...([['', 'Todas'], ['ABERTA', 'Em aberto'], ['QUEBRADA', 'Quebradas'], ['CUMPRIDA', 'Cumpridas']] as [StatusPromessa | '', string][])
      .map(([s, rot]) => h('button', { class: `chip${status === s ? ' ativo' : ''}`, onclick: () => { status = s; desenhar(); } },
        rot, h('span', { class: 'chip-num' }, inteiro(conta(s || undefined))))));
    tab = tabela<LinhaPromessa>([
      { titulo: 'Registrada em', valor: (l) => l.dataHora },
      { titulo: 'Operador', valor: (l) => l.usuario },
      { titulo: 'Cliente', classe: 'cli', valor: (l) => h('a', { class: 'link-discreto', title: 'Ver o histórico do cliente', onclick: () => void abrirHistorico(l.codigo, l.cliente) }, `${l.codigo} - ${l.cliente}`) },
      ...(multi ? [{ titulo: 'Empresa', valor: (l: LinhaPromessa) => h('span', { class: 'tag-base' }, l.empresa) }] : []),
      { titulo: 'Documento', valor: (l) => docEl(l.documento) },
      { titulo: 'Valor', valor: (l) => moeda(l.valor), classe: 'd' },
      { titulo: 'Prometido para', valor: (l) => l.dataPrometida, classe: 'c' },
      { titulo: 'Situação', valor: (l) => h('span', { class: `status prom-${l.status.toLowerCase()}` }, ROTULO[l.status]), classe: 'c' },
      { titulo: 'Pago em', valor: (l) => l.dataPagamento || '-', classe: 'c' },
      { titulo: 'Valor pago', valor: (l) => (l.dataPagamento ? moeda(l.valorPago) : '-'), classe: 'd' },
    ], visiveis);
    limpar(area).appendChild(visiveis.length ? tab : h('div', { class: 'vazio' }, 'Nenhuma promessa nesta situação.'));
    info.textContent = `${inteiro(visiveis.length)} promessa(s) · ${moeda(visiveis.reduce((s, l) => s + l.valor, 0))}`;
  };
  selOp.addEventListener('change', () => { operador = selOp.value; desenhar(); });

  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:12px;margin-bottom:8px' }, chips, h('span', { class: 'espaco' }), selOp),
    h('p', { class: 'ajuda', style: 'margin:0 0 8px' }, 'Promessa é o registro com um dos códigos de promessa (Configurações → Promessas e acordos). Cumprida: o título foi pago até a data prometida mais a tolerância.'),
    area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv(`promessas-${d.mes.replace('/', '-')}.csv`,
      ['Registrada em', 'Operador', 'Código', 'Cliente', 'Empresa', 'Documento', 'Valor', 'Prometido para', 'Situação', 'Pago em', 'Valor pago'],
      visiveis.map((l) => [l.dataHora, l.usuario, l.codigo, l.cliente, l.empresa, docTela(l.documento), l.valor.toFixed(2).replace('.', ','), l.dataPrometida, ROTULO[l.status], l.dataPagamento, l.dataPagamento ? l.valorPago.toFixed(2).replace('.', ',') : ''])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(`Promessas de pagamento · ${d.mes}`, tab, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
