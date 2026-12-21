// Cadastros do sistema: resultados de contato e situações.
// Lista à esquerda e formulário à direita (clique numa linha para editar).
import { chamar } from '../api.js';
import { campo, comEspera, confirmar, h, limpar, modal, selecao, tabela, toast } from '../ui.js';

type TipoResultado = 'ATENDIDO' | 'NAO_ATENDIDO' | 'OUTRO';
interface ResultadoCadastro { id: number; codigo: string; descricao: string; tipo: TipoResultado; ativo: boolean; contaRecuperado: boolean }
interface SituacaoCadastro { id: number; codigo: string; descricao: string; ativo: boolean; grupo?: '' | 'ACORDO' | 'NEGOCIACAO' | 'PROMESSA' }

const ROTULO_TIPO: Record<TipoResultado, string> = {
  ATENDIDO: 'Ligação atendida',
  NAO_ATENDIDO: 'Ligação não atendida',
  OUTRO: 'Não conta como ligação',
};
const TIPO_POR_ROTULO = Object.fromEntries(Object.entries(ROTULO_TIPO).map(([k, v]) => [v, k])) as Record<string, TipoResultado>;

function seloAtivo(ativo: boolean): HTMLElement {
  return h('span', { class: `status ${ativo ? 'st-ok' : 'st-cancelada'}` }, ativo ? 'Ativo' : 'Inativo');
}

// ---------- resultados de contato ----------
export async function cadastroResultados(): Promise<void> {
  const m = modal('Resultados de contato', { largura: '1040px' });
  const area = h('div', { class: 'rolagem cad-lista' });
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar por código ou descrição', style: 'max-width:280px' });
  let dados: ResultadoCadastro[] = [];
  let atual: ResultadoCadastro | null = null;

  const codigo = h('input', { class: 'campo', placeholder: 'ex.: 34', maxlength: 2, style: 'width:90px' });
  const descricao = h('input', { class: 'campo', placeholder: 'ex.: Não Atendido - Caixa Postal', maxlength: 150 });
  const tipo = selecao(Object.values(ROTULO_TIPO), ROTULO_TIPO.OUTRO);
  const ativo = h('input', { type: 'checkbox', checked: true });
  const contaRec = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const tituloForm = h('div', { class: 'cad-form-titulo' }, 'Novo resultado');
  const btnExcluir = h('button', { class: 'btn', style: 'color:var(--perigo)' }, 'Excluir');

  const preencher = (r: ResultadoCadastro | null) => {
    atual = r;
    tituloForm.textContent = r ? `Editando ${r.codigo}` : 'Novo resultado';
    codigo.value = r?.codigo ?? '';
    descricao.value = r?.descricao ?? '';
    tipo.value = ROTULO_TIPO[r?.tipo ?? 'OUTRO'];
    ativo.checked = r ? r.ativo : true;
    contaRec.checked = r ? r.contaRecuperado : true;
    btnExcluir.style.display = r ? '' : 'none';
    desenhar();
    (r ? descricao : codigo).focus();
  };

  const desenhar = () => {
    const f = busca.value.trim().toUpperCase();
    const lista = f ? dados.filter((d) => d.codigo.includes(f) || d.descricao.toUpperCase().includes(f)) : dados;
    limpar(area).appendChild(tabela<ResultadoCadastro>([
      { titulo: 'Código', valor: (l) => l.codigo, classe: 'c', largura: '70px' },
      { titulo: 'Descrição', valor: (l) => l.descricao },
      { titulo: 'Conta como', valor: (l) => h('span', { class: `tag-tipo tipo-${l.tipo.toLowerCase()}` }, ROTULO_TIPO[l.tipo]) },
      { titulo: 'Conta no recuperado', valor: (l) => (l.contaRecuperado ? h('span', { class: 'status st-ok' }, 'Sim') : h('span', { class: 'status st-cancelada', title: 'Registro com este resultado não vale como cobrança no Recuperado pela cobrança' }, 'Não')), classe: 'c' },
      { titulo: 'Situação', valor: (l) => seloAtivo(l.ativo), classe: 'c' },
    ], lista, {
      aoClicar: (l) => preencher(l),
      classeLinha: (l) => `clicavel${atual?.id === l.id ? ' selecionada' : ''}${l.ativo ? '' : ' inativa'}`,
    }));
  };

  const carregar = async () => {
    const r = await comEspera(() => chamar<ResultadoCadastro[]>('cad:resultados'));
    if (r) { dados = r; desenhar(); }
  };

  const salvar = async () => {
    const r = await comEspera(() => chamar<string>('cad:salvarResultado', {
      id: atual?.id, codigo: codigo.value, descricao: descricao.value, tipo: TIPO_POR_ROTULO[tipo.value] ?? 'OUTRO', ativo: ativo.checked, contaRecuperado: contaRec.checked,
    }));
    if (!r) return;
    toast(r, 'ok');
    await carregar();
    preencher(null);
  };
  btnExcluir.addEventListener('click', async () => {
    if (!atual) return;
    if (!(await confirmar(`Excluir o resultado ${atual.codigo} - ${atual.descricao}?\n\nOs registros antigos não mudam. Se só não quiser mais usar, prefira desmarcar "Ativo".`, 'Excluir resultado'))) return;
    const r = await comEspera(() => chamar<string>('cad:excluirResultado', atual!.id));
    if (r) { toast(r, 'ok'); await carregar(); preencher(null); }
  });
  busca.addEventListener('input', desenhar);

  const form = h('div', { class: 'cad-form' },
    tituloForm,
    h('div', { class: 'cad-linha' }, campo('Código', codigo), campo('Descrição', descricao)),
    campo('Conta como', tipo, 'Define se entra no log de ligações e na taxa de atendimento.'),
    h('label', { class: 'check' }, ativo, 'Ativo (aparece no formulário de registro)'),
    h('label', { class: 'check', title: 'Desmarque para resultados sem contato de verdade (ex.: número sem WhatsApp, bloqueado, desconhecido). "Ligação não atendida" nunca conta.' }, contaRec, 'Conta como cobrança no Recuperado pela cobrança'),
    h('div', { class: 'cad-botoes' },
      btnExcluir, h('span', { class: 'espaco' }),
      h('button', { class: 'btn', onclick: () => preencher(null) }, 'Limpar'),
      h('button', { class: 'btn btn-verde', onclick: () => void salvar() }, 'Salvar')));

  m.corpo.append(
    h('div', { class: 'barra-acoes' }, busca, h('span', { class: 'espaco' }),
      h('button', { class: 'btn btn-primario', onclick: () => preencher(null) }, 'Novo resultado')),
    h('div', { class: 'cad-grade' }, area, form),
    h('p', { class: 'ajuda' }, 'Clique numa linha para editar. "Ligação atendida" e "Ligação não atendida" contam no resumo de ligações, na taxa de atendimento e em Não atendidos.'));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  preencher(null);
  await carregar();
}

// ---------- situações ----------
export async function cadastroSituacoes(): Promise<void> {
  const m = modal('Situações da cobrança', { largura: '980px' });
  const area = h('div', { class: 'rolagem cad-lista' });
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar por código ou descrição', style: 'max-width:280px' });
  let dados: SituacaoCadastro[] = [];
  let atual: SituacaoCadastro | null = null;

  const codigo = h('input', { class: 'campo', placeholder: 'ex.: 12', maxlength: 10, style: 'width:110px' });
  const descricao = h('input', { class: 'campo', placeholder: 'ex.: Acordo Fechado', maxlength: 150 });
  const ativo = h('input', { type: 'checkbox', checked: true });
  const ROT_GRUPO: Record<string, string> = { '': 'Nenhum (só a situação)', PROMESSA: 'Promessa de pagamento', NEGOCIACAO: 'Em negociação', ACORDO: 'Acordo' };
  const grupo = selecao(Object.values(ROT_GRUPO), ROT_GRUPO['']);
  const grupoDe = () => (Object.entries(ROT_GRUPO).find(([, v]) => v === grupo.value)?.[0] ?? '') as '' | 'ACORDO' | 'NEGOCIACAO' | 'PROMESSA';
  const tituloForm = h('div', { class: 'cad-form-titulo' }, 'Nova situação');
  const previa = h('div', { class: 'ajuda' });
  const btnExcluir = h('button', { class: 'btn', style: 'color:var(--perigo)' }, 'Excluir');

  const atualizarPrevia = () => {
    previa.textContent = descricao.value.trim() || codigo.value.trim()
      ? `Vai aparecer no registro como: ${descricao.value.trim() || '...'} (${codigo.value.trim().toUpperCase() || '...'})`
      : 'Escolha abaixo se esta situação conta como "Com acordo" ou "Negociação".';
  };
  const preencher = (r: SituacaoCadastro | null) => {
    atual = r;
    tituloForm.textContent = r ? `Editando ${r.descricao}` : 'Nova situação';
    codigo.value = r?.codigo ?? '';
    descricao.value = r?.descricao ?? '';
    ativo.checked = r ? r.ativo : true;
    grupo.value = ROT_GRUPO[r?.grupo ?? ''];
    btnExcluir.style.display = r ? '' : 'none';
    atualizarPrevia();
    desenhar();
    (r ? descricao : codigo).focus();
  };
  const desenhar = () => {
    const f = busca.value.trim().toUpperCase();
    const lista = f ? dados.filter((d) => d.codigo.toUpperCase().includes(f) || d.descricao.toUpperCase().includes(f)) : dados;
    const mover = (l: SituacaoCadastro, dir: -1 | 1) => async (e: Event) => {
      e.stopPropagation();
      await chamar('cad:moverSituacao', l.id, dir).catch(() => undefined);
      await carregar();
    };
    limpar(area).appendChild(tabela<SituacaoCadastro>([
      { titulo: 'Ordem', classe: 'c', largura: '86px', valor: (l) => {
        const pos = dados.indexOf(l);
        return f ? String(pos + 1) : h('span', { class: 'ordem-btns' },
          h('button', { class: 'btn-mini', title: 'Subir', disabled: pos === 0, onclick: mover(l, -1) }, '▲'),
          h('button', { class: 'btn-mini', title: 'Descer', disabled: pos === dados.length - 1, onclick: mover(l, 1) }, '▼'));
      } },
      { titulo: 'Código', valor: (l) => l.codigo, classe: 'c', largura: '80px' },
      { titulo: 'Descrição', valor: (l) => l.descricao },
      { titulo: 'Conta como', classe: 'c', valor: (l) => (l.grupo ? h('span', { class: `tag-grupo ${l.grupo === 'ACORDO' ? 'acordo' : l.grupo === 'PROMESSA' ? 'prom' : 'negoc'}` }, ROT_GRUPO[l.grupo]) : h('span', { class: 'cinza' }, '-')) },
      { titulo: 'Situação', valor: (l) => seloAtivo(l.ativo), classe: 'c' },
    ], lista, {
      aoClicar: (l) => preencher(l),
      classeLinha: (l) => `clicavel${atual?.id === l.id ? ' selecionada' : ''}${l.ativo ? '' : ' inativa'}`,
    }));
    if (!dados.length) area.appendChild(h('div', { class: 'vazio' }, 'Nenhuma situação cadastrada. Clique em Nova situação.'));
  };
  const carregar = async () => {
    const r = await comEspera(() => chamar<SituacaoCadastro[]>('cad:situacoes'));
    if (r) { dados = r; desenhar(); }
  };
  const salvar = async () => {
    const r = await comEspera(() => chamar<string>('cad:salvarSituacao', {
      id: atual?.id, codigo: codigo.value, descricao: descricao.value, ativo: ativo.checked, grupo: grupoDe(),
    }));
    if (!r) return;
    toast(`${r} Clique em Atualizar no painel para usar a lista nova.`, 'ok', 6000);
    await carregar();
    preencher(null);
  };
  btnExcluir.addEventListener('click', async () => {
    if (!atual) return;
    if (!(await confirmar(`Excluir a situação ${atual.descricao} (${atual.codigo})?\n\nOs registros antigos não mudam. Se só não quiser mais usar, prefira desmarcar "Ativo".`, 'Excluir situação'))) return;
    const r = await comEspera(() => chamar<string>('cad:excluirSituacao', atual!.id));
    if (r) { toast(r, 'ok'); await carregar(); preencher(null); }
  });
  busca.addEventListener('input', desenhar);
  codigo.addEventListener('input', atualizarPrevia);
  descricao.addEventListener('input', atualizarPrevia);

  const form = h('div', { class: 'cad-form' },
    tituloForm,
    h('div', { class: 'cad-linha' }, campo('Código', codigo), campo('Descrição', descricao)),
    previa,
    campo('Conta nos filtros como', grupo),
    h('div', { class: 'ajuda' }, 'Promessa: o registro com esta situação e com data na "Próxima cobrança" entra nas promessas (cumpridas, quebradas, promessas para hoje). Acordo e Negociação: usados pelos botões "Com acordo" e "Negociação", pelos cards da supervisão e pela régua, que não cobra quem está nessas situações.'),
    h('label', { class: 'check' }, ativo, 'Ativa (aparece no formulário de registro)'),
    h('div', { class: 'cad-botoes' },
      btnExcluir, h('span', { class: 'espaco' }),
      h('button', { class: 'btn', onclick: () => preencher(null) }, 'Limpar'),
      h('button', { class: 'btn btn-verde', onclick: () => void salvar() }, 'Salvar')));

  m.corpo.append(
    h('div', { class: 'barra-acoes' }, busca, h('span', { class: 'espaco' }),
      h('button', { class: 'btn', title: 'Cria as situações mais usadas que faltam e coloca todas na ordem padrão (nada é apagado)', onclick: async () => {
        if (!(await confirmar('Aplicar as situações padrão?\n\nAs mais usadas ficam no topo, nesta ordem: Em cobrança, Negociação em andamento, Promessa de pagamento, Acordo fechado, Aguardando comprovante, Boleto atualizado enviado, Pago - aguardando baixa, Contestação do débito, Cliente não localizado, Recusa de pagamento, Encaminhado ao jurídico, Negativado ou protestado.\n\nAs que já existem com nome parecido só mudam de posição; as que faltam são criadas. Nenhuma é apagada.', 'Situações padrão', 'Aplicar', 'Voltar'))) return;
        const r = await comEspera(() => chamar<string>('cad:situacoesPadrao'));
        if (r) { toast(r, 'ok', 7000); await carregar(); }
      } }, 'Aplicar ordem padrão'),
      h('button', { class: 'btn btn-primario', onclick: () => preencher(null) }, 'Nova situação')),
    h('div', { class: 'cad-grade' }, area, form),
    h('p', { class: 'ajuda' }, 'Clique numa linha para editar. Use as setas para mudar a ordem em que as situações aparecem no registro de cobrança.'));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  preencher(null);
  await carregar();
}
