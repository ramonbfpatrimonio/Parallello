// Detalhe de um card da carteira: clientes e títulos por trás do número.
import type { DetalheCarteira, LinhaDetalhe, TipoDetalhe } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, comEspera, contarTipos, docTela, filtroTipoDoc, h, imprimir, inteiro, limpar, modal, moeda, passaTipo, tabela, docEl } from '../ui.js';
import { abrirHistorico } from './historico.js';

interface LinhaCliente { codigo: string; cliente: string; empresas: string[]; titulos: number; maiorAtraso: number; total: number; operador: string }

export async function detalheCarteira(tipo: TipoDetalhe, empresa: string): Promise<void> {
  const d = await comEspera(() => chamar<DetalheCarteira>('sup:detalhe', tipo, empresa), 'Buscando os títulos...');
  if (!d) return;
  const m = modal(d.titulo, { largura: 'min(1280px, 97vw)' });
  let visao: 'clientes' | 'titulos' = 'clientes';
  let cliente = '';                 // cliente aberto na visão de títulos
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar por cliente ou documento', style: 'min-width:280px' }) as HTMLInputElement;
  const abas = h('div', { class: 'hg-operadores' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:58vh' });
  const info = h('div', { class: 'total-linha' });
  const variasEmp = new Set(d.linhas.map((l) => l.empresa).filter(Boolean)).size > 1;
  let tab: HTMLElement = h('div');
  let csv: () => void = () => undefined;
  const tipos = new Set<string>();

  const filtradas = (): LinhaDetalhe[] => {
    const f = busca.value.trim().toUpperCase();
    return d.linhas.filter((l) => (!cliente || l.codigo === cliente) && passaTipo(l.documento, tipos)
      && (!f || `${l.codigo} ${l.cliente} ${l.documento}`.toUpperCase().includes(f)));
  };
  const linkCliente = (codigo: string, nome: string) =>
    h('a', { class: 'link-discreto', title: 'Ver o histórico de cobrança do cliente', onclick: (e: Event) => { e.stopPropagation(); void abrirHistorico(codigo, nome); } }, `${codigo} - ${nome}`);

  const desenhar = () => {
    const ls = filtradas();
    limpar(abas).append(
      h('button', { class: `chip${visao === 'clientes' ? ' ativo' : ''}`, onclick: () => { visao = 'clientes'; cliente = ''; desenhar(); } }, 'Por cliente'),
      h('button', { class: `chip${visao === 'titulos' ? ' ativo' : ''}`, onclick: () => { visao = 'titulos'; desenhar(); } }, 'Por título'),
      ...(cliente ? [h('span', { class: 'etiqueta' }, `Cliente ${cliente}`, ' ', h('a', { class: 'link-discreto', onclick: () => { cliente = ''; desenhar(); } }, '(ver todos)'))] : []));

    if (visao === 'clientes') {
      const mapa = new Map<string, LinhaCliente>();
      for (const l of ls) {
        let c = mapa.get(l.codigo || l.cliente);
        if (!c) { c = { codigo: l.codigo, cliente: l.cliente, empresas: [], titulos: 0, maiorAtraso: 0, total: 0, operador: l.operador }; mapa.set(l.codigo || l.cliente, c); }
        c.titulos++; c.total += l.valorAtual; c.maiorAtraso = Math.max(c.maiorAtraso, l.dias);
        if (l.empresa && !c.empresas.includes(l.empresa)) c.empresas.push(l.empresa);
        if (!c.operador && l.operador) c.operador = l.operador;
      }
      const clientes = [...mapa.values()].sort((a, b) => b.total - a.total);
      tab = tabela<LinhaCliente>([
        { titulo: 'Cliente', classe: 'cli', valor: (c) => (c.codigo ? linkCliente(c.codigo, c.cliente) : c.cliente) },
        ...(variasEmp ? [{ titulo: 'Empresa', valor: (c: LinhaCliente) => h('span', null, c.empresas.map((e) => h('span', { class: 'tag-base' }, e))) }] : []),
        { titulo: 'Títulos', valor: (c) => inteiro(c.titulos), classe: 'c' },
        { titulo: d.recebidos ? 'Maior atraso no pagamento' : 'Maior atraso', valor: (c) => (c.maiorAtraso > 0 ? `${inteiro(c.maiorAtraso)} dias` : d.recebidos ? 'em dia' : 'a vencer'), classe: 'c' },
        { titulo: d.recebidos ? 'Último a cobrar' : 'Último contato por', valor: (c) => c.operador || '-' },
        { titulo: d.recebidos ? 'Valor recebido' : 'Valor atualizado', valor: (c) => moeda(c.total), classe: 'd' },
      ], clientes, { aoClicar: (c) => { cliente = c.codigo; visao = 'titulos'; desenhar(); } });
      tab.classList.add('tabela-clicavel');
      info.textContent = `${inteiro(clientes.length)} cliente(s) · ${inteiro(ls.length)} título(s) · ${moeda(ls.reduce((s, l) => s + l.valorAtual, 0))} · clique num cliente para ver os títulos`;
      csv = () => baixarCsv(`${d.titulo}-clientes.csv`, ['Código', 'Cliente', 'Empresa', 'Títulos', 'Maior atraso (dias)', 'Operador', 'Valor'],
        clientes.map((c) => [c.codigo, c.cliente, c.empresas.join(' / '), c.titulos, c.maiorAtraso, c.operador, c.total.toFixed(2).replace('.', ',')]));
    } else {
      const ord = [...ls].sort((a, b) => a.cliente.localeCompare(b.cliente) || b.dias - a.dias);
      tab = tabela<LinhaDetalhe>([
        { titulo: 'Cliente', classe: 'cli', valor: (l) => (l.codigo ? linkCliente(l.codigo, l.cliente) : l.cliente) },
        ...(variasEmp ? [{ titulo: 'Empresa', valor: (l: LinhaDetalhe) => (l.empresa ? h('span', { class: 'tag-base' }, l.empresa) : '') }] : []),
        { titulo: 'Documento', valor: (l) => docEl(l.documento) },
        { titulo: 'Vencimento', valor: (l) => l.vencimento, classe: 'c' },
        ...(d.recebidos
          ? [
              { titulo: 'Pago em', valor: (l: LinhaDetalhe) => l.dataPagamento, classe: 'c' },
              { titulo: 'Tipo de recebimento', valor: (l: LinhaDetalhe) => l.tipoRecebimento || '-', classe: 'c' },
              { titulo: 'Atraso no pagamento', valor: (l: LinhaDetalhe) => (l.dias > 0 ? `${inteiro(l.dias)} dias` : 'em dia'), classe: 'c' },
              { titulo: 'Último a cobrar', valor: (l: LinhaDetalhe) => l.operador || '-' },
              { titulo: 'Valor recebido', valor: (l: LinhaDetalhe) => moeda(l.valorAtual), classe: 'd' },
            ]
          : [
              { titulo: 'Atraso', valor: (l: LinhaDetalhe) => (l.dias > 0 ? `${inteiro(l.dias)} dias` : l.dias === 0 ? 'vence hoje' : 'a vencer'), classe: 'c' },
              { titulo: 'Situação', valor: (l: LinhaDetalhe) => l.situacao || '-' },
              { titulo: 'Original', valor: (l: LinhaDetalhe) => moeda(l.valor), classe: 'd' },
              { titulo: 'Juros + multa', valor: (l: LinhaDetalhe) => moeda(l.juros + l.multa), classe: 'd' },
              { titulo: 'Atualizado', valor: (l: LinhaDetalhe) => moeda(l.valorAtual), classe: 'd' },
            ]),
      ], ord);
      info.textContent = `${inteiro(ord.length)} título(s) · ${moeda(ord.reduce((s, l) => s + l.valorAtual, 0))}`;
      csv = () => baixarCsv(`${d.titulo}-titulos.csv`,
        d.recebidos
          ? ['Código', 'Cliente', 'Empresa', 'Documento', 'Vencimento', 'Pago em', 'Tipo de recebimento', 'Atraso (dias)', 'Último a cobrar', 'Valor recebido']
          : ['Código', 'Cliente', 'Empresa', 'Documento', 'Vencimento', 'Atraso (dias)', 'Situação', 'Original', 'Juros', 'Multa', 'Atualizado'],
        ord.map((l) => d.recebidos
          ? [l.codigo, l.cliente, l.empresa, docTela(l.documento), l.vencimento, l.dataPagamento, l.tipoRecebimento ?? '', l.dias, l.operador, l.valorAtual.toFixed(2).replace('.', ',')]
          : [l.codigo, l.cliente, l.empresa, docTela(l.documento), l.vencimento, l.dias, l.situacao, l.valor.toFixed(2).replace('.', ','), l.juros.toFixed(2).replace('.', ','), l.multa.toFixed(2).replace('.', ','), l.valorAtual.toFixed(2).replace('.', ',')]));
    }
    limpar(area).appendChild(ls.length ? tab : h('div', { class: 'vazio' }, d.recebidos ? 'Nenhum recebimento neste período.' : 'Nenhum título neste indicador.'));
  };
  busca.addEventListener('input', desenhar);

  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:12px;margin-bottom:8px' }, abas, h('span', { class: 'espaco' }), filtroTipoDoc(() => contarTipos(d.linhas.map((l) => l.documento)), tipos, () => desenhar()), busca),
    ...(d.aviso ? [h('p', { class: 'ajuda', style: 'margin:0 0 8px' }, d.aviso)] : []),
    area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => csv() }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(d.titulo, tab, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
