// ============================================================
// FILA DE TRABALHO DO OPERADOR
// Lista com uma linha por cliente (ordem de prioridade) e, ao lado,
// o painel do cliente escolhido: contato, títulos, últimas cobranças
// e as ações (registrar, WhatsApp, e-mail, protestar).
// ============================================================
import type { ClasseSemCobranca, ClientePainel, ContatoCliente, LinhaHistorico, PagamentoRecente, Titulo } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, comEspera, confirmar, dataBR, docTela, h, hojeBR, inteiro, limpar, modal, moeda, toast, docEl, encaixarNaTela } from '../ui.js';
import { abrirRegistro, MSG_FORA_DA_TAREFA } from '../dialogs/registro.js';
import { abrirHistorico, editarRegistro } from '../dialogs/historico.js';
import { abrirEmailTitulo, abrirEmailTodos } from '../dialogs/email.js';
import { abrirWhatsApp } from '../dialogs/whatsapp.js';
import { chaveTit, simuladorAcordo } from '../dialogs/acordo.js';
import { acordosAtivos, caixaAcordo } from '../dialogs/acordoHoje.js';
import { preferenciasContato } from '../dialogs/modelos.js';
import { gerarPix, linkCliente } from '../dialogs/pix.js';
import { simularRecebimento } from '../dialogs/simularRecebimento.js';
import { anexarComprovante, verComprovante } from '../dialogs/comprovante.js';
import { abrirRoteiro, roteiroSegueCliente } from '../dialogs/roteiro.js';
import { atualizarPausa } from '../dialogs/pausa.js';
import { estado } from '../app.js';
import { modoTelefonia, telefonesClicaveis } from '../dialogs/sistema.js';

/** Código do cliente: o mesmo CNPJ pode ter código diferente em cada base (COMERCIO, INDUSTRIA).
 *  Códigos iguais aparecem uma vez só; diferentes aparecem com a empresa de cada um. */
function codigosTela(c: ClientePainel): string {
  const l = c.codigosErp ?? [];
  const distintos = [...new Set(l.map((x) => x.codigo).filter(Boolean))];
  if (distintos.length <= 1) return `cód. ${distintos[0] ?? c.codigo}`;
  return `cód. ${l.map((x) => `${x.codigo} (${x.base})`).join(' · ')}`;
}

/** Selo do código na lista: um código só se for igual nas bases; se for diferente, cada base com o seu. */
function seloCodigo(c: ClientePainel): HTMLElement {
  const l = (c.codigosErp ?? []).filter((x) => x.codigo);
  const distintos = [...new Set(l.map((x) => x.codigo))];
  if (distintos.length <= 1) {
    const cod = distintos[0] ?? c.codigo;
    return h('span', { class: 'tag-cod', title: `Código do cliente${l.length > 1 ? ` (o mesmo em ${l.map((x) => x.base).join(' e ')})` : ''}` }, cod);
  }
  return h('span', { class: 'tag-cod multi', title: 'Código diferente em cada empresa' },
    l.map((x, i) => [i ? h('span', { class: 'sep' }, '·') : null, h('small', null, x.base), ' ', x.codigo]).flat());
}

export interface ContextoFila {
  usuario: string;                         // nome do operador logado
  situacoes: string[];
  top10: boolean;                          // no Top 10 não se registra ocorrência
  minhasTarefas?: boolean;                 // lista "Minhas tarefas": registro dos títulos marcados (vêm todos marcados)
  marcados: Map<string, Set<string>>;      // código -> títulos marcados (documento#vencimento)
  bases: string[];                         // empresas na carteira (todas, não só as do filtro)
  pagamentos?: PagamentoRecente[];         // títulos pagos nos últimos 7 dias depois da cobrança do operador
  recarregar: () => void;                  // depois de registrar
  redesenhar: () => void;                  // depois de protestar
}

type CampoOrdem = 'prioridade' | 'cliente' | 'atraso' | 'valor' | 'chance';
const CHAVE_ORDEM = 'cobranca.ordemFila';

function ordemSalva(): { campo: CampoOrdem; dir: 1 | -1 } {
  try {
    const o = JSON.parse(localStorage.getItem(CHAVE_ORDEM) ?? '');
    if (['prioridade', 'cliente', 'atraso', 'valor'].includes(o.campo) && (o.dir === 1 || o.dir === -1)) return o;
  } catch { /* usa o padrão */ }
  return { campo: 'prioridade', dir: 1 };
}

const fila = {
  ordem: ordemSalva(),
  variasBases: false,
  bases: [] as string[],     // empresas da carteira, sempre na mesma ordem (cada uma tem sua vaga na coluna)
  selecionado: '' as string,
  historico: new Map<string, LinhaHistorico[] | 'carregando' | 'erro'>(),
  modoTel: 'DESLIGADO' as 'DESLIGADO' | 'TEL' | 'SIP' | 'URL',
  acoes: null as null | Record<'registrar' | 'ligar' | 'whats' | 'acordo' | 'proximo', () => void>,
  discarEm: 0,   // ligação contínua: depois de registrar, liga para o próximo cliente
  telCarregado: false,
};

/** Deixa este cliente selecionado no próximo desenho da fila (lembrete "Ir agora"). */
export function selecionarNaFila(codigo: string): void {
  fila.selecionado = codigo;
}

// ---------- tabelas padrão do ERP: ao abrir o cliente, traz os títulos dele do ERP na hora ----------
let erpCopia: Promise<boolean> | null = null;
const atualizadoEm = new Map<string, number>();
function usaCopiaDoErp(): Promise<boolean> {
  erpCopia ??= chamar<{ modo: string }>('erp:ultimaCarga').then((c) => c?.modo === 'PADRAO').catch(() => false);
  return erpCopia;
}
async function conferirClienteNoErp(codigo: string, ctx: ContextoFila): Promise<void> {
  if (!(await usaCopiaDoErp())) return;
  if (Date.now() - (atualizadoEm.get(codigo) ?? 0) < 60000) return;   // já conferido há pouco
  atualizadoEm.set(codigo, Date.now());
  try {
    const r = await chamar<{ mudou: boolean }>('erp:atualizarCliente', codigo);
    if (r?.mudou && fila.selecionado === codigo) { toast('Os dados deste cliente mudaram no ERP (títulos, telefone ou e-mail). Tela atualizada.', 'info', 6000); ctx.recarregar(); }
  } catch (e) { toast((e as Error).message, 'erro', 6000); }
}

/** Chamado quando os dados do painel são recarregados. */
export function limparCacheFila(): void {
  fila.historico.clear();
}

// ---------- prioridade ----------
const PESO_CLASSE: Record<ClasseSemCobranca, number> = { URGENTE: 0, NUNCA: 1, CRITICO: 2, PRIORIDADE: 3, ATENCAO: 4, NORMAL: 5 };

function agendadoHoje(c: ClientePainel): Titulo | undefined {
  const hoje = hojeBR();
  return c.titulos.find((t) => t.proxContato === hoje);
}

function maiorAtraso(c: ClientePainel): Titulo {
  return c.titulos.reduce((a, b) => (b.dias > a.dias ? b : a), c.titulos[0]);
}

function proximoVencimento(c: ClientePainel): Titulo {
  return c.titulos.reduce((a, b) => (b.vencimento < a.vencimento ? b : a), c.titulos[0]);
}

// ---------- reagendado pela supervisão (ainda sem registro) ----------
const numData = (br: string) => { const [d, m, a] = br.split(' ')[0].split('/').map(Number); return a * 10000 + m * 100 + d; };
/** Título reagendado pela supervisão para hoje (ou dia que já passou) e ainda não registrado. */
function reagendadoVencido(t: Titulo): boolean {
  return !!t.reagendado && numData(t.reagendado) <= numData(hojeBR());
}
const temReagendado = (c: ClientePainel) => c.titulos.some(reagendadoVencido);
const textoReag = (r: string) => r.replace(/^(\d{2}\/\d{2})\/\d{4}/, '$1');
function tagReagendado(t: Titulo): HTMLElement | null {
  if (!t.reagendado) return null;
  return h('span', { class: `tag-reag${reagendadoVencido(t) ? ' vencido' : ''}`, title: `Reagendado pela supervisão para ${t.reagendado}. Some quando a cobrança for registrada.` },
    `↻ Reagendado pela supervisão · ${textoReag(t.reagendado)}`);
}
function tagReagendadoCliente(c: ClientePainel): HTMLElement | null {
  const ts = c.titulos.filter((t) => t.reagendado);
  if (!ts.length) return null;
  const prim = ts.map((t) => t.reagendado!).sort((a, b) => numData(a) - numData(b) || a.localeCompare(b))[0];
  return h('span', { class: `tag-reag${ts.some(reagendadoVencido) ? ' vencido' : ''}`, title: `${ts.length} título(s) reagendado(s) pela supervisão: ${ts.map((t) => docTela(t.documento)).join(', ')}` },
    `↻ reagendado ${textoReag(prim)}${ts.length > 1 ? ` · ${ts.length} títulos` : ''}`);
}

function grupo(c: ClientePainel, usuario: string, dentroTarefa: boolean): number {
  if (dentroTarefa && temReagendado(c)) return -1;   // reagendado pela supervisão: no topo só dentro de Minhas tarefas
  if (agendadoHoje(c)) return 0;
  if (c.tarefaCom && c.tarefaCom.toUpperCase() === usuario.toUpperCase()) return 1;
  return 2;
}

/**
 * Ordem da fila:
 * 1. agendados para hoje; 2. as tarefas do operador, NA MESMA ORDEM EM QUE A DISTRIBUIÇÃO ESCOLHEU
 * (no automático: urgente, rodízio, urgente...; no manual: pela "Prioridade de distribuição");
 * 3. o resto da carteira: há mais tempo sem cobrança primeiro e, no empate, valor × chance de pagar.
 */
export function ordenarPorPrioridade(lista: ClientePainel[], usuario: string, dentroTarefa = false): ClientePainel[] {
  const ordemTarefa = (c: ClientePainel) => (grupo(c, usuario, dentroTarefa) === 1 ? c.tarefaOrdem ?? Number.MAX_SAFE_INTEGER : 0);
  return [...lista].filter((c) => c.titulos.length).sort((a, b) =>
    grupo(a, usuario, dentroTarefa) - grupo(b, usuario, dentroTarefa)
    || ordemTarefa(a) - ordemTarefa(b)
    || PESO_CLASSE[a.titulos[0].semCobranca.classe] - PESO_CLASSE[b.titulos[0].semCobranca.classe]
    || esperado(b) - esperado(a));
}

/** Por que o cliente está na tarefa do operador (etiqueta na lista). */
const MOTIVO_TAREFA: Record<string, [string, string, string]> = {
  URGENTE: ['urgente', 'motivo-urgente', 'Entrou na lista como URGENTE: maior valor × chance de pagar (atraso começando pesa mais)'],
  RODIZIO: ['rodízio', 'motivo-rodizio', 'Entrou pelo RODÍZIO: está há mais tempo sem contato. Assim toda a carteira recebe ligação dentro do ciclo'],
  MANUAL: ['manual', 'motivo-manual', 'Tarefa criada pela supervisão'],
};
export function seloMotivoTarefa(c: ClientePainel, usuario: string): HTMLElement | null {
  if (!c.tarefaCom || c.tarefaCom.toUpperCase() !== usuario.toUpperCase() || !c.tarefaMotivo) return null;
  const m = MOTIVO_TAREFA[c.tarefaMotivo];
  return m ? h('span', { class: `tag-motivo ${m[1]}`, title: m[2] }, m[0]) : null;
}

/** Valor que se espera receber: total × chance (nota do perfil; sem histórico = 50%). */
export function esperado(c: ClientePainel): number {
  return c.totalAtual * ((c.perfil?.score ?? 50) / 100);
}

const ROTULO_PERFIL: Record<string, string> = {
  BOM: 'Bom pagador', ATRASA_POUCO: 'Atrasa pouco', PAGA_COM_COBRANCA: 'Paga quando cobrado', REGULAR: 'Regular', DIFICIL: 'Difícil', SEM_HISTORICO: 'Sem histórico',
};

export function seloPerfil(c: ClientePainel, completo = false): HTMLElement | null {
  const p = c.perfil;
  if (!p) return null;
  const cls = p.classe === 'BOM' || p.classe === 'ATRASA_POUCO' ? 'bom' : p.classe === 'DIFICIL' ? 'ruim' : p.classe === 'SEM_HISTORICO' ? 'neutro' : 'medio';
  const dica = p.classe === 'SEM_HISTORICO' ? 'Menos de 3 pagamentos nos últimos 12 meses'
    : `${p.qtd} pagamentos em 12 meses · ${Math.round(p.pctEmDia)}% em dia · atraso médio ${Math.round(p.atrasoMedio)} dias · maior atraso ${p.maiorAtraso} dias · ${Math.round(p.pctAposCobranca)}% pagos depois de cobrança`;
  return h('span', { class: `tag-perfil ${cls}`, title: `${ROTULO_PERFIL[p.classe]} · chance ${p.score}%\n${dica}` },
    completo ? `${ROTULO_PERFIL[p.classe]} · chance ${p.score}%` : `${p.score}%`);
}

// ---------- anotação fixa do cliente ----------
function blocoNota(c: ClientePainel, redesenhar: () => void): HTMLElement {
  const caixa = h('div', { class: 'nota-cli' });
  const ver = () => {
    caixa.replaceChildren();
    caixa.className = c.nota ? 'nota-cli tem' : 'nota-cli';
    if (c.nota) {
      caixa.append(
        h('div', { class: 'nota-texto' }, '📌 ', c.nota.texto),
        h('div', { class: 'nota-rodape' }, `${nomeBonito(c.nota.usuario || '')} · ${c.nota.em}`,
          h('button', { class: 'link', type: 'button', onclick: editar }, 'alterar')));
    } else {
      caixa.append(h('button', { class: 'link nota-nova', type: 'button', title: 'Uma informação que todo operador precisa ver antes de ligar (ex.: "Pagamento só às sextas")', onclick: editar }, '+ Anotação fixa do cliente'));
    }
  };
  const editar = () => {
    const t = h('textarea', { class: 'campo', rows: '2', maxlength: '1000', placeholder: 'Ex.: Pagamento só às sextas · Falar com o Sr. João (dono) depois das 14h · Só WhatsApp, não mandar e-mail' }) as HTMLTextAreaElement;
    t.value = c.nota?.texto ?? '';
    const gravar = async () => {
      const r = await comEspera(() => chamar<{ texto: string; usuario: string; em: string } | null>('nota:salvar', c.codigo, t.value), 'Gravando...');
      if (r === undefined) return;
      if (r) c.nota = r; else delete c.nota;
      toast(r ? 'Anotação fixa gravada.' : 'Anotação fixa apagada.', 'ok');
      redesenhar();
      ver();
    };
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); void gravar(); } if (e.key === 'Escape') { e.stopPropagation(); ver(); } });
    caixa.replaceChildren(t, h('div', { class: 'nota-acoes' },
      h('span', { class: 'cinza' }, 'Aparece para todos os operadores. Deixe em branco e grave para apagar.'),
      h('button', { class: 'btn', type: 'button', onclick: ver }, 'Cancelar'),
      h('button', { class: 'btn btn-verde', type: 'button', onclick: () => void gravar() }, 'Gravar')));
    t.focus();
  };
  ver();
  return caixa;
}

// ---------- comportamento de pagamento (perfil dos últimos 12 meses) ----------
const DICA_PERFIL: Record<string, string> = {
  BOM: 'Bom pagador: provavelmente esqueceu. Cobrança leve, só lembrar.',
  ATRASA_POUCO: 'Costuma pagar logo depois do vencimento: um lembrete costuma bastar.',
  PAGA_COM_COBRANCA: 'Paga quando é cobrado: ligue e saia com a data combinada.',
  REGULAR: 'Pagamento irregular: acompanhe de perto e confirme a data por escrito.',
  DIFICIL: 'Difícil: proposta firme e compromisso por escrito. Não aceite "vou ver".',
};
/** Selo "Bom pagador · chance 92%" no topo: clicando, abre o comportamento de pagamento por cima da tela. */
function seloComportamento(c: ClientePainel): HTMLElement | null {
  const selo = seloPerfil(c, true);
  if (!selo) return null;
  const pop = blocoComportamento(c);
  if (!pop) return selo;
  pop.classList.add('comport-pop');
  pop.hidden = true;
  selo.classList.add('selo-clicavel');
  selo.setAttribute('role', 'button');
  selo.setAttribute('tabindex', '0');
  selo.title = 'Clique para ver o comportamento de pagamento';
  const fechar = () => { pop.hidden = true; document.removeEventListener('click', fora); };
  const fora = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== selo) fechar(); };
  const alternar = (e: Event) => {
    e.stopPropagation();
    if (pop.hidden) {
      pop.hidden = false;
      // abre por cima da tela, sem sair pela borda direita
      const r = selo.getBoundingClientRect();
      pop.style.top = `${Math.round(r.bottom + 6)}px`;
      pop.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 14)))}px`;
      setTimeout(() => document.addEventListener('click', fora), 0);
    } else fechar();
  };
  selo.addEventListener('click', alternar);
  selo.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') alternar(e); if (e.key === 'Escape') fechar(); });
  return h('span', { class: 'menu-ancora' }, selo, pop);
}

function blocoComportamento(c: ClientePainel): HTMLElement | null {
  const p = c.perfil;
  if (!p) return null;
  const dataBr = (iso: string) => iso.split('-').reverse().join('/');
  if (p.classe === 'SEM_HISTORICO') {
    return h('div', { class: 'comport neutro' }, h('strong', null, 'Comportamento de pagamento: '), 'sem histórico suficiente (menos de 3 pagamentos nos últimos 12 meses).',
      p.ultimoPag ? h('span', null, ` Último pagamento: ${p.valorUltimo != null ? `${moeda(p.valorUltimo)} em ` : ''}${dataBr(p.ultimoPag)}.`) : null);
  }
  const cls = p.classe === 'BOM' || p.classe === 'ATRASA_POUCO' ? 'bom' : p.classe === 'DIFICIL' ? 'ruim' : 'medio';
  return h('div', { class: `comport ${cls}` },
    h('div', { class: 'comport-l1' }, h('strong', null, `${ROTULO_PERFIL[p.classe]} · chance ${p.score}%`),
      p.ultimoPag ? h('span', null, `Último pagamento: ${p.valorUltimo != null ? `${moeda(p.valorUltimo)} em ` : ''}${dataBr(p.ultimoPag)}`) : null),
    h('div', { class: 'comport-l2' }, `12 meses: ${p.qtd} títulos pagos · ${Math.round(p.pctEmDia)}% em dia · atraso médio ${Math.round(p.atrasoMedio)} dia(s) · maior ${p.maiorAtraso} dia(s) · ${Math.round(p.pctAposCobranca)}% pagos depois de cobrados`),
    DICA_PERFIL[p.classe] ? h('div', { class: 'comport-dica' }, DICA_PERFIL[p.classe]) : null);
}

/** Número que representa o atraso: dias vencidos (positivo) ou dias que faltam (negativo). */
function chaveAtraso(c: ClientePainel): number {
  const pior = maiorAtraso(c);
  if (pior.dias > 0) return pior.dias;
  return -diasAteVencer(proximoVencimento(c).vencimento);
}

function ordenar(lista: ClientePainel[], usuario: string, dentroTarefa: boolean): ClientePainel[] {
  const { campo, dir } = fila.ordem;
  if (campo === 'prioridade') return ordenarPorPrioridade(lista, usuario, dentroTarefa);
  const base = lista.filter((c) => c.titulos.length);
  const cmp = (a: ClientePainel, b: ClientePainel): number => {
    if (campo === 'cliente') return a.nome.localeCompare(b.nome, 'pt-BR');
    if (campo === 'atraso') return chaveAtraso(a) - chaveAtraso(b) || a.totalAtual - b.totalAtual;
    if (campo === 'chance') return esperado(a) - esperado(b);
    return a.totalAtual - b.totalAtual;
  };
  // dentro de Minhas tarefas, reagendado pela supervisão fica no topo em qualquer ordenação
  const topo = (c: ClientePainel) => Number(dentroTarefa && temReagendado(c));
  return base.sort((a, b) => (topo(b) - topo(a)) || cmp(a, b) * dir);
}

// ---------- formatação ----------
function classeFaixa(t: Titulo): string {
  switch (t.faixa) {
    case 'VENCE HOJE': return 'fx-hoje';
    case 'A VENCER': case 'PRÓXIMOS 7': return 'fx-avencer';
    case 'VENCIDO 1-30': return 'fx-30';
    case 'VENCIDO 31-60': return 'fx-60';
    case 'VENCIDO 61-90': return 'fx-90';
    default: return 'fx-mais90';
  }
}

function diasAteVencer(iso: string): number {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const venc = new Date(a, m - 1, d);
  const hoje = new Date();
  const zero = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  return Math.round((venc.getTime() - zero.getTime()) / 86400000);
}

const plural = (n: number, um: string, varios: string) => `${inteiro(n)} ${n === 1 ? um : varios}`;

/** Etiqueta do pior título: dias em atraso, ou quantos dias faltam para vencer. */
function seloAtraso(c: ClientePainel): HTMLElement {
  const pior = maiorAtraso(c);
  if (pior.dias > 0) {
    return h('div', { class: 'atraso-cel' },
      h('span', { class: `atraso ${classeFaixa(pior)}` }, `${plural(pior.dias, 'dia', 'dias')} de atraso`),
      h('span', { class: 'mt' }, `venceu ${dataBR(pior.vencimento).slice(0, 5)}`));
  }
  const prox = proximoVencimento(c);
  const falta = diasAteVencer(prox.vencimento);
  if (falta <= 0) {
    return h('div', { class: 'atraso-cel' }, h('span', { class: 'atraso fx-hoje' }, 'vence hoje'), h('span', { class: 'mt' }, '0 dias de atraso'));
  }
  return h('div', { class: 'atraso-cel' },
    h('span', { class: `atraso ${classeFaixa(prox)}` }, `vence em ${plural(falta, 'dia', 'dias')}`),
    h('span', { class: 'mt' }, `em dia · vence ${dataBR(prox.vencimento).slice(0, 5)}`));
}

function documentoFormatado(v: string): string {
  const d = v.replace(/\D/g, '');
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return v;
}

function nomeBonito(s: string): string {
  const minusculas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return s.toLocaleLowerCase('pt-BR').split(/\s+/).map((p, i) =>
    (i > 0 && minusculas.has(p)) ? p : p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)).join(' ');
}

/** 'ok' se tem e-mail válido; 'invalido' se tem algo escrito mas não parece e-mail; 'sem' se está vazio. */
function situacaoEmail(email: string): 'ok' | 'invalido' | 'sem' {
  const lista = String(email ?? '').split(/[;,\s]+/).filter(Boolean);
  if (!lista.length) return 'sem';
  return lista.some((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) ? 'ok' : 'invalido';
}


/** Coluna de empresas com uma vaga fixa para cada uma (fica alinhado de cima a baixo). */
function colunaEmpresas(c: ClientePainel): HTMLElement {
  const tem = new Set(c.titulos.map((t) => t.base));
  return h('div', { class: 'fila-empresas' },
    fila.bases.map((b) => tem.has(b)
      ? h('span', { class: 'tag-base vaga', title: b }, b)
      : h('span', { class: 'vaga vazia', 'aria-hidden': 'true' })));
}

const dataNum = (br: string) => { const [d, m, a] = br.split('/').map(Number); return a * 10000 + m * 100 + d; };

function resumoLinha(c: ClientePainel, usuario: string): string {
  const partes: string[] = [];
  const prom = c.titulos.map((t) => t.promessa).filter(Boolean).sort((a, b) => dataNum(a!) - dataNum(b!))[0];
  if (prom) partes.push(prom === hojeBR() ? 'Prometeu pagar hoje' : `Prometeu pagar em ${prom}`);
  const pg = c.titulos.find((t) => t.pixPago)?.pixPago;
  if (pg) partes.unshift(pg.startsWith('Boleto') ? 'Pago no banco' : 'PIX pago');
  if (c.titulos.some((t) => t.comprovante)) {
    const ext = c.titulos.filter((t) => t.comprovante).every((t) => t.comprovante!.texto.startsWith('Pagamento'));
    partes.unshift(c.titulos.every((t) => t.comprovante) ? (ext ? 'Pago, conferido no extrato' : 'Enviou comprovante') : (ext ? 'Parte paga (extrato)' : 'Comprovante de parte'));
  }
  const ac = c.titulos.find((t) => t.acordoInfo)?.acordoInfo;
  if (ac) partes.push(ac.split(':')[0]);
  const ag = agendadoHoje(c);
  if (ag) partes.push(ag.horaAgendada ? `Agendado hoje às ${ag.horaAgendada}` : 'Agendado para hoje');
  if (c.tarefaCom) partes.push(c.tarefaCom.toUpperCase() === usuario.toUpperCase() ? 'Sua tarefa' : `Tarefa de ${nomeBonito(c.tarefaCom)}`);
  partes.push(`${c.titulos.length} ${c.titulos.length === 1 ? 'título' : 'títulos'}`);
  const sc = c.titulos[0].semCobranca;
  partes.push(sc.dias === null ? 'nunca cobrado' : sc.dias === 0 ? 'cobrado hoje' : `cobrado há ${sc.dias} ${sc.dias === 1 ? 'dia' : 'dias'}`);
  return partes.join(' · ');
}

// ---------- desenho ----------
export function desenharFila(area: HTMLElement, listaOriginal: ClientePainel[], ctx: ContextoFila): void {
  if (!fila.telCarregado) {
    fila.telCarregado = true;
    void modoTelefonia().then((m) => { if (m !== fila.modoTel) { fila.modoTel = m; desenharFila(area, listaOriginal, ctx); } });
  }
  const lista = ordenar(listaOriginal, ctx.usuario, !!ctx.minhasTarefas);
  const doFiltro = listaOriginal.flatMap((c) => c.titulos.map((t) => t.base)).filter(Boolean);
  fila.bases = [...new Set([...ctx.bases, ...doFiltro])];
  fila.variasBases = fila.bases.length > 1;
  limpar(area);
  area.classList.add('fila');
  encaixarNaTela(area);
  if (!lista.length) {
    area.appendChild(h('div', { class: 'vazio' }, 'Nenhum cliente neste filtro. Escolha outra faixa na régua ou clique em Limpar.'));
    return;
  }
  if (!lista.some((c) => c.codigo === fila.selecionado)) fila.selecionado = lista[0].codigo;

  const painel = h('div', { class: 'fila-detalhe' });
  const itens = new Map<string, HTMLElement>();

  /** manual = o operador escolheu este cliente (clique, setas, próximo): só aí o roteiro pode abrir sozinho. */
  const selecionar = (cod: string, rolar = false, manual = false) => {
    fila.selecionado = cod;
    for (const [k, el] of itens) {
      el.classList.toggle('sel', k === cod);
      el.setAttribute('aria-selected', k === cod ? 'true' : 'false');
    }
    const c = lista.find((x) => x.codigo === cod);
    if (c) roteiroSegueCliente(c, manual);
    if (c) desenharDetalhe(painel, c, ctx, () => {
      const i = lista.findIndex((x) => x.codigo === cod);
      const prox = lista[(i + 1) % lista.length];
      selecionar(prox.codigo, true, true);
    });
    if (rolar) itens.get(cod)?.scrollIntoView({ block: 'nearest' });
    void conferirClienteNoErp(cod, ctx);
  };

  const listaEl = h('div', { class: 'fila-lista', role: 'listbox', tabindex: '0', 'aria-label': 'Clientes por prioridade' },
    cabecalhoOrdenavel(() => desenharFila(area, listaOriginal, ctx)),
    lista.map((c) => {
      const el = h('div', { class: `fila-item${temReagendado(c) ? ' reag' : ''}`, role: 'option', onclick: () => selecionar(c.codigo, false, true) },
        h('div', { class: 'fila-nome' },
          h('div', { class: 'nm-linha' }, h('span', { class: 'nm' }, nomeBonito(c.nome)), c.nota ? h('span', { class: 'nota-pino', title: `Anotação fixa: ${c.nota.texto}` }, '📌') : null),
          h('div', { class: 'mt-linha' }, seloCodigo(c), seloPerfil(c), seloMotivoTarefa(c, ctx.usuario), h('span', { class: 'mt' }, resumoLinha(c, ctx.usuario))),
          // etiqueta do reagendamento embaixo do nome: na coluna estreita da empresa ela passava por cima do atraso
          tagReagendadoCliente(c)),
        fila.variasBases ? h('div', null, colunaEmpresas(c)) : null,
        h('div', null, seloAtraso(c)),
        h('div', { class: 'fila-valor' }, moeda(valorNaLista(c, ctx.usuario, !!ctx.minhasTarefas))));
      itens.set(c.codigo, el);
      return el;
    }));

  // setas do teclado andam pela lista
  listaEl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = lista.findIndex((x) => x.codigo === fila.selecionado);
    const j = Math.min(lista.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
    selecionar(lista[j].codigo, true, true);
  });

  area.classList.toggle('multi', fila.variasBases);
  area.style.setProperty('--vagas', String(Math.max(1, fila.bases.length)));
  area.append(listaEl, painel);
  selecionar(fila.selecionado);
}

/**
 * Cabeçalho com colunas clicáveis. Cada clique na mesma coluna alterna:
 * maior primeiro -> menor primeiro -> volta para a ordem de prioridade.
 * (Cliente começa de A a Z.)
 */
function cabecalhoOrdenavel(redesenhar: () => void): HTMLElement {
  const coluna = (rot: string, campo: Exclude<CampoOrdem, 'prioridade'>, classe = '') => {
    const ativo = fila.ordem.campo === campo;
    const seta = ativo ? (fila.ordem.dir === 1 ? ' ↑' : ' ↓') : '';
    const primeiro: 1 | -1 = campo === 'cliente' ? 1 : -1;
    const dica = campo === 'cliente' ? 'Ordenar por nome' : campo === 'atraso' ? 'Ordenar por dias de atraso' : campo === 'chance' ? 'Ordenar pelo valor que se espera receber (valor × chance do perfil de pagamento)' : 'Ordenar por valor';
    return h('button', {
      class: `ordem ${classe}${ativo ? ' ativo' : ''}`, title: `${dica} (clique de novo para inverter)`,
      'aria-sort': ativo ? (fila.ordem.dir === 1 ? 'ascending' : 'descending') : 'none',
      onclick: () => {
        if (!ativo) fila.ordem = { campo, dir: primeiro };
        else if (fila.ordem.dir === primeiro) fila.ordem = { campo, dir: primeiro === 1 ? -1 : 1 };
        else fila.ordem = { campo: 'prioridade', dir: 1 };
        try { localStorage.setItem(CHAVE_ORDEM, JSON.stringify(fila.ordem)); } catch { /* sem armazenamento */ }
        redesenhar();
      },
    }, rot + seta);
  };
  const prioridade = fila.ordem.campo === 'prioridade';
  return h('div', { class: 'fila-cab' },
    // "Chance de receber" e o rótulo "ordem de prioridade" saíram do cabeçalho; a lista abre na prioridade
    // e o "voltar à prioridade" só aparece quando outra coluna está ordenando
    h('span', { class: 'cab-cliente' }, coluna('Cliente', 'cliente'),
      prioridade
        ? null
        : h('button', { class: 'ordem-voltar', onclick: () => {
            fila.ordem = { campo: 'prioridade', dir: 1 };
            try { localStorage.setItem(CHAVE_ORDEM, JSON.stringify(fila.ordem)); } catch { /* sem armazenamento */ }
            redesenhar();
          } }, 'voltar à prioridade')),
    fila.variasBases ? h('span', { class: 'cab-empresas' }, 'Empresa') : null,
    coluna('Atraso / vencimento', 'atraso'),
    coluna('Valor atual', 'valor', 'd'));
}

/** Original + juros + multa = atualizado (multa só entra quando o título já venceu). */
function partes(ts: Titulo[]): { original: number; juros: number; multa: number; atual: number } {
  const original = ts.reduce((s, t) => s + t.valor, 0);
  const juros = ts.reduce((s, t) => s + t.juros, 0);
  const atual = ts.reduce((s, t) => s + t.valorAtual, 0);
  const multa = Math.max(0, Math.round((atual - original - juros) * 100) / 100);
  return { original, juros, multa, atual };
}

function composicaoTexto(ts: Titulo[], dias?: number): (HTMLElement | string)[] {
  const p = partes(ts);
  return [
    h('span', null, 'Original ', h('b', null, moeda(p.original))),
    ' + ', h('span', null, `Juros${dias ? ` (${inteiro(dias)} ${dias === 1 ? 'dia' : 'dias'})` : ''} `, h('b', null, moeda(p.juros))),
    ' + ', h('span', null, 'Multa ', h('b', null, moeda(p.multa))),
    ' = ', h('span', null, h('b', null, moeda(p.atual))),
  ];
}

/** Quadro do cabeçalho do cliente: de onde vem o total atualizado. */
function composicao(ts: Titulo[]): HTMLElement | null {
  const p = partes(ts);
  if (Math.abs(p.atual - p.original) < 0.005) return null;
  const item = (rot: string, v: number, cls = '') => h('div', { class: `comp-item ${cls}` }, h('span', null, rot), h('strong', null, moeda(v)));
  return h('div', { class: 'det-comp' },
    item('Valor original', p.original),
    h('span', { class: 'comp-op' }, '+'),
    item('Juros', p.juros),
    h('span', { class: 'comp-op' }, '+'),
    item('Multa', p.multa),
    h('span', { class: 'comp-op' }, '='),
    item('Total atualizado', p.atual, 'comp-total'));
}

/** Na tarefa só se cobra título vencido há 1 dia ou mais: o que ainda não venceu (ou vence hoje)
 *  aparece apagado, fora dos valores e do registro. */
/** Já pago e aguardando a baixa no ERP: comprovante anexado, PIX pago ou boleto liquidado no retorno do banco.
 *  Não se cobra, não entra no registro nem nos valores, e na tarefa vem desmarcado. */
export const pagoAguardando = (t: Titulo): boolean => !!t.comprovante || !!t.pixPago;
/** Etiqueta curta do título pago: "Liquidação Bradesco", "PIX pago" ou "Comprovante". */
const rotuloPago = (t: Titulo): string => t.comprovante ? '📎 pago' : t.pixPago?.startsWith('Liquidação') ? t.pixPago.split(':')[0] : 'PIX pago';
export const cobravelNaTarefa = (t: Titulo): boolean => t.dias > 0 && !pagoAguardando(t);
export const ehMinhaTarefa = (c: ClientePainel, usuario: string): boolean => !!c.tarefaCom && c.tarefaCom.toUpperCase() === usuario.toUpperCase();
/** Valor do cliente na lista: em "Minhas tarefas", só o que é cobrável. */
export function valorNaLista(c: ClientePainel, usuario: string, minhas: boolean): number {
  if (minhas && ehMinhaTarefa(c, usuario)) return c.titulos.filter(cobravelNaTarefa).reduce((a, t) => a + t.valorAtual, 0);
  // títulos já pagos (aguardando baixa) não contam no valor
  return c.titulos.some(pagoAguardando) ? c.titulos.filter((t) => !pagoAguardando(t)).reduce((a, t) => a + t.valorAtual, 0) : c.totalAtual;
}

function desenharDetalhe(painel: HTMLElement, c: ClientePainel, ctx: ContextoFila, proximo: () => void): void {
  limpar(painel);
  // dentro de "Minhas tarefas": os títulos vêm todos marcados; o registro vale só para os que
  // continuarem marcados (o operador desmarca o que não foi cobrado). Registrar conclui a tarefa.
  const deTarefa = !!ctx.minhasTarefas && !!c.tarefaCom && c.tarefaCom.toUpperCase() === ctx.usuario.toUpperCase();
  const novo = !ctx.marcados.has(c.codigo);
  const marcados = ctx.marcados.get(c.codigo) ?? new Set<string>();
  ctx.marcados.set(c.codigo, marcados);
  // título com comprovante anexado (aguardando baixa no ERP) fica apagado e não é cobrado, em qualquer lista
  const foraDaTarefa = (t: Titulo) => pagoAguardando(t) || (deTarefa && !cobravelNaTarefa(t));
  const daCobranca = deTarefa ? c.titulos.filter(cobravelNaTarefa) : c.titulos.filter((t) => !pagoAguardando(t));
  for (const t of c.titulos) if (foraDaTarefa(t)) marcados.delete(chaveTit(t));
  if (deTarefa && (novo || marcados.size === 0)) for (const t of daCobranca) marcados.add(chaveTit(t));
  const MOTIVO_TAREFA = 'Cliente de tarefa: ao registrar, a tarefa é concluída e o cliente sai da lista. Marque os títulos cobrados e use "Registrar cobrança".';

  const docsMarcados = () => [...new Set(c.titulos.filter((t) => marcados.has(chaveTit(t))).map((t) => t.documento))];
  const registrar = (t: Titulo[]) => {
    if (ctx.top10) {
      void alerta('Não é possível registrar ocorrência dentro do Top 10 Devedores.\n\nAbra a lista geral (Todas) ou outra faixa para registrar.', 'Top 10');
      return;
    }
    void abrirRegistro(c, t, ctx.situacoes, () => {
      void atualizarPausa();
      if (ligacaoContinua()) { fila.discarEm = Date.now(); proximo(); }
      ctx.recarregar();
    }, { viaTarefa: deTarefa });
  };

  // cabeçalho
  const contato: (HTMLElement | null)[] = [
    c.telefone ? h('span', { class: 'tel-erp' }, 'Tel. ', telefonesDoErp(c, () => ctx.redesenhar?.())) : null,
    h('button', { class: 'btn-roteiro', title: 'Roteiro da ligação para a faixa de atraso deste cliente: o que falar, o que oferecer e como responder às objeções', onclick: () => void abrirRoteiro(c) }, '📋 Como abordar'),
    situacaoEmail(c.email) === 'ok'
      ? h('span', null, 'E-mail ', h('strong', null, c.email))
      : h('span', { class: 'falta-email' }, situacaoEmail(c.email) === 'sem' ? 'Sem e-mail cadastrado' : `E-mail inválido: ${c.email}`),
  ];
  painel.appendChild(h('div', { class: 'det-cab' },
    h('div', { class: 'det-nome' }, nomeBonito(c.nome), seloComportamento(c)),
    h('div', { class: 'mt' }, `${documentoFormatado(c.cnpj)} · ${codigosTela(c)}${c.tarefaCom ? ` · tarefa de ${nomeBonito(c.tarefaCom)}` : ''}`),
    h('div', { class: 'det-contato' }, contato),
    preferenciasContato(c.codigo, c.nome),
    blocoContatos(c, () => ctx.redesenhar?.()),
    blocoNota(c, () => ctx.redesenhar?.()),
    composicao(daCobranca) ?? h('div', { class: 'det-total' },
      h('span', null, deTarefa ? 'Total vencido da tarefa' : 'Total em aberto'), h('strong', null, moeda(daCobranca.reduce((a, t) => a + t.valorAtual, 0))))));
  const pagos = (ctx.pagamentos ?? []).filter((p) => p.codigo === c.codigo);
  if (pagos.length) {
    painel.appendChild(h('div', { class: 'aviso-pago' },
      h('strong', null, pagos.length === 1 ? 'Pagou recentemente: ' : `Pagou ${pagos.length} títulos recentemente: `),
      pagos.map((p) => `${moeda(p.valor)} em ${p.dataPagamento} (doc. ${docTela(p.documento)})`).join(' · '),
      h('span', { class: 'cinza' }, ' — confira antes de cobrar os demais títulos.')));
  }
  const compCli = c.titulos.filter((t) => t.comprovante);
  if (compCli.length) {
    // conferido no extrato (sem arquivo) e comprovante do cliente aparecem separados: só o comprovante tem "Ver comprovante"
    const ehExtrato = (t: Titulo) => t.comprovante!.texto.startsWith('Pagamento');
    const grupos: [Titulo[], boolean][] = [[compCli.filter((t) => !ehExtrato(t)), false], [compCli.filter(ehExtrato), true]];
    for (const [ts, extrato] of grupos) {
      if (!ts.length) continue;
      const ids = [...new Set(ts.map((t) => t.comprovante!.id))];
      painel.appendChild(h('div', { class: 'aviso-pago aviso-comp' },
        h('strong', null, extrato ? '🏦 Pagamento conferido no extrato, aguardando baixa no ERP: ' : '📎 Comprovante recebido, aguardando baixa no ERP: '),
        ts.map((t) => `doc. ${docTela(t.documento)}`).join(' · '),
        ` (${extrato ? ts[0].comprovante!.texto.replace(/^Pagamento /, '').replace(/ conferido no extrato/, '') : ts[0].comprovante!.texto.replace(/^Comprovante /, '')})`,
        h('span', { class: 'cinza' }, ' — não precisa cobrar. '),
        extrato ? null : ids.map((id) => h('a', { class: 'link-acao', onclick: () => void verComprovante(id, `Comprovante · ${c.nome}`) }, ids.length > 1 ? `Ver comprovante ${id}` : 'Ver comprovante'))));
    }
  }
  const pixCli = c.titulos.filter((t) => t.pixPago);
  if (pixCli.length) {
    // pixPago = pago por PIX ou boleto do retorno do banco: o texto de cada um já diz a forma
    const minusc = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
    painel.appendChild(h('div', { class: 'aviso-pago' }, h('strong', null, `${pixCli.length > 1 ? 'Documentos pagos' : 'Documento pago'}, aguardando baixa no ERP: `),
      pixCli.map((t) => `${docTela(t.documento)}: ${minusc(t.pixPago!)}`).join(' · '), h('span', { class: 'cinza' }, ' — não precisa cobrar.')));
  }
  const acordosCli = [...new Set(c.titulos.map((t) => t.acordoInfo).filter(Boolean))];
  if (acordosCli.length) {
    const hojeAc = acordosCli.every((x) => x!.includes('vence hoje'));
    painel.appendChild(h('div', { class: `aviso-promessa${hojeAc ? '' : ' quebrada'}` }, h('strong', null, hojeAc ? 'Acordo para hoje: ' : 'Acordo com parcela atrasada: '), acordosCli.join(' · ')));
  }
  // acordo do cliente: o que cobrar (entrada ou qual parcela) e quando
  const lugarAcordo = h('div');
  painel.appendChild(lugarAcordo);
  void acordosAtivos(c.codigo).then((lista) => { limpar(lugarAcordo); for (const a of lista) lugarAcordo.appendChild(caixaAcordo(a)); });
  const promsCli = c.titulos.filter((t) => t.promessa);
  if (promsCli.length) {
    const vencida = promsCli.some((t) => dataNum(t.promessa!) < dataNum(hojeBR()));
    painel.appendChild(h('div', { class: `aviso-promessa${vencida ? ' quebrada' : ''}` },
      h('strong', null, vencida ? 'Promessa não cumprida: ' : 'Promessa para hoje: '),
      promsCli.map((t) => `doc. ${docTela(t.documento)} prometido para ${t.promessa}`).join(' · ')));
  }

  // títulos (agrupados por empresa quando a carteira tem mais de uma)
  const linhaTitulo = (t: Titulo) => {
    const ag = agendaDoTitulo(t, deTarefa);
    const fora = foraDaTarefa(t);
    const chk = h('input', { type: 'checkbox', checked: !fora && marcados.has(chaveTit(t)), disabled: fora, 'aria-label': `Marcar ${docTela(t.documento)}` });
    chk.addEventListener('change', () => { if (chk.checked) marcados.add(chaveTit(t)); else marcados.delete(chaveTit(t)); });
    const protesto = t.protesto === 'PROTESTAR'
      ? h('button', { class: 'btn-mini btn-protestar', onclick: async () => {
          if (!(await confirmar(`Deseja realmente enviar o título ${docTela(t.documento)}${t.base ? ` (${t.base})` : ''} para protesto?\n\nIsso marcará o título como protestado no banco de dados.`, 'Confirmar protesto'))) return;
          const r = await comEspera(() => chamar<string>('titulo:protestar', t.documento));
          if (r) { toast(r, 'ok'); t.protesto = 'PROTESTADO'; ctx.redesenhar(); }
        } }, 'Protestar')
      : t.protesto === 'PROTESTADO' ? h('span', { class: 'protestado' }, 'Protestado') : null;
    const prazo = t.dias > 0 ? `${plural(t.dias, 'dia', 'dias')} de atraso`
      : diasAteVencer(t.vencimento) > 0 ? `vence em ${plural(diasAteVencer(t.vencimento), 'dia', 'dias')}` : 'vence hoje';
    return h('div', { class: `det-titulo ${classeFaixa(t)}${fora ? ' fora-tarefa' : ''}`, title: t.comprovante ? `${t.comprovante.texto}, aguardando baixa no ERP: não entra nos valores nem no registro.` : t.pixPago ? `${t.pixPago}. Aguardando baixa no ERP: não se cobra, não entra nos valores nem no registro.` : fora ? 'Ainda não venceu (ou vence hoje): não entra na tarefa, nos valores nem no registro.' : undefined },
      h('label', { class: 'det-doc' }, chk,
        h('span', null, h('strong', null, docEl(t.documento)), h('span', { class: 'mt' }, ` · venc. ${dataBR(t.vencimento)} · ${prazo}`),
          ag ? h('span', { class: `tag-agendado${ag.hoje ? ' hoje' : ''}`, title: ag.motivo }, ag.texto) : null,
          t.comprovante ? (t.comprovante.texto.startsWith('Pagamento')
            ? h('span', { class: 'tag-comprovante', title: t.comprovante.texto }, '🏦 pago (extrato), aguardando baixa')
            : h('a', { class: 'tag-comprovante', title: 'Ver o comprovante', onclick: (e: Event) => { e.preventDefault(); void verComprovante(t.comprovante!.id, `Comprovante · ${c.nome}`); } }, '📎 pago, aguardando baixa'))
            : t.pixPago ? h('span', { class: 'tag-pago-banco', title: t.pixPago }, `${rotuloPago(t)}, aguardando baixa no ERP`)
            : fora ? h('span', { class: 'tag-fora-tarefa' }, 'fora da tarefa') : null,
          t.parcialInfo ? h('span', { class: 'tag-parcial', title: `Pagamento parcial lançado, aguardando a baixa no ERP: ${t.parcialInfo}. Cobre só o saldo.` }, /saldo/.test(t.parcialInfo) ? `💰 ${t.parcialInfo}` : `💰 ${t.parcialInfo} · saldo aprox. ${moeda(Math.max(0, t.valorAtual - (Number((/recebeu R\$\s*([\d.]+,\d{2})/.exec(t.parcialInfo)?.[1] ?? '0').replace(/\./g, '').replace(',', '.')) || 0)))}`) : null)),
      h('span', { class: 'det-valor' }, moeda(t.valorAtual)),
      t.valorAtual !== t.valor ? h('div', { class: 'det-composicao' }, composicaoTexto([t], t.dias)) : null,
      h('div', { class: 'det-acoes' },
        pagoAguardando(t) ? h('span', { class: 'cinza' }, 'não precisa cobrar')
          : h('a', { class: 'link-acao', title: 'Preparar e-mail deste título', onclick: () => void abrirEmailTitulo(c, t.documento) }, t.acao),
        tagReagendado(t),
        h('span', { class: 'espaco' }),
        protesto,
        ag && !pagoAguardando(t)
          ? h('button', { class: 'btn-mini', title: 'Agendou errado? Mude a data, a hora, a situação, o resultado ou a observação deste agendamento',
              onclick: () => void editarAgendamento(c, t, ctx.recarregar) }, '✎ Editar agendamento')
          : null,
        pagoAguardando(t)
          ? h('button', { class: 'btn-mini btn-registrar', disabled: true, title: t.comprovante ? 'Comprovante recebido: aguardando baixa no ERP' : `${t.pixPago}: aguardando baixa no ERP` }, 'Pago')
          : ag?.bloqueado
          ? h('button', { class: 'btn-mini btn-registrar', disabled: true, title: ag.motivo }, 'Agendado')
          : deTarefa
            ? h('button', { class: 'btn-mini btn-registrar', disabled: true, title: MOTIVO_TAREFA }, 'Registrar')
            : h('button', { class: 'btn-mini btn-registrar', onclick: () => registrar([t]) }, 'Registrar')));
  };

  const grupos = new Map<string, Titulo[]>();
  for (const t of c.titulos) {
    const k = fila.variasBases ? (t.base || '-') : '';
    grupos.set(k, [...(grupos.get(k) ?? []), t]);
  }
  const titulos = h('div', { class: 'det-sec' },
    // título "Títulos em aberto" e o aviso do cliente de tarefa ficam ocultos (pedido da supervisão)
    [...grupos.entries()].flatMap(([empresa, ts]): HTMLElement[] => {
      if (!empresa) return ts.map(linhaTitulo);
      const contam = ts.filter((t) => !foraDaTarefa(t));
      const total = contam.reduce((s2, t) => s2 + t.valorAtual, 0);
      const marcarTodos = h('input', { type: 'checkbox', title: `Marcar todos os títulos de ${empresa}`, disabled: !contam.length,
        checked: !!contam.length && contam.every((t) => marcados.has(chaveTit(t))) });
      const corpo = h('div', { class: 'grupo-empresa-corpo' }, ts.map(linhaTitulo));
      marcarTodos.addEventListener('change', () => {
        for (const t of contam) { if (marcarTodos.checked) marcados.add(chaveTit(t)); else marcados.delete(chaveTit(t)); }
        corpo.querySelectorAll<HTMLInputElement>('input[type=checkbox]:not(:disabled)').forEach((x) => { x.checked = marcarTodos.checked; });
      });
      return [h('div', { class: 'grupo-empresa' },
        h('div', { class: 'grupo-empresa-cab' },
          h('label', { class: 'check' }, marcarTodos, h('span', { class: 'tag-base' }, empresa)),
          h('span', { class: 'mt' }, (() => {
            const comp = ts.filter(pagoAguardando).length;
            const fora = ts.length - contam.length - comp;
            return `${ts.length} ${ts.length === 1 ? 'título' : 'títulos'}${comp ? ` · ${comp} pago${comp > 1 ? 's' : ''}, aguardando baixa` : ''}${fora > 0 ? ` · ${fora} fora da tarefa` : ''}`;
          })()),
          h('span', { class: 'espaco' }),
          h('strong', null, moeda(total))),
        corpo)];
    }));
  painel.appendChild(titulos);

  // últimas cobranças
  const hist = h('div', { class: 'det-sec' },
    h('div', { class: 'det-rot' }, 'Últimas cobranças',
      h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(c.codigo, c.nome, () => { fila.historico.delete(c.codigo); void carregarHistorico(c, corpoHist); }) }, 'ver tudo')));
  const corpoHist = h('div', { class: 'det-hist' });
  hist.appendChild(corpoHist);
  painel.appendChild(hist);
  void carregarHistorico(c, corpoHist);

  // ações
  painel.appendChild(h('div', { class: 'det-botoes' },
    h('button', { class: 'btn btn-verde', title: deTarefa ? 'Cliente de tarefa: registra nos títulos marcados (vêm todos marcados; desmarque o que não foi cobrado)' : 'Registra nos títulos marcados (ou no de maior atraso, se nenhum estiver marcado)', onclick: () => {
      // cliente da própria tarefa fora da lista "Minhas tarefas": só pela tarefa
      // (exceção: aberto pelo "Agendados para hoje", para cumprir o agendamento)
      const viaAgendadosCli = c.titulos.length > 0 && c.titulos.every((t) => t.horaAgendada !== undefined);
      if (estado.travaTarefa && !deTarefa && !viaAgendadosCli && c.tarefaCom && c.tarefaCom.toUpperCase() === ctx.usuario.toUpperCase()) { void alerta(MSG_FORA_DA_TAREFA, 'Cliente na lista de tarefa'); return; }
      const ms = c.titulos.filter((t) => marcados.has(chaveTit(t)));
      if (deTarefa && daCobranca.length && !ms.some((t) => daCobranca.includes(t))) { void alerta('Marque pelo menos um título que foi cobrado.', 'Cliente de tarefa'); return; }
      const alvo = deTarefa ? daCobranca.filter((t) => marcados.has(chaveTit(t))) : ms.length ? ms : daCobranca.length ? [maiorAtraso({ ...c, titulos: daCobranca })] : [];
      if (!alvo.length) {
        void alerta(c.titulos.some(pagoAguardando) && !daCobranca.length
          ? 'Todos os títulos deste cliente já foram pagos (comprovante, PIX ou retorno do banco) e estão aguardando a baixa no ERP: não precisa cobrar.'
          : 'Nenhum título vencido neste cliente: os que aparecem ainda não venceram (ou vencem hoje) e não entram na tarefa.', deTarefa ? 'Cliente de tarefa' : 'Comprovante');
        return;
      }
      const presos = alvo.filter((t) => agendaDoTitulo(t, deTarefa)?.bloqueado);
      const livres = alvo.filter((t) => !agendaDoTitulo(t, deTarefa)?.bloqueado);
      if (!livres.length) { void alerta(presos.map((t) => agendaDoTitulo(t, deTarefa)!.motivo).join('\n\n'), 'Título agendado'); return; }
      if (presos.length) toast(`${presos.length} título(s) agendado(s) ficaram de fora: ${presos.map((t) => docTela(t.documento)).join(', ')}`, 'info', 7000);
      registrar(livres);
    } }, 'Registrar cobrança'),
    h('button', { class: 'btn btn-acordo', title: 'Simular descontos, entrada e parcelas e registrar o acordo', onclick: () => {
      if (ctx.top10) { void alerta('Abra a lista geral (Todas) ou outra faixa para fazer acordo.', 'Top 10'); return; }
      void simuladorAcordo(c, marcados, ctx.situacoes, ctx.recarregar, { viaTarefa: deTarefa });
    } }, 'Simular acordo'),
    h('button', { class: 'btn', onclick: () => void abrirWhatsApp(c, docsMarcados()) }, 'WhatsApp'),
    h('button', { class: 'btn', title: 'O cliente pagou: anexe o comprovante ou informe que conferiu no extrato. A ocorrência fica registrada no histórico e os títulos param de ser cobrados até a baixa no ERP',
      onclick: () => void anexarComprovante(c, docsMarcados(), () => ctx.recarregar()) }, '✓ Já pagou'),
    // ações menos usadas ficam em "Mais ações" (o painel ficava apertado e cortava os botões)
    (() => {
      const item = (rot: string, dica: string, fn: () => void) => h('button', { class: 'menu-item', title: dica, onclick: () => { pop.hidden = true; fn(); } }, rot);
      const pop: HTMLElement = h('div', { class: 'menu-pop pop-acoes', hidden: true },
        item('Gerar PIX', 'Gerar um PIX com o valor atualizado dos títulos marcados (ou de todos)', () => void gerarPix(c, docsMarcados())),
        item('Link do cliente', 'Copiar o link para o cliente pagar ou negociar sozinho', () => void linkCliente(c)),
        item('E-mail', situacaoEmail(c.email) === 'ok' ? 'Enviar e-mail com todos os títulos' : 'Este cliente não tem e-mail válido no cadastro: a tela abre para você digitar o e-mail', () => void abrirEmailTodos(c)),
        item('Simular recebimento', 'Calcular quanto o cliente vai pagar numa data (valor + juros + multa de cada título)', () => simularRecebimento(c)));
      const btn = h('button', { class: 'btn btn-menu', 'aria-haspopup': 'true', title: 'PIX, link do cliente, e-mail e simular recebimento' }, 'Mais ações ▴');
      btn.addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; });
      pop.addEventListener('click', (e) => e.stopPropagation());
      fecharAcoesAoClicarFora();
      return h('span', { class: 'menu-ancora acoes-mais' }, btn, pop);
    })(),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: proximo, title: 'Seta para baixo ou tecla P também passam para o próximo' }, 'Próximo cliente')));

  // atalhos de teclado (R, L, W, A, P) agem sobre este cliente
  const clicar = (sel: string, texto?: string) => () => {
    const b = [...painel.querySelectorAll<HTMLButtonElement>(sel)].find((x) => !texto || x.textContent?.trim() === texto);
    if (b && !b.disabled) b.click();
  };
  fila.acoes = {
    registrar: clicar('.det-botoes button', 'Registrar cobrança'),
    acordo: clicar('.det-botoes button', 'Simular acordo'),
    whats: clicar('.det-botoes button', 'WhatsApp'),
    proximo,
    ligar: () => { const b = painel.querySelector<HTMLButtonElement>('.tel-ligar'); if (b) b.click(); else toast('Sem telefone para ligar (ou a telefonia está desligada).', 'info'); },
  };
  // ligação contínua: acabou de registrar o cliente anterior e passou para este
  if (fila.discarEm && Date.now() - fila.discarEm < 20_000) { fila.discarEm = 0; contagemParaLigar(c, painel); }
}

/** Um só ouvinte no documento fecha o menu "Mais ações" de qualquer cliente aberto. */
let ouvinteAcoes = false;
function fecharAcoesAoClicarFora(): void {
  if (ouvinteAcoes) return;
  ouvinteAcoes = true;
  document.addEventListener('click', () => { document.querySelectorAll<HTMLElement>('.pop-acoes').forEach((p) => { p.hidden = true; }); });
}

// ---------- ligação contínua ----------
const PREF_CONTINUA = 'cobranca.ligacaoContinua';
export function ligacaoContinua(): boolean { try { return localStorage.getItem(PREF_CONTINUA) === 'sim'; } catch { return false; } }
export function definirLigacaoContinua(sim: boolean): void { try { localStorage.setItem(PREF_CONTINUA, sim ? 'sim' : 'nao'); } catch { /* sem armazenamento */ } }
let contagem: { el: HTMLElement; t: number } | null = null;
function pararContagem(): void { if (contagem) { clearInterval(contagem.t); contagem.el.remove(); contagem = null; } }
function contagemParaLigar(c: ClientePainel, painel: HTMLElement): void {
  pararContagem();
  const botao = painel.querySelector<HTMLButtonElement>('.tel-ligar');
  if (!botao || fila.modoTel === 'DESLIGADO') { toast(`Próximo cliente: ${nomeBonito(c.nome)}.`, 'info'); return; }
  let n = 5;
  const txt = h('span', null);
  const ligar = () => { pararContagem(); botao.click(); };
  const el = h('div', { class: 'contagem-ligar', role: 'status' },
    txt,
    h('button', { class: 'btn btn-verde', onclick: ligar }, 'Ligar agora'),
    h('button', { class: 'btn', onclick: pararContagem }, 'Cancelar'));
  const pintar = () => { txt.textContent = `📞 Ligando para ${nomeBonito(c.nome)} em ${n}s…`; };
  pintar();
  document.body.appendChild(el);
  contagem = { el, t: window.setInterval(() => { n--; if (n <= 0) ligar(); else pintar(); }, 1000) };
}

// ---------- atalhos de teclado da tela do operador ----------
let atalhosLigados = false;
export function ligarAtalhos(): void {
  if (atalhosLigados) return;
  atalhosLigados = true;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    const alvo = e.target as HTMLElement | null;
    if (alvo && (alvo.closest('input, textarea, select, [contenteditable="true"]'))) return;
    if (e.key === 'Escape' && contagem) { pararContagem(); return; }
    // com uma pergunta aberta, ou com o cursor dentro de uma janela, os atalhos não valem
    if (document.querySelector('.modal-fundo:not(.modal-livre):not(.minimizada)')) return;
    if (alvo?.closest('.modal')) return;
    const a = fila.acoes;
    if (!a || !document.querySelector('.fila-detalhe')) return;
    const k = e.key.toLowerCase();
    const mapa: Record<string, (() => void) | undefined> = { r: a.registrar, l: a.ligar, w: a.whats, a: a.acordo, p: a.proximo };
    if (mapa[k]) { e.preventDefault(); mapa[k]!(); }
    else if (e.key === '?') { e.preventDefault(); void alerta('R = Registrar cobrança\nL = Ligar para o cliente\nW = WhatsApp\nA = Simular acordo\nP = Próximo cliente\nSeta para baixo / para cima = andar na lista\nCtrl+Enter = salvar o registro', 'Atalhos de teclado'); }
  });
}

// ---------- contatos do cliente ----------
const digitos = (t: string) => t.replace(/\D/g, '');
function telErrado(c: ClientePainel, tel: string): boolean {
  const d = digitos(tel).slice(-8);
  return !!d && (c.contatos ?? []).some((x) => x.errado && digitos(x.telefone).endsWith(d));
}
async function marcarErrado(c: ClientePainel, tel: string, errado: boolean, redesenhar: () => void): Promise<void> {
  if (errado && !(await confirmar(`Marcar ${tel} como número errado? Ele fica riscado e não dá mais para ligar por ele (dá para desfazer).`, 'Número errado'))) return;
  const r = await comEspera(() => chamar<ContatoCliente[]>('contato:errado', c.codigo, tel, errado));
  if (!r) return;
  c.contatos = r;
  toast(errado ? 'Número marcado como errado.' : 'Número liberado de novo.', 'ok');
  redesenhar();
}
/** Telefones que vêm do ERP: clicáveis, com o "✕ errado" ao lado; os errados ficam riscados. */
function telefonesDoErp(c: ClientePainel, redesenhar: () => void): HTMLElement {
  const nums = c.telefone.split(/[\/,;]| - /).map((x) => x.trim()).filter((x) => digitos(x).length >= 8);
  if (!nums.length) return telefonesClicaveis(c.codigo, c.telefone, fila.modoTel);
  return h('span', { class: 'tel-lista' }, nums.map((n) => telErrado(c, n)
    ? h('span', { class: 'tel-errado', title: 'Número marcado como errado' }, h('s', null, n),
        h('button', { class: 'link tel-x', type: 'button', title: 'Desfazer: o número está certo', onclick: () => void marcarErrado(c, n, false, redesenhar) }, 'desfazer'))
    : h('span', { class: 'tel-item' }, telefonesClicaveis(c.codigo, n, fila.modoTel),
        h('button', { class: 'tel-x', type: 'button', title: 'Número errado (não é deste cliente / não existe)', onclick: () => void marcarErrado(c, n, true, redesenhar) }, '✕'))));
}
function blocoContatos(c: ClientePainel, redesenhar: () => void): HTMLElement {
  const lista = (c.contatos ?? []).filter((x) => x.origem === 'MANUAL');
  const caixa = h('div', { class: 'contatos-cli' });
  for (const x of lista) {
    const tel = x.telefone
      ? (x.errado
        ? h('span', { class: 'tel-errado' }, h('s', null, x.telefone), h('button', { class: 'link tel-x', type: 'button', onclick: () => void marcarErrado(c, x.telefone, false, redesenhar) }, 'desfazer'))
        : h('span', { class: 'tel-item' }, telefonesClicaveis(c.codigo, x.telefone, fila.modoTel),
            h('button', { class: 'tel-x', type: 'button', title: 'Número errado', onclick: () => void marcarErrado(c, x.telefone, true, redesenhar) }, '✕')))
      : null;
    caixa.appendChild(h('div', { class: 'contato-linha' },
      h('strong', null, x.nome || 'Contato'), x.cargo ? h('span', { class: 'cinza' }, ` (${x.cargo})`) : null,
      tel ? h('span', null, ' · ', tel) : null,
      x.email ? h('span', null, ' · ', h('a', { class: 'link', title: 'Enviar e-mail de cobrança para este endereço', onclick: () => void abrirEmailTodos(c, undefined, x.email) }, `✉ ${x.email}`)) : null,
      x.horario ? h('span', { class: 'contato-hr' }, ` · 🕑 ${x.horario}`) : null,
      x.obs ? h('span', { class: 'cinza' }, ` · ${x.obs}`) : null,
      h('button', { class: 'link', type: 'button', onclick: () => void editarContato(c, x, redesenhar) }, 'alterar')));
  }
  caixa.appendChild(h('button', { class: 'link nota-nova', type: 'button', title: 'Outra pessoa, telefone ou e-mail do cliente (dono, financeiro...) com o melhor horário', onclick: () => void editarContato(c, null, redesenhar) }, '+ Contato'));
  return caixa;
}
async function editarContato(c: ClientePainel, x: ContatoCliente | null, redesenhar: () => void): Promise<void> {
  const m = modal(x ? 'Alterar contato' : 'Novo contato do cliente', { largura: '520px' });
  const ent = (v: string, ph: string) => { const i = h('input', { class: 'campo', placeholder: ph }) as HTMLInputElement; i.value = v; return i; };
  const nome = ent(x?.nome ?? '', 'Ex.: Sr. João');
  const cargo = ent(x?.cargo ?? '', 'Ex.: Dono, Financeiro');
  const tel = ent(x?.telefone ?? '', 'Com DDD. Ex.: 92 99999-0000');
  const hr = ent(x?.horario ?? '', 'Ex.: depois das 14h, só de manhã');
  const obs = ent(x?.obs ?? '', 'Ex.: prefere WhatsApp');
  const email = ent(x?.email ?? '', 'Ex.: financeiro@cliente.com.br');
  email.type = 'email';
  const linha = (rot: string, el: HTMLElement) => h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, rot), el);
  m.corpo.append(h('p', { class: 'rot-ajuda', style: 'margin-top:0' }, `${nomeBonito(c.nome)}: aparece para todos os operadores no painel do cliente.`),
    h('div', { class: 'reg-datas' }, linha('Nome', nome), linha('Cargo / quem é', cargo)),
    h('div', { class: 'reg-datas' }, linha('Telefone', tel), linha('E-mail alternativo', email)),
    h('div', { class: 'reg-datas' }, linha('Melhor horário', hr), linha('Observação', obs)));
  const gravar = async () => {
    const r = await comEspera(() => chamar<ContatoCliente[]>('contato:salvar', c.codigo, { id: x?.id, nome: nome.value, cargo: cargo.value, telefone: tel.value, email: email.value, horario: hr.value, obs: obs.value }));
    if (!r) return;
    c.contatos = r; toast('Contato gravado.', 'ok'); m.fechar(); redesenhar();
  };
  m.rodape.append(
    x ? h('button', { class: 'btn', onclick: async () => {
      if (!(await confirmar('Apagar este contato?', 'Contato'))) return;
      const r = await comEspera(() => chamar<ContatoCliente[]>('contato:excluir', c.codigo, x.id));
      if (!r) return;
      c.contatos = r; toast('Contato apagado.', 'ok'); m.fechar(); redesenhar();
    } }, 'Apagar') : h('span'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: m.fechar }, 'Cancelar'),
    h('button', { class: 'btn btn-verde', onclick: () => void gravar() }, 'Gravar'));
}

/**
 * Agendamento do título: no dia, só se registra pelo botão "Agendados para hoje";
 * antes do dia, não se registra. Devolve null quando não há agendamento valendo.
 */
function agendaDoTitulo(t: Titulo, emTarefa = false): { hoje: boolean; bloqueado: boolean; texto: string; motivo: string } | null {
  if (!t.proxContato) return null;
  const dia = dataNum(t.proxContato), hj = dataNum(hojeBR());
  if (dia < hj) return null;   // agendamento passado: já pode cobrar
  const hora = t.proxHora ? ` às ${t.proxHora}` : '';
  // título veio do botão "Agendados para hoje", ou cliente da tarefa aberto pela lista "Minhas tarefas"
  // (cliente de tarefa só registra pela tarefa: o agendamento de hoje é cumprido por ali)
  const viaAgendados = t.horaAgendada !== undefined || emTarefa;
  if (dia === hj) {
    return {
      hoje: true, bloqueado: !viaAgendados, texto: `Agendado para hoje${hora}`,
      motivo: viaAgendados ? `Agendado para hoje${hora}.` : `O título ${docTela(t.documento)} está agendado para hoje${hora}. Registre pelo botão "Agendados para hoje" (ou "Promessas para hoje", se for promessa).`,
    };
  }
  return {
    hoje: false, bloqueado: true, texto: `Agendado para ${t.proxContato.slice(0, 5)}${hora}`,
    motivo: `O título ${docTela(t.documento)} está agendado para ${t.proxContato}${hora}. Ele só pode ser registrado nesse dia, pelo botão "Agendados para hoje" (ou "Promessas para hoje", se for promessa).`,
  };
}

/** Botão "Editar agendamento" do título: corrige o último registro dele; gravado, a fila recarrega e o título segue a nova data. */
async function editarAgendamento(c: ClientePainel, t: Titulo, recarregar: () => void): Promise<void> {
  const r = await comEspera(() => chamar<{ linha: LinhaHistorico | null; motivo: string }>('hist:doTitulo', c.codigo, t.documento, t.vencimento));
  if (!r) return;
  if (!r.linha) { void alerta(r.motivo, 'Editar agendamento'); return; }
  await editarRegistro(r.linha, () => { fila.historico.delete(c.codigo); recarregar(); }, 'Editar agendamento');
}

async function carregarHistorico(c: ClientePainel, alvo: HTMLElement): Promise<void> {
  const desenhar = () => {
    const v = fila.historico.get(c.codigo);
    limpar(alvo);
    if (v === 'carregando' || v === undefined) { alvo.appendChild(h('div', { class: 'mt' }, 'Carregando...')); return; }
    if (v === 'erro') { alvo.appendChild(h('div', { class: 'mt' }, 'Não foi possível carregar o histórico.')); return; }
    const registros = v.filter((l) => l.tipo === 'REGISTRO' || l.tipo === 'AGENDA' || !l.tipo).slice(0, 4);
    if (!registros.length) { alvo.appendChild(h('div', { class: 'mt' }, 'Nenhuma cobrança registrada ainda.')); return; }
    for (const l of registros) {
      const texto = [l.resultado, l.observacao].filter(Boolean).join(' - ');
      alvo.appendChild(h('div', { class: 'hist-linha' },
        h('span', { class: 'hist-data' }, l.dataHora.slice(0, 5)),
        h('span', null, h('span', { class: 'hist-quem' }, nomeBonito(l.usuario.split(' ')[0] || '-')), ' ',
          l.tipo === 'AGENDA' ? h('span', { class: 'tag-agenda' }, 'reagendado pela supervisão') : null,
          l.origem?.startsWith('AGENDAMENTO') ? h('span', { class: 'tag-agenda', title: `Ligação feita pelo reagendamento de ${l.origem.slice(12)}` }, 'reagendamento') : null,
          l.origem?.startsWith('AGENDAMENTO') ? ' ' : null,
          texto.length > 110 ? `${texto.slice(0, 110)}...` : texto,
          l.editadoPor ? h('span', { class: 'cinza', title: `Corrigido por ${l.editadoPor} em ${l.editadoEm}` }, ' (corrigido)') : null,
          null)));
    }
  };
  if (!fila.historico.has(c.codigo)) {
    fila.historico.set(c.codigo, 'carregando');
    desenhar();
    try {
      fila.historico.set(c.codigo, await chamar<LinhaHistorico[]>('hist:cliente', c.codigo));
    } catch {
      fila.historico.set(c.codigo, 'erro');
    }
    if (fila.selecionado !== c.codigo) return;
  }
  desenhar();
}
