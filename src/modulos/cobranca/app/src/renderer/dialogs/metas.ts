// ============================================================
// METAS DA EQUIPE (supervisão)
// Ranking do mês: quanto cada operador recuperou contra a meta dele, projeção para o fim do mês,
// quanto falta por dia útil e as ligações de hoje contra a meta diária. As metas são editadas aqui.
// ============================================================
import type { DesempenhoMes, DesempenhoOperador, RitmoDia } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, comEspera, h, imprimir, inteiro, limpar, modal, moeda, perguntar, toast } from '../ui.js';

interface ConfigMetas {
  metaCarteira: number; recPadrao: number; ligPadrao: number;
  recPorOperador: Record<string, number>; ligPorOperador: Record<string, number>;
}

const ROT_RITMO: Record<DesempenhoOperador['ritmo'], string> = { BATIDA: 'Meta batida', 'NO RITMO': 'No ritmo', ABAIXO: 'Abaixo do ritmo', 'SEM META': 'Sem meta' };
const CLS_RITMO: Record<DesempenhoOperador['ritmo'], string> = { BATIDA: 'mt-batida', 'NO RITMO': 'mt-ritmo', ABAIXO: 'mt-abaixo', 'SEM META': 'mt-sem' };
const lerNum = (i: HTMLInputElement) => { const v = i.value.trim().replace(/\./g, '').replace(',', '.'); const n = Number(v || '0'); return Number.isFinite(n) && n >= 0 ? n : NaN; };
const fmtCampo = (n: number) => (n ? n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '0');
const pct0 = (n: number) => `${Math.round(n)}%`;

function barra(perc: number, cls: string): HTMLElement {
  const p = Math.max(0, Math.min(100, perc));
  return h('div', { class: `mt-barra ${cls}`, title: pct0(perc) }, h('div', { class: 'mt-barra-cheia', style: `width:${p}%` }));
}

export async function telaMetas(): Promise<void> {
  const carregar = () => Promise.all([
    chamar<DesempenhoMes>('sup:desempenho'),
    chamar<RitmoDia>('sup:ritmo').catch(() => null),
    chamar<ConfigMetas>('metas:ler'),
  ]);
  let dados = await comEspera(carregar, 'Calculando as metas...');
  if (!dados) return;
  const m = modal('Metas da equipe', { largura: 'min(1280px, 97vw)' });
  const area = h('div');

  const inp = (v: number, cls = 'mt-inp') => { const i = h('input', { class: `campo ${cls}`, inputmode: 'decimal', value: fmtCampo(v) }) as HTMLInputElement; return i; };
  let campos: { carteira: HTMLInputElement; rec: HTMLInputElement; lig: HTMLInputElement; porOp: Map<string, { rec: HTMLInputElement; lig: HTMLInputElement }> };
  let alterado = false;
  const marcar = () => { alterado = true; btSalvar.classList.add('pendente'); };

  const desenhar = () => {
    const [d, ritmo, cfg] = dados!;
    const ligHoje = new Map((ritmo?.operadores ?? []).map((o) => [o.operador.toUpperCase(), o.registros]));
    const metaLig = (nome: string) => cfg.ligPorOperador[nome.toUpperCase()] ?? cfg.ligPadrao;
    const ops = [...d.porOperador].sort((a, b) => (b.meta > 0 ? b.perc : -1) - (a.meta > 0 ? a.perc : -1) || b.recuperado - a.recuperado);
    const cart = d.metas[0];
    const equipeMeta = ops.reduce((s, o) => s + o.meta, 0);
    const equipeRec = ops.reduce((s, o) => s + o.recuperado, 0);

    campos = { carteira: inp(cfg.metaCarteira), rec: inp(cfg.recPadrao), lig: inp(cfg.ligPadrao, 'mt-inp curto'), porOp: new Map() };
    for (const i of [campos.carteira, campos.rec, campos.lig]) i.addEventListener('input', marcar);

    const resumo = h('div', { class: 'mt-resumo' },
      h('div', { class: 'mt-card' }, h('span', null, 'Meta da carteira no mês'),
        h('strong', null, cart.meta > 0 ? moeda(cart.meta) : 'sem meta'),
        cart.meta > 0 ? barra(cart.perc, cart.percProjecao >= 100 ? 'mt-ritmo' : 'mt-abaixo') : null,
        h('small', null, cart.meta > 0 ? `${moeda(cart.realizado)} recebido · ${pct0(cart.perc)} · falta ${moeda(cart.falta)}` : `${moeda(cart.realizado)} recebido no mês`)),
      h('div', { class: 'mt-card' }, h('span', null, 'Recuperado pela equipe'),
        h('strong', null, moeda(equipeRec)),
        equipeMeta > 0 ? barra((equipeRec / equipeMeta) * 100, 'mt-ritmo') : null,
        h('small', null, equipeMeta > 0 ? `${pct0((equipeRec / equipeMeta) * 100)} da soma das metas (${moeda(equipeMeta)})` : 'nenhum operador com meta')),
      h('div', { class: 'mt-card' }, h('span', null, 'Dias úteis'),
        h('strong', null, `${inteiro(d.diasUteisRestantes)} restantes`),
        barra((d.diasUteisPassados / Math.max(1, d.diasUteisMes)) * 100, 'mt-sem'),
        h('small', null, `${String(d.diasUteisPassados).replace('.', ',')} de ${inteiro(d.diasUteisMes)} já passaram · mês ${d.mes}`)),
      h('div', { class: 'mt-card' }, h('span', null, 'Promessas do mês'),
        h('strong', null, d.promessas.taxa === null ? '-' : `${pct0(d.promessas.taxa)} cumpridas`),
        h('small', null, `${inteiro(d.promessas.cumpridas)} cumpridas · ${inteiro(d.promessas.quebradas)} quebradas · ${inteiro(d.promessas.abertas)} em aberto`)));

    const linhas = ops.map((o, i) => {
      const rec = inp(o.meta), lig = inp(metaLig(o.operador), 'mt-inp curto');
      rec.addEventListener('input', marcar); lig.addEventListener('input', marcar);
      campos.porOp.set(o.operador.toUpperCase(), { rec, lig });
      const lh = ligHoje.get(o.operador.toUpperCase()) ?? 0, ml = metaLig(o.operador);
      const medalha = o.meta > 0 && i < 3 ? h('span', { class: `mt-pos p${i + 1}` }, String(i + 1)) : h('span', { class: 'mt-pos' }, String(i + 1));
      return h('tr', null,
        h('td', { class: 'c' }, medalha),
        h('td', null, h('strong', null, o.operador), h('div', { class: 'cinza mt-sub' }, `${inteiro(o.titulosRecuperados)} título(s) recuperado(s)`)),
        h('td', { class: 'd' }, rec),
        h('td', { class: 'd' }, h('strong', null, moeda(o.recuperado))),
        h('td', { class: 'mt-col-barra' }, o.meta > 0 ? h('div', null, barra(o.perc, CLS_RITMO[o.ritmo]), h('div', { class: 'mt-sub' }, pct0(o.perc))) : h('span', { class: 'cinza' }, '-')),
        h('td', { class: 'd' }, o.meta > 0 ? moeda(o.falta) : '-'),
        h('td', { class: 'd' }, o.meta > 0 && o.falta > 0 ? moeda(o.porDiaUtil) : '-'),
        h('td', { class: 'd' }, o.meta > 0 ? h('span', { title: 'Quanto deve fechar o mês no ritmo atual' }, moeda(o.projecao)) : '-'),
        h('td', { class: 'c' }, h('span', { class: `mt-selo ${CLS_RITMO[o.ritmo]}` }, ROT_RITMO[o.ritmo])),
        h('td', { class: 'c' }, h('div', { class: 'mt-lig' }, h('strong', null, inteiro(lh)), h('span', { class: 'cinza' }, ' / '), lig),
          ml > 0 ? barra((lh / ml) * 100, lh >= ml ? 'mt-batida' : 'mt-ritmo') : null),
        h('td', { class: 'c' }, o.taxaCumprimento === null ? h('span', { class: 'cinza' }, '-') : h('span', { title: `${o.cumpridas} cumpridas · ${o.quebradas} quebradas · ${o.abertas} em aberto` }, pct0(o.taxaCumprimento))));
    });

    limpar(area).append(
      resumo,
      h('div', { class: 'mt-padroes' },
        h('label', null, 'Meta da carteira (R$ no mês)', campos.carteira),
        h('label', null, 'Meta de recuperação padrão por operador (R$ no mês)', campos.rec),
        h('label', null, 'Meta de ligações padrão (por dia)', campos.lig),
        h('span', { class: 'cinza mt-dica' }, 'A meta padrão vale para quem não tem meta própria. Mude a meta de um operador direto na tabela.'),
        h('button', { class: 'btn btn-sugerir', title: 'Calcula metas pela carteira em aberto e pelo que costuma ser recebido de cada faixa', onclick: () => void abrirSugestao((sg) => aplicarSugestao(sg)) }, '✦ Sugerir metas')),
      ops.length
        ? h('div', { class: 'rolagem mt-tabela' }, h('table', { class: 'tabela mt-grade' },
          h('thead', null, h('tr', null, h('th', { class: 'c' }, '#'), h('th', null, 'Operador'), h('th', { class: 'd' }, 'Meta do mês (R$)'), h('th', { class: 'd' }, 'Recuperado'),
            h('th', null, 'Atingido'), h('th', { class: 'd' }, 'Falta'), h('th', { class: 'd' }, 'Por dia útil'), h('th', { class: 'd' }, 'Projeção'), h('th', { class: 'c' }, 'Situação'),
            h('th', { class: 'c' }, 'Ligações hoje'), h('th', { class: 'c', title: 'Promessas de pagamento cumpridas no mês' }, 'Promessas'))),
          h('tbody', null, ...linhas)))
        : h('div', { class: 'vazio' }, 'Nenhum operador ativo.'),
      h('p', { class: 'cinza mt-rodape' }, `Recuperado = pagamentos do mês de títulos que o operador cobrou antes do pagamento. Projeção = recuperado até agora no ritmo dos dias úteis que faltam. Atualizado às ${new Date(d.carregadoEm || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`));
    alterado = false; btSalvar.classList.remove('pendente');
  };

  /** Coloca a sugestão nos campos da tela (o supervisor confere e salva). */
  const aplicarSugestao = (sg: SugestaoMetas) => {
    campos.carteira.value = fmtCampo(sg.metaCarteira);
    for (const o of sg.operadores) { const c = campos.porOp.get(o.nome.toUpperCase()); if (c) c.rec.value = fmtCampo(o.meta); }
    marcar();
    toast('Metas sugeridas colocadas na tela. Confira e clique em Salvar metas.', 'ok', 8000);
  };

  const btSalvar = h('button', { class: 'btn btn-primario', onclick: async () => {
    const c = campos;
    const vals = [c.carteira, c.rec, c.lig, ...[...c.porOp.values()].flatMap((x) => [x.rec, x.lig])];
    const ruim = vals.filter((i) => Number.isNaN(lerNum(i)));
    vals.forEach((i) => i.classList.toggle('invalido', Number.isNaN(lerNum(i))));
    if (ruim.length) { toast('Confira os valores marcados em vermelho (só números).', 'erro'); return; }
    const recPadrao = lerNum(c.rec), ligPadrao = Math.round(lerNum(c.lig));
    const recPorOperador: Record<string, number> = {}, ligPorOperador: Record<string, number> = {};
    for (const [nome, x] of c.porOp) {
      const r = lerNum(x.rec), l = Math.round(lerNum(x.lig));
      if (r !== recPadrao) recPorOperador[nome] = r;
      if (l !== ligPadrao) ligPorOperador[nome] = l;
    }
    const ok = await comEspera(() => chamar<string>('metas:salvar', { metaCarteira: lerNum(c.carteira), recPadrao, ligPadrao, recPorOperador, ligPorOperador }), 'Salvando as metas...');
    if (!ok) return;
    toast(ok, 'ok');
    const n = await comEspera(carregar, 'Recalculando...');
    if (n) { dados = n; desenhar(); }
  } }, 'Salvar metas');

  // ---------- abas: mês atual e histórico ----------
  let aba: 'atual' | 'hist' | 'auto' = 'atual';
  const areaHist = h('div', { hidden: true });
  const areaAuto = h('div', { hidden: true });
  let autoMontado = false;
  let hist: MesMetaHist[] | null = null;
  const btAtual = h('button', { class: 'chip ativo', onclick: () => trocar('atual') }, 'Mês atual');
  const btHist = h('button', { class: 'chip', onclick: () => trocar('hist') }, 'Histórico');
  const btAuto = h('button', { class: 'chip', onclick: () => trocar('auto') }, 'Meta automática');
  const rodapeAtual: HTMLElement[] = [];
  const trocar = async (a: 'atual' | 'hist' | 'auto') => {
    aba = a;
    btAtual.classList.toggle('ativo', a === 'atual'); btHist.classList.toggle('ativo', a === 'hist'); btAuto.classList.toggle('ativo', a === 'auto');
    area.hidden = a !== 'atual'; areaHist.hidden = a !== 'hist'; areaAuto.hidden = a !== 'auto';
    rodapeAtual.forEach((b) => { b.hidden = a !== 'atual'; });
    for (const b of [btCsv, btImprimir]) b.hidden = a === 'auto';
    if (a === 'hist' && !hist) await carregarHist();
    if (a === 'auto' && !autoMontado) { autoMontado = true; await telaAutomatico(areaAuto); }
  };
  const carregarHist = async () => {
    const r = await comEspera(() => chamar<MesMetaHist[]>('metas:historico', 12), 'Montando o histórico...');
    if (r) { hist = r; desenharHistorico(areaHist, r, carregarHist); }
  };

  m.corpo.append(h('div', { class: 'mt-abas' }, btAtual, btHist, btAuto), area, areaHist, areaAuto);
  const btAtualizar = h('button', { class: 'btn', onclick: async () => {
    if (aba === 'hist') { await carregarHist(); return; }
    if (aba === 'auto') { await telaAutomatico(areaAuto); return; }
    if (alterado) toast('As metas alteradas ainda não foram salvas.', 'info');
    const n = await comEspera(carregar, 'Atualizando...'); if (n) { dados = n; desenhar(); }
  } }, 'Atualizar');
  const btCsv = h('button', { class: 'btn', onclick: () => {
    if (aba === 'hist' && hist) {
      const f = (v: number | null) => (v === null ? '' : v.toFixed(2).replace('.', ','));
      baixarCsv('metas-historico.csv', ['Mês', 'Tipo', 'Nome', 'Meta (R$)', 'Realizado (R$)', 'Atingido (%)'],
        hist.flatMap((x) => [['CARTEIRA', x.carteira] as const, ...x.empresas.map((e) => ['EMPRESA', e] as const), ...x.operadores.map((o) => ['OPERADOR', o] as const)]
          .map(([t, l]) => [x.rotulo, t, l.nome, f(l.meta), f(l.realizado), l.perc === null ? '' : Math.round(l.perc)])));
      return;
    }
    const [d] = dados!;
    baixarCsv(`metas-${d.mes.replace('/', '-')}.csv`, ['Operador', 'Meta (R$)', 'Recuperado (R$)', 'Atingido (%)', 'Falta (R$)', 'Por dia útil (R$)', 'Projeção (R$)', 'Situação', 'Promessas cumpridas (%)'],
      d.porOperador.map((o) => [o.operador, o.meta.toFixed(2).replace('.', ','), o.recuperado.toFixed(2).replace('.', ','), Math.round(o.perc), o.falta.toFixed(2).replace('.', ','),
        o.porDiaUtil.toFixed(2).replace('.', ','), o.projecao.toFixed(2).replace('.', ','), ROT_RITMO[o.ritmo], o.taxaCumprimento === null ? '' : Math.round(o.taxaCumprimento)]));
  } }, 'Exportar CSV');
  const btImprimir = h('button', { class: 'btn', onclick: () => (aba === 'hist' ? imprimir('Histórico das metas', areaHist) : imprimir('Metas da equipe', area, `Mês ${dados![0].mes}`)) }, 'Imprimir');
  rodapeAtual.push(btSalvar);
  m.rodape.append(btAtualizar, btCsv, btImprimir, btSalvar, h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

// ---------- histórico ----------
interface LinhaMetaHist { nome: string; meta: number | null; manual: boolean; realizado: number; perc: number | null }
interface MesMetaHist { mes: string; rotulo: string; atual: boolean; carteira: LinhaMetaHist; empresas: LinhaMetaHist[]; operadores: LinhaMetaHist[] }

const situacao = (l: LinhaMetaHist, atual: boolean) =>
  l.meta === null || l.meta <= 0 ? h('span', { class: 'mt-selo mt-sem' }, 'sem meta')
    : (l.perc ?? 0) >= 100 ? h('span', { class: 'mt-selo mt-batida' }, 'bateu')
      : atual ? h('span', { class: 'mt-selo mt-ritmo' }, 'em andamento') : h('span', { class: 'mt-selo mt-abaixo' }, 'não bateu');

/** Gráfico de colunas: meta (contorno) x recebido (cheia) de cada mês, do mais antigo ao atual. */
function grafico(lista: MesMetaHist[]): HTMLElement {
  const meses = [...lista].reverse();
  const max = Math.max(1, ...meses.map((x) => Math.max(x.carteira.meta ?? 0, x.carteira.realizado)));
  const L = 1100, A = 220, mx = 56, base = A - 28, larg = (L - mx - 10) / meses.length;
  const y = (v: number) => base - (v / max) * (base - 12);
  const curto = (v: number) => (v <= 0 ? '0' : v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : `${Math.round(v / 1000).toLocaleString('pt-BR')} mil`);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag: string, at: Record<string, string | number>, txt?: string) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, String(v)); if (txt !== undefined) e.textContent = txt; return e; };
  const svg = el('svg', { viewBox: `0 0 ${L} ${A}`, class: 'mt-graf', role: 'img', 'aria-label': 'Meta e recebido por mês' });
  for (const f of [0, 0.5, 1]) {
    const v = max * f;
    svg.append(el('line', { x1: mx, x2: L - 10, y1: y(v), y2: y(v), class: 'mt-graf-grade' }), el('text', { x: mx - 8, y: y(v) + 4, class: 'mt-graf-eixo', 'text-anchor': 'end' }, curto(v)));
  }
  meses.forEach((x, i) => {
    const cx = mx + i * larg + larg / 2, w = Math.min(34, larg * 0.42);
    const g = el('g', {});
    const tit = el('title', {}, `${x.rotulo}\nMeta: ${x.carteira.meta ? moeda(x.carteira.meta) : 'não registrada'}\nRecebido: ${moeda(x.carteira.realizado)}${x.carteira.perc !== null ? ` (${Math.round(x.carteira.perc)}%)` : ''}`);
    g.append(tit);
    if (x.carteira.meta) g.append(el('rect', { x: cx - w - 1, y: y(x.carteira.meta), width: w, height: Math.max(0, base - y(x.carteira.meta)), rx: 3, class: 'mt-graf-meta' }));
    const bateu = (x.carteira.perc ?? 0) >= 100;
    g.append(el('rect', { x: cx + 1, y: y(x.carteira.realizado), width: w, height: Math.max(0, base - y(x.carteira.realizado)), rx: 3, class: `mt-graf-rec${bateu ? ' ok' : ''}` }));
    g.append(el('rect', { x: cx - larg / 2, y: 0, width: larg, height: base, fill: 'transparent' }));
    svg.append(g, el('text', { x: cx, y: A - 8, class: `mt-graf-mes${x.atual ? ' atual' : ''}`, 'text-anchor': 'middle' }, x.rotulo));
  });
  svg.append(el('line', { x1: mx, x2: L - 10, y1: base, y2: base, class: 'mt-graf-base' }));
  return h('div', { class: 'mt-graf-caixa' },
    h('div', { class: 'mt-graf-leg' }, h('span', null, h('i', { class: 'lg-meta' }), 'Meta da carteira'), h('span', null, h('i', { class: 'lg-rec' }), 'Recebido'), h('span', null, h('i', { class: 'lg-ok' }), 'Recebido (bateu a meta)')),
    svg as unknown as HTMLElement);
}

function desenharHistorico(area: HTMLElement, lista: MesMetaHist[], recarregar: () => Promise<void>): void {
  const abertos = new Set<string>();
  const editar = async (x: MesMetaHist, tipo: 'CARTEIRA' | 'EMPRESA' | 'OPERADOR', l: LinhaMetaHist) => {
    const quem = tipo === 'CARTEIRA' ? 'da carteira' : tipo === 'EMPRESA' ? `da empresa ${l.nome}` : `de ${l.nome}`;
    const v = await perguntar(`Meta ${quem} em ${x.rotulo} (R$). Deixe 0 para apagar.`, 'Meta do mês', l.meta ? String(l.meta).replace('.', ',') : '');
    if (v === null) return;
    const n = Number(v.trim().replace(/\./g, '').replace(',', '.') || '0');
    if (!Number.isFinite(n) || n < 0) { toast('Digite só o valor (ex.: 150000).', 'erro'); return; }
    const r = await comEspera(() => chamar<string>('metas:salvarMes', x.mes, tipo, l.nome, n), 'Gravando...');
    if (r) { toast(r, 'ok'); await recarregar(); }
  };
  const celMeta = (x: MesMetaHist, tipo: 'CARTEIRA' | 'EMPRESA' | 'OPERADOR', l: LinhaMetaHist) => h('span', { class: 'mt-hmeta' },
    l.meta ? moeda(l.meta) : h('span', { class: 'cinza' }, 'não registrada'),
    l.manual ? h('span', { class: 'cinza', title: 'Digitada à mão no histórico' }, ' ✎') : '',
    x.atual ? '' : h('a', { class: 'link-discreto', onclick: (e: Event) => { e.stopPropagation(); void editar(x, tipo, l); } }, l.meta ? 'alterar' : 'informar'));
  const pctCel = (l: LinhaMetaHist, atual: boolean) => (l.perc === null ? h('span', { class: 'cinza' }, '-')
    : h('div', { class: 'mt-hpct' }, h('div', { class: `mt-barra ${l.perc >= 100 ? 'mt-batida' : atual ? 'mt-ritmo' : 'mt-abaixo'}` }, h('div', { class: 'mt-barra-cheia', style: `width:${Math.min(100, l.perc)}%` })), h('span', null, `${Math.round(l.perc)}%`)));
  const sub = (x: MesMetaHist, titulo: string, tipo: 'EMPRESA' | 'OPERADOR', ls: LinhaMetaHist[]) => h('div', { class: 'mt-hsub' },
    h('div', { class: 'mt-hsub-tit' }, titulo),
    ls.length ? h('table', { class: 'tabela mt-grade' },
      h('thead', null, h('tr', null, h('th', null, tipo === 'EMPRESA' ? 'Empresa' : 'Operador'), h('th', { class: 'd' }, 'Meta'), h('th', { class: 'd' }, tipo === 'EMPRESA' ? 'Recebido' : 'Recuperado'), h('th', null, 'Atingido'), h('th', { class: 'c' }, 'Situação'))),
      h('tbody', null, ...ls.map((l) => h('tr', null, h('td', null, h('strong', null, l.nome)), h('td', { class: 'd' }, celMeta(x, tipo, l)), h('td', { class: 'd' }, moeda(l.realizado)),
        h('td', null, pctCel(l, x.atual)), h('td', { class: 'c' }, situacao(l, x.atual)))))) : h('div', { class: 'cinza' }, 'Nada neste mês.'));
  const desenhar = () => {
    const corpo = h('tbody');
    for (const x of lista) {
      const aberto = abertos.has(x.mes);
      corpo.append(h('tr', { class: `clicavel${x.atual ? ' mt-hatual' : ''}`, onclick: () => { aberto ? abertos.delete(x.mes) : abertos.add(x.mes); desenhar(); } },
        h('td', null, h('span', { class: 'mt-seta' }, aberto ? '▾' : '▸'), ' ', h('strong', null, x.rotulo), x.atual ? h('span', { class: 'cinza' }, ' (mês atual)') : ''),
        h('td', { class: 'd' }, celMeta(x, 'CARTEIRA', x.carteira)),
        h('td', { class: 'd' }, h('strong', null, moeda(x.carteira.realizado))),
        h('td', null, pctCel(x.carteira, x.atual)),
        h('td', { class: 'c' }, situacao(x.carteira, x.atual)),
        h('td', { class: 'c' }, `${x.operadores.filter((o) => (o.perc ?? 0) >= 100).length} de ${x.operadores.filter((o) => o.meta).length}`)));
      if (aberto) corpo.append(h('tr', { class: 'mt-hdet' }, h('td', { colspan: '6' }, h('div', { class: 'mt-hdet-in' }, sub(x, 'Empresas', 'EMPRESA', x.empresas), sub(x, 'Operadores', 'OPERADOR', x.operadores)))));
    }
    limpar(area).append(grafico(lista),
      h('div', { class: 'rolagem mt-tabela' }, h('table', { class: 'tabela mt-grade mt-hist' },
        h('thead', null, h('tr', null, h('th', null, 'Mês'), h('th', { class: 'd' }, 'Meta da carteira'), h('th', { class: 'd' }, 'Recebido'), h('th', null, 'Atingido'), h('th', { class: 'c' }, 'Situação'), h('th', { class: 'c', title: 'Operadores que bateram a meta de recuperação' }, 'Operadores na meta'))),
        corpo)),
      h('p', { class: 'cinza mt-rodape' }, 'Clique num mês para ver as empresas e os operadores. A meta de cada mês fica gravada quando as metas são salvas e na primeira vez que o mês é aberto; nos meses antes disso ela aparece como "não registrada" e pode ser informada pelo link. O recebido vem do ERP.'));
  };
  desenhar();
}

// ============================================================
// SUGESTÃO DE METAS E META AUTOMÁTICA
// ============================================================
type Faixa = 'MES' | '1-30' | '31-60' | '61-90' | '+90';
interface ParamsMeta { desafio: number | null; ajustes: Record<string, number | null>; teto: number | null; meses: number | null }
interface ConfigMetaAuto extends ParamsMeta { automatico: boolean; aplicadoEm: string }
interface FaixaSug { faixa: Faixa; rotulo: string; carteira: number; taxa: number; previsto: number }
interface OperadorSug { nome: string; nivel: string; base: 'TAREFAS' | 'PERFIL'; carteira: number; previsto: number; ajusteNivel: number; historico: number | null; limitado: '' | 'TETO' | 'PISO'; meta: number; explicacao: string }
interface SugestaoMetas { mes: string; params: ParamsMeta; mesesUsados: number; faixas: FaixaSug[]; previsao: number; metaCarteira: number; mediaRecebida3: number; operadores: OperadorSug[]; somaOperadores: number; niveis: string[] }

const pctTxt = (v: number | null) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const lerPct = (i: HTMLInputElement): number | null | 'erro' => { const v = i.value.trim().replace(',', '.'); if (!v) return null; const n = Number(v); return Number.isFinite(n) ? n : 'erro'; };

/** Campos dos parâmetros (desafio, teto, meses e ajuste de cada perfil de cobrador). */
function camposParametros(p: ParamsMeta, niveis: string[]) {
  const mk = (v: number | null, ph: string) => h('input', { class: 'campo mt-inp curto', inputmode: 'decimal', value: pctTxt(v), placeholder: ph }) as HTMLInputElement;
  const desafio = mk(p.desafio, 'ex.: 5'), teto = mk(p.teto, 'ex.: 15'), meses = mk(p.meses, '6');
  const ajustes = new Map(niveis.map((n) => [n, mk(p.ajustes[n] ?? null, '0')]));
  const el = h('div', { class: 'mt-params' },
    h('label', null, 'Desafio sobre a previsão (%)', desafio, h('small', null, 'quanto acima do esperado')),
    h('label', null, 'Limite sobre o histórico do operador (%)', teto, h('small', null, 'vazio = sem limite')),
    h('label', null, 'Meses de histórico', meses, h('small', null, 'para a taxa de recebimento')),
    niveis.length ? h('div', { class: 'mt-params-niv' }, h('span', null, 'Ajuste por perfil de cobrador (%)'),
      h('div', null, ...niveis.map((n) => h('label', { class: 'mt-niv' }, h('span', null, n), ajustes.get(n)!)))) : h('span', { class: 'cinza' }, 'Sem perfis de cobrador cadastrados (Cadastros → Perfis de cobrador).'));
  const ler = (): ParamsMeta | null => {
    const d = lerPct(desafio), t = lerPct(teto), m = lerPct(meses);
    const aj: Record<string, number | null> = {};
    let erro = d === 'erro' || t === 'erro' || m === 'erro';
    for (const [n, i] of ajustes) { const v = lerPct(i); i.classList.toggle('invalido', v === 'erro'); if (v === 'erro') erro = true; else aj[n] = v; }
    for (const [i, v] of [[desafio, d], [teto, t], [meses, m]] as const) i.classList.toggle('invalido', v === 'erro');
    if (erro) { toast('Use só números nos percentuais (ex.: 5 ou -10).', 'erro'); return null; }
    return { desafio: d as number | null, teto: t as number | null, meses: m as number | null, ajustes: aj };
  };
  return { el, ler };
}

async function abrirSugestao(usar: (s: SugestaoMetas) => void): Promise<void> {
  let sg = await comEspera(() => chamar<SugestaoMetas>('metas:sugerir'), 'Calculando a sugestão...');
  if (!sg) return;
  const m = modal(`Sugestão de metas · ${sg.mes}`, { largura: 'min(1180px, 97vw)' });
  const area = h('div');
  const params = camposParametros(sg.params, sg.niveis);
  const calcular = async () => {
    const p = params.ler(); if (!p) return;
    const n = await comEspera(() => chamar<SugestaoMetas>('metas:sugerir', p), 'Recalculando...');
    if (n) { sg = n; desenhar(); }
  };
  const pct = (v: number) => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const desenhar = () => {
    const s = sg!;
    const dif = s.somaOperadores - s.metaCarteira;
    limpar(area).append(
      h('div', { class: 'mt-sug-topo' },
        h('div', { class: 'mt-card' }, h('span', null, 'Previsão de recebimento do mês'), h('strong', null, moeda(s.previsao)),
          h('small', null, `carteira no início do mês × taxa de cada faixa (${s.mesesUsados} mês(es) de histórico)`)),
        h('div', { class: 'mt-card mt-card-dest' }, h('span', null, 'Meta da carteira sugerida'), h('strong', null, moeda(s.metaCarteira)),
          h('small', null, s.params.desafio ? `previsão + ${pctTxt(s.params.desafio)}% de desafio` : 'igual à previsão (sem desafio)')),
        h('div', { class: 'mt-card' }, h('span', null, 'Média recebida nos últimos 3 meses'), h('strong', null, moeda(s.mediaRecebida3)),
          h('small', null, s.mediaRecebida3 > 0 ? `a sugestão é ${Math.abs(Math.round((s.metaCarteira / s.mediaRecebida3 - 1) * 100))}% ${s.metaCarteira >= s.mediaRecebida3 ? 'acima' : 'abaixo'} da média` : 'sem recebimentos no período'))),
      h('div', { class: 'mt-sub-tit' }, 'Como a meta da carteira foi calculada'),
      h('table', { class: 'tabela mt-grade mt-faixas' },
        h('thead', null, h('tr', null, h('th', null, 'Faixa'), h('th', { class: 'd' }, 'Em aberto no início do mês'), h('th', { class: 'd' }, 'Costuma receber no mês'), h('th', { class: 'd' }, 'Previsto'))),
        h('tbody', null, ...s.faixas.map((f) => h('tr', null, h('td', null, f.rotulo), h('td', { class: 'd' }, moeda(f.carteira)), h('td', { class: 'd' }, pct(f.taxa)), h('td', { class: 'd' }, h('strong', null, moeda(f.previsto)))))),
        h('tfoot', null, h('tr', null, h('td', null, h('strong', null, 'Total')), h('td', { class: 'd' }, moeda(s.faixas.reduce((a, f) => a + f.carteira, 0))), h('td'), h('td', { class: 'd' }, h('strong', null, moeda(s.previsao)))))),
      h('div', { class: 'mt-sub-tit' }, 'Meta sugerida para cada operador'),
      h('div', { class: 'rolagem mt-tabela' }, h('table', { class: 'tabela mt-grade' },
        h('thead', null, h('tr', null, h('th', null, 'Operador'), h('th', null, 'Perfil'), h('th', { class: 'd' }, 'Carteira dele'), h('th', { class: 'd' }, 'Previsto'),
          h('th', { class: 'd' }, 'Média 3 meses'), h('th', { class: 'd' }, 'Meta sugerida'), h('th', null, 'Por que esse valor'))),
        h('tbody', null, ...s.operadores.map((o) => h('tr', null,
          h('td', null, h('strong', null, o.nome)), h('td', null, o.nivel || h('span', { class: 'cinza' }, 'sem perfil')),
          h('td', { class: 'd' }, moeda(o.carteira), h('div', { class: 'cinza mt-sub' }, o.base === 'TAREFAS' ? 'das tarefas dele' : 'parte das faixas do perfil')),
          h('td', { class: 'd' }, moeda(o.previsto)), h('td', { class: 'd' }, o.historico === null ? h('span', { class: 'cinza' }, '-') : moeda(o.historico)),
          h('td', { class: 'd' }, h('strong', null, moeda(o.meta)), o.limitado ? h('div', { class: 'mt-sub mt-lim' }, o.limitado === 'TETO' ? 'limitada pelo histórico' : 'subiu pelo histórico') : ''),
          h('td', { class: 'mt-expl' }, o.explicacao)))))),
      h('p', { class: `mt-rodape ${Math.abs(dif) > s.metaCarteira * 0.05 ? 'mt-aviso' : 'cinza'}` },
        `Soma das metas dos operadores: ${moeda(s.somaOperadores)} (${dif >= 0 ? '+' : ''}${moeda(dif)} em relação à meta da carteira). `
        + 'O operador não recupera tudo que entra (há pagamentos sem cobrança), então a soma pode ficar abaixo da meta da carteira.'));
  };
  m.corpo.append(h('div', { class: 'mt-params-caixa' }, params.el, h('button', { class: 'btn', onclick: () => void calcular() }, 'Recalcular')), area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: () => { usar(sg!); m.fechar(); } }, 'Usar estas metas'));
  desenhar();
}

/** Aba "Meta automática": parâmetros e o liga/desliga (começa vazio, desligado). */
async function telaAutomatico(area: HTMLElement): Promise<void> {
  const [cfg, niveis] = await Promise.all([
    comEspera(() => chamar<ConfigMetaAuto>('metas:autoLer'), 'Lendo a configuração...'),
    chamar<{ nome: string }[]>('cad:niveis').catch(() => []),
  ]);
  if (!cfg) return;
  const nomes = [...new Set((niveis ?? []).map((n) => String(n.nome ?? '').trim().toUpperCase()).filter(Boolean))];
  const params = camposParametros(cfg, nomes);
  const liga = h('input', { type: 'checkbox', checked: cfg.automatico }) as HTMLInputElement;
  const NM = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const ult = /^(\d{4})-(\d{2})$/.exec(cfg.aplicadoEm);
  limpar(area).append(
    h('div', { class: 'mt-auto' },
      h('p', null, 'Com a meta automática ligada, no começo de cada mês (na primeira vez que a Supervisão é aberta) o sistema calcula as metas como no botão ',
        h('strong', null, 'Sugerir metas'), ' e grava sozinho: a meta da carteira e a de cada operador. Elas entram no histórico e podem ser mudadas depois normalmente.'),
      h('label', { class: 'mt-liga' }, liga, h('span', null, h('strong', null, 'Definir as metas sozinho todo começo de mês'))),
      params.el,
      h('p', { class: 'cinza mt-rodape' }, ult ? `Última vez aplicada: ${NM[Number(ult[2]) - 1]} de ${ult[1]}.` : 'Ainda não foi aplicada nenhuma vez.',
        ' Os campos começam vazios: vazio = 0% (sem desafio, sem ajuste) e sem limite. O botão Sugerir metas usa estes mesmos valores.'),
      h('div', null, h('button', { class: 'btn btn-primario', onclick: async () => {
        const p = params.ler(); if (!p) return;
        const r = await comEspera(() => chamar<string>('metas:autoSalvar', { ...p, automatico: liga.checked, aplicadoEm: cfg.aplicadoEm }), 'Salvando...');
        if (r) toast(r, 'ok');
      } }, 'Salvar configuração'))));
}
