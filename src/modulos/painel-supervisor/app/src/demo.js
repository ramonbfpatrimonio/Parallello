// ============================================================
// DADOS DE DEMONSTRAÇÃO
// Gera, sempre igual, uma equipe de 8 vendedores com clientes, produtos,
// pedidos, estoque e títulos, no MESMO formato que vem do ERP.
// Usado enquanto o banco e as tabelas não estão configurados.
// ============================================================
'use strict';
const { datas } = require('./consultas');

function rng(semente) { let s = semente >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const VENDEDORES = [
  ['101', 'Ana Paula Ribeiro', 1.18], ['102', 'Carlos Mendes', 1.08], ['103', 'Juliana Costa', 1.02], ['104', 'Rafael Souza', 0.95],
  ['105', 'Marcos Lima', 0.9], ['106', 'Fernanda Alves', 0.84], ['107', 'Diego Martins', 0.86], ['108', 'Bruno Teixeira', 0.8],
];
// fabricantes por categoria (demonstração)
const FABS = { MER: ['NES', 'CAM', 'VIT'], BEB: ['AMB', 'COC', 'PET'], LIM: ['YPE', 'UNI'], HIG: ['UNI', 'COL'], FRI: ['SAD', 'PER'], BAZ: ['TRA'] };
const NOMES_FAB = { NES: 'Nestlé', CAM: 'Camil', VIT: 'Vitarella', AMB: 'Ambev', COC: 'Coca-Cola', PET: 'Petrópolis', YPE: 'Ypê', UNI: 'Unilever', COL: 'Colgate', SAD: 'Sadia', PER: 'Perdigão', TRA: 'Tramontina' };
const CATS = [['MER', 'Mercearia', 0.37, 28], ['BEB', 'Bebidas', 0.24, 30], ['LIM', 'Limpeza', 0.15, 32], ['HIG', 'Higiene', 0.12, 34], ['FRI', 'Frios', 0.07, 27], ['BAZ', 'Bazar', 0.05, 38]];
const NOMES_PROD = {
  MER: ['Arroz tipo 1 5 kg', 'Feijão carioca 1 kg', 'Café torrado 500 g', 'Açúcar refinado 1 kg', 'Óleo de soja 900 ml', 'Farinha de trigo 1 kg', 'Macarrão espaguete 500 g', 'Leite UHT 1 L', 'Leite em pó 400 g', 'Biscoito recheado 140 g', 'Farinha de mandioca 1 kg', 'Molho de tomate 340 g'],
  BEB: ['Refrigerante 2 L', 'Água mineral 500 ml', 'Suco de caixa 1 L', 'Refrigerante lata 350 ml', 'Energético 250 ml', 'Achocolatado 200 ml'],
  LIM: ['Detergente 500 ml', 'Sabão em pó 1 kg', 'Água sanitária 2 L', 'Amaciante 2 L', 'Desinfetante 1 L', 'Esponja de aço'],
  HIG: ['Sabonete 85 g', 'Creme dental 90 g', 'Papel higiênico 12 rolos', 'Xampu 350 ml', 'Desodorante 150 ml', 'Absorvente 8 un.'],
  FRI: ['Queijo muçarela kg', 'Presunto kg', 'Margarina 500 g', 'Iogurte 170 g', 'Mortadela kg'],
  BAZ: ['Copo descartável 100 un.', 'Pilha AA 2 un.', 'Vela 8 un.', 'Fósforo 10 cx.'],
};
const BAIRROS = ['Cidade Nova', 'Novo Aleixo', 'Santa Etelvina', 'Colônia Terra Nova', 'Monte das Oliveiras', 'Novo Israel', 'Lago Azul', 'Jorge Teixeira', 'São José', 'Alvorada', 'Flores', 'Compensa'];
const TIPOS = ['Mercadinho', 'Supermercado', 'Mercearia', 'Comercial', 'Minibox', 'Conveniência', 'Panificadora', 'Atacado'];
const SOBRE = ['Estrela', 'Bom Preço', 'União', 'Família', 'Dois Irmãos', 'Santa Luzia', 'Ponto Certo', 'Bairro Novo', 'Primavera', 'Ideal', 'Avenida', 'Central', 'Popular', 'Real', 'Vitória', 'Progresso'];
const OPERACOES = [
  { cod: 1, nome: 'BOLETO 28 DIAS', tipo: 'V', dmax: 7, prazos: [28] },
  { cod: 2, nome: 'BOLETO 28/35/42', tipo: 'V', dmax: 7, prazos: [28, 35, 42] },
  { cod: 3, nome: 'À VISTA', tipo: 'V', dmax: 9, prazos: [] },
  { cod: 4, nome: 'BOLETO 21/35/45', tipo: 'V', dmax: 6, prazos: [21, 35, 45] },
  { cod: 10, nome: 'BONIFICAÇÃO', tipo: 'B', dmax: 0, prazos: [] },
  { cod: 20, nome: 'DEVOLUÇÃO', tipo: 'D', dmax: 0, prazos: [] },
];
const CODIGOS_DEMO = {
  tipoOpVenda: ['V'], tipoOpDevolucao: ['D'], situacaoCancelado: ['C'],
  situacoesBloqueio: { B: 'Crédito', P: 'Desconto acima da alçada', E: 'Falta de estoque', L: 'Liberado, aguardando faturamento' },
  vendedorAtivo: ['A'], cargoVendedor: [], diaSemana1: 'domingo', sabadoUtil: true, feriados: ['2026-12-25', '2027-01-01'], margemMinima: 18,
  equipes: { 1: 'Equipe Norte' }, tiposPdv: { SM: 'Supermercado', MM: 'Minimercado', PD: 'Padaria', BA: 'Bar e lanchonete' }, categoriasCli: { VR: 'Varejo' }, categorias: Object.fromEntries(CATS.map((c) => [c[0], c[1]])), fabricantes: NOMES_FAB,
  motivosDevolucao: { 1: 'Avaria', 2: 'Erro de pedido', 3: 'Validade', 4: 'Outros' },
  motivosNaoCompra: { '01': 'Cliente com estoque', '02': 'Sem limite / sem dinheiro', '03': 'Preço alto', '04': 'Comprador ausente', '05': 'Loja fechada', '06': 'Comprou do concorrente' },
};

const cache = new Map();

/** Base de demonstração para o mês de `hoje`. */
function base(hoje) {
  if (cache.has(hoje)) return cache.get(hoje);
  const r = rng(20261211);
  const D = datas(hoje);
  const prods = [];
  for (const [cat, , , margem] of CATS) {
    NOMES_PROD[cat].forEach((nome, i) => {
      const preco = Math.round((6 + r() * 44) * 100) / 100;
      prods.push({ cod: cat + String(i + 1).padStart(3, '0'), des: nome, cat, fam: cat, fab: FABS[cat][i % FABS[cat].length], preco, custo: preco * (1 - (margem + r() * 6 - 3) / 100),
        disp: r() < 0.07 ? 0 : Math.round(200 + r() * 3000), dd: Math.round(20 + r() * 160) });
    });
  }
  const peso = (cat) => CATS.find((c) => c[0] === cat)[2];
  const clientes = [];
  let seq = 1;
  for (const [vcod, , forca] of VENDEDORES) {
    const n = 145 + Math.floor(r() * 25);
    for (let i = 0; i < n; i++) {
      const cod = String(10000 + seq++).slice(1);
      const tam = Math.pow(r(), 2.2);                 // poucos grandes, muitos pequenos
      clientes.push({
        cod, fan: `${TIPOS[Math.floor(r() * TIPOS.length)]} ${SOBRE[Math.floor(r() * SOBRE.length)]}`, raz: '',
        cid: 'MANAUS', uf: 'AM', bai: BAIRROS[Math.floor(r() * BAIRROS.length)], cat: 'VR', pdv: tam > 0.7 ? 'SM' : tam > 0.5 ? 'MM' : tam > 0.25 ? 'PD' : 'BA',
        lim: Math.round((5 + tam * 80) * 1000), prz: [28, 35, 42][Math.floor(r() * 3)], dc: iso(new Date(2019 + Math.floor(r() * 7), Math.floor(r() * 12), 1 + Math.floor(r() * 27))),
        blq: '', eq: '1', ven: vcod, seqHoje: r() < 0.07 ? String(Math.floor(r() * 40) + 1) : null,
        _tam: tam, _forca: forca, _ativo: r() < 0.62 + forca * 0.12, _queda: r() < 0.06, _sorteio: r(),
      });
    }
  }
  // dias úteis do período (seg a sáb)
  const dias = [];
  for (let d = new Date(D.ini3 + 'T00:00:00'); iso(d) <= hoje; d.setDate(d.getDate() + 1)) if (d.getDay() !== 0) dias.push(iso(d));
  const vendas = [], abertos = [], abertosItensMap = new Map();
  // vendedores mais fracos em certos fabricantes (como na vida real), para o cruzamento vendedor × fabricante mostrar algo
  const fabDoProd = new Map(prods.map((x) => [x.cod, x.fab]));
  const FRACOS = { 105: { UNI: 0.7, COL: 0.6 }, 108: { AMB: 0.75, NES: 0.5 }, 103: { YPE: 0.65 }, 106: { SAD: 0.7, PER: 0.7 } };
  const SO_NO_MES = { 102: { COC: 0.85 }, 107: { VIT: 0.6 } };   // caíram só neste mês
  const hash = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; };
  const cortaFab = (ven, p, n, noMes) => {
    const f = fabDoProd.get(p); const q = ((FRACOS[ven] || {})[f] || 0) + (noMes ? ((SO_NO_MES[ven] || {})[f] || 0) : 0);
    return q > 0 && hash(String(n) + p) < q;
  };
  let num = 4800000;
  const ops = [1, 1, 1, 2, 2, 3, 4];
  for (const c of clientes) {
    if (!c._ativo) continue;
    const freq = 4 + Math.floor((1 - c._tam) * 18);   // dias úteis entre pedidos
    let i = Math.floor(r() * freq);
    const novo = c._sorteio < 0.012, reativ = c._sorteio >= 0.012 && c._sorteio < 0.034, parou = c._queda && c._sorteio > 0.6;
    if (novo) c._novo = true; if (reativ) c._reativ = true;
    while (i < dias.length) {
      const dia = dias[i];
      const noMes = dia >= D.ini;
      if ((novo || reativ) && !noMes) { i += 1; continue; }
      if (parou && dia >= dias[Math.max(0, dias.indexOf(D.ini) - 8)]) break;
      if (noMes && c._queda && r() < 0.6) { i += freq; continue; }
      if (noMes && r() > 0.78 + c._forca * 0.18) { i += freq; continue; }
      const n = String(num++);
      const op = ops[Math.floor(r() * ops.length)];
      const nItens = 3 + Math.floor(r() * (6 + c._tam * 14) * c._forca);
      const usados = new Set();
      const ehHoje = dia === hoje;
      const desc = Math.max(0, 3 + r() * 3 + (1 - c._forca) * 6);
      const linhas = [];
      for (let k = 0; k < nItens; k++) {
        let pr; do { pr = prods[Math.floor(r() * prods.length)]; } while (usados.has(pr.cod) || r() > peso(pr.cat) * 3.2);
        usados.add(pr.cod);
        const ritmoAlvo = 0.80 + (c._forca - 0.8) * 0.79;   // vendedores fortes acima do ritmo, fracos abaixo
        const q = Math.max(1, Math.round((2 + r() * 6) * (0.6 + c._tam * 2.5) * (noMes ? ritmoAlvo / 0.79 : 1)));
        const pd = desc * (0.6 + r() * 0.8);
        const vi = pr.preco * (1 - pd / 100);
        linhas.push({ p: pr.cod, q, val: Math.round(vi * q * 100) / 100, des: Math.round(pr.preco * q * pd) / 100, custo: Math.round(pr.custo * q * 100) / 100,
          vi: Math.round(vi * 100) / 100, pmin: Math.round(pr.preco * 0.9 * 100) / 100, com: Math.round(vi * q * 2.5) / 100, imp: Math.round(vi * q * 12.65) / 100, icmsf: 0 });
      }
      const tele = r() < 0.38 ? 1 : 0;
      if (ehHoje || (noMes && dias.indexOf(dia) >= dias.length - 3 && r() < 0.25)) {
        const s = r() < 0.55 ? 'L' : ['B', 'B', 'E', 'P'][Math.floor(r() * 4)];
        abertos.push({ n, d: dia, s, v: c.ven, c: c.cod, op, val: linhas.reduce((a, l) => a + l.val, 0), des: linhas.reduce((a, l) => a + l.des, 0) });
        if (s !== 'L' || ehHoje) for (const l of linhas) { const a = abertosItensMap.get(l.p) || { p: l.p, q: 0, n: 0, val: 0 }; a.q += l.q; a.n++; a.val += l.val; abertosItensMap.set(l.p, a); }
      } else {
        for (const l of linhas) if (!cortaFab(c.ven, l.p, n, dia >= D.ini)) vendas.push({ n, dp: dia, d: dia, v: c.ven, c: c.cod, op, tele, ...l });
      }
      i += Math.max(1, Math.round(freq * (0.7 + r() * 0.6)));
    }
  }
  for (const c of clientes) {
    if (!c.seqHoje || r() > 0.55 || abertos.some((a) => a.c === c.cod && a.d === hoje)) continue;
    const val = Math.round((300 + c._tam * 4000) * (0.6 + r() * 0.8) * 100) / 100;
    abertos.push({ n: String(num++), d: hoje, s: 'L', v: c.ven, c: c.cod, op: 1, val, des: Math.round(val * 0.05 * 100) / 100 });
  }
  // preço mínimo mais apertado em alguns produtos (para aparecer venda abaixo do mínimo) e conferência com corte
  for (const v of vendas) {
    if (hash('min' + v.p) < 0.22) v.pmin = Math.round(v.pmin / 0.9 * 0.955 * 100) / 100;
    const hc = hash('qc' + v.n + v.p);
    v.qc = hc < 0.035 ? Math.floor(v.q * hash('qq' + v.p + v.n)) : v.q;
  }
  // compras por cliente (primeira, última)
  const compras = new Map();
  for (const v of vendas) {
    const a = compras.get(v.c) || { c: v.c, pri: v.d, ult: v.d, ultAntes: null };
    if (v.d < a.pri) a.pri = v.d; if (v.d > a.ult) a.ult = v.d;
    if (v.d < D.ini && (!a.ultAntes || v.d > a.ultAntes)) a.ultAntes = v.d;
    compras.set(v.c, a);
  }
  for (const c of clientes) {
    const a = compras.get(c.cod);
    if (!a) {   // inativo: última compra entre 1 e 13 meses atrás
      const ult = new Date(hoje + 'T00:00:00'); ult.setDate(ult.getDate() - 31 - Math.floor(Math.pow(r(), 1.6) * 370));
      compras.set(c.cod, { c: c.cod, pri: c.dc < iso(ult) ? c.dc : iso(ult), ult: iso(ult), ultAntes: iso(ult) });
    } else if (c._reativ) {   // voltou depois de mais de 90 dias parado
      const u = new Date(D.ini + 'T00:00:00'); u.setDate(u.getDate() - 95 - Math.floor(r() * 120));
      a.pri = c.dc < iso(u) ? c.dc : iso(u); a.ultAntes = iso(u);
    } else if (!c._novo && a.pri >= D.ini3) a.pri = c.dc < a.pri ? c.dc : a.pri;   // já era cliente antes da janela
  }
  // histórico de 24 meses
  const historico = [];
  const h0 = new Date(D.ini24 + 'T00:00:00');
  const porMesVendas = new Map();
  for (const v of vendas) { const k = v.d.slice(0, 7) + '|' + v.v; porMesVendas.set(k, (porMesVendas.get(k) || 0) + v.val); }
  for (let m = 0; m < 24; m++) {
    const d = new Date(h0.getFullYear(), h0.getMonth() + m, 1);
    const chave = iso(d).slice(0, 7);
    if (chave >= D.ini3.slice(0, 7)) continue;
    for (const [vcod, , forca] of VENDEDORES) {
      const base = 520000 * (0.86 + forca * 0.12) * (1 + m * 0.006) * (0.92 + r() * 0.12) * (m >= 12 ? 1.1 : 1);
      historico.push({ a: d.getFullYear(), m: d.getMonth() + 1, v: vcod, val: Math.round(base) });
    }
  }
  for (const [k, val] of porMesVendas) { const [ym, v] = k.split('|'); historico.push({ a: +ym.slice(0, 4), m: +ym.slice(5, 7), v, val: Math.round(val * 100) / 100 }); }
  // títulos em aberto
  const receber = [];
  for (const c of clientes) {
    if (r() > 0.55) continue;
    const nt = 1 + Math.floor(r() * 3);
    for (let k = 0; k < nt; k++) {
      const atrasado = r() < 0.07;
      const de = new Date(hoje + 'T00:00:00'); de.setDate(de.getDate() - Math.floor(r() * c.prz * 0.95));
      const dv = new Date(de); dv.setDate(dv.getDate() + c.prz);
      if (atrasado) { dv.setTime(new Date(hoje + 'T00:00:00').getTime()); dv.setDate(dv.getDate() - 3 - Math.floor(r() * 70)); de.setTime(dv.getTime()); de.setDate(de.getDate() - c.prz); }
      receber.push({ c: c.cod, v: c.ven, de: iso(de), dv: iso(dv), val: Math.round((300 + c._tam * 5000) * (0.5 + r())), prot: atrasado && r() < 0.1 });
    }
  }
  const devolucoes = [];
  for (let k = 0; k < 40; k++) { const c = clientes[Math.floor(r() * clientes.length)]; devolucoes.push({ v: c.ven, c: c.cod, mot: [1, 1, 1, 2, 2, 3, 4][Math.floor(r() * 7)], val: Math.round(200 + r() * 1800) }); }
  // agenda de visitas: cada cliente ativo uma vez por semana; o dia do pedido conta como visita
  const visitas = [];
  const diasPer = dias.filter((d) => d >= D.ini);
  const vendaDia = new Set(vendas.filter((v) => !v.tele).map((v) => `${v.c}|${v.dp}`));
  const MOTS = ['01', '01', '01', '02', '02', '03', '03', '04', '05', '06'];
  for (const c of clientes) {
    if (!c._ativo && hash('at' + c.cod) > 0.35) continue;
    const off = Math.floor(hash('of' + c.cod) * 6);
    diasPer.forEach((d, i) => {
      const agenda = (i + off) % 6 === 0, comPed = vendaDia.has(`${c.cod}|${d}`);
      if (!agenda && !(comPed && hash('ag' + c.cod + d) < 0.7)) return;   // parte dos pedidos sai fora da agenda (fora da rota)
      const h = hash('vs' + c.cod + d);
      let dv = d, mot = '';
      if (comPed) mot = '';
      else if (d === hoje) dv = null;
      else if (h < 0.16 + (1.1 - c._forca) * 0.4) dv = null;
      else if (h < 0.3) mot = '';
      else mot = MOTS[Math.floor(hash('mt' + c.cod + d) * MOTS.length)];
      visitas.push({ c: c.cod, eq: '1', setor: c.ven, ven: c.ven, da: d, sit: dv ? 1 : 0, mot, dv });
    });
  }
  // mesmo período do ano anterior (aproximado a partir do mês atual)
  const noPer = vendas.filter((v) => v.d >= D.ini && v.d <= hoje);
  const anoAntVend = VENDEDORES.map(([vc]) => { const l = noPer.filter((x) => x.v === vc); const val = l.reduce((a, x) => a + x.val, 0);
    return { v: vc, val: Math.round(val * (0.78 + hash('aa' + vc) * 0.4)), ped: Math.round(new Set(l.map((x) => x.n)).size * (0.85 + hash('ap' + vc) * 0.3)), cli: Math.round(new Set(l.map((x) => x.c)).size * (0.85 + hash('ac' + vc) * 0.3)) }; });
  const porFab = new Map(); for (const x of noPer) { const f = fabDoProd.get(x.p); porFab.set(f, (porFab.get(f) || 0) + x.val); }
  const anoAntFab = [...porFab.entries()].map(([fab, val]) => ({ fab, val: Math.round(val * (0.7 + hash('af' + fab) * 0.55)), cli: 0 }));
  // bonificações (operação 10) e devoluções por pedido, só no período
  const bonificacoes = [];
  const pedPer = [...new Set(noPer.map((x) => x.n))];
  for (const n of pedPer) {
    if (hash('bn' + n) > 0.06) continue;
    const l = noPer.filter((x) => x.n === n); const x = l[Math.floor(hash('bi' + n) * l.length)];
    const q = 6 + Math.floor(hash('bq' + n) * 18);
    bonificacoes.push({ n: 'B' + n, d: x.d, v: x.v, c: x.c, op: 10, p: x.p, q, val: Math.round(x.vi * q * 100) / 100, custo: Math.round(x.custo / x.q * q * 100) / 100 });
  }
  const devolucoesPed = devolucoes.map((x, i) => ({ n: String(5900000 + i), d: diasPer[Math.floor(hash('dd' + i) * diasPer.length)] || hoje, itens: 1 + (i % 3), ...x }));
  // GPS: ponto cadastrado do cliente, ponto do pedido no celular e da não compra
  const CENTRO = { lat: -3.07, lon: -60.02 };
  const bairroPt = (bai) => { const i = BAIRROS.indexOf(bai); return { lat: CENTRO.lat + (i % 4) * 0.012, lon: CENTRO.lon + Math.floor(i / 4) * 0.015 }; };
  const desloca = (pt, metros, chave) => { const ang = hash('ang' + chave) * 2 * Math.PI; return { lat: pt.lat + Math.sin(ang) * metros / 111000, lon: pt.lon + Math.cos(ang) * metros / 111000 }; };
  const geoClientes = [], ptCli = new Map();
  for (const c of clientes) {
    const INT = [['ITACOATIARA', -3.143, -58.444], ['MANACAPURU', -3.299, -60.621], ['IRANDUBA', -3.284, -60.186], ['PRESIDENTE FIGUEIREDO', -2.017, -60.025], ['PARINTINS', -2.628, -56.736]];
    const hi = hash('int' + c.cod); const ci = hi < 0.12 ? INT[Math.floor(hi / 0.12 * INT.length)] : null;   // parte da carteira no interior
    if (ci) { c.cid = ci[0]; c.bai = 'CENTRO'; }
    const pt = ci ? desloca({ lat: ci[1], lon: ci[2] }, hash('jit' + c.cod) * 1800, c.cod) : desloca(bairroPt(c.bai), hash('jit' + c.cod) * 1500, c.cod);
    ptCli.set(c.cod, pt);
    if (hash('geo' + c.cod) > 0.06) geoClientes.push({ c: c.cod, lat: Math.round(pt.lat * 1e6) / 1e6, lon: Math.round(pt.lon * 1e6) / 1e6 });
    const dr = Math.floor(hash('rot' + c.cod) * 6) + 2; c.rotDias = '0000000'.split('').map((_, i) => (i + 1 === dr ? '1' : '0')).join('');
  }
  const forca = Object.fromEntries(VENDEDORES.map(([vc, , f]) => [vc, f]));
  const pontoEvento = (c, v, chave) => {
    const h = hash('gp' + chave);
    if (h < 0.04) return { lat: 0, lon: 0 };
    const longe = h < 0.04 + (1.2 - forca[v]) * 0.35;
    return desloca(ptCli.get(c), longe ? 700 + hash('lg' + chave) * 3500 : hash('pe' + chave) * 90, chave);
  };
  const hora = (chave, c) => { const cc = clientes.find((x) => x.cod === c); const bi = cc ? BAIRROS.indexOf(cc.bai) : 0; const m = 8 * 60 + bi * 45 + Math.floor(hash('hr' + chave) * 40); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const prevendas = [];
  for (const n of pedPer) {
    const x = noPer.find((y) => y.n === n); if (x.tele) continue;
    const pt = pontoEvento(x.c, x.v, n);
    prevendas.push({ c: x.c, v: x.v, setor: x.v, eq: '1', d: x.d, dv: x.d, hora: hora(n, x.c), lat: pt.lat, lon: pt.lon, ped: n, pv: '2026-' + n.slice(-6) });
  }
  for (const vi of visitas) {
    if (!vi.mot) continue;
    const pt = pontoEvento(vi.c, vi.ven, vi.c + vi.da); vi.lat = pt.lat; vi.lon = pt.lon; vi.dvh = `${vi.da} ${hora(vi.c + vi.da, vi.c)}:00`;
  }
  // unidades: caixa (CX/fator, embalagem do fornecedor igual) ou unidade (UN, fornecedor manda caixa de 12/15)
  for (const pr of prods) {
    const h = hash('un' + pr.cod);
    if (h < 0.7) { pr.un = 'CX'; pr.fat = [6, 12, 20, 24][Math.floor(hash('ft' + pr.cod) * 4)]; pr.packFor = pr.fat; pr.unFor = 'CX'; }
    else { pr.un = 'UN'; pr.fat = 1; pr.packFor = hash('pf' + pr.cod) < 0.5 ? 12 : 15; pr.unFor = 'CX'; }
    pr.fhl = pr.un === 'CX' ? 1 : 1 / pr.packFor;
    pr.dispUnid = pr.disp * pr.fat;
  }
  const prodPor = new Map(prods.map((x) => [x.cod, x]));
  for (const v of vendas) {
    const pr = prodPor.get(v.p); v.fp = pr.fat;
    if (pr.un === 'UN') { const k = 3 + Math.floor(hash('uq' + v.n + v.p) * 8); v.q *= k; v.qc = (v.qc ?? 0) * k; v.qu = 0; }
    else v.qu = hash('qu' + v.n + v.p) < 0.1 ? 1 + Math.floor(hash('qv' + v.p + v.n) * (pr.fat - 1)) : 0;
  }
  // ruptura: pré-venda lançada × pedido
  const ruptPv = [], ruptPed = [];
  for (const pv of prevendas) {
    const l = noPer.filter((x) => x.n === pv.ped);
    for (const x of l) {
      const h = hash('rp' + x.n + x.p);
      const extra = h < 0.06 ? 1 + Math.floor(hash('rq' + x.n + x.p) * 4) : 0;
      ruptPv.push({ pv: pv.pv, n: pv.ped, d: pv.d, v: pv.v, setor: pv.v, eq: '1', c: pv.c, p: x.p, q: x.q + extra, qu: x.qu || 0, preco: x.vi });
      ruptPed.push({ n: x.n, p: x.p, q: x.q, qu: x.qu || 0, qc: x.qc ?? x.q });
    }
    if (hash('rx' + pv.ped) < 0.04) { const pr = prods[Math.floor(hash('rz' + pv.ped) * prods.length)];
      ruptPv.push({ pv: pv.pv, n: pv.ped, d: pv.d, v: pv.v, setor: pv.v, eq: '1', c: pv.c, p: pr.cod, q: 2, qu: 0, preco: pr.preco }); }
  }
  // situação dos pedidos: nota emitida e carga acertada
  const statusPed = [...new Set(vendas.map((x) => x.n))].map((n) => { const d = vendas.find((x) => x.n === n).d; const h = hash('st' + n);
    const nf = h < 0.9 ? String(100000 + Math.floor(hash('nf' + n) * 899999)) : '';
    return { n, nf, carga: nf ? String(500 + Math.floor(hash('cg' + n) * 90)) : '', sitCarga: null, ent: nf && d < hoje && hash('en' + n) < (d < iso(new Date(new Date(hoje).getTime() - 3 * 864e5)) ? 0.92 : 0.4) ? 1 : 0 }; });
  const out = {
    devItens: devolucoesPed.map((x, i) => ({ d: x.d, v: x.v, c: x.c, p: prods[(i * 7) % prods.length].cod, val: x.val })),
    demo: true, codigos: CODIGOS_DEMO, visitas, bonificacoes, devolucoesPed, prevendas, geoClientes, temGps: true, ruptPv, ruptPed, temRuptura: true, statusPed, anoAntVend, anoAntFab, temVisitas: true, temAnoAnterior: true,
    vendas, clientesCompras: [...compras.values()], historico, abertos, abertosItens: [...abertosItensMap.values()],
    clientes: clientes.map(({ _tam, _forca, _ativo, _queda, _sorteio, _novo, _reativ, ...c }) => c),
    vendedores: VENDEDORES.map(([cod, nome]) => ({ cod, nome, guerra: nome.split(' ')[0], sit: 'A', cargo: 'V', cpf: '000000' + String(cod).padStart(5, '0') })),
    produtos: prods.map(({ preco, custo, ...p }) => p),
    receber, devolucoes,
    operacoes: OPERACOES.map((o) => ({ cod: o.cod, nome: o.nome, tipo: o.tipo, dmax: o.dmax, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i + 1}`, o.prazos[i] || 0])) })),
  };
  cache.set(hoje, out);
  return out;
}

/** Detalhe de um cliente da demonstração, no mesmo formato de consultas.carregarCliente. */
function cliente(hoje, cod) {
  const b = base(hoje);
  const D = datas(hoje);
  const cad = b.clientes.find((c) => c.cod === cod);
  if (!cad) return { historico: [], itens: [], receber: [], cadastro: [] };
  const itens = b.vendas.filter((v) => v.c === cod).map((v) => ({ n: v.n, d: v.d, v: v.v, p: v.p, q: v.q, val: v.val, des: v.des, op: v.op }));
  const porMes = new Map();
  for (const i of itens) { const k = i.d.slice(0, 7); porMes.set(k, (porMes.get(k) || 0) + i.val); }
  const r = rng(Number(cod) || 7);
  const media = itens.length ? itens.reduce((a, i) => a + i.val, 0) / 4 : 3000 * r();
  const historico = [];
  const h0 = new Date(D.ini12 + 'T00:00:00');
  for (let m = 0; m < 12; m++) {
    const d = new Date(h0.getFullYear(), h0.getMonth() + m, 1); const k = iso(d).slice(0, 7);
    const val = porMes.has(k) ? porMes.get(k) : (k < D.ini3.slice(0, 7) ? Math.round(media * (0.8 + r() * 0.4)) : 0);
    if (val) historico.push({ a: d.getFullYear(), m: d.getMonth() + 1, val });
  }
  const receber = b.receber.filter((t) => t.c === cod).map((t, i) => ({ doc: `${cod}-${i + 1}`, de: t.de, dv: t.dv, val: t.val, nf: String(100000 + i), prot: t.prot }));
  return { historico, itens, receber, cadastro: [{ ...cad, tel: '(92) 0000-0000', email: '', v1: cad.ven }] };
}

/** Metas da demonstração: média dos 3 meses anteriores de cada vendedor, arredondada. */
function metas(hoje) {
  const b = base(hoje); const D = datas(hoje);
  const vendedores = {};
  for (const v of b.vendedores) {
    const m3 = b.vendas.filter((x) => x.v === v.cod && x.d >= D.ini3 && x.d < D.ini).reduce((a, x) => a + x.val, 0) / 3;
    vendedores[v.cod] = { fat: Math.round(m3 * 1.05 / 10000) * 10000, posit: 75, mix: 9, novos: 4, margem: 27 };
  }
  const categorias = {};
  const tot = Object.values(vendedores).reduce((a, m) => a + m.fat, 0);
  for (const [cat, , peso] of CATS) categorias[cat] = Math.round(tot * peso / 1000) * 1000;
  // metas por vendedor: por fabricante (R$) e por produto (quantidade e valor), a partir da média dos 3 meses
  const fabDe = new Map(b.produtos.map((p) => [p.cod, p.fab]));
  const tres = b.vendas.filter((x) => x.d >= D.ini3 && x.d < D.ini);
  const fabricantes = {}, produtos = {};
  for (const x of tres) {
    const f = fabDe.get(x.p); const o = (fabricantes[f] = fabricantes[f] || { vendedores: {} });
    o.vendedores[x.v] = (o.vendedores[x.v] || 0) + x.val / 3 * 1.08;
  }
  for (const o of Object.values(fabricantes)) for (const v of Object.keys(o.vendedores)) o.vendedores[v] = Math.round(o.vendedores[v] / 500) * 500;
  const porProd = new Map(); for (const x of tres) porProd.set(x.p, (porProd.get(x.p) || 0) + x.val);
  const top = [...porProd.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 5).map(([p]) => p);
  for (const x of tres) {
    if (!top.includes(x.p)) continue;
    const o = ((produtos[x.p] = produtos[x.p] || { vendedores: {} }).vendedores[x.v] = produtos[x.p].vendedores[x.v] || { qtd: 0, val: 0 });
    o.qtd += x.q / 3 * 0.85; o.val += x.val / 3 * 0.85;
  }
  for (const m of Object.values(produtos)) for (const o of Object.values(m.vendedores)) { o.qtd = Math.round(o.qtd / 5) * 5; o.val = Math.round(o.val / 100) * 100; }
  return { vendedores, categorias, fabricantes, produtos };
}

module.exports = { base, cliente, metas, CODIGOS_DEMO };
