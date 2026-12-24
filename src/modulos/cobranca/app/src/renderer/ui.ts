// ============================================================
// PEÇAS DE TELA REUTILIZÁVEIS (sem framework)
// ============================================================

type Filho = Node | string | number | null | undefined | false;
type Atributos = Record<string, unknown> & { class?: string; style?: string };

/** Cria um elemento: h('button', { class: 'btn', onclick: fn }, 'Texto') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Atributos | null = null, ...filhos: (Filho | Filho[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2), v as EventListener);
      } else if (k === 'class') {
        el.className = String(v);
      } else if (k === 'style') {
        el.setAttribute('style', String(v));
      } else if (k in el && typeof v !== 'string') {
        (el as unknown as Record<string, unknown>)[k] = v;
      } else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'readOnly' || k === 'selected') {
        (el as unknown as Record<string, unknown>)[k] = v;
      } else {
        el.setAttribute(k, v === true ? '' : String(v));
      }
    }
  }
  adicionar(el, filhos);
  return el;
}

function adicionar(el: HTMLElement, filhos: (Filho | Filho[])[]): void {
  for (const f of filhos) {
    if (Array.isArray(f)) adicionar(el, f);
    else if (f === null || f === undefined || f === false) continue;
    else el.appendChild(f instanceof Node ? f : document.createTextNode(String(f)));
  }
}

/** append que ignora null/false. */
export function anexar(el: HTMLElement, ...filhos: (Filho | Filho[])[]): HTMLElement {
  adicionar(el, filhos);
  return el;
}

export function limpar(el: HTMLElement): HTMLElement {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

// ---------- formatos ----------
export function moeda(v: number | null | undefined): string {
  return 'R$ ' + num(v ?? 0);
}
export function moedaCurta(v: number): string {
  return 'R$ ' + (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}
export function num(v: number, casas = 2): string {
  return (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}
export function inteiro(v: number): string {
  return (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}
export function pct(v: number, casas = 2): string {
  return num(v, casas) + '%';
}
export function dataBR(iso: string | null | undefined): string {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}
export function hojeBR(somarDias = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + somarDias);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Máscara de data dd/mm/aaaa enquanto digita. */
export function mascaraData(inp: HTMLInputElement): void {
  inp.addEventListener('input', () => {
    const d = inp.value.replace(/\D/g, '').slice(0, 8);
    let r = d;
    if (d.length > 4) r = `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
    else if (d.length > 2) r = `${d.slice(0, 2)}/${d.slice(2)}`;
    inp.value = r;
  });
}

/** Máscara de hora hh:mm enquanto digita. */
export function mascaraHora(inp: HTMLInputElement): void {
  inp.addEventListener('input', () => {
    const d = inp.value.replace(/\D/g, '').slice(0, 4);
    inp.value = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
  });
}

// ---------- avisos ----------
export function toast(msg: string, tipo: 'ok' | 'erro' | 'info' = 'info', ms = 4000, acao?: { rotulo: string; fn: () => void }): void {
  let area = document.getElementById('toasts');
  if (!area) { area = h('div', { id: 'toasts' }); document.body.appendChild(area); }
  const t = h('div', { class: `toast toast-${tipo}` }, msg, acao ? h('button', { class: 'toast-acao', type: 'button', onclick: () => { t.remove(); acao.fn(); } }, acao.rotulo) : null);
  area.appendChild(t);
  setTimeout(() => t.classList.add('saindo'), ms - 400);
  setTimeout(() => t.remove(), ms);
}

export function erro(e: unknown): void {
  const msg = e instanceof Error ? e.message : String(e);
  void alerta(msg, 'Atenção');
}

let carregandoN = 0;
// barra de progresso do "carregando": com o progresso real (progressoCarregando) mostra quantas partes já
// chegaram; sem ele, avança por estimativa (rápido no começo e cada vez mais devagar) até a resposta chegar.
let carregandoDesde = 0;
let timerBarra: number | undefined;
let progressoReal: { feitos: number; total: number } | null = null;
function estiloBarra(): void {
  if (document.getElementById('estilo-barra-carregando')) return;
  const st = document.createElement('style');
  st.id = 'estilo-barra-carregando';
  st.textContent = `#carregando .carregando-barra{width:320px;max-width:70vw;height:8px;border-radius:999px;background:#D6DDE6;overflow:hidden}
#carregando .carregando-barra>div{height:100%;width:0;border-radius:999px;background:var(--acento,#1F7A5A);transition:width .35s ease}
#carregando .carregando-pct{font-size:12px;color:var(--suave,#6A7689);font-variant-numeric:tabular-nums;margin-top:-4px}`;
  document.head.appendChild(st);
}
function desenharBarra(): void {
  const el = document.getElementById('carregando');
  if (!el) return;
  const barra = el.querySelector('.carregando-barra > div') as HTMLElement | null, rot = el.querySelector('.carregando-pct') as HTMLElement | null;
  if (!barra || !rot) return;
  const ms = Date.now() - carregandoDesde, seg = Math.floor(ms / 1000);
  const f = progressoReal && progressoReal.total > 0 ? Math.min(1, progressoReal.feitos / progressoReal.total) : Math.min(0.95, 1 - Math.exp(-ms / 9000));
  barra.style.width = `${Math.round(f * 100)}%`;
  rot.textContent = progressoReal ? `${Math.round(f * 100)}% · ${progressoReal.feitos} de ${progressoReal.total} partes · ${seg} s` : `${Math.round(f * 100)}% · ${seg} s`;
}
/** Progresso real do carregamento em andamento (ex.: 5 de 17 consultas prontas). */
export function progressoCarregando(feitos: number, total: number): void {
  progressoReal = { feitos, total };
  desenharBarra();
}

export function carregando(liga: boolean, texto = 'Carregando...'): void {
  let el = document.getElementById('carregando');
  if (!el) {
    el = h('div', { id: 'carregando' }, h('div', { class: 'spinner' }), h('div', { class: 'carregando-texto' }));
    document.body.appendChild(el);
  }
  if (!el.querySelector('.carregando-barra')) {
    estiloBarra();
    el.appendChild(h('div', { class: 'carregando-barra' }, h('div')));
    el.appendChild(h('div', { class: 'carregando-pct' }));
  }
  const antes = carregandoN;
  carregandoN = Math.max(0, carregandoN + (liga ? 1 : -1));
  if (liga) (el.querySelector('.carregando-texto') as HTMLElement).textContent = texto;
  if (antes === 0 && carregandoN > 0) {
    carregandoDesde = Date.now();
    progressoReal = null;
    (el.querySelector('.carregando-barra > div') as HTMLElement).style.width = '0%';
    desenharBarra();
    if (timerBarra === undefined) timerBarra = window.setInterval(desenharBarra, 250);
  } else if (carregandoN === 0) {
    if (timerBarra !== undefined) { window.clearInterval(timerBarra); timerBarra = undefined; }
    progressoReal = null;
  }
  el.classList.toggle('ativo', carregandoN > 0);
}

/** Troca só o texto do aviso de carregando. */
export function textoCarregando(texto: string): void {
  const el = document.querySelector('#carregando .carregando-texto') as HTMLElement | null;
  if (el) el.textContent = texto;
}

/** Executa uma ação mostrando "carregando" e tratando erros. */
export async function comEspera<T>(fn: () => Promise<T>, texto = 'Carregando...'): Promise<T | undefined> {
  carregando(true, texto);
  try {
    return await fn();
  } catch (e) {
    erro(e);
    return undefined;
  } finally {
    carregando(false);
  }
}

// ---------- janelas (modais) ----------
export interface Modal {
  fundo: HTMLElement;
  corpo: HTMLElement;
  rodape: HTMLElement;
  fechar: () => void;
  aoFechar: (fn: () => void) => void;
}

/** "Como funciona" de cada tela: quem explica é registrado pelo app (comoFunciona.ts), para não criar dependência circular. */
let explicarTela: ((titulo: string) => void) | null = null;
export function registrarComoFunciona(fn: (titulo: string) => void): void { explicarTela = fn; }
/** Faixa no topo das telas de integração: abre o passo a passo de contratação e configuração, com o custo. */
export function faixaPassoAPasso(titulo: string, custo: string): HTMLElement {
  return h('div', { class: 'integ-guia' },
    h('span', null, h('strong', null, '📘 Primeira vez? '), `Veja como contratar, configurar e quanto custa. ${custo}`),
    h('button', { class: 'btn btn-mini', type: 'button', onclick: () => explicarTela?.(titulo) }, 'Passo a passo e custos'));
}

/** Barra embaixo da tela com as janelas minimizadas. */
function dock(): HTMLElement {
  let d = document.getElementById('modal-dock');
  if (!d) { d = h('div', { id: 'modal-dock' }); document.body.appendChild(d); }
  return d;
}
function atualizarDock(): void { const d = document.getElementById('modal-dock'); if (d && !d.children.length) d.remove(); }

let zJanela = 100;
export function modal(titulo: string, opcoes: { largura?: string; altura?: string; classe?: string; ajuda?: boolean; semFoco?: boolean } = {}): Modal {
  const corpo = h('div', { class: 'modal-corpo' });
  const rodape = h('div', { class: 'modal-rodape' });
  if (explicarTela && opcoes.ajuda !== false) {
    const fn = explicarTela;
    rodape.appendChild(h('button', { class: 'btn btn-como', title: 'Explica para que serve esta tela e como usar', onclick: () => fn(titulo) }, '? Como funciona'));
  }
  const callbacks: (() => void)[] = [];
  let chip: HTMLElement | null = null;
  const fechar = () => { fundo.remove(); chip?.remove(); atualizarDock(); callbacks.forEach((f) => f()); };
  // janelas grandes (não as perguntas rápidas) podem ser movidas, minimizadas e maximizadas
  const janela = opcoes.ajuda !== false;
  const minimizar = () => {
    fundo.classList.add('minimizada');
    chip = h('button', { class: 'dock-chip', title: 'Voltar para esta janela', onclick: restaurar }, h('span', { class: 'dock-ico' }, '▢'), titulo);
    dock().appendChild(chip);
  };
  const restaurar = () => { fundo.classList.remove('minimizada'); chip?.remove(); chip = null; atualizarDock(); };
  const btMax = h('button', { class: 'modal-bt', title: 'Maximizar', onclick: () => alternarMax() }, '□');
  const alternarMax = () => {
    const max = caixa.classList.toggle('maximizada');
    if (max) { caixa.style.left = ''; caixa.style.top = ''; caixa.style.transform = ''; caixa.classList.remove('solta'); }
    btMax.textContent = max ? '❐' : '□'; btMax.title = max ? 'Restaurar o tamanho' : 'Maximizar';
  };
  const barra = h('div', { class: `modal-titulo${janela ? ' arrastavel' : ''}`, title: janela ? 'Arraste para mover · dois cliques para maximizar' : undefined },
    h('span', null, titulo),
    h('span', { class: 'modal-bts' },
      janela ? h('button', { class: 'modal-bt', title: 'Minimizar (a janela fica na barra embaixo)', onclick: minimizar }, '–') : null,
      janela ? btMax : null,
      h('button', { class: 'modal-x', title: 'Fechar', onclick: fechar }, '×')));
  const caixa = h('div', { class: `modal ${opcoes.classe ?? ''}`, style: `width:${opcoes.largura ?? '560px'};${opcoes.altura ? `height:${opcoes.altura};` : ''}` },
    barra, corpo, rodape);
  const fundo = h('div', { class: 'modal-fundo' }, caixa);
  fundo.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape' && !fundo.classList.contains('minimizada')) fechar(); });
  if (janela) {
    barra.addEventListener('dblclick', (e) => { if (!(e.target as HTMLElement).closest('button')) alternarMax(); });
    barra.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button') || caixa.classList.contains('maximizada')) return;
      const r = caixa.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      caixa.classList.add('solta');
      caixa.style.transform = '';
      caixa.style.left = `${r.left}px`; caixa.style.top = `${r.top}px`;
      barra.setPointerCapture(e.pointerId);
      const mover = (ev: PointerEvent) => {
        const x = Math.min(Math.max(ev.clientX - dx, 40 - r.width), window.innerWidth - 80);
        const y = Math.min(Math.max(ev.clientY - dy, 0), window.innerHeight - 40);
        caixa.style.left = `${x}px`; caixa.style.top = `${y}px`;
      };
      const soltar = () => { barra.removeEventListener('pointermove', mover); barra.removeEventListener('pointerup', soltar); };
      barra.addEventListener('pointermove', mover);
      barra.addEventListener('pointerup', soltar);
      e.preventDefault();
    });
  }
  if (janela) {
    // janela "solta": não congela a tela de trás. Dá para clicar no menu e abrir outras ao mesmo tempo;
    // clicar numa janela traz ela para a frente. As perguntas rápidas (confirmar, avisos) continuam travando.
    fundo.classList.add('modal-livre');
    const abertas = [...document.querySelectorAll<HTMLElement>('.modal-fundo.modal-livre:not(.minimizada) > .modal')];
    if (abertas.length) {
      // em cascata, para não abrir exatamente em cima da outra
      const n = abertas.length % 6;
      caixa.style.transform = `translate(${n * 28}px, ${n * 22}px)`;
    }
    const frente = () => { if (fundo.style.zIndex !== String(zJanela)) fundo.style.zIndex = String(++zJanela > 1800 ? (zJanela = 101) : zJanela); };
    caixa.addEventListener('pointerdown', frente, true);
    caixa.addEventListener('focusin', frente);
    frente();
  }
  document.body.appendChild(fundo);
  if (!opcoes.semFoco) setTimeout(() => (caixa.querySelector('input,select,textarea,button.btn') as HTMLElement | null)?.focus(), 30);
  return { fundo, corpo, rodape, fechar, aoFechar: (fn) => callbacks.push(fn) };
}

export function alerta(msg: string, titulo = 'Cobrança'): Promise<void> {
  return new Promise((resolve) => {
    const m = modal(titulo, { largura: '460px', ajuda: false });
    m.corpo.appendChild(h('div', { class: 'texto-pre' }, msg));
    const ok = h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'OK');
    m.rodape.appendChild(ok);
    m.aoFechar(resolve);
    setTimeout(() => ok.focus(), 40);
  });
}

export function confirmar(msg: string, titulo = 'Confirmar', textoSim = 'Sim', textoNao = 'Não'): Promise<boolean> {
  return new Promise((resolve) => {
    let resposta = false;
    const m = modal(titulo, { largura: '460px', ajuda: false });
    m.corpo.appendChild(h('div', { class: 'texto-pre' }, msg));
    m.rodape.append(
      h('button', { class: 'btn', onclick: () => { resposta = false; m.fechar(); } }, textoNao),
      h('button', { class: 'btn btn-primario', onclick: () => { resposta = true; m.fechar(); } }, textoSim),
    );
    m.aoFechar(() => resolve(resposta));
  });
}

export function perguntar(msg: string, titulo: string, valor = '', senha = false): Promise<string | null> {
  return new Promise((resolve) => {
    let resposta: string | null = null;
    const m = modal(titulo, { largura: '420px', ajuda: false });
    const inp = h('input', { type: senha ? 'password' : 'text', value: valor, class: 'campo' });
    const ok = () => { resposta = inp.value; m.fechar(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    m.corpo.append(h('label', { class: 'rotulo' }, msg), inp);
    m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), h('button', { class: 'btn btn-primario', onclick: ok }, 'OK'));
    m.aoFechar(() => resolve(resposta));
    setTimeout(() => inp.focus(), 40);
  });
}

// ---------- formulário ----------
export function campo(rotulo: string, controle: HTMLElement, ajuda?: string): HTMLElement {
  return h('div', { class: 'campo-linha' }, h('label', { class: 'rotulo' }, rotulo), controle, ajuda ? h('div', { class: 'ajuda' }, ajuda) : null);
}

export function selecao(opcoes: string[], valor = '', vazio?: string): HTMLSelectElement {
  const s = h('select', { class: 'campo' });
  if (vazio !== undefined) s.appendChild(h('option', { value: '' }, vazio));
  for (const o of opcoes) s.appendChild(h('option', { value: o }, o));
  if (valor && !opcoes.includes(valor) && valor !== '') s.appendChild(h('option', { value: valor }, valor));
  s.value = valor;
  return s;
}

/** "TOTAL A RECEBER" -> "Total a receber" (rótulos em caixa alta vindos da planilha). */
// ---------- sigla do tipo de documento (Abrev_Doc da tabela Tipos de Documentos a Receber) ----------
const siglas = new Map<string, string>();
const descTipos = new Map<string, string>();
/** Descrição de cada sigla (tabela Tipos de Documentos a Receber), para o filtro e a dica. */
let todosTipos: { sigla: string; descricao: string; codigo?: string }[] = [];
export function registrarTipos(lista: { sigla: string; descricao: string; codigo?: string }[]): void {
  todosTipos = (lista ?? []).filter((t) => t.sigla);
  for (const t of todosTipos) if (t.descricao) descTipos.set(t.sigla.toUpperCase(), t.descricao);
}
/** Todos os tipos da tabela Tipos de Documentos a Receber (na ordem do código). */
export const listaTipos = () => todosTipos;
/** Nome do tipo pela sigla ('' se não tiver). */
export const descricaoTipo = (sigla: string) => descTipos.get(String(sigla ?? '').toUpperCase()) ?? '';
const chaveDoc = (doc: string) => String(doc ?? '').trim().toUpperCase();

/** Guarda as siglas vindas do servidor ({ sigla: [documentos] }) ou dos títulos do painel. */
export function registrarSiglas(mapa: Record<string, string[]> | { documento: string; tipoDoc: string }[]): void {
  if (Array.isArray(mapa)) { for (const t of mapa) if (t.tipoDoc?.trim()) siglas.set(chaveDoc(t.documento), t.tipoDoc.trim().toUpperCase()); return; }
  for (const [sg, docs] of Object.entries(mapa ?? {})) for (const d of docs) siglas.set(chaveDoc(d), sg);
}

/** Sigla do tipo do documento ('' se não souber). */
export function siglaDoc(doc: string): string {
  return siglas.get(chaveDoc(doc)) ?? '';
}

/** Número do documento sem a sigla interna da empresa (E2:) e sem o tipo (para mensagens ao cliente). */
export function docNum(doc: string): string {
  return String(doc ?? '').replace(/^E\d+:/, '');
}

/** Número do documento para mostrar na tela, com a sigla do tipo ao lado (ex.: 010459-A/A BOL). */
export function docTela(doc: string): string {
  const s = String(doc ?? '');
  if (s.includes(',')) return s.split(',').map((d) => docTela(d.trim())).join(', ');
  const sg = siglaDoc(s);
  return sg ? `${docNum(s)} ${sg}` : docNum(s);
}

/**
 * Filtro por tipo de documento: botão que abre a lista das siglas (com a quantidade de títulos)
 * para marcar uma ou várias. `sel` vazio = todos os tipos.
 */
export function filtroTipoDoc(contagem: () => Map<string, number>, sel: Set<string>, aoMudar: () => void): HTMLElement {
  const btn = h('button', { class: 'btn btn-tipodoc', type: 'button', title: 'Filtrar por tipo de documento' });
  const rotulo = () => { btn.textContent = sel.size ? `Tipo de doc.: ${[...sel].sort().join(', ')}` : 'Tipo de doc.: todos'; btn.classList.toggle('ativo', sel.size > 0); };
  const caixa = h('div', { class: 'tipodoc-caixa', hidden: true });
  const fechar = (e: MouseEvent) => { if (!wrap.contains(e.target as Node)) { caixa.hidden = true; document.removeEventListener('mousedown', fechar); } };
  const desenhar = () => {
    const cont = contagem();
    const lista = [...new Set([...cont.keys(), ...sel])].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
    limpar(caixa);
    const todos = h('label', { class: 'tipodoc-op todos' }, h('input', { type: 'checkbox', checked: sel.size === 0 }), h('span', null, 'Todos os tipos'));
    todos.querySelector('input')!.addEventListener('change', () => { sel.clear(); desenhar(); rotulo(); aoMudar(); });
    caixa.append(todos);
    if (!lista.length) caixa.append(h('div', { class: 'cinza', style: 'padding:6px 8px' }, 'Nenhum título na lista.'));
    for (const sg of lista) {
      const ck = h('input', { type: 'checkbox', checked: sel.has(sg) }) as HTMLInputElement;
      ck.addEventListener('change', () => { ck.checked ? sel.add(sg) : sel.delete(sg); desenhar(); rotulo(); aoMudar(); });
      caixa.append(h('label', { class: 'tipodoc-op' }, ck,
        sg ? h('span', { class: 'tag-tipodoc' }, sg) : h('span', { class: 'cinza' }, 'Sem tipo'),
        descTipos.get(sg) ? h('span', { class: 'tipodoc-desc' }, descTipos.get(sg)!) : '',
        h('span', { class: 'tipodoc-qtd' }, `${(cont.get(sg) ?? 0).toLocaleString('pt-BR')} título(s)`)));
    }
  };
  btn.addEventListener('click', () => {
    caixa.hidden = !caixa.hidden;
    if (!caixa.hidden) { desenhar(); document.addEventListener('mousedown', fechar); }
  });
  const wrap = h('div', { class: 'tipodoc-filtro' }, btn, caixa);
  rotulo();
  return wrap;
}

/** Conta os títulos por sigla (para o filtro). */
export function contarTipos(docs: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of docs) { const s = siglaDoc(d); m.set(s, (m.get(s) ?? 0) + 1); }
  return m;
}

/** O documento passa no filtro de tipos? (`sel` vazio = todos) */
export const passaTipo = (doc: string, sel: Set<string>) => sel.size === 0 || sel.has(siglaDoc(doc));

/** Número do documento com a sigla do tipo numa etiqueta (para tabelas e listas). */
export function docEl(doc: string): HTMLElement {
  const s = String(doc ?? '');
  if (s.includes(',')) return h('span', null, ...s.split(',').flatMap((d, i) => [i ? ', ' : '', docEl(d.trim())]));
  const sg = siglaDoc(s);
  return h('span', { class: 'doc-num' }, docNum(s), sg ? h('span', { class: 'tag-tipodoc', title: descTipos.get(sg) ? `Tipo do documento: ${descTipos.get(sg)}` : 'Tipo do documento' }, sg) : '');
}

export function frase(s: string): string {
  if (s !== s.toLocaleUpperCase('pt-BR')) return s;
  const m = s.toLocaleLowerCase('pt-BR');
  return m.charAt(0).toLocaleUpperCase('pt-BR') + m.slice(1);
}

export function secao(titulo: string): HTMLElement {
  return h('div', { class: 'secao-titulo' }, frase(titulo));
}

export function card(titulo: string, valor: string, cor: string, extra?: string, onclick?: () => void): HTMLElement {
  return h('div', { class: `card${onclick ? ' clicavel' : ''}`, style: `--tom:${cor}`, onclick, tabindex: onclick ? '0' : undefined },
    h('div', { class: 'card-titulo' }, frase(titulo)), h('div', { class: 'card-valor' }, valor), extra ? h('div', { class: 'card-extra' }, extra) : null);
}

/** Tabela simples a partir de colunas e linhas. */
export interface Coluna<T> { titulo: string | Node; valor: (l: T) => string | number | Node; classe?: string; largura?: string }

export function tabela<T>(colunas: Coluna<T>[], linhas: T[], opcoes: { aoClicar?: (l: T, tr: HTMLTableRowElement) => void; classeLinha?: (l: T) => string } = {}): HTMLTableElement {
  const thead = h('thead', null, h('tr', null, colunas.map((c) => h('th', { class: c.classe ?? '', style: c.largura ? `width:${c.largura}` : undefined }, c.titulo))));
  const tbody = h('tbody');
  for (const l of linhas) {
    const tr = h('tr', { class: opcoes.classeLinha?.(l) ?? '' }, colunas.map((c) => {
      const v = c.valor(l);
      return h('td', { class: c.classe ?? '' }, v instanceof Node ? v : String(v ?? ''));
    }));
    if (opcoes.aoClicar) tr.addEventListener('click', () => opcoes.aoClicar!(l, tr));
    tbody.appendChild(tr);
  }
  return h('table', { class: 'tabela' }, thead, tbody);
}

/** Imprime só o conteúdo informado. */
/** Mostra o relatório como vai sair no papel; o botão Imprimir manda para a impressora (ou salvar em PDF). */
export function imprimir(titulo: string, conteudo: HTMLElement, subtitulo = ''): void {
  const copia = conteudo.cloneNode(true) as HTMLElement;
  const m = modal(`Visualizar impressão · ${titulo}`, { largura: 'min(1250px, 97vw)', ajuda: false });
  const pagina = h('div', { class: 'previa-papel' },
    h('h2', null, titulo), subtitulo ? h('div', { class: 'sub' }, subtitulo) : null,
    h('div', { class: 'sub' }, `Impresso em ${new Date().toLocaleString('pt-BR')}`),
    copia);
  m.corpo.classList.add('previa-fundo');
  m.corpo.append(pagina);
  m.rodape.append(h('span', { class: 'cinza' }, 'Folha deitada (paisagem). Na janela da impressora dá para escolher "Salvar como PDF".'), h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: () => imprimirDireto(titulo, conteudo, subtitulo) }, 'Imprimir'));
}

export function imprimirDireto(titulo: string, conteudo: HTMLElement, subtitulo = ''): void {
  const area = h('div', { id: 'area-impressao' },
    h('h2', null, titulo), subtitulo ? h('div', { class: 'sub' }, subtitulo) : null,
    h('div', { class: 'sub' }, `Impresso em ${new Date().toLocaleString('pt-BR')}`),
    conteudo.cloneNode(true));
  document.body.appendChild(area);
  document.body.classList.add('imprimindo');
  setTimeout(() => {
    window.print();
    document.body.classList.remove('imprimindo');
    area.remove();
  }, 50);
}

export function baixarCsv(nome: string, cabecalho: string[], linhas: (string | number)[][]): void {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [cabecalho, ...linhas].map((l) => l.map(esc).join(';')).join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: nome });
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A fila do operador ocupa exatamente o espaço que sobra na tela (não corta nem empurra o painel do cliente
 *  para fora em telas menores, e acompanha quando os filtros quebram em mais linhas). */
export function encaixarNaTela(el: HTMLElement, minimo = 360): void {
  const ant = (el as unknown as { __encaixe?: () => void }).__encaixe;
  if (ant) { ant(); return; }
  const calc = () => {
    if (!el.isConnected || !el.classList.contains('fila')) { el.style.height = ''; return; }
    if (window.innerWidth <= 960) { el.style.height = ''; return; }   // tela estreita: uma coluna, a página rola
    const box = el.closest('.conteudo') as HTMLElement | null;
    const fundo = box ? box.getBoundingClientRect().bottom - 16 : window.innerHeight - 16;
    const topo = el.getBoundingClientRect().top + (box?.scrollTop ?? 0);
    el.style.height = `${Math.max(minimo, Math.floor(fundo - topo))}px`;
  };
  (el as unknown as { __encaixe?: () => void }).__encaixe = calc;
  window.addEventListener('resize', calc);
  const ro = new ResizeObserver(() => calc());
  const irmaos = () => { let x = el.previousElementSibling; while (x) { ro.observe(x); x = x.previousElementSibling; } };
  irmaos();
  requestAnimationFrame(calc);
}
