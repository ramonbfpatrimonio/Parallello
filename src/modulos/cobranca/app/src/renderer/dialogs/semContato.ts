// Supervisão → Clientes sem contato: clientes vencidos sem telefone (não vão para os
// operadores). O supervisor pede o contato ao vendedor por e-mail; corrigido o cadastro, o cliente sai sozinho.
import type { ClienteSemContato } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, anexar, baixarCsv, card, comEspera, confirmar, h, inteiro, limpar, modal, moeda, perguntar, secao, tabela } from '../ui.js';

export async function telaSemContato(): Promise<void> {
  const m = modal('Clientes sem contato', { largura: '1150px' });
  const corpo = h('div');
  const busca = h('input', { class: 'campo', type: 'search', placeholder: 'Filtrar cliente, CNPJ ou vendedor', style: 'flex:1;min-width:240px' }) as HTMLInputElement;
  let lista: ClienteSemContato[] = [];
  let visiveis: ClienteSemContato[] = [];
  const marcados = new Set<string>();
  const btnPedir = h('button', { class: 'btn btn-verde' }, 'Pedir ao vendedor') as HTMLButtonElement;

  const desenhar = () => {
    const f = busca.value.trim().toUpperCase();
    visiveis = f ? lista.filter((x) => `${x.codigo} ${x.cliente} ${x.cnpj} ${x.vendedor}`.toUpperCase().includes(f)) : lista;
    const nunca = lista.filter((x) => !x.pedidoEm);
    const semEmailVend = lista.filter((x) => !x.emailVendedor);
    const todos = h('input', { type: 'checkbox', title: 'Marcar todos da lista', checked: visiveis.length > 0 && visiveis.every((x) => marcados.has(x.codigo)) }) as HTMLInputElement;
    todos.addEventListener('change', () => { for (const x of visiveis) if (todos.checked) marcados.add(x.codigo); else marcados.delete(x.codigo); desenhar(); });
    const tab = visiveis.length ? tabela<ClienteSemContato>([
      { titulo: todos, classe: 'c', valor: (x) => {
        const c = h('input', { type: 'checkbox', checked: marcados.has(x.codigo), title: x.emailVendedor ? 'Incluir no pedido ao vendedor' : 'O vendedor não tem e-mail no cadastro: ao pedir, o sistema pergunta para qual e-mail mandar' }) as HTMLInputElement;
        c.addEventListener('click', (e) => e.stopPropagation());
        c.addEventListener('change', () => { if (c.checked) marcados.add(x.codigo); else marcados.delete(x.codigo); atualizarBotao(); });
        return c;
      } },
      { titulo: 'Cliente', valor: (x) => h('span', null, x.cliente,
        x.pedidoEm ? h('span', { class: `selo-pedido${(x.pedidos ?? 1) >= 3 ? ' muitos' : ''}`, title: `Pedido ao vendedor ${x.pedidos ?? 1} vez(es). Último: ${x.pedidoEm} por ${x.pedidoPor}` }, `✉ pedido ${x.pedidos ?? 1}×`) : null,
        h('br'), h('small', { class: 'cinza' }, `cód. ${x.codigo}${x.cnpj ? ` · ${x.cnpj}` : ''}`)) },
      { titulo: 'Empresa', valor: (x) => h('small', null, x.empresas) },
      { titulo: 'Em atraso', classe: 'd', valor: (x) => h('span', null, moeda(x.valor), h('br'), h('small', { class: 'cinza' }, `${x.titulos} título(s)`)) },
      { titulo: 'Maior atraso', classe: 'c', valor: (x) => `${x.maiorAtraso} dias` },
      { titulo: 'Telefone no ERP', valor: (x) => h('small', { class: 'cinza' }, x.telefoneErp ? `"${x.telefoneErp}" (incompleto ou marcado como errado)` : 'vazio') },
      { titulo: 'E-mail', valor: (x) => h('small', { class: 'cinza' }, x.emailErp || '-') },
      { titulo: 'Vendedor', valor: (x) => h('span', null, x.vendedor, h('br'), x.emailVendedor ? h('small', { class: 'cinza' }, x.emailVendedor) : h('small', { style: 'color:#B83B3B' }, 'sem e-mail no cadastro')) },
      { titulo: 'Pedido ao vendedor', valor: (x) => (x.pedidoEm ? h('small', null, h('strong', null, `${x.pedidos ?? 1} vez(es)`), h('br'), `último ${x.pedidoEm}`, h('br'), h('span', { class: 'cinza' }, x.pedidoPor)) : h('small', { class: 'cinza' }, 'ainda não pedido')) },
    ], visiveis) : h('div', { class: 'vazio' }, lista.length ? 'Nenhum cliente com esse filtro.' : 'Nenhum cliente vencido sem telefone. Todos têm um número para ligar.');
    anexar(limpar(corpo),
      h('div', { class: 'cards' },
        card('Clientes sem contato', inteiro(lista.length), '#B83B3B', `${moeda(lista.reduce((a, x) => a + x.valor, 0))} em atraso`),
        card('Ainda não pedidos', inteiro(nunca.length), '#B98A12', `${moeda(nunca.reduce((a, x) => a + x.valor, 0))} · nunca pedido ao vendedor`),
        card('Vendedor sem e-mail', inteiro(semEmailVend.length), '#6B7280', 'ao pedir, informe outro e-mail · ou cadastre em Cadastros → Vendedores')),
      secao(`Clientes (${inteiro(visiveis.length)})`), h('div', { class: 'tabela-caixa' }, tab),
      h('p', { class: 'ajuda' }, 'Estes clientes têm título vencido e nenhum telefone para ligar (no ERP ou em + Contato), por isso não vão para as tarefas dos operadores. Ter e-mail não tira o cliente daqui: só o telefone. Marque e clique em Pedir ao vendedor: cada vendedor recebe um e-mail com os clientes dele pedindo o telefone. Se o vendedor não tem e-mail no cadastro (aparece CÓD. e o número), o sistema pergunta para qual e-mail mandar (ex.: gerente comercial). Quando o telefone for corrigido no ERP, ou alguém lançar o telefone em + Contato, o cliente sai desta lista sozinho e volta para a distribuição.'));
    atualizarBotao();
  };
  const atualizarBotao = () => {
    const n = [...marcados].filter((c) => lista.some((x) => x.codigo === c)).length;
    btnPedir.disabled = !n;
    btnPedir.textContent = n ? `Pedir ao vendedor (${n})` : 'Pedir ao vendedor';
  };
  const carregar = async () => {
    const l = await comEspera(() => chamar<ClienteSemContato[]>('semcont:listar'), 'Procurando clientes sem contato...');
    if (!l) return;
    lista = l;
    // primeira vez: já vêm marcados os que nunca foram pedidos e têm vendedor com e-mail
    if (!marcados.size) for (const x of l) if (!x.pedidoEm) marcados.add(x.codigo);
    desenhar();
  };
  btnPedir.addEventListener('click', async () => {
    const cods = [...marcados].filter((c) => lista.some((x) => x.codigo === c));
    const sel = lista.filter((x) => cods.includes(x.codigo));
    const semEmail = sel.filter((x) => !x.emailVendedor);
    let outro = '';
    if (semEmail.length) {
      const r = await perguntar(`${semEmail.length} cliente(s) marcado(s) têm vendedor sem e-mail no cadastro (${[...new Set(semEmail.map((x) => x.vendedor))].slice(0, 6).join(', ')}${new Set(semEmail.map((x) => x.vendedor)).size > 6 ? '...' : ''}).\n\nPara qual e-mail mando o pedido desses clientes? (ex.: gerente comercial; vários separados por vírgula). Deixe em branco para pular esses clientes.`, 'Vendedor sem e-mail', localStorage.getItem('cobranca.semContatoEmail') ?? '');
      if (r === null) return;
      outro = r.trim();
      if (outro) localStorage.setItem('cobranca.semContatoEmail', outro);
    }
    const nEnv = sel.filter((x) => x.emailVendedor || outro).length;
    if (!nEnv) { await alerta('Nenhum cliente com e-mail para mandar. Informe um e-mail ou cadastre o e-mail dos vendedores em Cadastros → Vendedores.', 'Pedir ao vendedor'); return; }
    const dest = new Set(sel.map((x) => x.emailVendedor || outro).filter(Boolean)).size;
    if (!(await confirmar(`Enviar e-mail pedindo o telefone de ${nEnv} cliente(s) para ${dest} destinatário(s)?`, 'Pedir ao vendedor'))) return;
    const r = await comEspera(() => chamar<string>('semcont:pedir', cods, outro), 'Enviando e-mails...');
    if (r) { await alerta(r, 'Pedido ao vendedor'); marcados.clear(); await carregar(); }
  });
  busca.addEventListener('input', desenhar);
  m.corpo.append(h('div', { class: 'filtros-linha', style: 'display:flex;gap:8px;align-items:center;flex-wrap:nowrap' }, busca, h('button', { class: 'btn btn-mini', onclick: () => void carregar() }, 'Atualizar')), corpo);
  m.rodape.append(
    h('button', { class: 'btn', title: 'Planilha para quem cuida do cadastro', onclick: () => baixarCsv('clientes-sem-contato.csv',
      ['Código', 'Cliente', 'CNPJ', 'Empresa', 'Títulos', 'Em atraso', 'Maior atraso', 'Telefone no ERP', 'E-mail no ERP', 'Vendedor', 'E-mail do vendedor', 'Vezes pedido', 'Último pedido em', 'Pedido por'],
      visiveis.map((x) => [x.codigo, x.cliente, x.cnpj, x.empresas, x.titulos, x.valor.toFixed(2).replace('.', ','), x.maiorAtraso, x.telefoneErp, x.emailErp, x.vendedor, x.emailVendedor, x.pedidos ?? 0, x.pedidoEm, x.pedidoPor])) }, 'Exportar para Excel'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), btnPedir);
  await carregar();
}
