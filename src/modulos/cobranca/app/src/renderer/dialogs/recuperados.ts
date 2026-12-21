// Detalhe do card "Recuperado pela cobrança": quais clientes pagaram e qual operador recebe o crédito.
import type { LinhaRecuperado, RecuperadosMes } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, comEspera, h, imprimir, inteiro, limpar, modal, moeda, tabela, docEl } from '../ui.js';
import { abrirHistorico } from './historico.js';

export async function listaRecuperados(): Promise<void> {
  const d = await comEspera(() => chamar<RecuperadosMes>('sup:recuperados'), 'Buscando os pagamentos do mês...');
  if (!d) return;
  const m = modal(`Recuperado pela cobrança · ${d.mes}`, { largura: 'min(1200px, 97vw)' });
  let operador = '';
  const chips = h('div', { class: 'hg-operadores', style: 'margin:4px 0 8px' });
  const area = h('div', { class: 'rolagem', style: 'max-height:56vh' });
  const total = h('div', { class: 'cinza', style: 'margin-top:6px' });
  let visiveis: LinhaRecuperado[] = d.linhas;

  const porOp = new Map<string, { qtd: number; valor: number }>();
  for (const l of d.linhas) { const o = porOp.get(l.operador) ?? { qtd: 0, valor: 0 }; o.qtd++; o.valor += l.valor; porOp.set(l.operador, o); }
  const ops = [...porOp].sort((a, b) => b[1].valor - a[1].valor);
  const REGUA = 'Régua automática';
  const daEquipe = d.linhas.filter((l) => l.operador !== REGUA);
  const somaTotal = daEquipe.reduce((s, l) => s + l.valor, 0);

  const desenhar = () => {
    visiveis = operador ? d.linhas.filter((l) => l.operador === operador) : daEquipe;
    limpar(chips).append(
      h('button', { class: `chip${!operador ? ' ativo' : ''}`, title: 'Recuperado pelos operadores (sem a régua automática)', onclick: () => { operador = ''; desenhar(); } }, 'Equipe', h('span', { class: 'chip-num' }, `${inteiro(daEquipe.length)} · ${moeda(somaTotal)}`)),
      ...ops.map(([op, o]) => h('button', { class: `chip${operador === op ? ' ativo' : ''}`, onclick: () => { operador = operador === op ? '' : op; desenhar(); } },
        op, h('span', { class: 'chip-num' }, `${inteiro(o.qtd)} · ${moeda(o.valor)}`))));
    limpar(area).append(visiveis.length ? tabela<LinhaRecuperado>([
      { titulo: 'Pago em', valor: (l) => l.dataPag },
      { titulo: 'Cliente', valor: (l) => h('a', { class: 'link-discreto', title: 'Ver o histórico do cliente', onclick: () => void abrirHistorico(l.codigo, l.cliente) }, `${l.codigo} - ${l.cliente}`) },
      { titulo: 'Empresa', valor: (l) => h('span', { class: 'tag-base' }, l.empresa) },
      { titulo: 'Documento', valor: (l) => docEl(l.documento) },
      { titulo: 'Forma', valor: (l) => l.tipoRec || '-' },
      { titulo: 'Vencimento', valor: (l) => h('span', null, l.vencimento ?? '', l.diasAtraso ? h('small', { class: 'cinza', style: 'display:block' }, `pago com ${l.diasAtraso} dia(s) de atraso`) : null) },
      { titulo: 'Valor pago', classe: 'd', valor: (l) => h('b', null, moeda(l.valor)) },
      { titulo: 'Operador', valor: (l) => (l.operador === REGUA ? h('span', { class: 'cinza', title: 'Nenhum operador cobrou; só a régua automática mandou e-mail/WhatsApp antes do pagamento' }, REGUA) : h('b', null, l.operador)) },
      { titulo: 'Última cobrança antes do pagamento', valor: (l) => l.cobradoEm },
    ], visiveis) : h('div', { class: 'vazio' }, 'Nenhum pagamento de título cobrado neste mês.'));
    const soma = visiveis.reduce((s, l) => s + l.valor, 0);
    total.textContent = `${inteiro(visiveis.length)} título(s) · ${moeda(soma)}${operador ? ` · ${operador}` : ''}`;
  };

  m.corpo.append(
    h('div', { class: 'ajuda', style: 'margin-bottom:6px' },
      `Regra: conta o título pago DEPOIS do vencimento que teve cobrança registrada por um operador até ${d.janelaDias} dias antes do pagamento; o crédito vai para o operador do último registro. Pago em dia nunca conta. Vale para qualquer forma de pagamento (boleto, retorno do banco, PIX, depósito). "Régua automática": pago em atraso sem cobrança de operador, mas depois de um envio da régua; aparece separado e não entra no total da equipe. Clique num operador para filtrar.`),
    chips, area, total);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv(`recuperado-${d.mes.replace('/', '-')}.csv`,
      ['Pago em', 'Código', 'Cliente', 'Empresa', 'Documento', 'Forma', 'Vencimento', 'Dias de atraso', 'Valor pago', 'Operador', 'Última cobrança'],
      visiveis.map((l) => [l.dataPag, l.codigo, l.cliente, l.empresa, l.documento, l.tipoRec, l.vencimento ?? '', l.diasAtraso ?? '', l.valor.toFixed(2).replace('.', ','), l.operador, l.cobradoEm])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(`Recuperado pela cobrança · ${d.mes}`, h('div', null, area.cloneNode(true) as HTMLElement, h('p', null, total.textContent ?? '')), operador || 'Todos os operadores') }, 'Imprimir'),
    h('button', { class: 'btn', title: 'Pagamentos que tinham registro de operador, mas a regra tirou do recuperado (com o motivo). Use no dia piloto.', onclick: () => void conferirRegra() }, 'Conferir a regra'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

type LinhaConf = { dataPag: string; cliente: string; documento: string; valor: number; operador: string; registroEm: string; resultado: string; motivo: string };
async function conferirRegra(): Promise<void> {
  const r = await comEspera(() => chamar<LinhaConf[]>('sup:conferenciaRegra'), 'Conferindo...');
  if (!r) return;
  const m = modal('Conferir a regra do Recuperado', { largura: 'min(1200px, 96vw)' });
  const tot = r.reduce((a, x) => a + x.valor, 0);
  m.corpo.append(
    h('p', { class: 'ajuda' }, 'Pagamentos deste mês, em atraso, que tinham registro de cobrança de um operador na janela mas NÃO entraram no Recuperado por causa das proteções. Confira se o motivo está certo. Se algum resultado de contato estiver tirando cobrança legítima, marque "Conta no recuperado" nele em Cadastros → Resultados de contato.'),
    h('p', null, h('strong', null, `${inteiro(r.length)} pagamento(s) · ${moeda(tot)} fora do recuperado pelas proteções`)),
    r.length ? h('div', { class: 'tabela-caixa', style: 'max-height:62vh;overflow:auto' }, tabela<LinhaConf>([
      { titulo: 'Pago em', valor: (x) => x.dataPag }, { titulo: 'Cliente', valor: (x) => x.cliente }, { titulo: 'Título', valor: (x) => docEl(x.documento) },
      { titulo: 'Valor', classe: 'd', valor: (x) => moeda(x.valor) }, { titulo: 'Operador', valor: (x) => x.operador },
      { titulo: 'Registro', valor: (x) => h('span', null, x.registroEm, h('small', { class: 'cinza', style: 'display:block' }, x.resultado)) },
      { titulo: 'Por que não contou', valor: (x) => h('span', { style: 'color:#B83B3B' }, x.motivo) },
    ], r)) : h('div', { class: 'vazio' }, 'Nenhum pagamento foi tirado do recuperado pelas proteções neste mês.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('conferencia-regra-recuperado.csv', ['Pago em', 'Cliente', 'Título', 'Valor', 'Operador', 'Registro', 'Resultado', 'Motivo'], r.map((x) => [x.dataPag, x.cliente, x.documento, x.valor.toFixed(2).replace('.', ','), x.operador, x.registroEm, x.resultado, x.motivo])) }, 'Exportar CSV'),
    h('span', { class: 'espaco' }), h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
