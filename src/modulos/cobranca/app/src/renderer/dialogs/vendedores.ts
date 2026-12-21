// Aviso diário aos vendedores: cadastro dos vendedores, configuração, prévia e envio manual.
import type { CodigoSemCadastro, ConfigVendedores, LinhaVendedor, Vendedor } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, confirmar, h, inteiro, limpar, modal, moeda, tabela, toast } from '../ui.js';

interface Tela { config: ConfigVendedores; previa: LinhaVendedor[]; cadastro: Vendedor[]; empresas: string[]; semCadastro: CodigoSemCadastro[] }

const SITUACAO: Record<string, [string, string]> = {
  OK: ['recebe', 'st-ok'], SEM_EMAIL: ['sem e-mail: não recebe', 'st-erro'], INATIVO: ['inativo: não recebe', 'st-cancelada'], SEM_CADASTRO: ['código sem cadastro', 'st-erro'],
};

export async function telaVendedores(): Promise<void> {
  let d = await comEspera(() => chamar<Tela>('vend:tela'), 'Montando a lista dos vendedores...');
  if (!d) return;
  const c = d.config;
  const m = modal('Vendedores e aviso aos vendedores', { largura: 'min(1150px, 97vw)', classe: 'modal-auto' });
  const ent = (v: string, extra: Record<string, string> = {}) => { const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement; i.value = v; return i; };

  // ---------------- cadastro ----------------
  const areaCad = h('div');
  const areaSem = h('div');
  const nome = ent('', { placeholder: 'Nome do vendedor', style: 'text-transform:uppercase' });
  const email = ent('', { placeholder: 'vendedor@empresa.com' });
  const ativoV = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const codigos: Record<string, HTMLInputElement> = {};
  let editando: Vendedor | null = null;
  let irParaCadastro = () => {};
  let aoRecarregar = () => {};
  const tituloForm = h('div', { class: 'cad-form-titulo' }, 'Novo vendedor');
  const limparForm = () => {
    editando = null; tituloForm.textContent = 'Novo vendedor';
    nome.value = ''; email.value = ''; ativoV.checked = true;
    for (const i of Object.values(codigos)) i.value = '';
  };
  const editar = (v: Vendedor) => {
    editando = v; tituloForm.textContent = `Editando ${v.nome}`;
    nome.value = v.nome; email.value = v.email; ativoV.checked = v.ativo;
    for (const [e, i] of Object.entries(codigos)) i.value = v.codigos[e] ?? '';
    nome.focus();
  };
  const recarregar = async () => {
    const n = await comEspera(() => chamar<Tela>('vend:tela'), 'Atualizando...');
    if (n) { d = n; desenharCadastro(); desenharPrevia(); aoRecarregar(); }
  };
  const desenharCadastro = () => {
    for (const e of d!.empresas) if (!codigos[e]) codigos[e] = ent('', { placeholder: 'código', style: 'width:110px' });
    limpar(areaCad).append(d!.cadastro.length ? tabela<Vendedor>([
      { titulo: 'Vendedor', valor: (v) => h('strong', null, v.nome) },
      { titulo: 'E-mail', valor: (v) => v.email || h('span', { class: 'status st-erro' }, 'sem e-mail') },
      ...d!.empresas.map((e) => ({ titulo: `Código ${e}`, classe: 'c', valor: (v: Vendedor) => v.codigos[e] || '-' })),
      { titulo: 'Situação', classe: 'c', valor: (v) => h('span', { class: `status ${v.ativo ? 'st-ok' : 'st-cancelada'}` }, v.ativo ? 'ativo' : 'inativo') },
      { titulo: '', classe: 'c', valor: (v) => h('span', null,
        h('button', { class: 'btn btn-mini', onclick: () => editar(v) }, 'Editar'), ' ',
        h('button', { class: 'btn btn-mini', title: v.ativo ? 'Saiu da empresa: para de receber o aviso' : 'Voltar a receber o aviso', onclick: async () => {
          const r = await comEspera(() => chamar<string>('vend:salvarVendedor', { ...v, ativo: !v.ativo }));
          if (r) { toast(`${v.nome} ${v.ativo ? 'inativado' : 'reativado'}.`, 'ok'); await recarregar(); }
        } }, v.ativo ? 'Inativar' : 'Reativar'), ' ',
        h('button', { class: 'btn btn-mini', style: 'color:var(--perigo)', onclick: async () => {
          if (!(await confirmar(`Excluir o vendedor ${v.nome}? Os títulos dele passam a aparecer como "código sem cadastro".`, 'Excluir vendedor', 'Excluir', 'Voltar'))) return;
          const r = await comEspera(() => chamar<string>('vend:excluirVendedor', v.id));
          if (r) { toast(r, 'ok'); if (editando?.id === v.id) limparForm(); await recarregar(); }
        } }, 'Excluir')) },
    ], d!.cadastro) : h('div', { class: 'vazio' }, 'Nenhum vendedor cadastrado ainda.'));
    limpar(areaSem);
    if (!d!.semCadastro.length) areaSem.append(h('div', { class: 'vazio' }, 'Todos os códigos de vendedor do Contas a Receber estão cadastrados.'));
    if (d!.semCadastro.length) {
      // uma linha por código; no cabeçalho, um grupo de colunas por empresa (vazio onde o código não existe)
      const emps = d!.empresas;
      const COLS: [string, (v: NonNullable<CodigoSemCadastro['porEmpresa'][string]>) => string, string][] = [
        ['Clientes', (v) => inteiro(v.clientes), 'c'],
        ['Original', (v) => moeda(v.original), 'd'],
        ['Juros', (v) => moeda(v.juros), 'd'],
        ['Multa', (v) => moeda(v.multa), 'd'],
        ['Atraso', (v) => `${v.maiorAtraso} d`, 'c'],
        ['Valor atual', (v) => moeda(v.atual), 'd'],
      ];
      const thead = h('thead', null,
        h('tr', { class: 'cab1' },
          h('th', { rowspan: '2' }, 'Código'),
          ...emps.map((e) => h('th', { colspan: String(COLS.length), class: 'c th-empresa' }, e)),
          h('th', { rowspan: '2', class: 'd' }, 'Total atual'),
          h('th', { rowspan: '2' }, '')),
        h('tr', { class: 'cab2' }, ...emps.flatMap((_, i) => COLS.map(([t, , cl], j) => h('th', { class: `${cl}${j === 0 && i > 0 ? ' sep-emp' : ''}` }, t)))));
      const tbody = h('tbody', null, ...d!.semCadastro.map((x) => h('tr', null,
        h('td', null, h('strong', null, x.codigo)),
        ...emps.flatMap((e, i) => {
          const v = x.porEmpresa[e];
          return COLS.map(([, f, cl], j) => h('td', { class: `${cl}${j === 0 && i > 0 ? ' sep-emp' : ''}` }, v ? (j === 5 ? h('strong', null, f(v)) : f(v)) : ''));
        }),
        h('td', { class: 'd' }, h('strong', null, moeda(x.atual))),
        h('td', { class: 'c' }, h('button', { class: 'btn btn-mini', title: 'Preenche o código nas empresas onde ele aparece. Confira: o mesmo número em empresas diferentes pode ser de vendedores diferentes.', onclick: () => {
          if (!editando) limparForm();
          for (const e of Object.keys(x.porEmpresa)) {
            const i = codigos[e];
            if (i && !i.value.split(',').map((y) => y.trim()).includes(x.codigo)) i.value = i.value ? `${i.value},${x.codigo}` : x.codigo;
          }
          irParaCadastro();
          nome.focus();
        } }, 'Cadastrar'))))) ;
      areaSem.append(h('div', { class: 'rolagem', style: 'max-height:55vh' }, h('table', { class: 'tabela tabela-codigos' }, thead, tbody)),
        h('p', { class: 'ajuda' }, 'Original + juros + multa = valor atual. Atraso = o maior atraso dos títulos daquele código na empresa. O mesmo número de código em empresas diferentes pode ser de vendedores diferentes: confira antes de salvar.'));
    }
  };
  const formCad = h('div', { class: 'cad-form', style: 'margin-top:10px' },
    tituloForm,
    h('div', { class: 'integ-linha' }, campo('Nome', nome), campo('E-mail (para o aviso)', email),
      h('label', { class: 'check', style: 'align-self:end' }, ativoV, ' Ativo')),
    h('div', { class: 'integ-linha', id: 'vend-codigos' }),
    h('div', { class: 'ajuda' }, 'Código do vendedor em cada empresa: o mesmo que está gravado no Contas a Receber. Se ele tiver mais de um código na mesma empresa, separe por vírgula. Inativo = saiu da empresa, não recebe o aviso.'),
    h('div', { class: 'auto-botoes' },
      h('button', { class: 'btn', onclick: limparForm }, 'Novo'),
      h('button', { class: 'btn btn-verde', onclick: async () => {
        const v: Vendedor = { id: editando?.id, nome: nome.value, email: email.value, ativo: ativoV.checked, codigos: Object.fromEntries(Object.entries(codigos).map(([e, i]) => [e, i.value])) };
        const r = await comEspera(() => chamar<string>('vend:salvarVendedor', v), 'Salvando...');
        if (r) { toast(r, 'ok'); limparForm(); await recarregar(); }
      } }, 'Salvar vendedor')));

  // ---------------- aviso ----------------
  const ativo = h('input', { type: 'checkbox' }) as HTMLInputElement; ativo.checked = c.ativo;
  const horario = ent(c.horario, { style: 'width:90px', placeholder: '08:00' });
  const dias = ent(String(c.diasAtraso), { type: 'number', min: '1', style: 'width:90px' });
  const bloq = ent(String(c.diasBloqueio), { type: 'number', min: '1', style: 'width:90px' });
  const copia = ent(c.copia, { placeholder: 'opcional: gerente@empresa.com' });
  const area = h('div', { class: 'rolagem', style: 'max-height:58vh' });

  const desenharPrevia = () => {
    const lista = d!.previa;
    const emps = d!.empresas;
    const tot = (x: LinhaVendedor, k: 'aReceber' | 'vencido') => (x.porEmpresa ?? []).reduce((a, e) => a + e[k], 0);
    limpar(area).append(lista.length ? tabela<LinhaVendedor>([
      { titulo: 'Vendedor', valor: (x) => h('div', null, h('strong', null, x.vendedor), x.email ? h('div', { class: 'cinza', style: 'font-size:12px' }, x.email) : null) },
      { titulo: 'Aviso', classe: 'c', valor: (x) => { const [t, k] = SITUACAO[x.situacao ?? 'OK']; return h('span', { class: `status ${k}` }, t); } },
      ...emps.map((e) => ({ titulo: e, classe: 'd', valor: (x: LinhaVendedor) => {
        const p = (x.porEmpresa ?? []).find((y) => y.empresa === e);
        if (!p) return h('span', { class: 'cinza' }, '-');
        return h('div', null,
          h('div', { class: 'cinza', style: 'font-size:12px' }, p.codigo ? `cód. ${p.codigo}` : 'sem código'),
          h('div', null, moeda(p.aReceber)),
          p.vencido ? h('div', { style: 'font-size:12px;color:var(--perigo)' }, `vencido ${moeda(p.vencido)}`) : null);
      } })),
      { titulo: 'Total a receber', classe: 'd', valor: (x) => h('strong', null, moeda(tot(x, 'aReceber'))) },
      { titulo: `Vencido +${d!.config.diasAtraso}d`, classe: 'd', valor: (x) => (x.total ? moeda(x.total) : '-') },
      { titulo: 'Clientes no aviso', classe: 'c', valor: (x) => inteiro(x.clientes.length) },
      { titulo: 'Para bloquear', classe: 'c', valor: (x) => { const n = x.clientes.filter((k) => k.bloquear).length; return n ? h('span', { class: 'status st-erro' }, inteiro(n)) : '-'; } },
      { titulo: 'Principais', valor: (x) => x.clientes.slice(0, 3).map((k) => `${k.cliente} (${k.maiorAtraso} d)`).join(' · ') },
    ], lista) : h('div', { class: 'vazio' }, 'Nenhum título em aberto.'));
  };
  const dados = (): ConfigVendedores => ({
    ativo: ativo.checked, horario: horario.value.trim(), diasAtraso: Number(dias.value) || 5, diasBloqueio: Number(bloq.value) || 30, emails: '', copia: copia.value.trim(),
  });
  const salvar = async () => comEspera(() => chamar<string>('vend:salvar', dados()), 'Salvando...');

  desenharCadastro();
  const boxCodigos = formCad.querySelector('#vend-codigos') as HTMLElement;
  for (const e of d.empresas) boxCodigos.appendChild(campo(`Código na ${e}`, codigos[e]));
  // processos por aba
  type Aba = 'CAD' | 'SEM' | 'RECEBER' | 'AVISO';
  let aba: Aba = 'CAD';
  const abas = h('div', { class: 'hg-operadores', style: 'margin:0 0 12px' });
  const paineis: Record<Aba, HTMLElement> = {
    CAD: h('div', null, areaCad, formCad),
    SEM: h('div', null, h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Códigos de vendedor que existem no Contas a Receber e ainda não estão no cadastro. Clique em "Cadastrar": o código vai para o formulário da aba Cadastro.'), areaSem),
    RECEBER: h('div', null, h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Contas a receber de cada vendedor por empresa (código do vendedor, total em aberto e quanto já está vencido), e o que vai no aviso de hoje.'), area),
    AVISO: h('div', null,
      h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Todo dia útil, cada vendedor ativo e com e-mail recebe os clientes dele com títulos vencidos e a orientação de não vender a prazo para quem passou do limite. Usa o e-mail do sistema (Integrações → E-mail).'),
      h('label', { class: 'auto-liga' }, ativo, h('span', null, 'Enviar o aviso automaticamente nos dias úteis')),
      h('div', { class: 'integ-linha' }, campo('Horário', horario), campo('Avisar a partir de (dias de atraso)', dias), campo('Sugerir bloqueio a partir de (dias)', bloq), campo('Cópia para', copia))),
  };
  const ROT: Record<Aba, () => string> = {
    CAD: () => `Cadastro (${d!.cadastro.length})`,
    SEM: () => `Códigos sem cadastro (${d!.semCadastro.length})`,
    RECEBER: () => 'Contas a receber por vendedor',
    AVISO: () => 'Aviso por e-mail',
  };
  const desenharAbas = () => {
    limpar(abas).append(...(Object.keys(ROT) as Aba[]).map((k) => h('button', { class: `chip${aba === k ? ' ativo' : ''}${k === 'SEM' && d!.semCadastro.length ? ' chip-alerta' : ''}`, onclick: () => irPara(k) }, ROT[k]())));
    for (const k of Object.keys(paineis) as Aba[]) paineis[k].style.display = k === aba ? '' : 'none';
  };
  const irPara = (k: Aba) => { aba = k; desenharAbas(); };
  irParaCadastro = () => irPara('CAD');
  aoRecarregar = desenharAbas;
  m.corpo.append(abas, ...Object.values(paineis));
  desenharAbas();
  m.rodape.append(
    h('button', { class: 'btn', onclick: async () => {
      if (!(await salvar())) return;
      await recarregar();
      if (!(await confirmar('Enviar o aviso agora para os vendedores ativos com e-mail?', 'Enviar agora', 'Enviar', 'Voltar'))) return;
      const r = await comEspera(() => chamar<string>('vend:enviar'), 'Enviando...');
      if (r) toast(r, 'ok');
    } }, 'Salvar e enviar agora'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-primario', onclick: async () => { const r = await salvar(); if (r) { toast(r, 'ok'); m.fechar(); } } }, 'Salvar'));
  desenharPrevia();
}
