// BI da cobrança (Supervisão → BI da cobrança): carteira, inadimplência no tempo,
// recebido x recuperado, previsão de recebimento e quem concentra a dívida.
// Gráficos em SVG feitos à mão (o sistema roda sem internet).
import type { DadosBI } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, comEspera, h, inteiro, limpar, modal, moeda } from '../ui.js';
import { abrirHistorico } from './historico.js';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;
function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...filhos: (Node | string | null)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const f of filhos) if (f !== null) el.append(typeof f === 'string' ? document.createTextNode(f) : f);
  return el;
}

// cores por papel (paleta validada da skill de gráficos; texto nunca na cor da série)
const COR = { s1: '#257de0', s2: '#f47230', s3: '#00a888', grade: '#e6e9ee', eixo: '#667085', texto: '#1f2937' };
const SEQ = ['#c9ced6', '#9cc3f0', '#5e9fe6', '#2f78d0', '#1c4f93'];   // a vencer (neutro) → +90 (mais escuro)

/** R$ curto para eixos: 1,2 mi · 350 mil · 900. */
function curto(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} mi`;
  if (a >= 1e3) return `${Math.round(v / 1e3).toLocaleString('pt-BR')} mil`;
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
function mostrarDica(e: MouseEvent, linhas: string[]): void {
  dica.replaceChildren(...linhas.map((l, i) => h(i === 0 ? 'b' : 'div', null, l)));
  dica.style.display = 'block';
  const x = Math.min(window.innerWidth - dica.offsetWidth - 12, e.clientX + 14);
  dica.style.left = `${x}px`; dica.style.top = `${e.clientY + 14}px`;
}
const esconderDica = () => { dica.style.display = 'none'; };
function comDica<T extends Element>(el: T, linhas: string[]): T {
  el.addEventListener('mousemove', (e) => mostrarDica(e as MouseEvent, linhas));
  el.addEventListener('mouseleave', esconderDica);
  return el;
}

function legenda(itens: [string, string][]): HTMLElement {
  return h('div', { class: 'bi-legenda' }, ...itens.map(([cor, rot]) => h('span', null, h('i', { style: `background:${cor}` }), rot)));
}

/** Barras horizontais (carteira por faixa, rankings). */
function barrasH(itens: { rotulo: string; valor: number; cor: string; dica: string[]; aoClicar?: () => void }[], larguraRot = 120): SVGSVGElement {
  const W = 560, AL = 26, G = 8, H = itens.length * (AL + G) + 4;
  const max = Math.max(1, ...itens.map((i) => i.valor));
  const area = W - larguraRot - 110;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bi-svg', role: 'img' });
  itens.forEach((it, i) => {
    const y = i * (AL + G);
    const w = Math.max(it.valor > 0 ? 3 : 0, (it.valor / max) * area);
    const maxCar = Math.floor((larguraRot - 12) / 7.8);   // nomes em maiúsculas são largos
    const rot = it.rotulo.length > maxCar ? `${it.rotulo.slice(0, maxCar - 1)}…` : it.rotulo;
    svg.append(s('text', { x: larguraRot - 8, y: y + AL / 2 + 4, 'text-anchor': 'end', class: 'bi-rot' }, rot));
    const barra = s('rect', { x: larguraRot, y: y + 3, width: w, height: AL - 6, rx: 4, fill: it.cor });
    const alvo = s('rect', { x: 0, y, width: W, height: AL, fill: 'transparent', class: it.aoClicar ? 'bi-alvo clicavel' : 'bi-alvo' });
    if (it.aoClicar) alvo.addEventListener('click', it.aoClicar);
    svg.append(barra, s('text', { x: larguraRot + w + 6, y: y + AL / 2 + 4, class: 'bi-val' }, moeda(it.valor)), comDica(alvo, it.dica));
  });
  return svg;
}

/** Colunas agrupadas por categoria (recebido x recuperado, previsão). */
function colunas(cats: string[], series: { nome: string; cor: string; valores: number[] }[], alturaTotal = 230): SVGSVGElement {
  const W = 560, H = alturaTotal, ME = 52, MB = 34, MT = 10;
  const max = teto(Math.max(1, ...series.flatMap((x) => x.valores)));
  const ph = H - MB - MT, pw = W - ME - 8;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bi-svg', role: 'img' });
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, y = MT + ph - (v / max) * ph;
    svg.append(s('line', { x1: ME, x2: W - 8, y1: y, y2: y, stroke: COR.grade }), s('text', { x: ME - 6, y: y + 4, 'text-anchor': 'end', class: 'bi-eixo' }, curto(v)));
  }
  const gw = pw / cats.length, bw = Math.min(26, (gw - 10) / series.length - 2);
  cats.forEach((c, ci) => {
    const x0 = ME + ci * gw + (gw - series.length * (bw + 2)) / 2;
    series.forEach((se, si) => {
      const v = se.valores[ci] ?? 0, hgt = (v / max) * ph;
      svg.append(s('rect', { x: x0 + si * (bw + 2), y: MT + ph - hgt, width: bw, height: Math.max(0, hgt), rx: 3, fill: se.cor }));
    });
    svg.append(s('text', { x: ME + ci * gw + gw / 2, y: H - 12, 'text-anchor': 'middle', class: 'bi-eixo' }, c));
    const alvo = s('rect', { x: ME + ci * gw, y: MT, width: gw, height: ph, fill: 'transparent', class: 'bi-alvo' });
    svg.append(comDica(alvo, [c, ...series.map((se) => `${se.nome}: ${moeda(se.valores[ci] ?? 0)}`)]));
  });
  return svg;
}

/** Linha (vencido em aberto no fim de cada mês). */
function linha(cats: string[], valores: number[], cor: string, nome: string): SVGSVGElement {
  const W = 560, H = 230, ME = 52, MB = 34, MT = 14;
  const max = teto(Math.max(1, ...valores));
  const ph = H - MB - MT, pw = W - ME - 16;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bi-svg', role: 'img' });
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, y = MT + ph - (v / max) * ph;
    svg.append(s('line', { x1: ME, x2: W - 8, y1: y, y2: y, stroke: COR.grade }), s('text', { x: ME - 6, y: y + 4, 'text-anchor': 'end', class: 'bi-eixo' }, curto(v)));
  }
  const px = (i: number) => ME + (cats.length <= 1 ? pw / 2 : (i / (cats.length - 1)) * pw);
  const py = (v: number) => MT + ph - (v / max) * ph;
  svg.append(s('polyline', { points: valores.map((v, i) => `${px(i)},${py(v)}`).join(' '), fill: 'none', stroke: cor, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  valores.forEach((v, i) => {
    svg.append(s('circle', { cx: px(i), cy: py(v), r: i === valores.length - 1 ? 5 : 3.5, fill: cor, stroke: '#fff', 'stroke-width': 2 }));
    if (i % 2 === (cats.length - 1) % 2) svg.append(s('text', { x: px(i), y: H - 12, 'text-anchor': i === cats.length - 1 ? 'end' : 'middle', class: 'bi-eixo' }, cats[i]));
    const alvo = s('rect', { x: px(i) - pw / cats.length / 2, y: MT, width: pw / cats.length, height: ph, fill: 'transparent', class: 'bi-alvo' });
    svg.append(comDica(alvo, [cats[i], `${nome}: ${moeda(v)}`]));
  });
  // último valor escrito ao lado do ponto
  const ult = valores.length - 1;
  svg.append(s('text', { x: px(ult) - 8, y: py(valores[ult]) - 10, 'text-anchor': 'end', class: 'bi-val' }, moeda(valores[ult])));
  return svg;
}

function quadro(titulo: string, sub: string, corpo: Node, extra?: Node | null): HTMLElement {
  return h('section', { class: 'bi-quadro' }, h('h3', null, titulo), sub ? h('p', { class: 'bi-sub' }, sub) : null, extra ?? null, corpo);
}
const kpi = (rot: string, valor: string, sub: string) => h('div', { class: 'bi-kpi' }, h('span', { class: 'bi-kpi-rot' }, rot), h('b', null, valor), h('span', { class: 'bi-kpi-sub' }, sub));
const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export async function abrirBI(): Promise<void> {
  const m = modal('BI da cobrança', { largura: 'min(1280px, 98vw)' });
  if (!document.body.contains(dica)) document.body.append(dica);
  const selEmp = h('select', { class: 'campo', style: 'width:auto' }) as HTMLSelectElement;
  const corpo = h('div', { class: 'bi' });
  let dados: DadosBI | null = null;

  const desenhar = (d: DadosBI) => {
    const k = d.kpis;
    const rotFaixa: Record<string, string> = { 'A VENCER': 'A vencer', '1-30': '1 a 30 dias', '31-60': '31 a 60 dias', '61-90': '61 a 90 dias', '+90': '+90 dias' };
    limpar(corpo).append(
      h('div', { class: 'bi-kpis' },
        kpi('Carteira em aberto', moeda(k.carteira), `${pct(k.pctVencido)} vencido`),
        kpi('Vencido', moeda(k.vencido), `${inteiro(k.clientesVencidos)} cliente(s)`),
        kpi('Recebido no mês', moeda(k.recebidoMes), `${inteiro(k.pagosMes)} título(s) pagos`),
        kpi('Recuperado pela cobrança', moeda(k.recuperadoMes), `${pct(k.pctRecuperado)} do recebido`),
        kpi('Prazo médio de pagamento', k.prazoMedio === null ? '-' : `${k.prazoMedio} dias`, k.prazoMedio === null ? 'sem pagamentos no mês' : k.prazoMedio > 0 ? 'depois do vencimento' : 'antes ou no vencimento')),
      h('div', { class: 'bi-grade' },
        quadro('Carteira por faixa de atraso', 'Valor original em aberto. Quanto mais escuro, mais antigo.',
          barrasH(d.carteira.map((c, i) => ({ rotulo: rotFaixa[c.faixa] ?? c.faixa, valor: c.valor, cor: SEQ[i], dica: [rotFaixa[c.faixa] ?? c.faixa, moeda(c.valor), `${inteiro(c.clientes)} cliente(s) · ${inteiro(c.titulos)} título(s)`, d.kpis.carteira ? `${pct((c.valor / d.kpis.carteira) * 100)} da carteira` : ''] })), 110)),
        quadro('Vencido em aberto no fim de cada mês', 'Se a linha sobe, a inadimplência está crescendo.',
          linha(d.meses.map((x) => x.mes), d.meses.map((x) => x.vencido), COR.s1, 'Vencido em aberto')),
        quadro('Recebido x recuperado pela cobrança', `Recuperado = pago até ${d.janelaDias} dias depois de uma cobrança registrada.`,
          colunas(d.meses.map((x) => x.mes.slice(0, 3)), [
            { nome: 'Recebido', cor: COR.s1, valores: d.meses.map((x) => x.recebido) },
            { nome: 'Recuperado pela cobrança', cor: COR.s2, valores: d.meses.map((x) => x.recuperado) }]),
          legenda([[COR.s1, 'Recebido'], [COR.s2, 'Recuperado pela cobrança']])),
        quadro('Previsão de recebimento · próximas 5 semanas', 'Títulos que vencem, promessas em aberto e parcelas de acordo. É o previsto, não o garantido.',
          colunas(d.previsao.map((x) => x.semana), [
            { nome: 'Títulos a vencer', cor: COR.s1, valores: d.previsao.map((x) => x.aVencer) },
            { nome: 'Promessas', cor: COR.s2, valores: d.previsao.map((x) => x.promessas) },
            { nome: 'Parcelas de acordo', cor: COR.s3, valores: d.previsao.map((x) => x.acordos) }]),
          legenda([[COR.s1, 'Títulos a vencer'], [COR.s2, 'Promessas'], [COR.s3, 'Parcelas de acordo']])),
        quadro('10 clientes com maior valor vencido', 'Clique num cliente para ver o histórico.',
          d.topClientes.length ? barrasH(d.topClientes.map((c) => ({
            rotulo: c.cliente || c.codigo, valor: c.vencido, cor: COR.s1, aoClicar: () => void abrirHistorico(c.codigo, c.cliente),
            dica: [`${c.codigo} - ${c.cliente}`, `Vencido: ${moeda(c.vencido)}`, `${inteiro(c.titulos)} título(s) · maior atraso ${c.maiorAtraso} dias`],
          })), 190) : h('div', { class: 'vazio' }, 'Nenhum título vencido.')),
        quadro('10 vendedores com maior valor vencido', 'Soma dos títulos vencidos dos clientes de cada vendedor.',
          d.topVendedores.length ? barrasH(d.topVendedores.map((v) => ({
            rotulo: v.vendedor, valor: v.vencido, cor: COR.s1, dica: [v.vendedor, `Vencido: ${moeda(v.vencido)}`, `${inteiro(v.clientes)} cliente(s)`],
          })), 190) : h('div', { class: 'vazio' }, 'Nenhum título vencido.'))),
      d.porEmpresa.length > 1 && !d.empresa ? h('p', { class: 'bi-sub', style: 'margin-top:10px' },
        `Por empresa: ${d.porEmpresa.map((e) => `${e.empresa} ${moeda(e.vencido)} vencido de ${moeda(e.total)}`).join(' · ')}`) : '');
  };

  const carregar = async () => {
    const d = await comEspera(() => chamar<DadosBI>('sup:bi', selEmp.value), 'Montando o BI (pode levar alguns segundos)...');
    if (!d) return;
    dados = d;
    if (!selEmp.options.length) {
      selEmp.append(h('option', { value: '' }, 'Todas as empresas'), ...d.empresas.map((e) => h('option', { value: e }, e)));
      selEmp.value = d.empresa;
    }
    desenhar(d);
  };
  selEmp.addEventListener('change', () => void carregar());

  m.corpo.append(h('div', { class: 'barra-acoes', style: 'align-items:center;gap:8px;margin-bottom:10px' },
    h('span', null, 'Empresa:'), selEmp, h('button', { class: 'btn', onclick: () => void carregar() }, 'Atualizar'),
    h('span', { class: 'cinza' }, 'Passe o mouse nos gráficos para ver os valores.')), corpo);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => dados && baixarCsv('bi-cobranca.csv', ['Mês', 'Vencido em aberto no fim do mês', 'Recebido', 'Recuperado pela cobrança'],
      dados.meses.map((x) => [x.mes, x.vencido.toFixed(2).replace('.', ','), x.recebido.toFixed(2).replace('.', ','), x.recuperado.toFixed(2).replace('.', ',')])) }, 'Exportar CSV (meses)'),
    h('button', { class: 'btn', onclick: () => window.print() }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => { esconderDica(); m.fechar(); } }, 'Fechar'));
  await carregar();
}
