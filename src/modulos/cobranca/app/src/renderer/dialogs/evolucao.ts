// Supervisão → Evolução desde o início: como a cobrança estava antes do sistema e como está hoje.
// Feita para mostrar ao dono da empresa: o que melhorou, o que piorou e o trabalho da equipe.
// Gráficos em SVG feitos à mão (o sistema roda sem internet), no mesmo estilo do BI.
import type { DadosEvolucao } from '../../shared/evolucao.js';
import { chamar } from '../api.js';
import { baixarCsv, comEspera, h, inteiro, limpar, modal, moeda, perguntar, toast } from '../ui.js';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...filhos: (Node | string | null)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const f of filhos) if (f !== null) el.append(typeof f === 'string' ? document.createTextNode(f) : f);
  return el;
}

const COR = { s1: '#257de0', s2: '#f47230', s3: '#00a888', grade: '#e6e9ee', antes: '#f1f5f9', marco: '#475569', bom: '#15803d', ruim: '#b91c1c' };
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

function curto(v: number, dinheiro: boolean): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} mi`;
  if (a >= 1e3 && dinheiro) return `${Math.round(v / 1e3).toLocaleString('pt-BR')} mil`;
  return Math.round(v).toLocaleString('pt-BR');
}
function teto(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// ---------- dica ao passar o mouse ----------
const dica = h('div', { class: 'bi-dica', role: 'tooltip' });
function comDica<T extends Element>(el: T, linhas: string[]): T {
  el.addEventListener('mousemove', (e) => {
    const ev = e as MouseEvent;
    dica.replaceChildren(...linhas.map((l, i) => h(i === 0 ? 'b' : 'div', null, l)));
    dica.style.display = 'block';
    dica.style.left = `${Math.min(window.innerWidth - dica.offsetWidth - 12, ev.clientX + 14)}px`;
    dica.style.top = `${ev.clientY + 14}px`;
  });
  el.addEventListener('mouseleave', () => { dica.style.display = 'none'; });
  return el;
}
function legenda(itens: [string, string][]): HTMLElement {
  return h('div', { class: 'bi-legenda' }, ...itens.map(([cor, rot]) => h('span', null, h('i', { style: `background:${cor}` }), rot)));
}

interface Serie { nome: string; cor: string; valores: number[]; tipo: 'linha' | 'coluna' }

/**
 * Gráfico do tempo com a faixa "antes do sistema" sombreada e o marco do início.
 * marco = índice do primeiro período depois do início (-1 = sem antes).
 */
function grafico(cats: string[], datas: string[], series: Serie[], marco: number, dinheiro = true): SVGSVGElement {
  const W = 560, H = 240, ME = 54, MB = 34, MT = 22;
  const bruto = teto(Math.max(1, ...series.flatMap((x) => x.valores)));
  const max = dinheiro ? bruto : Math.max(4, Math.ceil(bruto / 4) * 4);   // contagens: marcas inteiras
  const ph = H - MB - MT, pw = W - ME - 10;
  const gw = pw / Math.max(1, cats.length);
  const cx = (i: number) => ME + i * gw + gw / 2;
  const py = (v: number) => MT + ph - (v / max) * ph;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bi-svg', role: 'img' });
  if (marco > 0) {
    svg.append(s('rect', { x: ME, y: MT, width: marco * gw, height: ph, fill: COR.antes }));
    svg.append(s('text', { x: ME + 4, y: MT - 6, class: 'bi-eixo' }, 'antes do sistema'));
  }
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, y = py(v);
    svg.append(s('line', { x1: ME, x2: W - 10, y1: y, y2: y, stroke: COR.grade }), s('text', { x: ME - 6, y: y + 4, 'text-anchor': 'end', class: 'bi-eixo' }, curto(v, dinheiro)));
  }
  const colunas = series.filter((x) => x.tipo === 'coluna');
  const bw = Math.min(22, (gw - 6) / Math.max(1, colunas.length) - 2);
  colunas.forEach((se, si) => {
    se.valores.forEach((v, i) => {
      const x0 = ME + i * gw + (gw - colunas.length * (bw + 2)) / 2 + si * (bw + 2);
      svg.append(s('rect', { x: x0, y: py(v), width: Math.max(1, bw), height: Math.max(0, MT + ph - py(v)), rx: 3, fill: se.cor }));
    });
  });
  for (const se of series.filter((x) => x.tipo === 'linha')) {
    svg.append(s('polyline', { points: se.valores.map((v, i) => `${cx(i)},${py(v)}`).join(' '), fill: 'none', stroke: se.cor, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    se.valores.forEach((v, i) => svg.append(s('circle', { cx: cx(i), cy: py(v), r: i === se.valores.length - 1 ? 4.5 : 3, fill: se.cor, stroke: '#fff', 'stroke-width': 1.5 })));
  }
  if (marco > 0) {
    const x = ME + marco * gw;
    svg.append(s('line', { x1: x, x2: x, y1: MT - 2, y2: MT + ph, stroke: COR.marco, 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }));
    svg.append(s('text', { x: x + 4, y: MT - 6, class: 'bi-eixo', fill: COR.marco }, 'início do sistema'));
  }
  // rótulos do eixo: no máximo ~12
  const passo = Math.max(1, Math.ceil(cats.length / 12));
  cats.forEach((c, i) => {
    if (i % passo === 0 || i === cats.length - 1) svg.append(s('text', { x: cx(i), y: H - 12, 'text-anchor': 'middle', class: 'bi-eixo' }, c));
    const alvo = s('rect', { x: ME + i * gw, y: MT, width: gw, height: ph, fill: 'transparent', class: 'bi-alvo' });
    svg.append(comDica(alvo, [datas[i], ...series.map((se) => `${se.nome}: ${dinheiro ? moeda(se.valores[i] ?? 0) : inteiro(se.valores[i] ?? 0)}`)]));
  });
  return svg;
}

function quadro(titulo: string, sub: string, corpo: Node, extra?: Node | null): HTMLElement {
  return h('section', { class: 'bi-quadro' }, h('h3', null, titulo), sub ? h('p', { class: 'bi-sub' }, sub) : null, extra ?? null, corpo);
}

/** Cartão "antes → hoje" com a variação colorida (menorEhMelhor: vencido e +90 bons quando caem). */
function comparacao(rot: string, antes: number, hoje: number, rotAntes: string, rotHoje: string, menorEhMelhor: boolean, semVeredito = ''): HTMLElement {
  const dif = hoje - antes;
  const p = antes > 0 ? (dif / antes) * 100 : null;
  const melhorou = menorEhMelhor ? dif < 0 : dif > 0;
  const igual = Math.abs(dif) < 0.005 || (p !== null && Math.abs(p) < 0.5);
  const cor = igual ? '#475569' : melhorou ? COR.bom : COR.ruim;
  const seta = igual ? '=' : dif < 0 ? '▼' : '▲';
  return h('div', { class: 'bi-kpi' },
    h('span', { class: 'bi-kpi-rot' }, rot),
    h('b', null, moeda(hoje)),
    h('span', { class: 'bi-kpi-sub' }, `${rotAntes}: ${moeda(antes)} · ${rotHoje}`),
    semVeredito ? h('span', { class: 'bi-kpi-sub', style: 'font-style:italic' }, semVeredito) : h('span', { style: `color:${cor};font-weight:600;font-size:13px` },
      igual ? '= sem mudança' : `${seta} ${p === null ? moeda(Math.abs(dif)) : pct(Math.abs(p))} ${melhorou ? '(melhorou)' : '(piorou)'}`));
}
const kpi = (rot: string, valor: string, sub: string) => h('div', { class: 'bi-kpi' }, h('span', { class: 'bi-kpi-rot' }, rot), h('b', null, valor), h('span', { class: 'bi-kpi-sub' }, sub));

/** Frases do que mudou (com resultado ou sem resultado: o texto diz as duas coisas). */
function oQueMudou(d: DadosEvolucao): string[] {
  const r = d.resumo, f: string[] = [];
  const varia = (a: number, b: number) => (a > 0 ? ((b - a) / a) * 100 : 0);
  if (d.diasDeUso < 30) f.push(`São ${d.diasDeUso} dia(s) de uso. Os números ficam mais confiáveis depois de 30 dias; até lá, olhe principalmente o trabalho da equipe.`);
  const v = varia(r.vencidoInicio, r.vencidoHoje);
  if (r.vencidoInicio > 0) f.push(Math.abs(v) < 0.5 ? 'O valor vencido em aberto está praticamente igual ao do início.'
    : `O valor vencido em aberto ${v < 0 ? 'caiu' : 'subiu'} ${pct(Math.abs(v))} desde o início (${moeda(r.vencidoInicio)} → ${moeda(r.vencidoHoje)}).`);
  const v90 = varia(r.mais90Inicio, r.mais90Hoje);
  if (r.mais90Inicio > 0) f.push(Math.abs(v90) < 0.5 ? 'O vencido há mais de 90 dias está praticamente igual.'
    : `O vencido há mais de 90 dias ${v90 < 0 ? 'caiu' : 'subiu'} ${pct(Math.abs(v90))} (${moeda(r.mais90Inicio)} → ${moeda(r.mais90Hoje)}).`);
  if (d.diasDeUso >= 30 && r.recebidoMesAntes > 0) {
    const vr = varia(r.recebidoMesAntes, r.recebidoMesDepois);
    f.push(`O recebimento de títulos vencidos ${vr >= 0 ? 'aumentou' : 'diminuiu'} ${pct(Math.abs(vr))} por mês: ${moeda(r.recebidoMesAntes)} antes → ${moeda(r.recebidoMesDepois)} depois.`);
  }
  if (r.recuperadoTotal > 0) f.push(`${moeda(r.recuperadoTotal)} foram pagos depois de uma cobrança registrada pela equipe (recuperado pela cobrança).`);
  else f.push('Ainda não há pagamento atribuído à cobrança da equipe.');
  f.push(`A equipe fez ${inteiro(r.registrosTotal)} registro(s) de cobrança com ${inteiro(r.clientesContatadosTotal)} cliente(s) diferente(s) e fechou ${inteiro(r.acordosTotal)} acordo(s)${r.valorAcordosTotal ? ` (${moeda(r.valorAcordosTotal)})` : ''}.`);
  if (r.clientesVencidosHoje) f.push(r.clientesVencidosSemContato
    ? `${inteiro(r.clientesVencidosSemContato)} de ${inteiro(r.clientesVencidosHoje)} cliente(s) com título vencido ainda não tiveram nenhum contato desde o início.`
    : `Todos os ${inteiro(r.clientesVencidosHoje)} cliente(s) com título vencido já tiveram contato desde o início.`);
  return f;
}

export async function abrirEvolucao(): Promise<void> {
  const m = modal('Evolução desde o início do sistema', { largura: 'min(1280px, 98vw)' });
  if (!document.body.contains(dica)) document.body.append(dica);
  const selEmp = h('select', { class: 'campo', style: 'width:auto' }) as HTMLSelectElement;
  const rotInicio = h('span', { class: 'cinza' });
  const corpo = h('div', { class: 'bi' });
  let dados: DadosEvolucao | null = null;

  const desenhar = (d: DadosEvolucao) => {
    const r = d.resumo;
    const marco = d.periodos.findIndex((p) => p.fase === 'DEPOIS');
    const cats = d.periodos.map((p) => p.rotulo);
    const datas = d.periodos.map((p) => `${d.granularidade === 'SEMANA' ? 'Semana' : 'Mês'} de ${p.de} a ${p.ate}${p.fase === 'ANTES' ? ' (antes do sistema)' : ''}`);
    const porMes = d.diasDeUso >= 30 ? 'média por mês' : `nos ${d.diasDeUso} dia(s) de uso`;
    limpar(rotInicio).append(`Início do uso: ${d.inicio}${d.inicioDefinido ? '' : ' (primeiro registro de cobrança)'} · ${inteiro(d.diasDeUso)} dia(s) de uso`);
    limpar(corpo).append(
      h('div', { class: 'bi-kpis' },
        comparacao('Vencido em aberto', r.vencidoInicio, r.vencidoHoje, `no início (${d.inicio})`, 'hoje', true),
        comparacao('Vencido há mais de 90 dias', r.mais90Inicio, r.mais90Hoje, 'no início', 'hoje', true),
        comparacao('Recebido de títulos vencidos', r.recebidoMesAntes, r.recebidoMesDepois, 'média/mês nos 3 meses antes', porMes, false,
          d.diasDeUso < 30 ? 'a comparação por mês aparece com 30 dias de uso' : ''),
        kpi('Recuperado pela cobrança', moeda(r.recuperadoTotal), `desde o início · pago até ${d.janelaDias} dias depois de uma cobrança`),
        kpi('Clientes vencidos sem contato', `${inteiro(r.clientesVencidosSemContato)} de ${inteiro(r.clientesVencidosHoje)}`, 'sem nenhum registro desde o início')),
      h('section', { class: 'bi-quadro', style: 'margin-bottom:12px' },
        h('h3', null, 'O que mudou'),
        h('ul', { style: 'margin:6px 0 0;padding-left:20px;line-height:1.6' }, ...oQueMudou(d).map((t) => h('li', null, t)))),
      h('div', { class: 'bi-grade' },
        quadro('Vencido em aberto', `No fim de cada ${d.granularidade === 'SEMANA' ? 'semana' : 'mês'} (no período atual, hoje). Se as linhas descem depois do início, a inadimplência está caindo.`,
          grafico(cats, datas, [
            { nome: 'Vencido em aberto', cor: COR.s1, valores: d.periodos.map((p) => p.vencido), tipo: 'linha' },
            { nome: 'Mais de 90 dias', cor: COR.s2, valores: d.periodos.map((p) => p.mais90), tipo: 'linha' }], marco),
          legenda([[COR.s1, 'Vencido em aberto'], [COR.s2, 'Mais de 90 dias']])),
        quadro('Recebido de títulos vencidos', `Recuperado pela cobrança = pago até ${d.janelaDias} dias depois de uma cobrança registrada. Antes do sistema não há registros, então não há recuperado.`,
          grafico(cats, datas, [
            { nome: 'Recebido de vencidos', cor: COR.s1, valores: d.periodos.map((p) => p.recebidoVencido), tipo: 'coluna' },
            { nome: 'Recuperado pela cobrança', cor: COR.s2, valores: d.periodos.map((p) => p.recuperado), tipo: 'coluna' }], marco),
          legenda([[COR.s1, 'Recebido de vencidos'], [COR.s2, 'Recuperado pela cobrança']])),
        quadro('Trabalho da equipe', 'Registros de cobrança e clientes diferentes contatados em cada período.',
          grafico(cats, datas, [
            { nome: 'Registros de cobrança', cor: COR.s1, valores: d.periodos.map((p) => p.registros), tipo: 'coluna' },
            { nome: 'Clientes contatados', cor: COR.s3, valores: d.periodos.map((p) => p.clientesContatados), tipo: 'coluna' }], marco, false),
          legenda([[COR.s1, 'Registros de cobrança'], [COR.s3, 'Clientes contatados']])),
        quadro('Acordos fechados', 'Valor total a pagar dos acordos fechados em cada período.',
          grafico(cats, datas, [{ nome: 'Acordos', cor: COR.s3, valores: d.periodos.map((p) => p.valorAcordos), tipo: 'coluna' }], marco),
          legenda([[COR.s3, `Acordos (${inteiro(r.acordosTotal)} desde o início)`]]))),
      h('p', { class: 'bi-sub', style: 'margin-top:10px' },
        'Como o "antes" é calculado: o vencido de um dia passado é refeito pelo ERP (o que ainda está em aberto e já vencia naquele dia + o que vencia e foi pago depois). '
        + 'Títulos excluídos ou renegociados no ERP não entram. O trabalho da equipe e os acordos valem para todas as empresas.'));
  };

  const carregar = async () => {
    const d = await comEspera(() => chamar<DadosEvolucao>('evol:dados', selEmp.value), 'Montando a evolução (pode levar alguns segundos)...');
    if (!d) return;
    dados = d;
    if (!selEmp.options.length) {
      selEmp.append(h('option', { value: '' }, 'Todas as empresas'), ...d.empresas.map((e) => h('option', { value: e }, e)));
      selEmp.value = d.empresa;
    }
    desenhar(d);
  };
  selEmp.addEventListener('change', () => void carregar());

  const mudarInicio = async () => {
    const v = await perguntar('Dia em que a empresa começou a usar o sistema (dd/mm/aaaa). Deixe em branco para usar o dia do primeiro registro de cobrança.', 'Início do uso', dados?.inicioDefinido ? dados.inicio : '');
    if (v === null) return;
    const r = await comEspera(() => chamar<string>('evol:inicio', v.trim()));
    if (r) { toast(r, 'ok'); await carregar(); }
  };

  m.corpo.append(h('div', { class: 'barra-acoes', style: 'align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap' },
    h('span', null, 'Empresa:'), selEmp, h('button', { class: 'btn', onclick: () => void carregar() }, 'Atualizar'),
    rotInicio, h('a', { class: 'link-discreto', onclick: () => void mudarInicio() }, 'mudar o início')), corpo);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => dados && baixarCsv('evolucao-cobranca.csv',
      ['Período', 'De', 'Até', 'Fase', 'Vencido em aberto', 'Mais de 90 dias', 'Recebido de vencidos', 'Recuperado pela cobrança', 'Registros', 'Clientes contatados', 'Acordos', 'Valor dos acordos'],
      dados.periodos.map((p) => [p.rotulo, p.de, p.ate, p.fase === 'ANTES' ? 'Antes do sistema' : 'Com o sistema',
        ...[p.vencido, p.mais90, p.recebidoVencido, p.recuperado].map((v) => v.toFixed(2).replace('.', ',')), p.registros, p.clientesContatados, p.acordos, p.valorAcordos.toFixed(2).replace('.', ',')])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => window.print() }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => { dica.style.display = 'none'; m.fechar(); } }, 'Fechar'));
  await carregar();
}
