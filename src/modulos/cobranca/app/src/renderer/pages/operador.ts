// ============================================================
// PAINEL DO OPERADOR (antiga aba DASHBOARD_OPERADOR)
// ============================================================
import { abrirAjuda } from '../dialogs/ajuda.js';
import type { ClientePainel, ClasseSemCobranca, Filtro, PagamentoRecente, ResultadoPainel, ResumoOperador, Titulo } from '../../shared/types.js';
import { abrirExterno, aoReceberWhats, chamar } from '../api.js';
import { telaRespostas } from '../dialogs/respostas.js';
import { alerta, anexar, card, comEspera, confirmar, dataBR, h, inteiro, limpar, moeda, moedaCurta, num, pct, selecao, toast, secao, docTela, registrarSiglas, filtroTipoDoc, contarTipos, passaTipo, modal, tabela, docEl } from '../ui.js';
import { menuUsuario } from '../menuUsuario.js';
import { abrirMeuDia, iniciarRecados } from '../dialogs/equipe.js';
import { estado, marcarTela, marcaTopo, menuNovaJanela, novaJanela, querNovaJanela, raiz, sair } from '../app.js';
import { trocarSenha } from './login.js';
import { abrirRegistro } from '../dialogs/registro.js';
import { abrirHistorico } from '../dialogs/historico.js';
import { abrirEmailTitulo, abrirEmailTodos, disparoEmail7Dias, disparoEmailVenceHoje } from '../dialogs/email.js';
import { abrirWhatsApp } from '../dialogs/whatsapp.js';
import { resumoAgendamentos, resumoLigacoes } from '../dialogs/resumos.js';
import { escolherColunas, COLUNAS, colunasVisiveis } from '../dialogs/colunas.js';
import { telaSupervisao } from './supervisao.js';
import { cobravelNaTarefa, definirLigacaoContinua, desenharFila, ehMinhaTarefa, ligacaoContinua, ligarAtalhos, limparCacheFila, selecionarNaFila, valorNaLista } from './fila.js';
import { botaoPausa } from '../dialogs/pausa.js';
import { atualizarLembretes, iniciarLembretes, type DestinoLembrete } from '../lembretes.js';

const CORES = {
  azul: '#2F5D8C', vermelho: '#B83B3B', verde: '#1F7A5A', laranja: '#C7782A', cinza: '#5B6B7F', roxo: '#6B4E9B',
  vinho: '#8E2F3C', azulClaro: '#2F6FA8', escuro: '#6E2436', teal: '#2A8C8C', marinho: '#1C2B45', laranjaEsc: '#B5652A',
};

const ROTULO_CLASSE: Record<ClasseSemCobranca, string> = {
  URGENTE: 'Urgente (+13 dias)', CRITICO: 'Crítico (8 a 13 dias)', PRIORIDADE: 'Prioridade (6 a 7 dias)',
  ATENCAO: 'Atenção (4 a 5 dias)', NORMAL: 'Normal (0 a 3 dias)', NUNCA: 'Nunca cobrado',
};

interface EstadoPainel {
  dados: ResultadoPainel | null;
  filtro: Filtro;
  busca: { tipo: string; termo: string } | null;
  classe: ClasseSemCobranca | '';
  minhas: boolean;
  compacto: boolean;
  marcados: Map<string, Set<string>>; // código -> documentos marcados (WhatsApp)
  visao: 'fila' | 'tabela';
  resumo: ResumoOperador | null;      // meu mês, promessas e pagamentos recentes
  tipos: Set<string>;                 // filtro por tipo de documento (sigla); vazio = todos
  cargaErp: string | null;            // tabelas padrão: hora da última carga do ERP
  valorMinhas: number | null;         // valor atualizado das minhas tarefas (o mesmo da lista)
}

const CHAVE_VISAO = 'cobranca.visao';
function visaoSalva(): 'fila' | 'tabela' {
  try { return localStorage.getItem(CHAVE_VISAO) === 'tabela' ? 'tabela' : 'fila'; } catch { return 'fila'; }
}

const ep: EstadoPainel = { dados: null, filtro: 'TODOS', busca: null, classe: '', minhas: false, compacto: true, marcados: new Map(), visao: visaoSalva(), resumo: null, tipos: new Set(), cargaErp: null, valorMinhas: null };

let elCards: HTMLElement;
let elFiltros: HTMLElement;
let elTabela: HTMLElement;
let elInfo: HTMLElement;
let elClasse: HTMLSelectElement | null = null;

export function iniciais(nome: string): string {
  const p = nome.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

let ouvindoWhats = false;

/** Botão "Ver" dos lembretes: abre a lista certa no painel do operador, já no cliente. */
export async function abrirLembrete(destino: DestinoLembrete, codigo?: string): Promise<void> {
  if (!elFiltros?.isConnected) await telaOperador();   // estava na Supervisão
  ep.minhas = false; marcarCardMinhas();
  if (codigo) selecionarNaFila(codigo);
  await carregar(destino);
}

export async function telaOperador(): Promise<void> {
  const s = estado.sessao!;
  if (!ouvindoWhats) {
    ouvindoWhats = true;
    // resposta de cliente no WhatsApp: avisa o operador que cobrou (ou todos, se ninguém cobrou ainda)
    aoReceberWhats((a) => {
      const eu = (estado.sessao?.nome ?? '').toUpperCase();
      if (a.operador && a.operador.toUpperCase() !== eu && !estado.sessao?.ehSupervisor) return;
      toast(`${a.cliente} respondeu no WhatsApp: "${a.texto.slice(0, 120)}${a.texto.length > 120 ? '…' : ''}"`, 'ok', 12000);
      void carregarResumo();
    });
  }
  elCards = h('div', { class: 'cards-area' });
  elFiltros = h('div', { class: 'filtros' });
  elTabela = h('div', { class: 'tabela-area' });
  elInfo = h('div', { class: 'info-linha' });

  // busca única: nome, código, CNPJ/CPF ou documento, filtrando enquanto digita
  const termo = h('input', { class: 'campo campo-busca busca-unica', type: 'search', placeholder: 'Buscar cliente, código, CNPJ ou documento', 'aria-label': 'Buscar cliente' }) as HTMLInputElement;
  const pesquisar = () => {
    ep.busca = termo.value.trim() ? { tipo: 'TUDO', termo: termo.value.trim() } : null;
    desenharTabela();
  };
  let tBusca: number | undefined;
  termo.addEventListener('input', () => { clearTimeout(tBusca); tBusca = window.setTimeout(pesquisar, 250); });
  termo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(tBusca); pesquisar(); } if (e.key === 'Escape') { termo.value = ''; pesquisar(); } });

  const selClasse = h('select', { class: 'campo', title: 'Filtrar por dias sem cobrança' });
  selClasse.addEventListener('change', () => { ep.classe = selClasse.value as ClasseSemCobranca | ''; desenharTabela(); contarFiltros(); });

  const btnVisao = h('button', { class: 'btn' });
  const btnColunas = h('button', { class: 'menu-item', onclick: () => { fecharMenus(); escolherColunas(() => desenharTabela()); } }, 'Colunas da tabela');
  const rotuloVisao = () => { btnVisao.textContent = ep.visao === 'fila' ? 'Ver tabela' : 'Ver fila'; btnVisao.title = ep.visao === 'fila' ? 'Mostrar a tabela completa com todas as colunas' : 'Mostrar a fila de trabalho com o painel do cliente'; btnColunas.style.display = ep.visao === 'fila' ? 'none' : ''; };
  btnVisao.addEventListener('click', () => {
    ep.visao = ep.visao === 'fila' ? 'tabela' : 'fila';
    try { localStorage.setItem(CHAVE_VISAO, ep.visao); } catch { /* sem armazenamento */ }
    rotuloVisao();
    desenharTabela();
  });
  rotuloVisao();

  const elTipos = h('span');
  const montarTipos = () => limpar(elTipos).appendChild(filtroTipoDoc(
    () => contarTipos((ep.dados?.clientes ?? []).flatMap((c) => c.titulos.map((t) => t.documento))), ep.tipos, () => { desenharTabela(); contarFiltros(); }));
  montarTipos();

  // "Filtros ▾": dias sem cobrança e tipo de documento (o botão fica destacado com filtro ligado)
  const numFiltros = h('span', { class: 'btn-num' });
  const btnFiltros = h('button', { class: 'btn btn-menu', 'aria-haspopup': 'true', title: 'Dias sem cobrança e tipo de documento' }, 'Filtros', numFiltros, ' ▾');
  const contarFiltros = () => {
    const n = (ep.classe ? 1 : 0) + (ep.tipos.size ? 1 : 0);
    numFiltros.textContent = n ? String(n) : '';
    btnFiltros.classList.toggle('com-filtro', n > 0);
  };
  const limparTudo = () => {
    termo.value = ''; ep.busca = null; ep.classe = ''; selClasse.value = ''; ep.tipos.clear(); montarTipos(); contarFiltros();
  };
  const popFiltros = h('div', { class: 'menu-pop pop-filtros', hidden: true },
    h('label', { class: 'pop-rot' }, 'Dias sem cobrança'), selClasse,
    h('label', { class: 'pop-rot' }, 'Tipo de documento'), elTipos,
    h('button', { class: 'btn', style: 'margin-top:6px', onclick: () => { limparTudo(); ep.minhas = false; desenharTabela(); marcarCardMinhas(); fecharMenus(); } }, 'Limpar busca e filtros'));
  const item = (rot: string, dica: string, fn: () => void) => h('button', { class: 'menu-item', title: dica, onclick: () => { fecharMenus(); fn(); } }, rot);
  const popMais = h('div', { class: 'menu-pop pop-mais', hidden: true },
    item('Alerta vence hoje', 'Envia o e-mail de aviso para os clientes com títulos que vencem hoje', () => void disparoEmailVenceHoje()),
    item('Alerta 7 dias', 'Envia o e-mail de aviso para os títulos que vencem nos próximos 7 dias', () => void disparoEmail7Dias()),
    h('hr'),
    item('Meu dia', 'O que você fez hoje e o que ficou para o próximo dia útil', () => void abrirMeuDia()),
    item('Resumo de ligações', 'Suas ligações por dia', () => void resumoLigacoes()),
    item('Resumo de agendamentos', 'Seus agendamentos', () => void resumoAgendamentos()),
    h('hr'),
    item('Tela cheia', 'Esconde os indicadores do alto para a lista ficar maior', () => { ep.compacto = !ep.compacto; desenharCards(); }),
    h('hr'),
    (() => {
      const ck = h('input', { type: 'checkbox', checked: ligacaoContinua() }) as HTMLInputElement;
      ck.addEventListener('change', () => { definirLigacaoContinua(ck.checked); toast(ck.checked ? 'Ligação contínua ligada: depois de registrar, o sistema passa para o próximo cliente e liga em 5 segundos.' : 'Ligação contínua desligada.', 'info', 6000); });
      return h('label', { class: 'menu-item menu-check', title: 'Depois de registrar, passa para o próximo cliente e liga em 5 segundos (dá para cancelar). Só com a telefonia pelo computador ligada.' }, ck, ' Ligação contínua');
    })(),
    item('Atalhos de teclado', 'R registrar · L ligar · W WhatsApp · A acordo · P próximo', () => void alerta('R = Registrar cobrança\nL = Ligar para o cliente\nW = WhatsApp\nA = Simular acordo\nP = Próximo cliente\nSeta para baixo / para cima = andar na lista\nCtrl+Enter = salvar o registro\n? = mostrar esta lista\n\nOs atalhos não funcionam enquanto você digita num campo.', 'Atalhos de teclado')),
    btnColunas);
  const btnMais = h('button', { class: 'btn btn-menu', 'aria-haspopup': 'true', title: 'Alertas por e-mail, resumos e tela cheia' }, 'Mais ▾');
  const fecharMenus = () => { popFiltros.hidden = true; popMais.hidden = true; };
  const abrirMenu = (pop: HTMLElement) => (e: Event) => { e.stopPropagation(); const ia = pop.hidden; fecharMenus(); pop.hidden = !ia; };
  btnFiltros.addEventListener('click', abrirMenu(popFiltros));
  btnMais.addEventListener('click', abrirMenu(popMais));
  popFiltros.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', fecharMenus);
  limparFiltrosTela = () => { limparTudo(); };

  const barra = h('div', { class: 'barra-acoes barra-nova' },
    h('button', { class: 'btn btn-verde', onclick: () => void carregar(ep.filtro === 'AGENDADOS' || ep.filtro.startsWith('PROMESSAS') || ep.filtro.startsWith('ACORDOS ') ? 'TODOS' : ep.filtro) }, 'Atualizar'),
    termo,
    h('span', { class: 'menu-ancora' }, btnFiltros, popFiltros),
    elInfo,
    h('span', { class: 'espaco' }),
    btnVisao,
    h('span', { class: 'menu-ancora' }, btnMais, popMais),
  );
  contarFiltros();

  const topo = h('div', { class: 'topo' },
    marcaTopo('Painel do operador'),
    h('div', { class: 'topo-acoes' },
      botaoPausa(),
      s.ehSupervisor ? h('button', { class: 'btn btn-roxo', title: 'Ctrl+clique: abrir numa janela nova', onclick: (e: MouseEvent) => (querNovaJanela(e) ? novaJanela('supervisao') : void telaSupervisao()) }, 'Supervisão') : null,
      h('button', { class: 'btn btn-fantasma', title: 'Abre outra janela do sistema: com este usuário ou com outro (ex.: operador)', onclick: (e: MouseEvent) => menuNovaJanela(e.currentTarget as HTMLElement, 'operador') }, '⧉ Nova janela ▾'),
      h('button', { class: 'btn btn-fantasma btn-ajuda', title: 'Tire dúvidas sobre o sistema (F1)', onclick: () => void abrirAjuda() }, '? Ajuda'),
      menuUsuario(s.nome)));

  limpar(raiz()).appendChild(h('div', { class: 'tela' }, topo, h('div', { class: 'conteudo' }, elCards, elFiltros, barra, elTabela)));
  marcarTela('operador', 'Painel do operador');
  ligarAtalhos();
  elClasse = selClasse;
  await carregar('TODOS');
  // lembretes (agendamento, promessa, acordo): o botão abre a lista certa, já no cliente
  iniciarLembretes(abrirLembrete);
  iniciarRecados();
}

export async function carregar(filtro: Filtro): Promise<void> {
  const r = await comEspera(() => chamar<ResultadoPainel>('painel:carregar', filtro), 'Consultando o banco...');
  if (!r) return;
  estado.travaTarefa = r.travaTarefa !== false;
  // no modo agendados os indicadores não mudam (igual à planilha)
  if (!r.kpis && ep.dados?.kpis) r.kpis = { ...ep.dados.kpis };
  // na lista de agendados, a contagem é a própria lista (cai a cada registro)
  if (filtro === 'AGENDADOS' && r.kpis) r.kpis.agendamentosHoje = r.clientes.length;
  registrarSiglas(r.clientes.flatMap((c) => c.titulos));
  void chamar<{ modo: string; ultima: string | null }>('erp:ultimaCarga').then((c) => { ep.cargaErp = c?.modo === 'PADRAO' ? c.ultima : null; }).catch(() => undefined);
  ep.dados = r;
  ep.filtro = filtro;
  // card "Minhas tarefas": o mesmo valor da lista (atualizado com juros e multa, só títulos vencidos);
  // só dá para calcular quando a carteira inteira veio (Todas)
  if (filtro === 'TODOS') {
    const eu = estado.sessao?.nome ?? '';
    const minhas = r.clientes.filter((c) => ehMinhaTarefa(c, eu));
    ep.valorMinhas = minhas.length ? minhas.reduce((a, c) => a + valorNaLista(c, eu, true), 0) : null;
  }
  ep.marcados.clear();
  limparCacheFila();
  desenharCards();
  desenharFiltros();
  desenharTabela();
  if (r.mensagem) toast(r.mensagem, 'info', 7000);
  void carregarResumo();
  void atualizarLembretes();
}

/** "Meu mês", contagem das promessas e pagamentos recentes: carrega depois da fila, sem travar a tela. */
async function carregarResumo(): Promise<void> {
  const r = await chamar<ResumoOperador>('op:resumo').catch(() => null);
  if (!r) return;
  ep.resumo = r;
  avisarPagamentos(r.pagamentos);
  desenharCards();
  desenharFiltros();
  if (ep.visao === 'fila') desenharTabela();
}

/** Um aviso só, resumido, com os pagamentos de HOJE dos clientes que este operador cobrou (cada um uma vez por computador).
 *  Pode ser desligado em Configurações → Tela do operador. A lista dos 7 dias fica em "Pagos (7 dias)". */
function avisarPagamentos(pagos: PagamentoRecente[]): void {
  if (ep.resumo?.avisarPagamentos === false) return;
  const chave = `cob_pagamentos_vistos_${(estado.sessao?.nome ?? '').toUpperCase()}`;
  let vistos: string[] = [];
  try { vistos = JSON.parse(localStorage.getItem(chave) ?? '[]') as string[]; } catch { vistos = []; }
  const ja = new Set(vistos);
  const d = new Date();
  const hoje = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const novos = pagos.filter((p) => p.dataPagamento === hoje && !ja.has(`${p.documento}|${p.dataPagamento}`));
  if (novos.length) {
    const total = novos.reduce((a, p) => a + p.valor, 0);
    const clientes = new Set(novos.map((p) => p.codigo || p.cliente)).size;
    const msg = clientes === 1
      ? `💰 ${novos[0].cliente} pagou ${moeda(total)} hoje${novos.length > 1 ? ` (${novos.length} títulos)` : ` (doc. ${docTela(novos[0].documento)})`}.`
      : `💰 ${clientes} clientes que você cobrou pagaram ${moeda(total)} hoje.`;
    setTimeout(() => toast(msg, 'ok', 12000, { rotulo: 'Ver', fn: () => listaPagamentos() }), 600);
  }
  try { localStorage.setItem(chave, JSON.stringify([...new Set([...vistos, ...pagos.map((p) => `${p.documento}|${p.dataPagamento}`)])].slice(-300))); } catch { /* sem armazenamento */ }
}

function listaPagamentos(): void {
  const pagos = ep.resumo?.pagamentos ?? [];
  const m = modal('Pagamentos dos seus clientes · últimos 7 dias', { largura: '860px' });
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin:0 0 8px' }, 'Títulos pagos depois de você ter registrado a cobrança. Eles já saíram da fila.'),
    pagos.length
      ? h('div', { class: 'rolagem', style: 'max-height:55vh' }, tabela<PagamentoRecente>([
          { titulo: 'Pago em', valor: (p) => p.dataPagamento, classe: 'c' },
          { titulo: 'Cliente', valor: (p) => `${p.codigo} - ${p.cliente}` },
          ...((ep.dados?.bases?.length ?? 0) > 1 ? [{ titulo: 'Empresa', valor: (p: PagamentoRecente) => h('span', { class: 'tag-base' }, p.empresa) }] : []),
          { titulo: 'Documento', valor: (p) => docEl(p.documento) },
          { titulo: 'Valor pago', valor: (p) => moeda(p.valor), classe: 'd' },
        ], pagos))
      : h('div', { class: 'vazio' }, 'Nenhum pagamento dos seus clientes nos últimos 7 dias.'),
    h('div', { class: 'total-linha' }, `${inteiro(pagos.length)} título(s) · ${moeda(pagos.reduce((x, p) => x + p.valor, 0))}`));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}

// ---------- cards ----------
/** Card "Minhas tarefas" fica rosa enquanto o filtro estiver ligado. */
/** Explica ao operador a regra de prioridade da lista de tarefas (botão "Por que esta ordem?"). */
function explicarOrdemTarefas(lista: ClientePainel[]): void {
  const eu = (estado.sessao?.nome ?? '').toUpperCase();
  const minhas = lista.filter((c) => c.tarefaCom.toUpperCase() === eu);
  const urg = minhas.filter((c) => c.tarefaMotivo === 'URGENTE').length;
  const rod = minhas.filter((c) => c.tarefaMotivo === 'RODIZIO').length;
  const man = minhas.filter((c) => c.tarefaMotivo === 'MANUAL').length;
  const m = modal('Como a sua lista de tarefas é montada', { largura: '640px' });
  m.corpo.append(
    h('p', { style: 'margin-top:0' }, `Hoje você tem ${inteiro(minhas.length)} cliente(s) na lista${urg || rod ? `: ${inteiro(urg)} urgente(s), ${inteiro(rod)} de rodízio` : ''}${man ? ` e ${inteiro(man)} colocado(s) pela supervisão` : ''}.`),
    h('ol', { class: 'ordem-ajuda' },
      h('li', null, h('b', null, 'Agendados para hoje vêm primeiro. '), 'São compromissos marcados com o cliente: ligue no horário combinado.'),
      h('li', null, h('b', null, 'Depois, a sua lista na ordem em que o sistema escolheu. '), 'Trabalhe de cima para baixo. A lista intercala dois tipos de cliente:',
        h('ul', null,
          h('li', null, h('span', { class: 'tag-motivo motivo-urgente' }, 'urgente'), ' maior valor × maior chance de pagar (a % verde/amarela). Atraso começando (até 30 dias) pesa mais, porque é quando fica mais fácil receber.'),
          h('li', null, h('span', { class: 'tag-motivo motivo-rodizio' }, 'rodízio'), ' quem está há mais tempo sem contato (quem nunca foi cobrado vem primeiro). Serve para nenhum cliente ficar esquecido: assim toda a carteira recebe ligação dentro do ciclo.'),
          h('li', null, h('span', { class: 'tag-motivo motivo-manual' }, 'manual'), ' colocado pela supervisão.'))),
      h('li', null, h('b', null, 'Ao registrar a cobrança, o cliente sai da lista. '), 'Se você agendar um retorno, ele volta no dia marcado, em "Agendados para hoje".'),
      h('li', null, h('b', null, 'O que não for feito no prazo volta '), 'e entra de novo na lista do próximo dia.')),
    h('p', { class: 'ajuda' }, 'Quer ver por outra ordem? Clique em Cliente, Atraso ou Valor no topo da lista. Clicando de novo inverte; na terceira vez volta para esta ordem.'));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Entendi'));
}

function marcarCardMinhas(): void {
  const c = document.getElementById('card-minhas');
  if (!c) return;
  c.classList.toggle('card-ligado', ep.minhas);
  c.setAttribute('aria-pressed', String(ep.minhas));
  const extra = c.querySelector('.card-extra');
  if (extra) extra.textContent = ep.minhas ? 'filtro ligado · clique para tirar' : 'clique para filtrar';
}

/** Limpa a pesquisa e o filtro de dias sem cobrança (montado junto com a barra). */
let limparFiltrosTela: () => void = () => { ep.busca = null; ep.classe = ''; };

/** Liga/desliga o filtro Minhas tarefas (lista da tarefa sempre completa). */
async function alternarMinhas(): Promise<void> {
  ep.minhas = !ep.minhas;
  if (ep.minhas) {
    // lista da tarefa sempre completa: desliga faixa da régua, chips, pesquisa e dias sem cobrança
    limparFiltrosTela();
    if (ep.filtro !== 'TODOS') await carregar('TODOS');
  }
  desenharTabela(); marcarCardMinhas();
  if (ep.minhas && !(ep.dados?.meus.pendentes ?? 0)) toast('Você não tem tarefas pendentes.', 'info');
}

const CHAVE_MES = 'cobranca.meuMesAberto';
function mesAberto(): boolean { try { return localStorage.getItem(CHAVE_MES) === 'sim'; } catch { return false; } }
function definirMesAberto(sim: boolean): void { try { localStorage.setItem(CHAVE_MES, sim ? 'sim' : 'nao'); } catch { /* sem armazenamento */ } }

function desenharCards(): void {
  const d = ep.dados;
  limpar(elCards);
  if (!d || ep.compacto) return;
  const m = d.meus;
  elCards.appendChild(secao('Meus indicadores'));
  elCards.appendChild(h('div', { class: 'cards' },
    card('PRAZO VENCE HOJE', inteiro(m.prazoVenceHoje), '#f1c40f'),
    card('CONCLUÍDAS HOJE', inteiro(m.concluidasHoje), CORES.verde),
    card('MINHAS LIGAÇÕES HOJE', `${m.atendidas} atend. / ${m.naoAtendidas} não atend.`, CORES.cinza),
    (() => {
      const feitas = m.atendidas + m.naoAtendidas;
      if (!m.metaLigacoes) return card('META DE LIGAÇÕES', `${inteiro(feitas)}`, CORES.cinza, 'sem meta definida');
      const perc = (feitas / m.metaLigacoes) * 100;
      const falta = Math.max(0, m.metaLigacoes - feitas);
      const c = card('META DE LIGAÇÕES', `${inteiro(feitas)} de ${inteiro(m.metaLigacoes)}`, perc >= 100 ? CORES.verde : CORES.azulClaro,
        falta ? `faltam ${inteiro(falta)} · ${pct(perc)}` : 'meta do dia batida');
      c.appendChild(h('div', { class: 'meta-barra' }, h('span', { style: `width:${Math.min(100, perc).toFixed(1)}%;background:${perc >= 100 ? '#1F7A5A' : '#2F6FA8'}` })));
      return c;
    })(),
    card('MINHA TAXA DE ATEND.', pct(m.taxa), CORES.laranja),
  ));
  const rs = ep.resumo;
  if (rs) {
    const tx = rs.taxaCumprimento;
    const pago7 = rs.pagamentos.reduce((x, p) => x + p.valor, 0);
    if (!mesAberto()) {
      // fechado: só uma linha com o principal; abre com um clique (a escolha fica guardada neste computador)
      const resp = rs.respostasNaoLidas;
      elCards.appendChild(h('button', { type: 'button', class: `meu-mes-fechado${resp ? ' com-aviso' : ''}`, 'aria-expanded': 'false',
        onclick: () => { definirMesAberto(true); desenharCards(); } },
        h('b', null, `Meu mês · ${rs.mes}`),
        h('span', null, `recuperado ${moeda(rs.recuperado)}`),
        h('span', null, `promessas ${inteiro(rs.cumpridas)} de ${inteiro(rs.promessas)}`),
        resp ? h('span', { class: 'meu-mes-aviso' }, `${inteiro(resp)} resposta(s) no WhatsApp`) : null,
        h('span', { class: 'meu-mes-abrir' }, 'ver detalhes ▾')));
    } else {
    elCards.appendChild(secao(`Meu mês · ${rs.mes}`));
    elCards.appendChild(h('div', { class: 'cards' },
      card('RECUPERADO NO MÊS', moeda(rs.recuperado), CORES.marinho, `${inteiro(rs.titulosRecuperados)} título(s) pagos depois da sua cobrança`),
      card('MINHAS PROMESSAS', `${inteiro(rs.cumpridas)} de ${inteiro(rs.promessas)}`, CORES.azulClaro, `cumpridas · ${inteiro(rs.quebradas)} quebradas · ${inteiro(rs.abertas)} em aberto`),
      card('CUMPRIMENTO', tx === null ? '-' : pct(tx, 0), tx === null ? CORES.cinza : tx >= 70 ? CORES.verde : tx >= 45 ? '#B98A12' : CORES.vermelho, 'cumpridas ÷ (cumpridas + quebradas)'),
      card('PAGOS (7 DIAS)', moeda(pago7), CORES.teal, `${inteiro(rs.pagamentos.length)} título(s) · clique para ver`, listaPagamentos),
      card('RESPOSTAS NO WHATSAPP', inteiro(rs.respostasNaoLidas), rs.respostasNaoLidas ? CORES.verde : CORES.cinza,
        rs.respostasNaoLidas ? 'não lida(s) · clique para ver' : 'nenhuma resposta nova', () => void telaRespostas(() => void carregarResumo())),
      ...(rs.propostas?.length ? [(() => {
        const ag = rs.propostas!.filter((x) => x.status === 'AGUARDANDO').length;
        const rec = rs.propostas!.filter((x) => x.status === 'RECUSADO').length;
        return card('ACORDOS PARA APROVAR', ag ? `${inteiro(ag)} aguardando` : `${inteiro(rs.propostas!.length)} decidido(s)`, rec ? CORES.vermelho : ag ? '#B98A12' : CORES.verde,
          `${rec ? `${inteiro(rec)} recusado(s) · ` : ''}clique para ver`, () => void alerta(rs.propostas!.map((x) => `Nº ${x.id} · ${x.cliente}: ${x.status === 'AGUARDANDO' ? 'aguardando o supervisor' : `${x.status === 'APROVADO' ? 'aprovado' : 'recusado'} por ${x.quem} em ${x.quando}${x.motivo ? ` — ${x.motivo}` : ''}`}`).join('\n\n'), 'Meus acordos enviados para aprovação'));
      })()] : []),
    ));
    elCards.appendChild(h('button', { type: 'button', class: 'meu-mes-esconder', 'aria-expanded': 'true',
      onclick: () => { definirMesAberto(false); desenharCards(); } }, 'Esconder meu mês ▴'));
    }
  }
  const k = d.kpis;
  if (d.mostrarKpisGerais && k) {
    elCards.appendChild(secao('Indicadores gerais'));
    elCards.appendChild(h('div', { class: 'cards' },
      card('TOTAL A RECEBER', moeda(k.totalReceber), CORES.azul),
      card('TOTAL VENCIDO', moeda(k.totalVencido), CORES.vermelho),
      card('A VENCER', moeda(k.aVencer), CORES.verde),
      card('CARTEIRA VENCIDA', pct(k.percVencida), CORES.laranja),
      card('CLIENTES', inteiro(k.qtdClientes), CORES.cinza),
      card('DOCUMENTOS', inteiro(k.qtdDocumentos), CORES.roxo),
      card('MÉDIA DIAS ATRASO', `${inteiro(k.mediaDiasAtraso)} dias`, CORES.vinho),
      card('PERDA ESTIMADA (+90)', moeda(k.perdaEstimada), CORES.escuro, `${num(k.percMais90, 1)}% dos títulos`),
      card('RECEBIDO HOJE', moeda(k.recebidoHoje), CORES.teal, `${k.recebidoHojeQtd} tít.`),
      card('LIGAÇÕES HOJE', `${k.atendidasHoje} / ${k.ligacoesHoje}`, CORES.cinza, `taxa ${pct(k.taxaAtendimento)}`),
    ));
  }
  agruparCards(elCards);
  marcarCardMinhas();
}

/** Título de cada grupo (Meus indicadores, Meu mês...) vira uma etiqueta vertical colada à linha de cards. */
function agruparCards(el: HTMLElement): void {
  const filhos = Array.from(el.children) as HTMLElement[];
  for (let i = 0; i < filhos.length; i++) {
    const t = filhos[i];
    const cards = filhos[i + 1];
    if (!t.classList.contains('secao-titulo') || !cards?.classList.contains('cards')) continue;
    const grupo = h('div', { class: 'grupo-cards' }, h('div', { class: 'grupo-rotulo', title: t.textContent ?? '' }, t.textContent ?? ''));
    t.replaceWith(grupo);
    grupo.appendChild(cards);
    i++;
  }
}

// ---------- botões de filtro ----------
// Régua de vencimento: da esquerda (a vencer) para a direita (+90), esquentando com o atraso.
const REGUA: [string, Filtro, string][] = [
  ['A vencer', 'A VENCER', '#2F6FA8'],
  ['Próx. 7 dias', 'PROX7', '#2A8C8C'],
  ['Vence hoje', 'VENCE HOJE', '#B98A12'],
  ['1 a 30 dias', '1-30', '#D9822B'],
  ['31 a 60 dias', '31-60', '#C9573C'],
  ['61 a 90 dias', '61-90', '#A63A3F'],
  ['+90 dias', '+90', '#6E2436'],
];

function desenharFiltros(): void {
  limpar(elFiltros);
  const f = ep.dados?.kpis?.filtros ?? {};
  const meus = ep.dados?.meus;
  const faixaMinhas = h('button', {
    id: 'card-minhas', class: `regua-faixa regua-minhas${ep.minhas ? ' card-ligado' : ''}`, style: '--tom:#2F6FA8',
    'aria-pressed': String(ep.minhas), title: 'Minhas tarefas: clique para ver só os clientes da sua lista de tarefas (clique de novo para tirar)',
    onclick: () => void alternarMinhas(),
  },
  h('span', { class: 'regua-rotulo' }, 'Minhas tarefas'),
  h('span', { class: 'regua-qtd' }, `${inteiro(meus?.pendentes ?? 0)} ${meus?.pendentes === 1 ? 'tarefa' : 'tarefas'}`),
  h('span', { class: 'regua-valor' }, moedaCurta(ep.valorMinhas ?? meus?.valorPendente ?? 0)));
  const regua = h('div', { class: 'regua', role: 'group', 'aria-label': 'Filtrar por vencimento' }, faixaMinhas,
    ...REGUA.map(([rot, filtro, tom], i) => {
      const c = f[filtro];
      return h('button', {
        class: `regua-faixa${ep.filtro === filtro ? ' ativo' : ''}${i === 3 ? ' inicio-vencido' : ''}`,
        style: `--tom:${tom}`, 'aria-pressed': ep.filtro === filtro ? 'true' : 'false',
        onclick: () => void carregar(filtro),
      },
      h('span', { class: 'regua-rotulo' }, rot),
      h('span', { class: 'regua-qtd' }, `${c ? inteiro(c.qtd) : '0'} ${c?.qtd === 1 ? 'cliente' : 'clientes'}`),
      h('span', { class: 'regua-valor' }, c ? moedaCurta(c.valor) : '-'));
    }));

  const chip = (rot: string, filtro: Filtro, chave: string | null = filtro) => {
    const c = chave ? f[chave] : undefined;
    return h('button', {
      class: `chip${ep.filtro === filtro ? ' ativo' : ''}`, 'aria-pressed': ep.filtro === filtro ? 'true' : 'false',
      onclick: () => void carregar(filtro),
    }, rot, c ? h('span', { class: 'chip-num' }, `${inteiro(c.qtd)} · ${moedaCurta(c.valor)}`) : null);
  };
  const chips = h('div', { class: 'chips' },
    chip('Todas', 'TODOS'),
    chip('Com acordo', 'ACORDO'),
    chip('Negociação', 'NEGOCIACAO'),
    chip('Top 10 devedores', 'TOP10', null),
    (() => {
      const qtd = ep.dados?.kpis?.agendamentosHoje ?? 0;
      return h('button', {
        class: `chip chip-agenda${qtd > 0 ? ' pendente' : ''}${qtd > 0 && ep.filtro !== 'AGENDADOS' ? ' piscando' : ''}${ep.filtro === 'AGENDADOS' ? ' ativo' : ''}`,
        'aria-pressed': ep.filtro === 'AGENDADOS' ? 'true' : 'false',
        title: qtd > 0 ? `${qtd} cliente(s) agendado(s) para hoje ainda sem novo registro` : 'Nenhum agendamento pendente para hoje',
        onclick: () => void carregar('AGENDADOS'),
      }, 'Agendados para hoje', h('span', { class: 'chip-num' }, inteiro(qtd)));
    })(),
    chipCompromissos());

  elFiltros.append(regua, chips);
}

/**
 * Promessas e acordos num botão só ("Compromissos"), com o total; o menu mostra cada um com a contagem.
 * A linha de filtros tinha 10 botões e ficava cheia demais.
 */
const COMPROMISSOS: [Filtro, string, string, (n: number) => string][] = [
  ['PROMESSAS HOJE', 'Promessas para hoje', 'prom-hoje', (n) => (n ? `${n} cliente(s) seu(s) prometeram pagar hoje` : 'Nenhuma promessa sua para hoje')],
  ['PROMESSAS QUEBRADAS', 'Promessas quebradas', 'prom-quebrada', (n) => (n ? `${n} cliente(s) não pagaram na data prometida e ainda não foram cobrados de novo` : 'Nenhuma promessa sua quebrada')],
  ['ACORDOS AGENDADOS', 'Acordos agendados', 'prom-hoje', (n) => (n ? `${n} cliente(s) com entrada ou parcela de acordo vencendo hoje` : 'Nenhuma entrada ou parcela de acordo seu vence hoje')],
  ['ACORDOS ATRASADOS', 'Acordos atrasados', 'prom-quebrada', (n) => (n ? `${n} cliente(s) com parcela de acordo atrasada` : 'Nenhum acordo seu com parcela atrasada')],
];
function qtdCompromisso(filtro: Filtro): number {
  if (ep.filtro === filtro) return ep.dados?.clientes.length ?? 0;
  return filtro === 'PROMESSAS HOJE' ? ep.resumo?.promessasHoje ?? 0
    : filtro === 'ACORDOS ATRASADOS' ? ep.resumo?.acordosAtrasados ?? 0
      : filtro === 'ACORDOS AGENDADOS' ? ep.resumo?.acordosHoje ?? 0 : ep.resumo?.promessasQuebradas ?? 0;
}
let ouvinteCompromissos = false;
function chipCompromissos(): HTMLElement {
  const ativo = COMPROMISSOS.find(([f]) => f === ep.filtro);
  const total = COMPROMISSOS.reduce((a, [f]) => a + qtdCompromisso(f), 0);
  // o que precisa de ação hoje (promessa de hoje, parcela de hoje) faz o botão piscar, como antes
  const urgente = qtdCompromisso('PROMESSAS HOJE') + qtdCompromisso('ACORDOS AGENDADOS');
  const quebrado = qtdCompromisso('PROMESSAS QUEBRADAS') + qtdCompromisso('ACORDOS ATRASADOS');
  const pop: HTMLElement = h('div', { class: 'menu-pop pop-compromissos', hidden: true },
    ...COMPROMISSOS.map(([f, rot, classe, dica]) => {
      const n = qtdCompromisso(f);
      return h('button', { class: `menu-item${ep.filtro === f ? ' destaque' : ''}`, title: dica(n), onclick: () => { pop.hidden = true; void carregar(f); } },
        rot, h('span', { class: `chip-num ${n > 0 ? classe : ''}` }, inteiro(n)));
    }));
  const btn = h('button', {
    class: `chip chip-prom${total > 0 ? ` ${quebrado ? 'prom-quebrada' : 'prom-hoje'} pendente` : ''}${urgente > 0 && !ativo ? ' piscando' : ''}${ativo ? ' ativo' : ''}`,
    'aria-haspopup': 'true',
    title: `Promessas para hoje ${qtdCompromisso('PROMESSAS HOJE')} · quebradas ${qtdCompromisso('PROMESSAS QUEBRADAS')} · acordos de hoje ${qtdCompromisso('ACORDOS AGENDADOS')} · atrasados ${qtdCompromisso('ACORDOS ATRASADOS')}`,
  }, ativo ? ativo[1] : 'Promessas e acordos', h('span', { class: 'chip-num' }, inteiro(ativo ? qtdCompromisso(ativo[0]) : total)), ' ▾');
  btn.addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; });
  pop.addEventListener('click', (e) => e.stopPropagation());
  if (!ouvinteCompromissos) { ouvinteCompromissos = true; document.addEventListener('click', () => document.querySelectorAll<HTMLElement>('.pop-compromissos').forEach((p) => { p.hidden = true; })); }
  return h('span', { class: 'menu-ancora compromissos' }, btn, pop);
}


const ROTULO_FILTRO: Partial<Record<Filtro, string>> = {
  'PROMESSAS HOJE': 'promessas para hoje', 'PROMESSAS QUEBRADAS': 'promessas quebradas', 'ACORDOS ATRASADOS': 'acordos atrasados', 'ACORDOS AGENDADOS': 'acordos agendados para hoje', AGENDADOS: 'agendados para hoje',
  ACORDO: 'com acordo', NEGOCIACAO: 'negociação', TOP10: 'top 10 devedores', PROX7: 'próximos 7 dias',
};

// ---------- tabela ----------
function clientesFiltrados(): ClientePainel[] {
  let lista = ep.dados?.clientes ?? [];
  const usuario = estado.sessao?.nome.toUpperCase() ?? '';
  if (ep.minhas) lista = lista.filter((c) => c.tarefaCom.toUpperCase() === usuario);
  if (ep.classe) lista = lista.filter((c) => c.titulos[0]?.semCobranca.classe === ep.classe);
  if (ep.tipos.size) {
    lista = lista.map((c) => {
      const ts = c.titulos.filter((t) => passaTipo(t.documento, ep.tipos));
      return ts.length === c.titulos.length ? c : { ...c, titulos: ts, totalAtual: ts.reduce((a, t) => a + t.valorAtual, 0), totalOriginal: ts.reduce((a, t) => a + t.valor, 0) };
    }).filter((c) => c.titulos.length > 0);
  }
  if (ep.busca) {
    const t = ep.busca.termo.toUpperCase();
    const so = t.replace(/\D/g, '');
    switch (ep.busca.tipo) {
      case 'Código':
        lista = lista.filter((c) => so && [c.codigo, ...(c.codigosErp ?? []).map((x) => x.codigo)].some((k) => parseInt(String(k).replace(/^.*\D/, ''), 10) === parseInt(so, 10)));
        break;
      case 'CNPJ/CPF':
        lista = lista.filter((c) => so && c.cnpj.replace(/\D/g, '').includes(so));
        break;
      case 'Nome':
        lista = lista.filter((c) => c.nome.toUpperCase().includes(t));
        break;
      case 'TUDO': {
        // só números e bate exatamente com o código de algum cliente: mostra só esse(s) cliente(s),
        // sem trazer junto quem tem o número dentro do CNPJ ou de um documento
        const ehCodigo = (c: ClientePainel) => [c.codigo, ...(c.codigosErp ?? []).map((x) => x.codigo)].some((k) => parseInt(String(k).replace(/^.*\D/, ''), 10) === parseInt(so, 10));
        if (so && /^[A-Z0-9]{0,4}[:\s-]*\d{1,8}$/.test(t) && so.length <= 8) {
          const porCodigo = lista.filter(ehCodigo);
          if (porCodigo.length) { lista = porCodigo; break; }
        }
        const docOk = (x: Titulo) => x.documento.toUpperCase().includes(t) || (so.length >= 4 && x.documento.replace(/\D/g, '').includes(so));
        lista = lista.flatMap((c) => {
          if (c.nome.toUpperCase().includes(t)) return [c];
          if (so && (c.cnpj.replace(/\D/g, '').includes(so)
            || [c.codigo, ...(c.codigosErp ?? []).map((x) => x.codigo)].some((k) => parseInt(String(k).replace(/^.*\D/, ''), 10) === parseInt(so, 10)))) return [c];
          const ts = c.titulos.filter(docOk);
          return ts.length ? [{ ...c, titulos: ts }] : [];
        });
        break;
      }
      case 'Documento':
        lista = lista.map((c) => ({
          ...c,
          titulos: c.titulos.filter((x) => x.documento.toUpperCase().includes(t) || (so.length >= 4 && x.documento.replace(/\D/g, '').includes(so))),
        })).filter((c) => c.titulos.length > 0);
        break;
    }
  }
  return lista;
}

function atualizarComboClasse(): void {
  const sel = elClasse;
  if (!sel) return;
  const cont: Record<string, number> = {};
  for (const c of ep.dados?.clientes ?? []) {
    const k = c.titulos[0]?.semCobranca.classe;
    if (k) cont[k] = (cont[k] ?? 0) + 1;
  }
  const atual = ep.classe;
  limpar(sel).appendChild(h('option', { value: '' }, 'Dias s/ cobrança: todos'));
  for (const k of Object.keys(ROTULO_CLASSE) as ClasseSemCobranca[]) {
    sel.appendChild(h('option', { value: k }, `${ROTULO_CLASSE[k]} - ${cont[k] ?? 0} cliente(s)`));
  }
  sel.value = atual;
}

function classeFaixa(t: Titulo): string {
  switch (t.faixa) {
    case 'VENCE HOJE': case 'A VENCER': case 'PRÓXIMOS 7': return 'fx-avencer';
    case 'VENCIDO 1-30': return 'fx-30';
    case 'VENCIDO 31-60': return 'fx-60';
    case 'VENCIDO 61-90': return 'fx-90';
    default: return 'fx-mais90';
  }
}

export function desenharTabela(): void {
  atualizarComboClasse();
  const lista = clientesFiltrados();
  const vis = colunasVisiveis();
  const variasBases = (ep.dados?.bases?.length ?? 0) > 1
    || new Set((ep.dados?.clientes ?? []).flatMap((c) => c.titulos.map((t) => t.base))).size > 1;
  const cols = COLUNAS.filter((c) => vis.has(c.chave) && (c.chave !== 'hora' && c.chave !== 'obsAg' || ep.filtro === 'AGENDADOS') && (c.chave !== 'base' || variasBases));

  // em "Minhas tarefas" só contam os títulos vencidos (os demais aparecem apagados)
  const eu = estado.sessao?.nome ?? '';
  const titulosQueContam = (c: ClientePainel) => (ep.minhas && ehMinhaTarefa(c, eu) ? c.titulos.filter(cobravelNaTarefa) : c.titulos);
  const qtdTit = lista.reduce((s, c) => s + titulosQueContam(c).length, 0);
  const tot = lista.reduce((s, c) => s + valorNaLista(c, eu, ep.minhas), 0);
  anexar(limpar(elInfo),
    h('span', null, `${inteiro(lista.length)} cliente(s) · ${inteiro(qtdTit)} título(s) · ${moeda(tot)}`),
    ep.filtro !== 'TODOS' ? h('span', { class: 'etiqueta' }, `Filtro: ${ROTULO_FILTRO[ep.filtro] ?? ep.filtro}`) : null,
    ep.minhas ? h('span', { class: 'etiqueta' }, 'Minhas tarefas') : null,
    ep.minhas ? h('button', { class: 'btn-ordem-ajuda', title: 'Como o sistema escolheu e ordenou a sua lista de tarefas', onclick: () => explicarOrdemTarefas(lista) }, 'ⓘ Por que esta ordem?') : null,
    ep.busca ? h('span', { class: 'etiqueta' }, `Pesquisa: ${ep.busca.tipo} "${ep.busca.termo}"`) : null,
    ep.classe ? h('span', { class: 'etiqueta' }, ROTULO_CLASSE[ep.classe]) : null,
    ep.tipos.size ? h('span', { class: 'etiqueta' }, `Tipo de doc.: ${[...ep.tipos].map((x) => x || 'sem tipo').join(', ')}`) : null,
    ep.dados ? h('span', { class: 'cinza' }, `atualizado às ${new Date(ep.dados.carregadoEm).toLocaleTimeString('pt-BR')}`) : null,
    ep.cargaErp ? h('span', { class: 'ie-dados', title: 'Hora da última carga dos títulos do ERP para o sistema' }, `· dados do ERP de ${new Date(ep.cargaErp).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`) : null,
  );

  if (ep.visao === 'fila') {
    desenharFila(elTabela, lista, {
      usuario: estado.sessao?.nome ?? '',
      situacoes: ep.dados?.situacoes ?? [],
      top10: ep.filtro === 'TOP10',
      minhasTarefas: ep.minhas,
      marcados: ep.marcados,
      bases: ep.dados?.bases ?? [],
      pagamentos: ep.resumo?.pagamentos ?? [],
      recarregar: () => void carregar(ep.filtro),
      redesenhar: () => desenharTabela(),
    });
    return;
  }
  elTabela.classList.remove('fila');
  elTabela.style.height = '';

  const thead = h('thead', null, h('tr', null, cols.map((c) => h('th', { class: c.classe ?? '' }, c.titulo))));
  const tbody = h('tbody');
  const frag = document.createDocumentFragment();
  const LIMITE = 4000;
  let linhas = 0;
  for (const c of lista) {
    if (linhas > LIMITE) break;
    frag.appendChild(linhaCliente(c, cols));
    for (const t of c.titulos) { frag.appendChild(linhaTitulo(c, t, cols)); linhas++; }
  }
  tbody.appendChild(frag);
  const tabela = h('table', { class: 'tabela tabela-painel' }, thead, tbody);
  limpar(elTabela).appendChild(tabela);
  if (linhas > LIMITE) elTabela.appendChild(h('div', { class: 'aviso' }, `Mostrando os primeiros ${LIMITE} títulos. Use os filtros ou a pesquisa para ver o restante.`));
  if (!lista.length) elTabela.appendChild(h('div', { class: 'vazio' }, ep.dados?.mensagem ?? 'Nenhum título para mostrar.'));
}

function linhaCliente(c: ClientePainel, cols: typeof COLUNAS): HTMLTableRowElement {
  const tr = h('tr', { class: 'linha-cliente' });
  for (const col of cols) {
    let v: Node | string = '';
    switch (col.chave) {
      case 'codigo':
        v = h('a', { class: 'link-branco', title: 'Ver histórico do cliente', onclick: () => void abrirHistorico(c.codigo, c.nome) }, c.codigo); break;
      case 'cliente':
        v = h('span', null, h('a', { class: 'link-branco', title: 'Abrir conversa no WhatsApp', onclick: async () => { const u = await comEspera(() => chamar<string>('whats:conversa', c)); if (u) abrirExterno(u); } }, c.nome),
          c.tarefaCom ? h('span', { class: 'selo', title: 'Tarefa pendente' }, `tarefa: ${c.tarefaCom}`) : null);
        break;
      case 'cnpj': v = c.cnpj; break;
      case 'telefone': v = c.telefone; break;
      case 'valor': v = moeda(c.totalOriginal); break;
      case 'valorAtual': v = moeda(c.totalAtual); break;
      case 'email': v = c.email.trim() ? c.email : h('span', { class: 'falta-email' }, 'sem e-mail'); break;
      case 'whatsCount': v = String(c.enviosWhatsApp); break;
      case 'historico': v = h('button', { class: 'btn-mini', onclick: () => void abrirHistorico(c.codigo, c.nome) }, 'Histórico'); break;
      case 'whatsapp': v = h('button', { class: 'btn-mini btn-whats', onclick: () => void abrirWhatsApp(c, [...(ep.marcados.get(c.codigo) ?? [])]) }, 'WhatsApp'); break;
      case 'emailTodos': v = h('button', { class: 'btn-mini btn-email', onclick: () => void abrirEmailTodos(c) }, 'Email (Todos)'); break;
    }
    tr.appendChild(h('td', { class: col.classe ?? '' }, v));
  }
  return tr;
}

function linhaTitulo(c: ClientePainel, t: Titulo, cols: typeof COLUNAS): HTMLTableRowElement {
  const tr = h('tr', { class: `linha-titulo ${classeFaixa(t)}` });
  for (const col of cols) {
    let v: Node | string = '';
    switch (col.chave) {
      case 'base': v = t.base ? h('span', { class: 'tag-base' }, t.base) : ''; break;
      case 'documento': v = docEl(t.documento); break;
      case 'tipoDoc': v = t.tipoDoc; break;
      case 'nf': v = t.nf; break;
      case 'parcela': v = String(t.parcela); break;
      case 'vendedor': v = t.vendedor; break;
      case 'emissao': v = dataBR(t.emissao); break;
      case 'vencimento': v = dataBR(t.vencimento); break;
      case 'valor': v = moeda(t.valor); break;
      case 'juros': v = moeda(t.juros); break;
      case 'multa': v = moeda(t.multa); break;
      case 'valorAtual': v = moeda(t.valorAtual); break;
      case 'dias': v = String(t.dias); break;
      case 'faixa': v = t.faixa; break;
      case 'acao':
        v = h('a', { class: 'link-acao', title: 'Preparar e-mail deste título', onclick: () => void abrirEmailTitulo(c, t.documento) }, t.acao); break;
      case 'registrar':
        v = h('button', { class: 'btn-mini btn-registrar', onclick: () => {
          if (ep.filtro === 'TOP10') {
            void alerta('Não é possível registrar ocorrência dentro do Top 10 Devedores.\n\nAbra a lista geral (botão Todas) ou outro filtro para registrar.', 'Top 10');
            return;
          }
          void abrirRegistro(c, t, ep.dados?.situacoes ?? [], () => void carregar(ep.filtro), { viaTarefa: ep.minhas });
        } }, 'Registrar'); break;
      case 'ultCobranca': v = t.ultCobranca ?? '-'; break;
      case 'semCob': v = h('span', { class: `sc sc-${t.semCobranca.classe.toLowerCase()}` }, t.semCobranca.texto); break;
      case 'proxContato': v = t.proxContato ?? '-'; break;
      case 'ultUsuario': v = t.ultUsuario; break;
      case 'situacao': v = t.situacao; break;
      case 'protestar':
        if (t.protesto === 'PROTESTAR') {
          v = h('button', { class: 'btn-mini btn-protestar', onclick: async () => {
            if (!(await confirmar(`Deseja realmente enviar o título ${t.documento} para protesto?\n\nIsso marcará o título como protestado no banco de dados.`, 'Confirmar protesto'))) return;
            const r = await comEspera(() => chamar<string>('titulo:protestar', t.documento));
            if (r) { toast(r, 'ok'); t.protesto = 'PROTESTADO'; desenharTabela(); }
          } }, 'PROTESTAR');
        } else v = h('span', { class: t.protesto === 'PROTESTADO' ? 'protestado' : 'cinza' }, t.protesto);
        break;
      case 'ultEmail': v = t.ultEmail; break;
      case 'hora': v = t.horaAgendada ?? ''; break;
      case 'obsAg': v = t.obsAgendada ?? ''; break;
      case 'whatsapp': {
        const set = ep.marcados.get(c.codigo) ?? new Set<string>();
        const chk = h('input', { type: 'checkbox', checked: set.has(t.documento), title: 'Marcar para enviar no WhatsApp' });
        chk.addEventListener('change', () => {
          if (chk.checked) set.add(t.documento); else set.delete(t.documento);
          ep.marcados.set(c.codigo, set);
        });
        v = chk;
        break;
      }
    }
    tr.appendChild(h('td', { class: col.classe ?? '' }, v));
  }
  return tr;
}
