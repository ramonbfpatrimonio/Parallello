// Caixas da supervisão: não atendidos, configurações, usuários e importação.
import type { CampoConfig, Configuracoes, NaoAtendido, Perfil, ResultadoImportacao, Usuario } from '../../shared/types.js';
import { chamar, enviarArquivo } from '../api.js';
import { carregarNiveis } from './classAtraso.js';
import { alerta, anexar, campo, comEspera, confirmar, h, imprimir, limpar, modal, selecao, tabela, toast } from '../ui.js';

// ---------- não atendidos ----------
export async function naoAtendidos(aoTerminar: () => void): Promise<void> {
  const ops = await comEspera(() => chamar<string[]>('tarefas:operadores'));
  if (!ops) return;
  const m = modal('Clientes que não atendem ligação', { largura: '1000px' });
  const minimo = h('input', { class: 'campo', type: 'number', min: 1, value: '2', style: 'width:80px' });
  const periodo = selecao(['Últimos 7 dias', 'Últimos 15 dias', 'Últimos 30 dias', 'Todo o histórico'], 'Últimos 30 dias');
  const area = h('div', { class: 'rolagem', style: 'max-height:50vh' });
  const info = h('div', { class: 'total-linha' }, 'Ligações sem atendimento contadas depois do último atendimento do cliente.');
  const op = selecao(ops, '', 'Escolha o operador');
  const marcados = new Map<string, number>();
  let dados: NaoAtendido[] = [];
  let atual: HTMLElement = h('div');

  const dias = () => ({ 'Últimos 7 dias': 7, 'Últimos 15 dias': 15, 'Últimos 30 dias': 30 } as Record<string, number>)[periodo.value] ?? 0;
  const desenhar = () => {
    atual = tabela<NaoAtendido>([
      { titulo: '', valor: (x) => {
        const c = h('input', { type: 'checkbox', checked: marcados.has(x.codigo) });
        c.addEventListener('change', () => { if (c.checked) marcados.set(x.codigo, x.tentativas); else marcados.delete(x.codigo); });
        return c;
      }, classe: 'c' },
      { titulo: 'Código', valor: (x) => x.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (x) => x.cliente },
      { titulo: 'Tentativas', valor: (x) => x.tentativas, classe: 'c' },
      { titulo: 'Última tentativa', valor: (x) => x.ultimaTentativa, classe: 'c' },
      { titulo: 'Último operador', valor: (x) => x.ultimoOperador },
      { titulo: 'Tarefa aberta com', valor: (x) => x.tarefaCom },
    ], dados, { classeLinha: (x) => (x.tentativas >= 5 ? 'linha-vermelha' : x.tentativas >= 3 ? 'linha-amarela' : '') });
    limpar(area).appendChild(atual);
    info.textContent = `${dados.length} cliente(s) que não atenderam ${minimo.value} ou mais ligações.`;
  };
  const analisar = async () => {
    const r = await comEspera(() => chamar<NaoAtendido[]>('sup:naoAtendidos', parseInt(minimo.value, 10) || 2, dias()));
    if (!r) return;
    dados = r; marcados.clear(); desenhar();
  };
  m.corpo.append(
    h('div', { class: 'barra-acoes' }, campo('Mínimo de tentativas', minimo), campo('Período', periodo),
      h('button', { class: 'btn btn-primario', style: 'align-self:flex-end', onclick: () => void analisar() }, 'Analisar'),
      h('button', { class: 'btn', style: 'align-self:flex-end', onclick: () => { dados.forEach((x) => marcados.set(x.codigo, x.tentativas)); desenhar(); } }, 'Marcar todos'),
      h('button', { class: 'btn', style: 'align-self:flex-end', onclick: () => { marcados.clear(); desenhar(); } }, 'Desmarcar')),
    area, info, campo('Direcionar para o operador', op));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => imprimir('Clientes que não atendem ligação', atual, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      if (!op.value) return void alerta('Escolha o operador.', 'Direcionar');
      if (!marcados.size) return void alerta('Marque pelo menos um cliente.', 'Direcionar');
      if (!(await confirmar(`Criar ${marcados.size} tarefa(s) "Retentar contato" para ${op.value}?`))) return;
      const itens = [...marcados].map(([codigo, tentativas]) => ({ codigo, tentativas }));
      const r = await comEspera(() => chamar<string>('sup:direcionar', itens, op.value));
      if (r) { await alerta(r, 'Direcionar'); aoTerminar(); await analisar(); }
    } }, 'Direcionar'));
  await analisar();
}

// ---------- configurações ----------
function controle(c: CampoConfig): { ctl: HTMLInputElement | HTMLSelectElement; lista: HTMLElement | null } {
  if (c.opcoes) {
    const v = c.valor.toUpperCase() === 'NAO' ? 'NÃO' : c.valor;
    return { ctl: selecao(c.opcoes, v), lista: null };
  }
  const i = h('input', { class: 'campo', value: c.valor, type: c.senha ? 'password' : 'text' });
  if (!c.sugestoes) return { ctl: i, lista: null };
  const id = 'sug-' + c.chave.replace(/\W/g, '');
  i.setAttribute('list', id);
  return { ctl: i, lista: h('datalist', { id }, c.sugestoes.map((x) => h('option', { value: x }))) };
}

// Cada campo continua gravado no grupo de sempre (FINANCEIRO, DISTRIBUICAO, METAS);
// aqui só muda a arrumação: separados pela tela do sistema em que fazem efeito.
type Bloco = { titulo: string; campos: [string, string?][]; modo?: 'EMPRESA' | 'EQUIPE' };   // modo: bloco de uma das duas regras de distribuição   // [chave gravada, nome mostrado]
type Secao = { id: string; titulo: string; onde: string; blocos: Bloco[] };
const SECOES_CONFIG: Secao[] = [
  { id: 'operador', titulo: 'Tela do operador', onde: 'O que o operador vê no painel e os avisos que aparecem para ele enquanto cobra.', blocos: [
    { titulo: 'Lembretes de agendamento', campos: [
      ['Lembrete de agendamento na tela do operador', 'Avisar os agendamentos do dia'],
      ['Lembrete: minutos antes do horário', 'Avisar quantos minutos antes'],
      ['Lembrete: repetir a cada (minutos)', 'Repetir o aviso a cada (minutos)'],
      ['Lembrete de agendamento sem hora', 'Agendamento sem hora'],
    ] },
    { titulo: 'Lembretes de promessas e acordos', campos: [
      ['Lembrete de promessas e acordos do dia', 'Avisar promessas e parcelas do dia'],
      ['Avisar pagamentos dos clientes cobrados', 'Avisar os pagamentos de hoje dos clientes cobrados'],
      ['Lembrete de promessas e acordos: avisar de novo às', 'Avisar de novo às (hh:mm)'],
    ] },
    { titulo: 'Pagos, aguardando baixa (comprovantes)', campos: [
      ['Comprovante: dias para esperar a baixa', 'Dias sem cobrar esperando a baixa no ERP'],
      ['Extrato: valor para o supervisor confirmar (R$)', 'Pago "conferido no extrato" a partir de (R$): supervisor confirma'],
    ] },
    { titulo: 'Painel e registro', campos: [
      ['Ocultar cards de supervisão no painel do operador', 'Esconder os números gerais da carteira do operador'],
      ['Codigos de nao atendimento', 'Resultados que contam como "não atendeu"'],
    ] },
  ] },
  { id: 'distribuicao', titulo: 'Distribuição de tarefas', onde: 'Como o sistema escolhe os clientes e reparte as tarefas entre os operadores (Supervisão → Tarefas → Distribuir agora).', blocos: [
    { titulo: 'Automático ou manual', campos: [
      ['Regra de distribuição', 'Como distribuir as tarefas'],
    ] },
    { titulo: 'Manual · Quando distribuir', modo: 'EMPRESA', campos: [
      ['Distribuição automática'],
      ['Horário da distribuição automática', 'Horário (no modo HORARIO)'],
      ['Modo de distribuição', 'Como repartir entre os operadores'],
      ['Prioridade de distribuição', 'Quem vai primeiro'],
    ] },
    { titulo: 'Manual · Quais clientes entram', modo: 'EMPRESA', campos: [
      ['Dias mínimos de atraso'],
      ['Dias máximos de atraso (0 = sem limite)', 'Dias máximos de atraso'],
      ['Valor mínimo vencido (R$)'],
      ['Faixas incluídas', 'Faixas de atraso incluídas'],
      ['Mínimo de dias sem cobrança'],
      ['Ignorar clientes com agendamento futuro'],
      ['Ignorar títulos protestados'],
    ] },
    { titulo: 'Manual · Quantidade e prazo', modo: 'EMPRESA', campos: [
      ['Capacidade padrão por operador', 'Tarefas abertas por operador (padrão)'],
      ['Máximo de tarefas novas por distribuição (0 = sem limite)', 'Máximo de tarefas novas por vez'],
      ['Prazo da tarefa (dias)'],
    ] },
    { titulo: 'Manual · Conclusão e devolução', modo: 'EMPRESA', campos: [
      ['Concluir tarefa ao registrar cobrança'],
      ['Devolver tarefas de operador inativo'],
      ['Devolver tarefas com prazo vencido'],
    ] },
    { titulo: 'Automático · Quando e quanto', modo: 'EQUIPE', campos: [
      ['Equipe: horário da distribuição', 'Horário da distribuição (todo dia)'],
      ['Equipe: operadores na equipe pequena (até)', 'Equipe pequena: até quantos operadores'],
      ['Equipe: quantidade por operador', 'Quantidade de tarefas por operador'],
      ['Equipe: quantidade fixa por operador', 'Quantidade fixa (ou sem meta)'],
    ] },
    { titulo: 'Automático · Ciclo da carteira (todos recebem ligação dentro dele)', modo: 'EQUIPE', campos: [
      ['Equipe: ciclo começa no dia', 'Ciclo começa no dia'],
      ['Equipe: ciclo termina no dia', 'Ciclo termina no dia'],
      ['Equipe: cobra aos sábados', 'Cobra aos sábados'],
      ['Equipe: dias sem cobrança no ciclo', 'Dias sem cobrança (feriados, folgas)'],
    ] },
    { titulo: 'Automático · Quem entra na lista (cobertura da carteira)', modo: 'EQUIPE', campos: [
      ['Equipe: parte da lista para os urgentes (%)', 'Parte da lista para os urgentes (%)'],
    ] },
    { titulo: 'Automático · Quais clientes entram', modo: 'EQUIPE', campos: [
      ['Equipe: dias mínimos de atraso', 'Dias mínimos de atraso'],
      ['Equipe: valor mínimo vencido (R$)', 'Valor mínimo vencido (R$)'],
      ['Equipe: dias sem cobrança para voltar à tarefa', 'Dias sem cobrança para voltar à tarefa'],
    ] },
    { titulo: 'Automático · Prazo da tarefa', modo: 'EQUIPE', campos: [
      ['Equipe: 1 operador - prazo (dias)', '1 operador: prazo (dias)'],
      ['Equipe: equipe pequena - prazo (dias)', 'Equipe pequena: prazo (dias)'],
      ['Equipe: por nível - prazo (dias)', 'Equipe grande: prazo (dias)'],
    ] },
  ] },
  { id: 'supervisao', titulo: 'Tela da supervisão', onde: 'Avisos da Visão do dia (aba Hoje → Equipe agora e Precisa de atenção).', blocos: [
    { titulo: 'Operador parado e pausas', campos: [
      ['Supervisão: minutos sem registrar para avisar parado', 'Avisar parado depois de (minutos sem registrar)'],
      ['Supervisão: pausa mínima para mostrar (minutos)', 'Contar como pausa a partir de (minutos)'],
      ['Supervisão: horário de trabalho', 'Horário de trabalho'],
    ] },
  ] },
  { id: 'metas', titulo: 'Metas', onde: 'Aba Mês da supervisão, Metas da equipe e o Meu mês do operador.', blocos: [
    { titulo: 'Recebimento', campos: [
      ['Meta de recebimento do mês (R$)', 'Meta da carteira no mês (R$)'],
      ['Metas por empresa'],
      ['Trabalha aos sábados', 'Sábado conta como dia útil'],
    ] },
    { titulo: 'Por operador', campos: [
      ['Meta de ligações por dia (por operador)', 'Ligações por dia (todos)'],
      ['Metas de ligações por operador', 'Ligações por dia (exceções)'],
      ['Meta de recuperação por operador (R$ no mês)', 'Recuperação no mês (todos, R$)'],
      ['Metas de recuperação por operador', 'Recuperação no mês (exceções)'],
      ['Dias para atribuir o recebimento ao operador', 'Crédito do pagamento ao operador (dias)'],
    ] },
  ] },
  { id: 'acordos', titulo: 'Promessas e acordos', onde: 'Registro de cobrança (promessa) e o simulador de acordo do operador.', blocos: [
    { titulo: 'Promessa de pagamento', campos: [
      ['Códigos de promessa de pagamento', 'Resultados que contam como promessa'],
      ['Tolerância da promessa (dias)'],
    ] },
    { titulo: 'Limites de desconto (simulador de acordo e isenção no Já pagou)', campos: [
      ['Acordo: desconto máximo em juros (%)', 'Desconto máximo nos juros (%) · acordo e isenção no Já pagou'],
      ['Acordo: desconto máximo em multa (%)', 'Desconto máximo na multa (%) · acordo e isenção no Já pagou'],
      ['Acordo: desconto máximo no valor original (%)', 'Desconto máximo no valor original (%)'],
      ['Acordo: máximo de parcelas', 'Máximo de parcelas'],
      ['Acordo: valor mínimo da parcela (R$)', 'Valor mínimo da parcela (R$)'],
      ['Acordo: juros do parcelamento (% ao mês)', 'Juros do parcelamento (% ao mês)'],
      ['Acordo: prazo máximo da primeira parcela (dias)', 'Prazo máximo da 1ª parcela (dias)'],
      ['Acordo: dias de atraso para considerar quebrado', 'Acordo quebrado depois de (dias de atraso)'],
    ] },
  ] },
  { id: 'cliente', titulo: 'Mensagens ao cliente', onde: 'Rodapé do e-mail e do WhatsApp de cobrança e o PIX enviado ao cliente.', blocos: [
    { titulo: 'Contato do financeiro', campos: [
      ['Nome do setor'], ['E-mail do financeiro'], ['Telefone / WhatsApp do financeiro'], ['Horário de atendimento'], ['Mensagem adicional'],
    ] },
    { titulo: 'Dados bancários', campos: [
      ['Incluir dados bancários', 'Mostrar dados bancários na mensagem'],
      ['Banco'], ['Agência'], ['Conta'], ['Tipo de conta'], ['Titular'], ['CNPJ do titular'],
    ] },
    { titulo: 'PIX', campos: [
      ['Chave PIX'], ['Tipo da chave PIX'], ['Cidade do PIX'], ['Validade do PIX (dias)'], ['PIX com valor', 'PIX já com o valor da dívida'],
      ['Exibir chave PIX', 'Mostrar a chave PIX'], ['Exibir PIX Copia e Cola', 'Mostrar o PIX Copia e Cola'], ['Exibir QR Code PIX', 'Mostrar o QR Code'],
    ] },
  ] },
  { id: 'seguranca', titulo: 'Segurança', onde: 'Vale para todas as telas, de todos os usuários.', blocos: [
    { titulo: 'Sessão', campos: [
      ['Sair sozinho depois de (minutos parado)', 'Sair sozinho depois de (minutos sem mexer)'],
    ] },
  ] },
];

const semAcento = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export async function configuracoes(): Promise<void> {
  const cfg = await comEspera(() => chamar<Configuracoes>('cfg:ler'));
  if (!cfg) return;
  const m = modal('Configurações', { largura: '1040px', classe: 'cfg-modal' });
  // cada campo lembra de qual grupo veio, para gravar no mesmo lugar
  const origem = new Map<string, { c: CampoConfig; grupo: 'fin' | 'dist' | 'metas' }>();
  cfg.financeiro.forEach((c) => origem.set(c.chave, { c, grupo: 'fin' }));
  cfg.distribuicao.forEach((c) => origem.set(c.chave, { c, grupo: 'dist' }));
  (cfg.metas ?? []).forEach((c) => origem.set(c.chave, { c, grupo: 'metas' }));
  const ctl = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const usados = new Set<string>();
  const secoes = SECOES_CONFIG.map((s) => ({ ...s, blocos: s.blocos.map((b) => ({ ...b, campos: b.campos.filter(([k]) => origem.has(k)) })).filter((b) => b.campos.length) }));
  // campo novo que ainda não tem lugar na arrumação: aparece em "Outros"
  SECOES_CONFIG.forEach((s) => s.blocos.forEach((b) => b.campos.forEach(([k]) => usados.add(k))));
  const sobra = [...origem.keys()].filter((k) => !usados.has(k));
  if (sobra.length) secoes.push({ id: 'outros', titulo: 'Outros', onde: 'Configurações gerais.', blocos: [{ titulo: 'Outros', campos: sobra.map((k) => [k] as [string]) }] });

  const linhas: { el: HTMLElement; texto: string; secao: string }[] = [];
  const navs = new Map<string, HTMLElement>();
  const paineis = new Map<string, HTMLElement>();
  const alteradas = new Set<string>();
  const avisoAlterada = h('span', { class: 'ajuda', style: 'margin-right:auto', hidden: true }, 'Ponto laranja: seção com alteração ainda não salva.');
  const marcarAlterada = (secao: string) => { alteradas.add(secao); navs.get(secao)?.classList.add('alterada'); avisoAlterada.hidden = false; };

  for (const s of secoes) {
    const painel = h('div', { class: 'cfg-painel' },
      h('div', { class: 'cfg-cab' }, h('h3', null, s.titulo), h('p', null, s.onde)),
      ...s.blocos.map((b) => h('section', { class: 'cfg-bloco', 'data-modo': b.modo ?? '' },
        h('h4', null, b.titulo),
        ...b.campos.map(([k, rot]) => {
          const { c } = origem.get(k)!;
          const x = controle(c);
          ctl.set(k, x.ctl);
          x.ctl.addEventListener('input', () => marcarAlterada(s.id));
          x.ctl.addEventListener('change', () => marcarAlterada(s.id));
          const nome = rot ?? k;
          const el = h('div', { class: 'cfg-linha' },
            h('label', { title: rot ? `Nome interno: ${k}` : undefined }, nome),
            h('div', { class: 'cfg-ctl' }, x.ctl, x.lista, c.ajuda ? h('div', { class: 'ajuda' }, c.ajuda) : null));
          linhas.push({ el, texto: semAcento(`${nome} ${k} ${c.ajuda ?? ''} ${b.titulo}`), secao: s.id });
          return el;
        }))));
    paineis.set(s.id, painel);
  }

  // duas regras de distribuição: a escolhida fica ativa; os blocos da outra ficam desligados (campos travados)
  const pDist = paineis.get('distribuicao');
  const selRegra = ctl.get('Regra de distribuição') as HTMLSelectElement | undefined;
  if (pDist && selRegra) {
    const caixa = h('div', { class: 'cfg-padrao' });
    pDist.querySelector('.cfg-bloco')?.after(caixa);
    type Desc = { equipe: boolean; padrao: string; operadores: number; explicacao: string; aviso: string; ultima: string; comoFica: string[] };
    let desc: Desc | null = null;
    const aplicar = () => {
      const equipe = selRegra.value.toUpperCase().startsWith('AUTOM');
      pDist.querySelectorAll<HTMLElement>('.cfg-bloco[data-modo]').forEach((b) => {
        const modo = b.dataset.modo;
        if (!modo) return;
        const ativo = modo === (equipe ? 'EQUIPE' : 'EMPRESA');
        b.classList.toggle('cfg-bloco-off', !ativo);
        b.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach((el) => { el.disabled = !ativo; });
        b.querySelector('.cfg-off-nota')?.remove();
        if (!ativo) b.querySelector('h4')?.after(h('div', { class: 'cfg-off-nota' }, `Desligado: está valendo o ${equipe ? 'AUTOMÁTICO' : 'MANUAL'}.`));
      });
      const eq = desc ? `${desc.operadores} operador${desc.operadores === 1 ? '' : 'es'} ativo${desc.operadores === 1 ? '' : 's'}` : '';
      limpar(caixa).append(...(equipe ? [
        h('b', null, 'Ligado: AUTOMÁTICO · como fica hoje'),
        desc?.comoFica?.length
          ? h('ol', { class: 'cfg-como-fica' }, ...desc.comoFica.map((t) => h('li', null, t)))
          : h('div', { class: 'ajuda' }, 'Calculando...'),
        h('div', { class: 'ajuda' }, `Última distribuição automática: ${desc?.ultima || 'ainda não rodou'}. Mudou o horário? Ela roda no horário novo, mesmo que já tenha rodado hoje. Para rodar na hora: Supervisão → Tarefas → Distribuir agora.`),
        desc?.aviso ? h('div', { class: 'cfg-padrao-aviso' }, desc.aviso) : h('span'),
      ] : [
        h('b', null, 'Ligado: MANUAL'),
        h('div', null, 'A regra de sempre: vale o que estiver nos blocos "Manual" abaixo (quando distribuir, quem entra, quantidade e prazo).'),
        desc ? h('div', { class: 'ajuda' }, `Se ligar o AUTOMÁTICO, hoje (${eq}) ele usaria: ${desc.padrao}.`) : h('span'),
      ]));
    };
    selRegra.addEventListener('change', aplicar);
    aplicar();
    void chamar<Desc>('dist:padrao').then((d) => { desc = d; aplicar(); }).catch(() => undefined);
  }

  const conteudo = h('div', { class: 'cfg-conteudo' });
  const busca = h('input', { class: 'campo cfg-busca', type: 'search', placeholder: 'Procurar configuração', autocomplete: 'off' }) as HTMLInputElement;
  let atual = secoes[0].id;
  const mostrar = (id: string) => {
    atual = id;
    busca.value = '';
    linhas.forEach((l) => { l.el.hidden = false; });
    anexar(limpar(conteudo), paineis.get(id)!);
    paineis.get(id)!.querySelectorAll<HTMLElement>('.cfg-bloco').forEach((b) => { b.hidden = false; });
    navs.forEach((n, k) => n.classList.toggle('ativa', k === id));
    conteudo.scrollTop = 0;
  };
  for (const s of secoes) {
    const qtd = s.blocos.reduce((a, b) => a + b.campos.length, 0);
    const n = h('button', { class: 'cfg-nav-item', onclick: () => mostrar(s.id) }, h('span', null, s.titulo), h('small', null, String(qtd)));
    navs.set(s.id, n);
  }
  // busca: mostra os campos achados de todas as seções, com o nome da seção
  busca.addEventListener('input', () => {
    const t = semAcento(busca.value.trim());
    if (!t) { mostrar(atual); return; }
    limpar(conteudo);
    navs.forEach((n) => n.classList.remove('ativa'));
    let achou = 0;
    for (const s of secoes) {
      const p = paineis.get(s.id)!;
      const minhas = linhas.filter((l) => l.secao === s.id);
      minhas.forEach((l) => { l.el.hidden = !l.texto.includes(t); });
      const vis = minhas.filter((l) => !l.el.hidden).length;
      p.querySelectorAll<HTMLElement>('.cfg-bloco').forEach((b) => { b.hidden = !b.querySelector('.cfg-linha:not([hidden])'); });
      if (vis) { conteudo.appendChild(p); achou += vis; }
    }
    if (!achou) conteudo.appendChild(h('div', { class: 'vazio' }, 'Nenhuma configuração com esse nome.'));
  });

  m.corpo.append(h('div', { class: 'cfg-layout' },
    h('nav', { class: 'cfg-nav' }, busca, ...navs.values(),
      h('p', { class: 'ajuda cfg-nota' }, 'Os operadores (perfil, ativo, capacidade e faixas) ficam em Cadastros → Usuários.')),
    conteudo));
  const ler = (grupo: 'fin' | 'dist' | 'metas') => {
    const r: Record<string, string> = {};
    for (const [k, o] of origem) if (o.grupo === grupo) r[k] = (ctl.get(k)?.value ?? o.c.valor).trim();
    return r;
  };
  m.rodape.append(
    avisoAlterada,
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const r = await comEspera(() => chamar<string>('cfg:salvar', ler('fin'), ler('dist'), cfg.metas ? ler('metas') : undefined), 'Salvando...');
      if (r) { toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
  mostrar(atual);
}

// ---------- usuários ----------
export async function usuarios(): Promise<void> {
  let lista = await comEspera(() => chamar<Usuario[]>('usu:listar'));
  if (!lista) return;
  const m = modal('Cadastro de usuários', { largura: '980px' });
  const area = h('div', { class: 'rolagem', style: 'max-height:40vh' });
  let atual: Usuario | null = null;
  // autocomplete desligado: sem isso o navegador acha que é um login e oferece as "senhas salvas" nos campos
  const nome = h('input', { class: 'campo', autocomplete: 'off', name: 'cad-usuario-nome' });
  const perfil = selecao(['OPERADOR', 'SUPERVISOR', 'AMBOS'], 'OPERADOR');
  const ativo = selecao(['SIM', 'NÃO'], 'SIM');
  const cap = h('input', { class: 'campo', type: 'number', min: 1, value: '30' });
  const niveis = await carregarNiveis();
  const nivel = h('select', { class: 'campo' }, h('option', { value: '' }, 'Nenhum (usa as faixas abaixo)'),
    ...niveis.map((n) => h('option', { value: n.nome }, `${n.nome}${n.classes.length ? ` · ${n.classes.join(', ')}` : ' · todas as faixas'}`))) as HTMLSelectElement;
  const faixas = h('input', { class: 'campo', value: 'TODAS', list: 'lista-faixas', autocomplete: 'off', name: 'cad-usuario-faixas' });
  const senha = h('input', { class: 'campo', type: 'password', autocomplete: 'new-password', name: 'cad-usuario-senha-nova', placeholder: 'em branco = não muda / usuário cria no 1º acesso' });
  const empresas = h('input', { class: 'campo', autocomplete: 'off', name: 'cad-usuario-empresas', placeholder: 'em branco = todas as empresas' }) as HTMLInputElement;
  const bases = ((await chamar<{ nome: string; ativa: boolean }[]>('bases:listar').catch(() => [])) ?? []).filter((b) => b.ativa).map((b) => b.nome);
  const chipsEmp = h('div', { class: 'emp-chips' });
  const desenharChips = () => {
    const sel = new Set(empresas.value.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
    limpar(chipsEmp).append(...bases.map((b) => h('button', { type: 'button', class: `chip${sel.has(b.toUpperCase()) ? ' ativo' : ''}`, onclick: () => {
      sel.has(b.toUpperCase()) ? sel.delete(b.toUpperCase()) : sel.add(b.toUpperCase());
      empresas.value = bases.filter((x) => sel.has(x.toUpperCase())).join(', ');
      desenharChips();
    } }, b)));
  };
  empresas.addEventListener('input', desenharChips);
  const info = h('div', { class: 'ajuda' }, 'Clique num usuário para editar, ou em Novo.');
  const travarFaixas = () => { faixas.disabled = !!nivel.value; faixas.title = nivel.value ? 'Este usuário recebe as faixas do perfil de cobrador' : ''; };
  nivel.addEventListener('change', travarFaixas);
  // SUPERVISOR padrão: nome, ativo e exclusão travados
  const travarPadrao = (padrao: boolean) => {
    nome.disabled = padrao; ativo.disabled = padrao;
    for (const o of Array.from(perfil.options)) o.disabled = padrao && o.value === 'OPERADOR';
    btnExcluir.disabled = padrao;
    btnExcluir.title = padrao ? 'O usuário SUPERVISOR é o padrão do sistema e não pode ser excluído' : '';
  };
  const limparCampos = () => {
    travarPadrao(false);
    atual = null; nome.value = ''; perfil.value = 'OPERADOR'; ativo.value = 'SIM'; cap.value = '30'; faixas.value = 'TODAS'; nivel.value = ''; travarFaixas(); senha.value = ''; empresas.value = ''; desenharChips();
    info.textContent = 'Novo usuário.';
    nome.focus();
  };
  const desenhar = () => {
    limpar(area).appendChild(tabela<Usuario>([
      { titulo: 'Nome', valor: (u) => (u.padrao ? h('span', null, u.nome, ' ', h('span', { class: 'status st-azul', title: 'Usuário padrão do sistema: não pode ser excluído. Senha padrão: pa' }, 'padrão')) : u.nome) },
      { titulo: 'Perfil', valor: (u) => u.perfil, classe: 'c' },
      { titulo: 'Ativo', valor: (u) => (u.ativo ? 'SIM' : 'NÃO'), classe: 'c' },
      { titulo: 'Capacidade', valor: (u) => u.capacidade, classe: 'c' },
      { titulo: 'Perfil de cobrador', valor: (u) => u.nivel || '-', classe: 'c' },
      { titulo: 'Faixas', valor: (u) => (u.nivel ? h('span', { class: 'cinza', title: 'Vale o perfil de cobrador' }, 'pelo perfil') : u.faixas), classe: 'c' },
      ...(bases.length > 1 ? [{ titulo: 'Empresas', valor: (u: Usuario) => u.empresas || 'todas', classe: 'c' }] : []),
      { titulo: 'Senha', valor: (u) => (u.temSenha ? 'definida' : 'criar no 1º acesso'), classe: 'c' },
    ], lista!, { aoClicar: (u, tr) => {
      atual = u; nome.value = u.nome; perfil.value = u.perfil; ativo.value = u.ativo ? 'SIM' : 'NÃO';
      cap.value = String(u.capacidade); faixas.value = u.faixas; nivel.value = u.nivel ?? ''; travarFaixas(); senha.value = ''; empresas.value = u.empresas ?? ''; desenharChips();
      area.querySelectorAll('tr').forEach((x) => x.classList.remove('selecionada'));
      tr.classList.add('selecionada');
      travarPadrao(!!u.padrao);
      info.textContent = u.padrao
        ? `Editando "${u.nome}" — usuário padrão do sistema: não pode ser excluído, inativado nem renomeado. Limpar senha volta para a senha padrão (pa).`
        : `Editando "${u.nome}".`;
    } }));
  };
  const recarregar = async () => { lista = (await comEspera(() => chamar<Usuario[]>('usu:listar'))) ?? lista; desenhar(); };

  const btnExcluir = h('button', { class: 'btn btn-vermelho', onclick: async () => {
    if (!atual) return void alerta('Selecione um usuário na lista.');
    if (atual.padrao) return void alerta('O usuário SUPERVISOR é o padrão do sistema e não pode ser excluído.');
    if (!(await confirmar(`Excluir o usuário "${atual.nome}"?\n\nAs tarefas dele continuam no histórico.`))) return;
    const ok = await comEspera(() => chamar('usu:excluir', atual!.id).then(() => true));
    if (ok) { toast('Usuário excluído.', 'ok'); limparCampos(); await recarregar(); }
  } }, 'Excluir') as HTMLButtonElement;

  m.corpo.append(area,
    h('div', { class: 'grade-3' }, campo('Nome (igual ao usado nas cobranças)', nome), campo('Perfil', perfil), campo('Ativo', ativo),
      campo('Capacidade (tarefas abertas)', cap), campo('Perfil de cobrador', nivel, 'Júnior, pleno, sênior... (Supervisão → Perfis de cobrador)'),
      campo('Faixas que atende', faixas, 'Só sem perfil: TODAS ou lista 1-30, 31-60, 61-90, +90'), campo('Senha', senha)),
    bases.length > 1 ? campo('Empresas que pode ver', h('div', null, empresas, chipsEmp), 'Em branco = todas. O usuário só vê na fila e nas listas os títulos dessas empresas.') : h('span'),
    h('datalist', { id: 'lista-faixas' }, ['TODAS', '1-30', '31-60', '61-90', '+90', '61-90,+90', '1-30,31-60'].map((v) => h('option', { value: v }))),
    info,
    h('p', { class: 'ajuda' }, 'OPERADOR recebe tarefas; SUPERVISOR só acessa a supervisão; AMBOS faz os dois.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: limparCampos }, 'Novo'),
    h('button', { class: 'btn', onclick: async () => {
      if (!atual) return void alerta('Selecione um usuário na lista.');
      const pergunta = atual.padrao ? `Voltar a senha de "${atual.nome}" para a senha padrão (pa)?` : `Apagar a senha de "${atual.nome}"? Ele criará uma nova no próximo acesso.`;
      if (!(await confirmar(pergunta))) return;
      const ok = await comEspera(() => chamar('usu:limparSenha', atual!.id).then(() => true));
      if (ok) { toast(atual.padrao ? 'Senha voltou para a padrão (pa).' : 'Senha apagada.', 'ok'); await recarregar(); }
    } }, 'Limpar senha'),
    btnExcluir,
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const ok = await comEspera(() => chamar('usu:salvar', {
        id: atual?.id, nome: nome.value, perfil: perfil.value as Perfil, ativo: ativo.value === 'SIM',
        capacidade: parseInt(cap.value, 10), faixas: faixas.value, senha: senha.value || undefined, empresas: empresas.value, nivel: nivel.value,
      }).then(() => true));
      if (ok) { toast(`Usuário "${nome.value}" salvo.`, 'ok'); senha.value = ''; m.fechar(); }
    } }, 'Salvar'));
  desenhar();
}

// ---------- importação ----------
export async function importarPlanilha(aoTerminar: () => void): Promise<void> {
  const m = modal('Importar da planilha COBRANCA.xlsm', { largura: '620px' });
  const arquivo = h('input', { class: 'campo', type: 'file', accept: '.xlsm,.xlsx' });
  const resultado = h('div');
  m.corpo.append(
    h('p', null, 'Traz para o banco os usuários (com as senhas), as configurações, o histórico de cobrança, o log de ligações e as tarefas da planilha.'),
    h('p', { class: 'ajuda' }, 'Histórico, ligações e tarefas só são importados se as tabelas do sistema estiverem vazias, para não duplicar. Usuários que já existem não são alterados. Feche a planilha no Excel antes de importar.'),
    h('div', { class: 'barra-acoes' }, arquivo),
    resultado);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const f = arquivo.files?.[0];
      if (!f) return void alerta('Escolha o arquivo da planilha.');
      const r = await comEspera(() => enviarArquivo<ResultadoImportacao>('planilha', f), 'Importando... pode levar alguns minutos.');
      if (!r) return;
      anexar(limpar(resultado),
        h('h4', null, 'Importação concluída'),
        h('ul', null,
          h('li', null, `Usuários novos: ${r.usuarios}`),
          h('li', null, `Configurações financeiras: ${r.financeiro}`),
          h('li', null, `Regras de distribuição: ${r.distribuicao}`),
          h('li', null, `Registros de histórico: ${r.historico}`),
          h('li', null, `Ligações: ${r.ligacoes}`),
          h('li', null, `Tarefas: ${r.tarefas}`)),
        r.avisos.length ? h('div', { class: 'erro-box' }, r.avisos.join('\n')) : null);
      aoTerminar();
    } }, 'Importar'));
}

