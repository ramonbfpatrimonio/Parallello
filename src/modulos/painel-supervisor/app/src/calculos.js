// ============================================================
// CÁLCULOS DO PAINEL
// Recebe as linhas do ERP (ou da demonstração) e devolve tudo que as telas
// mostram. Não acessa banco: é só conta, por isso é o que os testes cobrem.
// ============================================================
'use strict';
const { coordCidade } = require('./municipios');
const { datas } = require('./consultas');

const soma = (l, f) => l.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const div = (a, b) => (b ? a / b : null);
const agrupar = (l, k) => { const m = new Map(); for (const x of l) { const c = k(x); if (!m.has(c)) m.set(c, []); m.get(c).push(x); } return m; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diasEntre = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

/** Dias úteis entre duas datas (inclusive): segunda a sábado (ou sexta), menos feriados. */
function diasUteis(ini, fim, cod) {
  const fer = new Set(cod.feriados || []), out = [];
  for (let d = new Date(ini + 'T00:00:00'); iso(d) <= fim; d.setDate(d.getDate() + 1)) {
    const w = d.getDay();
    if (w === 0 || (w === 6 && !cod.sabadoUtil) || fer.has(iso(d))) continue;
    out.push(iso(d));
  }
  return out;
}

/** Período analisado.
 *  - Mês em andamento (De = dia 1º do mês de Até): ritmo e projeção até o fim do mês, como sempre.
 *  - Período escolhido (qualquer outro De): o período está "fechado" → projeção = realizado,
 *    meta proporcional aos dias úteis do período e médias de 3 meses ajustadas ao tamanho do período (fatorMes). */
function periodo(hoje, cod, iniP) {
  const D = datas(hoje, iniP);
  const h = new Date(hoje + 'T00:00:00');
  const fimMes = iso(new Date(h.getFullYear(), h.getMonth() + 1, 0));
  const iniMes = iso(new Date(h.getFullYear(), h.getMonth(), 1));
  const personalizado = D.ini !== iniMes;
  const diasRefMes = diasUteis(iniMes, fimMes, cod);
  if (!personalizado) {
    const dm = diasRefMes, dp = dm.filter((d) => d <= hoje);
    // mesmo período do mês anterior: os primeiros N dias úteis
    const ant = new Date(h.getFullYear(), h.getMonth() - 1, 1);
    const dAnt = diasUteis(iso(ant), iso(new Date(h.getFullYear(), h.getMonth(), 0)), cod);
    return { ...D, fim: fimMes, personalizado, fatorMes: 1, diasMes: dm, diasPassados: dp, nMes: dm.length, nPassados: dp.length, pct: div(dp.length, dm.length) || 0,
      pctCiclo: div(dp.length, dm.length) || 0, nMesCiclo: dm.length, nPassCiclo: dp.length,
      antIni: iso(ant), antAte: dAnt[Math.min(dp.length, dAnt.length) - 1] || iso(ant) };
  }
  const dp = diasUteis(D.ini, hoje, cod);
  // a META é a do ciclo (mês do "Até"): o ritmo compara com quanto do ciclo já passou, qualquer que seja o "De"
  const dpCiclo = diasRefMes.filter((d) => d <= hoje);
  const antAte = iso(new Date(new Date(D.ini + 'T00:00:00').getTime() - 86400000));
  return { ...D, fim: hoje, personalizado, fatorMes: div(dp.length, diasRefMes.length) || 1, diasMes: dp, diasPassados: dp,
    nMes: dp.length, nPassados: dp.length, pct: 1, antIni: D.antIni, antAte,
    pctCiclo: div(dpCiclo.length, diasRefMes.length) || 0, nMesCiclo: diasRefMes.length, nPassCiclo: dpCiclo.length };
}

/** (não usada pelo painel desde a v2.7.1: a meta é sempre a do ciclo) Meta de um período escolhido: soma das metas de cada mês, proporcional aos dias úteis do período em cada mês.
 *  Metas em % (positivação, margem) e mix ficam as do mês de "Até". */
function metasDoPeriodo(P, opcoes) {
  const todas = opcoes.metasTodas || {}, cod = opcoes.codigos;
  const out = { vendedores: {}, categorias: {}, fabricantes: {}, produtos: {} };
  const base = opcoes.metas || { vendedores: {}, categorias: {} };
  for (const [v, m] of Object.entries(base.vendedores || {})) out.vendedores[v] = { ...m, fat: 0, novos: 0 };
  const d0 = new Date(P.ini + 'T00:00:00'), d1 = new Date(P.hoje + 'T00:00:00');
  let algum = false;
  for (let d = new Date(d0.getFullYear(), d0.getMonth(), 1); d <= d1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const k = iso(d).slice(0, 7), m = todas[k]; if (!m) continue;
    const ini = iso(d), fim = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    const tot = diasUteis(ini, fim, cod).length || 1;
    const dentro = diasUteis(ini < P.ini ? P.ini : ini, fim > P.hoje ? P.hoje : fim, cod).length;
    const fr = dentro / tot;
    for (const [v, mv] of Object.entries(m.vendedores || {})) {
      const o = (out.vendedores[v] = out.vendedores[v] || { ...mv, fat: 0, novos: 0 });
      if (mv.fat) { o.fat += mv.fat * fr; algum = true; }
      if (mv.novos) o.novos += mv.novos * fr;
    }
    for (const [c, val] of Object.entries(m.categorias || {})) out.categorias[c] = (out.categorias[c] || 0) + val * fr;
    for (const [f, mf] of Object.entries(m.fabricantes || {})) {
      const o = (out.fabricantes[f] = out.fabricantes[f] || { vendedores: {} });
      if (mf.total) o.total = (o.total || 0) + mf.total * fr;
      for (const [v, val] of Object.entries(mf.vendedores || {})) o.vendedores[v] = (o.vendedores[v] || 0) + val * fr;
    }
    for (const [pr, mp] of Object.entries(m.produtos || {})) {
      const o = (out.produtos[pr] = out.produtos[pr] || {});
      for (const c of ['qtd', 'val', 'clientes']) if (mp[c]) o[c] = (o[c] || 0) + mp[c] * fr;
      for (const [v, x] of Object.entries(mp.vendedores || {})) {
        const ov = ((o.vendedores = o.vendedores || {})[v] = o.vendedores[v] || {});
        for (const c of ['qtd', 'val']) if (x[c]) ov[c] = (ov[c] || 0) + x[c] * fr;
      }
    }
  }
  for (const o of Object.values(out.vendedores)) { if (!o.fat) delete o.fat; if (!o.novos) delete o.novos; else o.novos = Math.round(o.novos); }
  for (const o of Object.values(out.produtos)) if (o.clientes) o.clientes = Math.round(o.clientes);
  return algum || Object.keys(out.categorias).length || Object.keys(out.fabricantes).length || Object.keys(out.produtos).length ? out : { vendedores: {}, categorias: {}, fabricantes: {}, produtos: {} };
}

function operacoesInfo(ops) {
  const m = new Map();
  for (const o of ops) {
    const pz = Array.from({ length: 12 }, (_, i) => Number(o[`p${i + 1}`]) || 0).filter((x) => x > 0);
    m.set(Number(o.cod), { nome: o.nome || `Operação ${o.cod}`, tipo: o.tipo, dmax: Number(o.dmax) || 0, prazo: pz.length ? soma(pz, (x) => x) / pz.length : 0 });
  }
  return m;
}

/** meta do fabricante: a da equipe, ou a soma das metas dos vendedores */
const metaFab = (mf) => (!mf ? null : mf.total || Object.values(mf.vendedores || {}).reduce((a, x) => a + (Number(x) || 0), 0) || null);
/** Vendedores da equipe: quem tem carteira ou venda. O filtro de situação (vendedorAtivo) só vale se
 *  bater com o cadastro; se nenhum vendedor tiver aquela situação, é ignorado (evita lista vazia). */
/** Quem aparece como vendedor no painel: cargo V, situação A (admitido) e CPF gravado no cadastro de pessoal.
 *  Com as bases juntas: o mesmo CPF tem que estar em todas as bases, e A em todas (um D em qualquer uma já tira).
 *  Também saem os que o gerente tirou da lista (Configurações → Vendedores na lista). */
function vendedoresDaEquipe(base, cod, extras = []) {
  const uso = new Set([...base.clientes.map((c) => c.ven), ...base.vendas.map((v) => v.v), ...extras].filter(Boolean));
  const fora = new Set(cod.vendedoresOcultos || []);
  const up = (x) => String(x || '').trim().toUpperCase();
  const nasBases = (v) => new Set(((base.mapas && base.mapas.vendedores[v.cod]) || []).map((x) => x.base)).size;
  const vale = (v) => up(v.cargo) === 'V' && up(v.sit) === 'A' && String(v.cpf || '').replace(/\D/g, '').length >= 11
    && (!base.unificada || nasBases(v) >= base.bases.length);
  const so = cod.soVendedores ? new Set(cod.soVendedores) : null;   // região escolhida nas metas
  return base.vendedores.filter((v) => uso.has(v.cod) && !fora.has(v.cod) && vale(v) && (!so || so.has(v.cod)));
}

const nomeFab = (cod, f) => (f && (cod.fabricantes || {})[f]) || f || 'Sem fabricante';

/** Curva ABC: A até 80% do valor acumulado, B até 95%, C o resto. */
function curvaABC(mapaValores) {
  const l = [...mapaValores.entries()].sort((a, b) => b[1] - a[1]);
  const total = soma(l, (x) => x[1]) || 1;
  let antes = 0; const out = new Map();
  // classifica pelo acumulado ANTES do item: o item que cruza os 80% ainda é A
  for (const [k, v] of l) { out.set(k, antes / total < 0.8 ? 'A' : antes / total < 0.95 ? 'B' : 'C'); antes += v; }
  return out;
}

/** realizado × meta no período: % atingido, ritmo (contra o esperado até hoje) e projeção */
function contraMeta(real, meta, P) {
  if (!meta) return { meta: null, pctMeta: null, ritmoMeta: null, statusMeta: 'sem meta' };
  const pctMeta = real / meta; const pc = P.pctCiclo ?? P.pct; const ritmoMeta = pc ? pctMeta / pc : null;
  return { meta, pctMeta, ritmoMeta, statusMeta: status(ritmoMeta), projecaoMeta: P.nPassados ? real / P.nPassados * P.nMes : 0 };
}
function status(ritmo) { return ritmo === null ? 'sem meta' : ritmo >= 1 ? 'No ritmo' : ritmo >= 0.9 ? 'Atenção' : 'Crítico'; }

/** Monta a base comum: índices e métricas por vendedor. Reaproveitado pelo painel e pelos detalhes. */
function preparar(base, opcoes) {
  const { hoje, codigos: cod } = opcoes;
  const P = periodo(hoje, cod, opcoes.ini);
  // ciclo da meta escolhido no cabeçalho diferente do mês do "Até": o ritmo mede quanto DESSE ciclo já passou
  if (opcoes.ciclo && opcoes.ciclo !== hoje.slice(0, 7)) {
    const [a, m] = opcoes.ciclo.split('-').map(Number);
    const ci = iso(new Date(a, m - 1, 1)), cf = iso(new Date(a, m, 0));
    const dc = diasUteis(ci, cf, cod), dpc = dc.filter((d) => d <= hoje);
    Object.assign(P, { cicloDiferente: true, ciclo: opcoes.ciclo, pctCiclo: div(dpc.length, dc.length) || 0, nMesCiclo: dc.length, nPassCiclo: dpc.length });
  } else P.ciclo = hoje.slice(0, 7);
  const metas = opcoes.metas;   // meta é a do ciclo (mês do "Até"); não muda com o "De" do período
  const ops = operacoesInfo(base.operacoes || []);
  const prod = new Map(base.produtos.map((p) => [p.cod, p]));
  const cli = new Map(); for (const c of base.clientes) if (!cli.has(c.cod)) cli.set(c.cod, c);
  const vendasMes = base.vendas.filter((v) => v.d >= P.ini && v.d <= hoje);
  const vendas3 = base.vendas.filter((v) => v.d >= P.ini3 && v.d < P.ini);
  const vendasAnt = P.antIni ? base.vendas.filter((v) => v.d >= P.antIni && v.d <= P.antAte) : [];   // sem antIni: período longo, não compara
  const carteiraPorVend = agrupar(base.clientes, (c) => c.ven);
  const compras = new Map(base.clientesCompras.map((c) => [c.c, c]));
  // vendedores que aparecem na equipe (carteira ou vendas) e estão ativos
  const vends = vendedoresDaEquipe({ ...base, vendas: vendasMes }, cod);
  return { P, ops, prod, cli, vendasMes, vendas3, vendasAnt, carteiraPorVend, compras, vends, metas: metas || { vendedores: {}, categorias: {} } };
}

function metricas(linhas, ctx, carteira) {
  const val = soma(linhas, (x) => x.val);
  const pedidos = agrupar(linhas, (x) => x.n);
  const mixes = [...pedidos.values()].map((l) => new Set(l.map((x) => x.p)).size);
  const cheio = soma(linhas, (x) => x.val + x.des);
  const positivados = new Set(linhas.map((x) => x.c)).size;
  return {
    realizado: val, pedidos: pedidos.size, positivados, carteira,
    positivacao: div(positivados, carteira),
    ticket: div(val, pedidos.size), mix: div(soma(mixes, (x) => x), mixes.length),
    margem: div(val - soma(linhas, (x) => x.custo), val), desconto: div(soma(linhas, (x) => x.des), cheio),
    comissao: soma(linhas, (x) => x.com),
    prazo: div(soma(linhas, (x) => x.val * ((ctx.ops.get(Number(x.op)) || {}).prazo || 0)), val),
  };
}

/** Peso de cada dia da semana na venda (últimos 3 meses): segunda costuma vender mais que sábado, por exemplo. */
function pesosDiaSemana(vendas3, P, cod) {
  if (P.personalizado) return null;
  const dias = diasUteis(P.ini3, iso(new Date(new Date(P.ini + 'T00:00:00').getTime() - 864e5)), cod);
  if (dias.length < 20) return null;
  const porDia = new Map(); for (const x of vendas3) porDia.set(x.d, (porDia.get(x.d) || 0) + x.val);
  const tot = soma(dias, (d) => porDia.get(d) || 0); if (!tot) return null;
  const media = tot / dias.length, peso = {};
  for (let w = 0; w < 7; w++) { const dw = dias.filter((d) => new Date(d + 'T00:00:00').getDay() === w); if (dw.length) peso[w] = (soma(dw, (d) => porDia.get(d) || 0) / dw.length) / media; }
  return peso;
}
const somaPesos = (dias, peso) => soma(dias, (d) => peso[new Date(d + 'T00:00:00').getDay()] ?? 1);

function projetar(m, meta, P) {
  // projeção pelo dia da semana: os dias que faltam pesam o que costumam vender; sem histórico, média simples
  const fator = P.pesos ? div(somaPesos(P.diasMes, P.pesos), somaPesos(P.diasPassados, P.pesos)) : null;
  const projSimples = P.nPassados ? m.realizado / P.nPassados * P.nMes : 0;
  const proj = fator ? m.realizado * fator : projSimples;
  const pctMeta = div(m.realizado, meta);
  return {
    meta: meta || null, pctMeta, projecao: proj, projecaoSimples: projSimples, pctProjecao: div(proj, meta),
    ritmo: pctMeta === null || !P.pct ? null : P.personalizado || P.cicloDiferente ? (P.pctCiclo ? pctMeta / P.pctCiclo : null) : (fator ? div(proj, meta) : pctMeta / P.pct),
    mediaDia: div(m.realizado, P.nPassados),
    necessarioDia: meta ? Math.max(0, meta - m.realizado) / Math.max(1, P.personalizado || P.cicloDiferente ? (P.nMesCiclo || 0) - (P.nPassCiclo || 0) : P.nMes - P.nPassados) : null,
    faltaProjecao: meta ? meta - proj : null, comissaoProjetada: P.nPassados ? m.comissao / P.nPassados * P.nMes : 0,
  };
}

/** Tudo da tela principal. */
function painel(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, ops, prod, cli, vendasMes, vendas3, vendasAnt, carteiraPorVend, compras, vends, metas } = ctx;
  const cod = opcoes.codigos;
  const hoje = opcoes.hoje;
  P.pesos = pesosDiaSemana(vendas3, P, cod);
  const mv = metas.vendedores || {};
  const nome = new Map(base.vendedores.map((v) => [v.cod, v.guerra || v.nome || v.cod]));

  // ---- equipe
  const carteiraTotal = new Set(base.clientes.map((c) => c.cod)).size;
  const mEq = metricas(vendasMes, ctx, carteiraTotal);
  const metaEq = vends.reduce((a, v) => a + ((mv[v.cod] || {}).fat || 0), 0) || null;
  const equipe = { ...mEq, ...projetar(mEq, metaEq, P), anterior: soma(vendasAnt, (x) => x.val),
    ticketAnterior: div(soma(vendasAnt, (x) => x.val), new Set(vendasAnt.map((x) => x.n)).size) };
  equipe.vsAnterior = equipe.anterior ? equipe.realizado / equipe.anterior - 1 : null;
  equipe.vsTicketAnterior = equipe.ticketAnterior ? equipe.ticket / equipe.ticketAnterior - 1 : null;
  const mtPosit = div(soma(vends, (v) => ((mv[v.cod] || {}).posit || 0) * (carteiraPorVend.get(v.cod) || []).length), carteiraTotal);
  equipe.metas = { posit: mtPosit ? mtPosit / 100 : null, mix: div(soma(vends, (v) => (mv[v.cod] || {}).mix || 0), vends.filter((v) => (mv[v.cod] || {}).mix).length),
    margem: div(soma(vends, (v) => (mv[v.cod] || {}).margem || 0), vends.filter((v) => (mv[v.cod] || {}).margem).length), novos: soma(vends, (v) => (mv[v.cod] || {}).novos || 0) || null };
  if (equipe.metas.margem) equipe.metas.margem /= 100;

  // ---- acumulado por dia útil
  const porDia = agrupar(vendasMes, (x) => x.d);
  let acc = 0;
  const acumulado = P.diasPassados.map((d) => { acc += soma(porDia.get(d) || [], (x) => x.val); return { d, v: acc }; });
  const diaMax = P.diasPassados.map((d) => ({ d, v: soma(porDia.get(d) || [], (x) => x.val) })).sort((a, b) => b.v - a.v)[0] || null;

  // ---- vendedores
  const vendMes = agrupar(vendasMes, (x) => x.v);
  const pedHoje = new Set([...vendasMes.filter((x) => x.dp === hoje).map((x) => x.c), ...base.abertos.filter((a) => a.d === hoje).map((a) => a.c)]);
  const novosPorVend = new Map(), reativPorVend = new Map();
  for (const c of new Set(vendasMes.map((x) => x.c))) {
    const k = compras.get(c); if (!k) continue;
    const v = (cli.get(c) || {}).ven || (vendasMes.find((x) => x.c === c) || {}).v;
    if (k.pri >= P.ini) novosPorVend.set(v, (novosPorVend.get(v) || 0) + 1);
    else if (k.ultAntes && diasEntre(k.ultAntes, P.ini) > 90) reativPorVend.set(v, (reativPorVend.get(v) || 0) + 1);
  }
  const vendedores = vends.map((v) => {
    const cart = (carteiraPorVend.get(v.cod) || []);
    const m = metricas(vendMes.get(v.cod) || [], ctx, new Set(cart.map((c) => c.cod)).size);
    const meta = mv[v.cod] || {};
    const pj = projetar(m, meta.fat, P);
    const rotHoje = cart.filter((c) => c.seqHoje);
    const acimaPolitica = [...agrupar((vendMes.get(v.cod) || []), (x) => x.n).values()].filter((l) => {
      const dm = (ops.get(Number(l[0].op)) || {}).dmax; const d = div(soma(l, (x) => x.des), soma(l, (x) => x.val + x.des));
      return dm > 0 && d !== null && d * 100 > dm;
    });
    return {
      cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || `Vendedor ${v.cod}`, guerra: v.guerra || String(v.nome || v.cod).split(' ')[0], ...m, ...pj, status: status(pj.ritmo),
      metas: meta, novos: novosPorVend.get(v.cod) || 0, reativados: reativPorVend.get(v.cod) || 0,
      roteiroHoje: rotHoje.length, roteiroHojeComPedido: rotHoje.filter((c) => pedHoje.has(c.cod)).length,
      pedidosAcimaPolitica: acimaPolitica.length, _acima: acimaPolitica,
      descontoAlemPolitica: soma(acimaPolitica, (l) => { const dm = (ops.get(Number(l[0].op)) || {}).dmax; return soma(l, (x) => x.des) - soma(l, (x) => x.val + x.des) * dm / 100; }),
    };
  }).sort((a, b) => (b.ritmo ?? -1) - (a.ritmo ?? -1) || b.realizado - a.realizado);

  // ---- carteira: dias sem comprar
  const faixas = [['0 a 30', 0, 30], ['31 a 60', 31, 60], ['61 a 90', 61, 90], ['91 a 180', 91, 180], ['mais de 180', 181, 1e9]];
  const semCompra = faixas.map(([rot, a, b]) => ({ faixa: rot, clientes: 0 }));
  let nunca = 0;
  const curvaCli = curvaABC(new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val)])));
  const media3 = new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val) / 3]));
  let abParados = 0, abParadosValor = 0; const abLista = [];
  for (const c of new Set(base.clientes.map((x) => x.cod))) {
    const k = compras.get(c);
    if (!k || !k.ult) { nunca++; continue; }
    const dd = diasEntre(k.ult, hoje);
    const i = faixas.findIndex(([, a, b]) => dd >= a && dd <= b); if (i >= 0) semCompra[i].clientes++;
    if (dd > 30 && ['A', 'B'].includes(curvaCli.get(c))) { abParados++; abParadosValor += media3.get(c) || 0; abLista.push({ c, dd, ult: k.ult, m3: media3.get(c) || 0, curva: curvaCli.get(c) }); }
  }

  // ---- clientes importantes comprando menos
  const mesPorCli = agrupar(vendasMes, (x) => x.c);
  const queda = [...media3.entries()].filter(([c]) => ['A', 'B'].includes(curvaCli.get(c))).map(([c, m3s]) => { const m3 = m3s * P.fatorMes;
    const l = mesPorCli.get(c) || []; const noMes = soma(l, (x) => x.val);
    const proj = P.nPassados ? noMes / P.nPassados * P.nMes : 0;
    const k = compras.get(c) || {}; const cc = cli.get(c) || {};
    return { cod: c, nome: cc.fan || cc.raz || c, bairro: cc.bai, curva: curvaCli.get(c), media3: m3, projecao: proj, variacao: div(proj, m3) - 1,
      ultimo: k.ult, diasUltimo: k.ult ? diasEntre(k.ult, hoje) : null, vendedor: nome.get(cc.ven) || cc.ven };
  }).filter((x) => x.variacao < -0.2).sort((a, b) => (b.media3 - b.projecao) - (a.media3 - a.projecao)).slice(0, 15);

  // ---- categorias
  const catMes = agrupar(vendasMes, (x) => (prod.get(x.p) || {}).cat || '?');
  const metasCat = metas.categorias || {};
  const categorias = [...catMes.entries()].map(([c, l]) => {
    const val = soma(l, (x) => x.val); const meta = metasCat[c] || null;
    return { cod: c, nome: (cod.categorias || {})[c] || c, realizado: val, participacao: div(val, equipe.realizado), meta, pctEsperado: meta ? div(val, meta * P.pct) : null };
  }).sort((a, b) => b.realizado - a.realizado);

  // ---- produtos
  const prMes = agrupar(vendasMes, (x) => x.p), pr3 = agrupar(vendas3, (x) => x.p);
  const curvaProd = curvaABC(new Map([...prMes].map(([p, l]) => [p, soma(l, (x) => x.val)])));
  const linhaProd = (p) => {
    const l = prMes.get(p) || []; const val = soma(l, (x) => x.val); const m3 = soma(pr3.get(p) || [], (x) => x.val) / 3 * P.fatorMes; const pr = prod.get(p) || {};
    const proj = P.nPassados ? val / P.nPassados * P.nMes : 0;
    const cob = pr.dd ? (pr.disp || 0) / pr.dd : null;
    return { cod: p, nome: pr.des || '(sem cadastro)', categoria: (cod.categorias || {})[pr.cat] || pr.cat, fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', curva: curvaProd.get(p) || 'C', vendido: val, variacao: m3 ? proj / m3 - 1 : null,
      clientes: new Set(l.map((x) => x.c)).size, estoque: pr.disp ?? null, unidade: pr.un || "", estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1, cobertura: cob,
      situacao: (pr.disp || 0) <= 0 ? 'Ruptura' : cob !== null && cob < 7 ? 'Repor logo' : 'Ok' };
  };
  const todosProd = [...prMes.keys()].map(linhaProd);
  const produtos = {
    top: todosProd.slice().sort((a, b) => b.vendido - a.vendido).slice(0, 10),
    caindo: todosProd.filter((x) => x.variacao !== null && x.variacao < -0.15 && x.curva !== 'C').sort((a, b) => a.variacao - b.variacao).slice(0, 8),
    ruptura: todosProd.filter((x) => x.curva !== 'C' && x.situacao !== 'Ok').sort((a, b) => b.vendido - a.vendido),
    curvaA: todosProd.filter((x) => x.curva === 'A').length,
    todos: todosProd,
  };

  // ---- fabricantes: equipe e cruzamento vendedor × fabricante
  const fabDe = (x) => (prod.get(x.p) || {}).fab || '?';
  const fabMes = agrupar(vendasMes, fabDe), fab3 = agrupar(vendas3, fabDe);
  const posTotal = new Set(vendasMes.map((x) => x.c)).size;
  const fabricantes = [...new Set([...fabMes.keys(), ...fab3.keys()])].map((f) => {
    const l = fabMes.get(f) || []; const val = soma(l, (x) => x.val); const custo = soma(l, (x) => x.custo);
    const m3 = soma(fab3.get(f) || [], (x) => x.val) / 3 * P.fatorMes; const proj = P.nPassados ? val / P.nPassados * P.nMes : 0;
    const clientes = new Set(l.map((x) => x.c)).size;
    return { cod: f, nome: nomeFab(cod, f), realizado: val, participacao: div(val, equipe.realizado), media3: m3, projecao: proj, variacao: m3 ? proj / m3 - 1 : null,
      clientes, cobertura: div(clientes, posTotal), skus: new Set(l.map((x) => x.p)).size, margem: div(val - custo, val),
      vendedores: new Set(l.map((x) => x.v)).size, ...contraMeta(val, metaFab((metas.fabricantes || {})[f]), P) };
  }).sort((a, b) => b.realizado - a.realizado);
  const fabCols = fabricantes.filter((f) => f.realizado > 0).slice(0, 8).map((f) => f.cod);
  const vendFab = agrupar(vendasMes, (x) => x.v);
  const matrizFab = {
    fabricantes: fabCols.map((f) => ({ cod: f, nome: nomeFab(cod, f), participacao: (fabricantes.find((x) => x.cod === f) || {}).participacao || 0 })),
    linhas: vends.map((v) => {
      const l = vendFab.get(v.cod) || []; const tot = soma(l, (x) => x.val); const porF = agrupar(l, fabDe); const pos = new Set(l.map((x) => x.c)).size;
      const cel = fabCols.map((f) => { const lf = porF.get(f) || []; const val = soma(lf, (x) => x.val); const mt = (((metas.fabricantes || {})[f] || {}).vendedores || {})[v.cod] || null;
        return { valor: val, participacao: div(val, tot), clientes: new Set(lf.map((x) => x.c)).size, cobertura: div(new Set(lf.map((x) => x.c)).size, pos), ...contraMeta(val, mt, P) }; });
      const outros = tot - soma(cel, (c) => c.valor);
      return { cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || `Vendedor ${v.cod}`, guerra: v.guerra || v.nome || v.cod, total: tot, positivados: pos, celulas: cel, outros };
    }).sort((a, b) => b.total - a.total),
  };

  // ---- metas de produto (equipe): quantidade, valor e clientes
  const metasProduto = Object.entries(metas.produtos || {}).map(([pcod, m]) => {
    const l = prMes.get(pcod) || []; const pr = prod.get(pcod) || {};
    const q = soma(l, (x) => x.q), val = soma(l, (x) => x.val), cl = new Set(l.map((x) => x.c)).size;
    const pct = (r, mt) => (mt ? r / mt : null);
    const somaV = (c) => Object.values(m.vendedores || {}).reduce((a, x) => a + (Number(x[c]) || 0), 0) || null;
    const mQtd = m.qtd || somaV('qtd'), mVal = m.val || somaV('val');
    const pq = pct(q, mQtd), pv = pct(val, mVal), pc = pct(cl, m.clientes);
    const base0 = [pq, pv, pc].filter((x) => x !== null);
    const pior = base0.length ? Math.min(...base0) : null;
    return { cod: pcod, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?',
      qtd: q, metaQtd: mQtd || null, pctQtd: pq, valor: val, metaVal: mVal || null, pctVal: pv, clientes: cl, metaClientes: m.clientes || null, pctClientes: pc,
      ritmo: pior === null ? null : (P.pctCiclo ?? P.pct) ? pior / (P.pctCiclo ?? P.pct) : null, status: status(pior === null ? null : (P.pctCiclo ?? P.pct) ? pior / (P.pctCiclo ?? P.pct) : null),
      porVendedor: [...agrupar(l, (x) => x.v).entries()].map(([v, lv]) => ({ cod: v, qtd: soma(lv, (x) => x.q), valor: soma(lv, (x) => x.val), clientes: new Set(lv.map((x) => x.c)).size })) };
  }).sort((a, b) => (a.ritmo ?? 9) - (b.ritmo ?? 9));

  // ---- pedidos em aberto, funil e bloqueios
  const blq = cod.situacoesBloqueio || {};
  const porSit = agrupar(base.abertos, (a) => a.s);
  const situacoes = [...porSit.entries()].map(([s, l]) => ({ cod: s, nome: blq[s] || `Situação ${s}`, pedidos: l.length, valor: soma(l, (x) => x.val), bloqueio: !!blq[s] && !/liberad|aguardando fatur/i.test(blq[s]) }))
    .sort((a, b) => b.valor - a.valor);
  const aFaturar = { pedidos: base.abertos.length, valor: soma(base.abertos, (x) => x.val) };
  const bloqueados = situacoes.filter((s) => s.bloqueio);
  const faltaEstoque = base.abertosItens.filter((a) => (a.q || 0) > ((prod.get(a.p) || {}).disp || 0))
    .map((a) => ({ cod: a.p, nome: (prod.get(a.p) || {}).des || a.p, pedidos: a.n, quant: a.q, disponivel: (prod.get(a.p) || {}).disp || 0, valor: a.val }))
    .sort((a, b) => b.valor - a.valor);

  // ---- preço, margem e prazo
  const minMargem = (cod.margemMinima || 0) / 100;
  const pedidosMes = [...agrupar(vendasMes, (x) => x.n).values()];
  const abaixoMargem = pedidosMes.filter((l) => { const v = soma(l, (x) => x.val); return v > 0 && (v - soma(l, (x) => x.custo)) / v < minMargem; });
  const abaixoMinimo = vendasMes.filter((x) => x.pmin > 0 && x.vi < x.pmin);
  const porCond = agrupar(vendasMes, (x) => Number(x.op));
  const condicoes = [...porCond.entries()].map(([o, l]) => ({ cod: o, nome: (ops.get(o) || {}).nome || `Operação ${o}`, prazo: (ops.get(o) || {}).prazo || 0, valor: soma(l, (x) => x.val), participacao: div(soma(l, (x) => x.val), equipe.realizado) }))
    .sort((a, b) => b.valor - a.valor);
  const prazoCliente = new Map(base.clientes.map((c) => [c.cod, Number(c.prz) || 0]));
  const foraPrazo = pedidosMes.filter((l) => { const pc = prazoCliente.get(l[0].c); const po = (ops.get(Number(l[0].op)) || {}).prazo || 0; return pc > 0 && po > pc; });
  const preco = {
    pedidosAbaixoMargem: abaixoMargem.length, valorAbaixoMargem: soma(abaixoMargem, (l) => soma(l, (x) => x.val)),
    itensAbaixoMinimo: abaixoMinimo.length, pedidosAbaixoMinimo: new Set(abaixoMinimo.map((x) => x.n)).size,
    valorAbaixoMinimo: soma(abaixoMinimo, (x) => (x.pmin - x.vi) * x.q),
    pedidosAcimaPolitica: soma(vendedores, (v) => v.pedidosAcimaPolitica), descontoAlemPolitica: soma(vendedores, (v) => v.descontoAlemPolitica),
    condicoes, pedidosForaPrazo: foraPrazo.length, valorForaPrazo: soma(foraPrazo, (l) => soma(l, (x) => x.val)),
  };

  // ---- financeiro
  const rec = base.receber;
  const emAberto = soma(rec, (x) => x.val), vencido = soma(rec.filter((x) => x.dv < hoje), (x) => x.val);
  const devPorMot = agrupar(base.devolucoes, (x) => x.mot);
  const devolucoes = soma(base.devolucoes, (x) => x.val);
  const financeiro = {
    emAberto, vencido, inadimplencia: div(vencido, emAberto),
    vencido30: soma(rec.filter((x) => diasEntre(x.dv, hoje) > 30), (x) => x.val),
    protestado: soma(rec.filter((x) => x.prot), (x) => x.val),
    devolucoes, pctDevolucao: div(devolucoes, equipe.realizado + devolucoes),
    motivos: [...devPorMot.entries()].map(([m, l]) => ({ cod: m, nome: (cod.motivosDevolucao || {})[m] || `Motivo ${m}`, valor: soma(l, (x) => x.val) })).sort((a, b) => b.valor - a.valor),
    comissaoProjetada: soma(vendedores, (v) => v.comissaoProjetada),
  };

  // ---- histórico de 24 meses (equipe)
  const hist = new Map();
  for (const h of base.historico) { const k = `${h.a}-${String(h.m).padStart(2, '0')}`; hist.set(k, (hist.get(k) || 0) + Number(h.val)); }
  const historico = [];
  const h0 = new Date(hoje + 'T00:00:00');
  for (let i = 11; i >= 0; i--) {
    const d = new Date(h0.getFullYear(), h0.getMonth() - i, 1);
    const k = iso(d).slice(0, 7), ka = `${d.getFullYear() - 1}-${k.slice(5)}`;
    const proj0 = i === 0 && !P.personalizado;   // período escolhido: o mês de Até aparece com o valor real do histórico
    const atual = proj0 ? equipe.projecao : hist.get(k) || 0;
    historico.push({ mes: k, valor: atual, anterior: hist.get(ka) || 0, projetado: proj0, meta: opcoes.metasTodas && opcoes.metasTodas[k] ? soma(Object.values(opcoes.metasTodas[k].vendedores || {}), (m) => m.fat || 0) || null : null });
  }
  const anoAtual = historico.filter((h) => h.mes.startsWith(String(h0.getFullYear())));
  const resumoAno = { acumulado: soma(anoAtual, (h) => h.valor), anterior: soma(anoAtual, (h) => h.anterior),
    meta: anoAtual.every((h) => h.meta) ? soma(anoAtual, (h) => h.meta) : null, mesesBatidos: historico.filter((h) => !h.projetado && h.meta && h.valor >= h.meta).length,
    mesesComMeta: historico.filter((h) => !h.projetado && h.meta).length };
  resumoAno.crescimento = resumoAno.anterior ? resumoAno.acumulado / resumoAno.anterior - 1 : null;

  // ---- o que precisa de você hoje
  // ---- listas por trás de cada alerta (o supervisor clica e vê quem é)
  const R$ = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const N = (v, d = 0) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const brD = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '—');
  const nomeVend = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const cliNome = (c) => { const x = cli.get(c) || {}; return x.fan || x.raz || c; };
  const linkCli = (c) => ({ t: cliNome(c), h: `#cliente-${encodeURIComponent(c)}` });
  const linkVend = (v) => ({ t: nomeVend.get(v) || v || '—', h: v ? `#vendedor-${encodeURIComponent(v)}` : null });
  const num = (t) => ({ t, n: true });
  const listaPedidos = (peds) => ({
    colunas: ['Pedido', 'Data', 'Cliente', 'Vendedor', { t: 'Valor', n: true }],
    linhas: peds.sort((a, b) => b.val - a.val).map((a) => [a.n, brD(a.d), linkCli(a.c), linkVend(a.v), num(R$(a.val))]),
  });
  const vencidosPorCli = [...agrupar(base.receber.filter((x) => diasEntre(x.dv, hoje) > 30), (x) => x.c).entries()].map(([c, l]) => ({
    c, v: l[0].v || (cli.get(c) || {}).ven, n: l.length, val: soma(l, (x) => x.val), maior: Math.max(...l.map((x) => diasEntre(x.dv, hoje))) }))
    .sort((a, b) => b.val - a.val);

  const alertas = [];
  for (const s of bloqueados) alertas.push({ nivel: 'urgente', titulo: `${s.pedidos} pedido${s.pedidos > 1 ? 's' : ''} parado${s.pedidos > 1 ? 's' : ''}: ${s.nome.toLowerCase()}`, detalhe: `R$ ${fmtMil(s.valor)} esperando`, valor: s.valor,
    lista: listaPedidos(base.abertos.filter((a) => a.s === s.cod)) });
  const criticos = vendedores.filter((v) => v.ritmo !== null && v.ritmo < 0.85);
  if (criticos.length) alertas.push({ nivel: 'atencao', titulo: `${criticos.map((v) => v.guerra).join(', ')} abaixo de 85% do ritmo`, detalhe: `na projeção ficam R$ ${fmtMil(soma(criticos, (v) => Math.max(0, v.faltaProjecao || 0)))} abaixo da meta`, valor: 0,
    lista: { colunas: ['Vendedor', { t: 'Meta', n: true }, { t: 'Realizado', n: true }, { t: '% da meta', n: true }, { t: 'Ritmo', n: true }, { t: 'Projeção', n: true }, { t: 'Falta na projeção', n: true }],
      linhas: criticos.sort((a, b) => a.ritmo - b.ritmo).map((v) => [linkVend(v.cod), num(R$(v.meta)), num(R$(v.realizado)), num(N((v.pctMeta || 0) * 100, 1) + '%'), num(N(v.ritmo * 100, 1) + '%'), num(R$(v.projecao)), num(R$(Math.max(0, v.faltaProjecao || 0)))]) } });
  if (abParados) alertas.push({ nivel: 'atencao', titulo: `${abParados} clientes curva A e B sem comprar há mais de 30 dias`, detalhe: `compravam R$ ${fmtMil(abParadosValor)} por mês juntos`, valor: abParadosValor,
    lista: { colunas: ['Cliente', 'Bairro', 'Curva', 'Vendedor', 'Última compra', { t: 'Dias sem comprar', n: true }, { t: 'Comprava por mês', n: true }],
      linhas: abLista.sort((a, b) => b.m3 - a.m3).map((x) => [linkCli(x.c), (cli.get(x.c) || {}).bai || '', x.curva, linkVend((cli.get(x.c) || {}).ven), brD(x.ult), num(N(x.dd)), num(R$(x.m3))]) } });
  if (produtos.ruptura.length) alertas.push({ nivel: 'estoque', titulo: `${produtos.ruptura.length} produto${produtos.ruptura.length > 1 ? 's' : ''} curva A/B em ruptura ou quase`, detalhe: produtos.ruptura.slice(0, 3).map((p) => p.nome).join(', '), valor: 0,
    lista: { colunas: ['Código', 'Descrição', 'Fabricante', 'Curva', { t: 'Vendido', n: true }, { t: 'Estoque', n: true }, { t: 'Dias de estoque', n: true }, 'Situação'],
      linhas: produtos.ruptura.map((x) => [x.cod, x.nome, { t: x.fabricante, h: `#fabricante-${encodeURIComponent(x.fabCod)}` }, x.curva, num(R$(x.vendido)), num(N(x.estoque)), num(x.cobertura === null ? '—' : N(x.cobertura)), x.situacao]) } });
  if (preco.pedidosAcimaPolitica) alertas.push({ nivel: 'atencao', titulo: `${preco.pedidosAcimaPolitica} pedidos com desconto acima da política`, detalhe: `R$ ${fmtMil(preco.descontoAlemPolitica)} além do permitido`, valor: preco.descontoAlemPolitica,
    lista: { colunas: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Condição', { t: 'Valor', n: true }, { t: 'Desconto dado', n: true }, { t: 'Máximo da operação', n: true }, { t: 'A mais', n: true }],
      linhas: vendedores.flatMap((v) => v._acima || []).map((l) => {
        const o = ops.get(Number(l[0].op)) || {}; const bruto = soma(l, (x) => x.val + x.des), des = soma(l, (x) => x.des);
        return { l, o, bruto, des, amais: des - bruto * (o.dmax || 0) / 100 };
      }).sort((a, b) => b.amais - a.amais).map(({ l, o, bruto, des, amais }) => [l[0].n, brD(l[0].d), linkCli(l[0].c), linkVend(l[0].v), o.nome || '', num(R$(soma(l, (x) => x.val))), num(N(des / (bruto || 1) * 100, 1) + '%'), num(N(o.dmax || 0, 1) + '%'), num(R$(amais))]) } });
  if (financeiro.vencido30) alertas.push({ nivel: 'financeiro', titulo: `R$ ${fmtMil(financeiro.vencido30)} vencidos há mais de 30 dias`, detalhe: `inadimplência de ${pctTxt(financeiro.inadimplencia)} da carteira em aberto`, valor: financeiro.vencido30,
    lista: { colunas: ['Cliente', 'Vendedor', { t: 'Títulos', n: true }, { t: 'Valor vencido', n: true }, { t: 'Maior atraso (dias)', n: true }],
      linhas: vencidosPorCli.map((x) => [linkCli(x.c), linkVend(x.v), num(N(x.n)), num(R$(x.val)), num(N(x.maior))]) } });
  const rotTot = soma(vendedores, (v) => v.roteiroHoje), rotPed = soma(vendedores, (v) => v.roteiroHojeComPedido);
  if (rotTot) {
    const rot = [];
    for (const v of vends) for (const c of (carteiraPorVend.get(v.cod) || []).filter((x) => x.seqHoje)) rot.push({ c: c.cod, v: v.cod, seq: Number(c.seqHoje) || 0, ped: pedHoje.has(c.cod) });
    alertas.push({ nivel: 'campo', titulo: `Roteiro de hoje: ${rotPed} de ${rotTot} clientes já com pedido`, detalhe: vendedores.filter((v) => v.roteiroHoje).map((v) => `${v.guerra} ${v.roteiroHojeComPedido}/${v.roteiroHoje}`).join(' · '), valor: 0,
      lista: { colunas: ['Vendedor', { t: 'Ordem', n: true }, 'Cliente', 'Bairro', 'Pedido hoje'],
        linhas: rot.sort((a, b) => (a.ped - b.ped) || String(a.v).localeCompare(String(b.v)) || a.seq - b.seq).map((x) => [linkVend(x.v), num(N(x.seq)), linkCli(x.c), (cli.get(x.c) || {}).bai || '', x.ped ? 'sim' : 'ainda não']) } });
  }

  for (const v of vendedores) delete v._acima;
  const extras = analisesPainel(base, opcoes, ctx, equipe, vendedores);
  return { ...extras,
    hoje, periodo: { ini: P.ini, fim: P.fim, ate: hoje, personalizado: P.personalizado, fatorMes: P.fatorMes, nMes: P.nMes, nPassados: P.nPassados, pct: P.pct, pctCiclo: P.pctCiclo ?? P.pct, ciclo: P.ciclo, cicloDiferente: !!P.cicloDiferente, pesos: P.pesos },
    fabricantes, matrizFab, metasProduto, equipe, acumulado, melhorDia: diaMax, vendedores, alertas,
    carteira: { total: carteiraTotal, positivados: equipe.positivados, semCompra, nunca, abParados, abParadosValor,
      novos: soma([...novosPorVend.values()], (x) => x), reativados: soma([...reativPorVend.values()], (x) => x) },
    clientesQueda: queda, categorias, produtos, situacoes, aFaturar, bloqueados, faltaEstoque, preco, financeiro, historico, resumoAno,
    canais: { tele: soma(vendasMes.filter((x) => x.tele), (x) => x.val), campo: soma(vendasMes.filter((x) => !x.tele), (x) => x.val) },
  };
}

/** Detalhe de um vendedor. */
function vendedor(base, opcoes, codVend) {
  const ctx = preparar(base, opcoes);
  const { P, prod, vendasMes, vendas3, carteiraPorVend, compras, metas } = ctx;
  const pn = painel(base, opcoes);
  const v = pn.vendedores.find((x) => x.cod === codVend) || null;
  if (!v) return null;
  const cod = opcoes.codigos;
  const meus = vendasMes.filter((x) => x.v === codVend);
  const cart = carteiraPorVend.get(codVend) || [];
  const compraram = new Set(meus.map((x) => x.c));
  const media3 = new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val) / 3]));   // compra do cliente, com qualquer vendedor
  const semCompra = cart.filter((c) => !compraram.has(c.cod)).map((c) => {
    const k = compras.get(c.cod) || {};
    return { cod: c.cod, nome: c.fan || c.raz || c.cod, bairro: c.bai, ultimo: k.ult || null, dias: k.ult ? diasEntre(k.ult, opcoes.hoje) : null, media3: media3.get(c.cod) || 0, roteiroHoje: !!c.seqHoje };
  }).sort((a, b) => b.media3 - a.media3);
  // ---- carteira completa do vendedor (todos os clientes vinculados a ele)
  const curvaCliV = curvaABC(new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val)])));
  const noPeriodo = agrupar(meus, (x) => x.c);
  const vencPorCli = agrupar(base.receber.filter((x) => x.dv < opcoes.hoje), (x) => x.c);
  const abertoPorCli = agrupar(base.receber, (x) => x.c);
  const vistos = new Set();
  const carteira = cart.filter((c) => !vistos.has(c.cod) && vistos.add(c.cod)).map((c) => {
    const k = compras.get(c.cod) || {}; const lp = noPeriodo.get(c.cod) || [];
    return { cod: c.cod, nome: c.fan || c.raz || c.cod, razao: c.raz || '', bairro: c.bai || '', curva: curvaCliV.get(c.cod) || '—',
      ultimo: k.ult || null, dias: k.ult ? diasEntre(k.ult, opcoes.hoje) : null, noPeriodo: soma(lp, (x) => x.val), pedidos: new Set(lp.map((x) => x.n)).size,
      media3: media3.get(c.cod) || 0, vencido: soma(vencPorCli.get(c.cod) || [], (x) => x.val), emAberto: soma(abertoPorCli.get(c.cod) || [], (x) => x.val),
      limite: c.lim || 0, bloqueado: !!c.blq, roteiroHoje: c.seqHoje ? Number(c.seqHoje) || c.seqHoje : null, novo: k.pri && k.pri >= P.ini };
  }).sort((a, b) => b.noPeriodo - a.noPeriodo || b.media3 - a.media3);
  const catEq = new Map(pn.categorias.map((c) => [c.cod, c.participacao]));
  const totalMeu = soma(meus, (x) => x.val);
  const categorias = [...agrupar(meus, (x) => (prod.get(x.p) || {}).cat || '?').entries()].map(([c, l]) => ({ cod: c, nome: (cod.categorias || {})[c] || c, participacao: div(soma(l, (x) => x.val), totalMeu), equipe: catEq.get(c) || 0 }));
  for (const c of pn.categorias) if (!categorias.some((x) => x.cod === c.cod)) categorias.push({ cod: c.cod, nome: c.nome, participacao: 0, equipe: c.participacao });
  categorias.sort((a, b) => b.equipe - a.equipe);
  // ---- fabricantes do vendedor × equipe
  const fabDe = (x) => (prod.get(x.p) || {}).fab || '?';
  const meus3 = vendas3.filter((x) => x.v === codVend);
  const posMeu = compraram.size;
  const fabEq = new Map(pn.fabricantes.map((f) => [f.cod, f]));
  const meusFab = agrupar(meus, fabDe), meus3Fab = agrupar(meus3, fabDe);
  const fabricantes = [...new Set([...meusFab.keys(), ...pn.fabricantes.filter((f) => f.realizado > 0).map((f) => f.cod)])].map((f) => {
    const l = meusFab.get(f) || []; const val = soma(l, (x) => x.val); const m3 = soma(meus3Fab.get(f) || [], (x) => x.val) / 3 * P.fatorMes;
    const proj = P.nPassados ? val / P.nPassados * P.nMes : 0; const cl = new Set(l.map((x) => x.c)).size; const eq = fabEq.get(f) || {};
    return { cod: f, nome: nomeFab(cod, f), realizado: val, participacao: div(val, totalMeu), equipe: eq.participacao || 0, clientes: cl,
      cobertura: div(cl, posMeu), coberturaEquipe: eq.cobertura || 0, media3: m3, variacao: m3 ? proj / m3 - 1 : null,
      // quanto venderia a mais se tivesse a mesma participação da equipe nesse fabricante
      oportunidade: Math.max(0, (eq.participacao || 0) * totalMeu - val), ...contraMeta(val, (((metas.fabricantes || {})[f] || {}).vendedores || {})[codVend] || null, P) };
  }).sort((a, b) => b.equipe - a.equipe || b.realizado - a.realizado);
  const minOport = Math.max(500, totalMeu * 0.01);   // oportunidade pequena não aparece
  for (const f of fabricantes) if (f.oportunidade < minOport) f.oportunidade = 0;

  // ---- metas de produto do vendedor
  const metasProdutoDele = Object.entries(metas.produtos || {}).filter(([, m]) => (m.vendedores || {})[codVend]).map(([pcod, m]) => {
    const mt = m.vendedores[codVend]; const l = meus.filter((x) => x.p === pcod); const pr = prod.get(pcod) || {};
    const q = soma(l, (x) => x.q), val = soma(l, (x) => x.val);
    const pq = mt.qtd ? q / mt.qtd : null, pv = mt.val ? val / mt.val : null;
    const pior = [pq, pv].filter((x) => x !== null); const r0 = pior.length ? Math.min(...pior) : null;
    return { cod: pcod, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', qtd: q, metaQtd: mt.qtd || null, pctQtd: pq,
      valor: val, metaVal: mt.val || null, pctVal: pv, clientes: new Set(l.map((x) => x.c)).size, ritmo: r0 === null || !(P.pctCiclo ?? P.pct) ? null : r0 / (P.pctCiclo ?? P.pct), status: status(r0 === null || !(P.pctCiclo ?? P.pct) ? null : r0 / (P.pctCiclo ?? P.pct)) };
  });

  // ---- produtos do vendedor
  const meusProd = agrupar(meus, (x) => x.p), meus3Prod = agrupar(meus3, (x) => x.p);
  const curvaEq = new Map(pn.produtos.todos.map((x) => [x.cod, x]));
  const prodLinha = (p) => {
    const l = meusProd.get(p) || []; const val = soma(l, (x) => x.val); const m3 = soma(meus3Prod.get(p) || [], (x) => x.val) / 3 * P.fatorMes; const pr = prod.get(p) || {};
    const proj = P.nPassados ? val / P.nPassados * P.nMes : 0; const eq = curvaEq.get(p) || {};
    return { cod: p, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', categoria: (cod.categorias || {})[pr.cat] || pr.cat, curva: eq.curva || 'C',
      vendido: val, participacao: div(val, totalMeu), clientes: new Set(l.map((x) => x.c)).size, media3: m3, variacao: m3 ? proj / m3 - 1 : null,
      clientesEquipe: eq.clientes || 0, estoque: pr.disp ?? null, unidade: pr.un || "", estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1, situacao: eq.situacao || ((pr.disp || 0) <= 0 ? 'Ruptura' : 'Ok') };
  };
  const produtosTop = [...meusProd.keys()].map(prodLinha).sort((a, b) => b.vendido - a.vendido).slice(0, 12);
  // curva A da equipe com positivação dele abaixo da equipe (inclui os que ele não vendeu no mês)
  const posEquipe = new Set(vendasMes.map((x) => x.c)).size;
  const produtosFaltando = pn.produtos.todos.filter((x) => x.curva === 'A').map((x) => {
    const l = prodLinha(x.cod); const cobMeu = div(l.clientes, posMeu) || 0, cobEq = div(x.clientes, posEquipe) || 0;
    return { ...l, vendidoEquipe: x.vendido, cobertura: cobMeu, coberturaEquipe: cobEq, clientesAMais: Math.max(0, Math.round((cobEq - cobMeu) * posMeu)) };
  }).filter((x) => x.clientesAMais >= 2).sort((a, b) => b.clientesAMais - a.clientesAMais).slice(0, 12);

  const h = new Map(); for (const x of base.historico.filter((x) => x.v === codVend)) h.set(`${x.a}-${String(x.m).padStart(2, '0')}`, Number(x.val));
  const seisMeses = [];
  const h0 = new Date(opcoes.hoje + 'T00:00:00');
  for (let i = 5; i >= 0; i--) {
    const d = new Date(h0.getFullYear(), h0.getMonth() - i, 1); const k = iso(d).slice(0, 7);
    const meta = (((opcoes.metasTodas || {})[k] || {}).vendedores || {})[codVend];
    const proj0 = i === 0 && !P.personalizado;
    const valor = proj0 ? v.projecao : h.get(k) || 0;
    seisMeses.push({ mes: k, valor, meta: meta && meta.fat ? meta.fat : null, pct: meta && meta.fat ? valor / meta.fat : null, projetado: proj0 });
  }
  const st = statusPedidos(base);
  const ped = [...agrupar(meus, (x) => x.n).values()].map((l) => { const s = st(l[0].n);
    return { n: l[0].n, data: l[0].d, cliente: l[0].c, nome: ((ctx.cli.get(l[0].c) || {}).fan) || l[0].c, valor: soma(l, (x) => x.val), desconto: div(soma(l, (x) => x.des), soma(l, (x) => x.val + x.des)), situacao: s.situacao, nf: s.nf }; });
  const abertos = base.abertos.filter((a) => a.v === codVend).map((a) => { const b = (cod.situacoesBloqueio || {})[a.s];
    return { n: a.n, data: a.d, cliente: a.c, nome: ((ctx.cli.get(a.c) || {}).fan) || a.c, valor: a.val, desconto: div(a.des, a.val + a.des), situacao: b && /bloq|crédito|credito|estoque|desconto|alçada|alcada/i.test(b) ? `Aberto · ${b}` : 'Aberto', nf: null }; });
  const pedidos = [...abertos, ...ped].sort((a, b) => (b.data > a.data ? 1 : b.data < a.data ? -1 : 0)).slice(0, 15);
  const rec = base.receber.filter((x) => x.v === codVend);
  return {
    ...v, qtdPedidos: v.pedidos, carteiraLista: carteira.length, carteira, fabricantes, metasProdutoDele, produtosTop, produtosFaltando, semCompra: semCompra.slice(0, 15), semCompraTotal: semCompra.length, semCompraValor: soma(semCompra.slice(0, 8), (x) => x.media3),
    categorias, seisMeses, pedidos, equipe: { positivacao: pn.equipe.positivacao, ticket: pn.equipe.ticket, mix: pn.equipe.mix, margem: pn.equipe.margem, desconto: pn.equipe.desconto },
    financeiro: { emAberto: soma(rec, (x) => x.val), vencido: soma(rec.filter((x) => x.dv < opcoes.hoje), (x) => x.val) },
    roteiroHojeLista: cart.filter((c) => c.seqHoje).sort((a, b) => Number(a.seqHoje) - Number(b.seqHoje)).map((c) => ({ cod: c.cod, nome: c.fan || c.cod, seq: c.seqHoje })),
    periodo: pn.periodo,
  };
}

/** Detalhe de um cliente (dados do ERP específicos do cliente + o que já está na base). */
/** Situação do pedido: Aberto (sem número de nota) › Faturado (tem nota, no pedido ou em NFsClientes) › Entregue (tem nota e a carga está acertada, situação A). */
function statusPedidos(base) {
  const m = new Map((base.statusPed || []).map((r) => [String(r.n).trim(), r]));
  const tem = m.size > 0;
  return (n) => { const r = m.get(String(n).trim());
    if (!tem) return { situacao: 'Faturado', nf: null };   // sem a consulta de notas: comportamento antigo
    if (!r) return { situacao: 'Aberto', nf: null };
    const nf = r.nf && String(r.nf).trim() !== '' && String(r.nf).trim() !== '0' ? String(r.nf).trim() : null;
    // sem nota é sempre Aberto, mesmo que o pedido já esteja numa carga acertada
    // a carga do pedido (Pedidos.Carga) precisa estar acertada: situação A
    // carga do pedido acertada: situação A na tabela Cargas
    const acertada = String(r.sitCarga ?? '').trim().toUpperCase() === 'A' || Number(r.ent) === 1;
    return { situacao: !nf ? 'Aberto' : acertada ? 'Entregue' : 'Faturado', nf, carga: r.carga || null }; };
}

/** Ritmo de compra de cada cliente: intervalo típico (mediana) entre pedidos e se a recompra está atrasada. */
function recompras(vendas, hoje) {
  const out = new Map();
  for (const [c, l] of agrupar(vendas, (x) => x.c)) {
    const ds = [...new Set(l.map((x) => x.d))].filter((d) => d <= hoje).sort();
    if (ds.length < 3) continue;
    const iv = ds.slice(1).map((d, i) => diasEntre(ds[i], d)).sort((a, b) => a - b);
    const intervalo = Math.max(1, iv[Math.floor(iv.length / 2)]);
    const ult = ds[ds.length - 1], dias = diasEntre(ult, hoje);
    const prevista = iso(new Date(new Date(ult + 'T00:00:00').getTime() + intervalo * 864e5));
    out.set(c, { intervalo, ultimo: ult, dias, prevista, atraso: dias - intervalo, atrasado: dias >= 7 && dias > intervalo * 1.5 });
  }
  return out;
}

/** O que o cliente deveria comprar: produtos que a maioria dos clientes de porte parecido compra e ele não comprou nos últimos 90 dias. */
function sugestoesCliente(base, codCli, hoje, prod) {
  const ini90 = iso(new Date(new Date(hoje + 'T00:00:00').getTime() - 90 * 864e5));
  const v90 = base.vendas.filter((x) => x.d >= ini90 && x.d <= hoje);
  const porCli = agrupar(v90, (x) => x.c);
  const gasto = new Map([...porCli].map(([c, l]) => [c, soma(l, (x) => x.val)]));
  const meu = gasto.get(codCli) || 0;
  const meus = new Set((porCli.get(codCli) || []).map((x) => x.p));
  // parecidos: compraram entre metade e o dobro do que ele comprou (sem compra: os 30% menores compradores)
  let pares = [...gasto.entries()].filter(([c, v]) => c !== codCli && (meu ? v >= meu / 2 && v <= meu * 2 : true));
  if (!meu) pares = pares.sort((a, b) => a[1] - b[1]).slice(0, Math.max(20, Math.round(pares.length * 0.3)));
  if (pares.length < 5) return [];
  const conta = new Map(), valor = new Map();
  for (const [c] of pares) for (const [p, l] of agrupar(porCli.get(c), (x) => x.p)) { conta.set(p, (conta.get(p) || 0) + 1); valor.set(p, (valor.get(p) || 0) + soma(l, (x) => x.val)); }
  return [...conta.entries()].filter(([p, n]) => !meus.has(p) && n / pares.length >= 0.25).map(([p, n]) => { const pr = prod.get(p) || {};
    return { cod: p, nome: pr.des || '(sem cadastro)', fabricante: pr.fab || '', penetracao: n / pares.length, mensalMedio: valor.get(p) / n / 3, estoque: pr.disp ?? null, unidade: pr.un || '', estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1 }; })
    .sort((a, b) => b.penetracao - a.penetracao || b.mensalMedio - a.mensalMedio).slice(0, 15).map((x) => ({ ...x, fabricanteNome: x.fabricante }));
}

function cliente(det, base, opcoes, codCli) {
  const cad = (det.cadastro || [])[0];
  if (!cad) return null;
  const P = periodo(opcoes.hoje, opcoes.codigos, opcoes.ini);
  const ops = operacoesInfo(base.operacoes || []);
  const prod = new Map(base.produtos.map((p) => [p.cod, p]));
  const nome = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const itens = det.itens || [];
  const mes = itens.filter((x) => x.d >= P.ini && x.d <= opcoes.hoje), tres = itens.filter((x) => x.d >= P.ini3 && x.d < P.ini);
  const media3 = soma(tres, (x) => x.val) / 3, noMes = soma(mes, (x) => x.val);
  const projecao = P.nPassados ? noMes / P.nPassados * P.nMes : 0;
  const stP = statusPedidos(base);
  const linhaItem = (x) => { const pr = prod.get(x.p) || {}; return { cod: x.p, nome: pr.des || '(sem cadastro)', fab: nomeFab(opcoes.codigos, pr.fab), un: pr.un || '', q: Number(x.q) || 0, val: Number(x.val) || 0, des: Number(x.des) || 0 }; };
  const pedidos = [...agrupar(itens, (x) => x.n).values()].map((l) => ({ n: l[0].n, data: l[0].d, valor: soma(l, (x) => x.val), itens: new Set(l.map((x) => x.p)).size, linhas: l.map(linhaItem).sort((a, b) => b.val - a.val), condicao: (ops.get(Number(l[0].op)) || {}).nome || '', situacao: stP(l[0].n).situacao, nf: stP(l[0].n).nf }))
    .sort((a, b) => (a.data < b.data ? 1 : -1));
  const datasPed = [...new Set(pedidos.map((p) => p.data))].sort();
  const intervalos = datasPed.slice(1).map((d, i) => diasEntre(datasPed[i], d));
  const cod = opcoes.codigos;
  // resumo do que comprou no período / ciclo escolhido (De..Até): por produto e por fabricante
  const resumoPeriodo = (() => {
    const porP = [...agrupar(mes, (x) => x.p).entries()].map(([p, l]) => { const li = linhaItem(l[0]); return { ...li, q: soma(l, (x) => Number(x.q) || 0), val: soma(l, (x) => x.val), des: soma(l, (x) => x.des || 0), pedidos: new Set(l.map((x) => x.n)).size }; })
      .sort((a, b) => b.val - a.val);
    const porF = [...agrupar(porP, (x) => x.fab).entries()].map(([f, l]) => ({ nome: f, val: soma(l, (x) => x.val), produtos: l.length })).sort((a, b) => b.val - a.val);
    const total = soma(mes, (x) => x.val);
    porF.forEach((f) => { f.part = div(f.val, total) || 0; });
    return { valor: total, pedidos: new Set(mes.map((x) => x.n)).size, produtos: porP.length, quantidade: soma(mes, (x) => Number(x.q) || 0), desconto: soma(mes, (x) => x.des || 0), porProduto: porP, porFabricante: porF };
  })();
  const catCli = agrupar(itens, (x) => (prod.get(x.p) || {}).cat || '?');
  const total12 = soma(itens, (x) => x.val);
  const catEquipe = agrupar(base.vendas, (x) => (prod.get(x.p) || {}).cat || '?');
  const totalEq = soma(base.vendas, (x) => x.val);
  const categorias = [...new Set([...catCli.keys(), ...catEquipe.keys()])].map((c) => ({ cod: c, nome: (cod.categorias || {})[c] || c, participacao: div(soma(catCli.get(c) || [], (x) => x.val), total12) || 0, equipe: div(soma(catEquipe.get(c) || [], (x) => x.val), totalEq) || 0 }))
    .sort((a, b) => b.equipe - a.equipe);
  const oportunidade = soma(categorias.filter((c) => c.participacao < c.equipe), (c) => (c.equipe - c.participacao) * media3);
  // parou de comprar: comprou em 3+ dos 12 meses e não compra há 45 dias
  const porProd = agrupar(itens, (x) => x.p);
  const parou = [...porProd.entries()].map(([p, l]) => {
    const ult = l.reduce((a, x) => (x.d > a ? x.d : a), '');
    const meses = new Set(l.map((x) => x.d.slice(0, 7))).size;
    return { cod: p, nome: (prod.get(p) || {}).des || '(sem cadastro)', mensal: soma(l, (x) => x.val) / 12, ultimo: ult, dias: diasEntre(ult, opcoes.hoje), meses, ruptura: ((prod.get(p) || {}).disp || 0) <= 0 };
  }).filter((x) => x.meses >= 3 && x.dias > 45).sort((a, b) => b.mensal - a.mensal).slice(0, 8);
  const maisComprados = [...porProd.entries()].map(([p, l]) => ({ nome: (prod.get(p) || {}).des || '(sem cadastro)', valor: soma(l.filter((x) => x.d >= P.ini3), (x) => x.val) })).sort((a, b) => b.valor - a.valor).slice(0, 6).map((x) => x.nome);
  const hist = new Map((det.historico || []).map((h) => [`${h.a}-${String(h.m).padStart(2, '0')}`, Number(h.val)]));
  const doze = []; const h0 = new Date(opcoes.hoje + 'T00:00:00');
  for (let i = 11; i >= 0; i--) { const d = new Date(h0.getFullYear(), h0.getMonth() - i, 1); const k = iso(d).slice(0, 7); doze.push({ mes: k, valor: i === 0 && !P.personalizado ? projecao : hist.get(k) || 0, projetado: i === 0 && !P.personalizado }); }
  const rec = (det.receber || []).map((t) => ({ ...t, vencido: t.dv < opcoes.hoje, dias: diasEntre(t.dv, opcoes.hoje) })).sort((a, b) => (a.dv < b.dv ? -1 : 1));
  const emAberto = soma(rec, (x) => x.val);
  const vendCods = [cad.v1, cad.v2, cad.v3, cad.v4, cad.v5].filter(Boolean);
  return {
    cod: cad.cod, nome: cad.fan || cad.raz || cad.cod, razao: cad.raz, telefone: cad.tel, email: cad.email, bairro: cad.bai, cidade: cad.cid, tipo: cad.pdv, desde: cad.dc,
    bloqueio: cad.blq || '', vendedores: vendCods.map((c) => nome.get(c) || c),
    media3, noMes, projecao, variacao: media3 ? projecao / (media3 * P.fatorMes) - 1 : null,
    ultimo: datasPed[datasPed.length - 1] || null, frequencia: intervalos.length ? Math.round(soma(intervalos, (x) => x) / intervalos.length) : null,
    ticket: div(soma(itens.filter((x) => x.d >= P.ini3), (x) => x.val), pedidos.filter((p) => p.data >= P.ini3).length),
    mix: div(soma(pedidos.slice(0, 10), (p) => p.itens), Math.min(10, pedidos.length)),
    limite: Number(cad.lim) || 0, emAberto, pctCredito: div(emAberto, Number(cad.lim) || 0), vencido: soma(rec.filter((x) => x.vencido), (x) => x.val), titulos: rec,
    prazoPadrao: Number(cad.prz) || 0, desconto: div(soma(itens, (x) => x.des), soma(itens, (x) => x.val + x.des)),
    recompra: recompras(base.vendas.filter((x) => x.c === codCli), opcoes.hoje).get(codCli) || null,
    sugestoes: sugestoesCliente(base, codCli, opcoes.hoje, prod).map((x) => ({ ...x, fabricanteNome: nomeFab(cod, x.fabricante) })),
    doze, categorias, oportunidade, parou, maisComprados, resumoPeriodo, pedidos: pedidos.slice(0, 20), periodo: { ini: P.ini, ate: opcoes.hoje, personalizado: P.personalizado, nMes: P.nMes, nPassados: P.nPassados },
  };
}

function fmtMil(v) { const n = Number(v) || 0; return n >= 1e6 ? (n / 1e6).toFixed(2).replace('.', ',') + ' mi' : (n / 1e3).toFixed(1).replace('.', ',') + ' mil'; }
function pctTxt(v) { return v === null || v === undefined ? '—' : (v * 100).toFixed(1).replace('.', ',') + '%'; }

/** Detalhe de um fabricante: produtos vendidos, vendedores e clientes (opcional: só de um vendedor). */
function fabricante(base, opcoes, codFab, codVend = null) {
  const ctx = preparar(base, opcoes);
  const { P, prod, vendasMes, vendas3, cli, metas } = ctx;
  const cod = opcoes.codigos;
  const pn = painel(base, opcoes);
  const ehDoFab = (x) => ((prod.get(x.p) || {}).fab || '?') === codFab;
  const filtro = (x) => ehDoFab(x) && (!codVend || x.v === codVend);
  const mes = vendasMes.filter(filtro), tres = vendas3.filter(filtro);
  if (!mes.length && !tres.length) return null;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const proj = (val) => (P.nPassados ? val / P.nPassados * P.nMes : 0);
  const totalBase = soma(codVend ? vendasMes.filter((x) => x.v === codVend) : vendasMes, (x) => x.val);
  const val = soma(mes, (x) => x.val), custo = soma(mes, (x) => x.custo), m3 = soma(tres, (x) => x.val) / 3 * P.fatorMes;
  const curvaEq = new Map(pn.produtos.todos.map((x) => [x.cod, x]));
  // produtos: vendidos no mês ou nos 3 meses anteriores (os que pararam também aparecem)
  const pm = agrupar(mes, (x) => x.p), p3 = agrupar(tres, (x) => x.p);
  const produtos = [...new Set([...pm.keys(), ...p3.keys()])].map((p) => {
    const l = pm.get(p) || []; const v = soma(l, (x) => x.val); const q = soma(l, (x) => x.q); const mm = soma(p3.get(p) || [], (x) => x.val) / 3 * P.fatorMes;
    const pr = prod.get(p) || {}; const eq = curvaEq.get(p) || {}; const cob = pr.dd ? (pr.disp || 0) / pr.dd : null;
    return { cod: p, nome: pr.des || '(sem cadastro)', categoria: (cod.categorias || {})[pr.cat] || pr.cat, curva: eq.curva || 'C', vendido: v, quantidade: q,
      precoMedio: q ? v / q : null, participacao: div(v, val), clientes: new Set(l.map((x) => x.c)).size, media3: mm, variacao: mm ? proj(v) / mm - 1 : null,
      margem: div(v - soma(l, (x) => x.custo), v), estoque: pr.disp ?? null, unidade: pr.un || "", estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1, cobertura: cob,
      situacao: (pr.disp || 0) <= 0 ? 'Ruptura' : cob !== null && cob < 7 ? 'Repor logo' : 'Ok' };
  }).sort((a, b) => b.vendido - a.vendido || b.media3 - a.media3);
  // vendedores (quando não está filtrado por um)
  const vendedores = codVend ? [] : [...agrupar(mes, (x) => x.v).entries()].map(([v, l]) => {
    const tv = soma(vendasMes.filter((x) => x.v === v), (x) => x.val); const vv = soma(l, (x) => x.val);
    return { cod: v, codigo: codV.get(v) || v, nome: nomeV.get(v) || v, vendido: vv, participacao: div(vv, val), pesoNoVendedor: div(vv, tv), clientes: new Set(l.map((x) => x.c)).size, produtos: new Set(l.map((x) => x.p)).size };
  }).sort((a, b) => b.vendido - a.vendido);
  // clientes que mais compraram o fabricante no mês
  const clientes = [...agrupar(mes, (x) => x.c).entries()].map(([c, l]) => {
    const cc = cli.get(c) || {};
    return { cod: c, nome: cc.fan || cc.raz || c, bairro: cc.bai, vendido: soma(l, (x) => x.val), produtos: new Set(l.map((x) => x.p)).size, vendedor: nomeV.get(l[0].v) || l[0].v };
  }).sort((a, b) => b.vendido - a.vendido).slice(0, 20);
  const pos = new Set((codVend ? vendasMes.filter((x) => x.v === codVend) : vendasMes).map((x) => x.c)).size;
  const clientesFab = new Set(mes.map((x) => x.c)).size;
  return {
    cod: codFab, nome: nomeFab(cod, codFab), vendedor: codVend ? { cod: codVend, nome: nomeV.get(codVend) || codVend } : null,
    resumo: { ...contraMeta(val, codVend ? (((metas.fabricantes || {})[codFab] || {}).vendedores || {})[codVend] || null : metaFab((metas.fabricantes || {})[codFab]), P), vendido: val, projecao: proj(val), media3: m3, variacao: m3 ? proj(val) / m3 - 1 : null, participacao: div(val, totalBase), margem: div(val - custo, val),
      clientes: clientesFab, cobertura: div(clientesFab, pos), produtosVendidos: pm.size, pedidos: new Set(mes.map((x) => x.n)).size },
    produtos, vendedores, clientes, periodo: pn.periodo,
  };
}

/** Clientes da equipe: positivados, que não compraram, parados e inativos (geral e por vendedor). */
function clientesEquipe(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, vendasMes, vendas3, compras, cli, vends, carteiraPorVend } = ctx;
  const hoje = opcoes.hoje;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const curvaCli = curvaABC(new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val)])));
  const media3 = new Map([...agrupar(vendas3, (x) => x.c)].map(([c, l]) => [c, soma(l, (x) => x.val) / 3]));
  const rcp = recompras(base.vendas, hoje);
  const noPer = agrupar(vendasMes, (x) => x.c);
  const venc = agrupar(base.receber.filter((x) => x.dv < hoje), (x) => x.c);
  const vendsOk = new Set(vends.map((v) => v.cod));
  const linhas = [];
  for (const v of vends) {
    const vistos = new Set();
    for (const c of carteiraPorVend.get(v.cod) || []) {
      if (vistos.has(c.cod)) continue; vistos.add(c.cod);
      const k = compras.get(c.cod) || {}; const lp = noPer.get(c.cod) || [];
      const dias = k.ult ? diasEntre(k.ult, hoje) : null; const val = soma(lp, (x) => x.val);
      const situacao = val > 0 ? 'positivado' : dias === null ? 'nunca' : dias > 90 ? 'inativo' : dias > 30 ? 'parado' : 'semCompraPeriodo';
      // recuperado: voltou a comprar depois de mais de 90 dias parado · perdido: passou dos 90 dias sem comprar dentro do período
      const recuperado = val > 0 && !!k.ultAntes && diasEntre(k.ultAntes, P.ini) > 90;
      const perdido = val === 0 && !!k.ult && dias > 90 && diasEntre(k.ult, P.ini) <= 90;
      linhas.push({ cod: c.cod, nome: c.fan || c.raz || c.cod, razao: c.raz || '', bairro: c.bai || '', cidade: String(c.cid || '').trim(), uf: c.uf || '', ibge: c.ibge || '', vendedor: v.cod, vendedorNome: nomeV.get(v.cod) || v.cod, vendedorCodigo: codV.get(v.cod) || v.cod,
        curva: curvaCli.get(c.cod) || '—', ultimo: k.ult || null, dias, noPeriodo: val, pedidos: new Set(lp.map((x) => x.n)).size, media3: media3.get(c.cod) || 0,
        vencido: soma(venc.get(c.cod) || [], (x) => x.val), bloqueado: !!c.blq, novo: !!(k.pri && k.pri >= P.ini), situacao, recuperado, perdido,
        recompraAtrasada: !!(rcp.get(c.cod) || {}).atrasado, intervalo: (rcp.get(c.cod) || {}).intervalo ?? null, prevista: (rcp.get(c.cod) || {}).prevista || null });
    }
  }
  const resumo = (l) => ({ carteira: l.length, positivados: l.filter((x) => x.situacao === 'positivado').length,
    naoCompraram: l.filter((x) => x.situacao !== 'positivado').length, parados: l.filter((x) => x.situacao === 'parado').length,
    inativos: l.filter((x) => x.situacao === 'inativo').length, nunca: l.filter((x) => x.situacao === 'nunca').length,
    recompraAtrasada: l.filter((x) => x.recompraAtrasada).length, recuperados: l.filter((x) => x.recuperado).length, perdidos: l.filter((x) => x.perdido).length, novos: l.filter((x) => x.novo).length,
    valor: soma(l, (x) => x.noPeriodo), positivacao: div(l.filter((x) => x.situacao === 'positivado').length, l.length) });
  const porVendedor = vends.map((v) => ({ cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || v.cod, ...resumo(linhas.filter((x) => x.vendedor === v.cod)) }))
    .filter((x) => x.carteira > 0).sort((a, b) => b.carteira - a.carteira);
  // quem comprou no período mas não está na carteira de nenhum vendedor ativo (aparece separado)
  const naCarteira = new Set(linhas.map((x) => x.cod));
  const foraCarteira = [...noPer.keys()].filter((c) => !naCarteira.has(c)).length;
  return { periodo: { ini: P.ini, ate: hoje, personalizado: P.personalizado }, geral: resumo(linhas), porVendedor, linhas, foraCarteira, vendedoresOk: vendsOk.size };
}

// ============================================================ ANÁLISES NOVAS
const fR = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fN = (v, d = 0) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const fD = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '—');
const varia = (a, b) => (b ? a / b - 1 : null);

/** Ritmo dia a dia, comparativos (mês e ano anterior), mix da carteira e corte. Entram na tela principal. */
function analisesPainel(base, opcoes, ctx, equipe, vendedores) {
  const { P, prod, vendasMes, vendasAnt, cli } = ctx;
  const cod = opcoes.codigos, hoje = opcoes.hoje;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const fabDe = (x) => (prod.get(x.p) || {}).fab || '?';
  const cliNome = (c) => { const x = cli.get(c) || {}; return x.fan || x.raz || c; };
  const linkCli = (c) => ({ t: cliNome(c), h: `#cliente-${encodeURIComponent(c)}` });
  const linkVend = (v) => ({ t: nomeV.get(v) || v || '—', h: v ? `#vendedor-${encodeURIComponent(v)}` : null });
  const num = (t) => ({ t, n: true });

  // ---- ritmo dia a dia
  const porDia = agrupar(vendasMes, (x) => x.d);
  const ontem = P.diasPassados.filter((d) => d < hoje).slice(-1)[0] || null;
  const restantes = Math.max(0, P.nMes - P.nPassados);
  const ritmoDiario = {
    metaDia: equipe.meta && P.nMes ? equipe.meta / P.nMes : null, restantes, ontem,
    dias: P.diasMes.map((d) => ({ d, v: d <= hoje ? soma(porDia.get(d) || [], (x) => x.val) : null })),
    vendedores: vendedores.map((v) => {
      const lv = vendasMes.filter((x) => x.v === v.cod);
      return { cod: v.cod, codigo: v.codigo, nome: v.nome, meta: v.meta, realizado: v.realizado, falta: v.meta ? Math.max(0, v.meta - v.realizado) : null,
        mediaDia: v.mediaDia, precisaDia: v.necessarioDia, metaDia: v.meta && P.nMes ? v.meta / P.nMes : null,
        ontem: ontem ? soma(lv.filter((x) => x.d === ontem), (x) => x.val) : null, hoje: soma(lv.filter((x) => x.d === hoje), (x) => x.val) };
    }),
  };

  // ---- comparativo: mesmo período do mês anterior e do ano anterior
  const antV = agrupar(vendasAnt, (x) => x.v), antF = agrupar(vendasAnt, fabDe);
  const aaV = new Map((base.anoAntVend || []).map((r) => [r.v, r]));
  const aaF = new Map(); for (const r of base.anoAntFab || []) { const k = r.fab || '?'; const o = aaF.get(k) || { val: 0, cli: 0 }; o.val += r.val || 0; o.cli += r.cli || 0; aaF.set(k, o); }
  const temAno = (base.anoAntVend || []).length > 0, temMes = !!P.antIni;
  const fabMes = agrupar(vendasMes, fabDe);
  const comparativo = {
    temMes, temAno, mesIni: P.antIni, mesAte: P.antAte, anoIni: P.aaIni, anoAte: P.aaFim,
    vendedores: vendedores.map((v) => {
      const la = antV.get(v.cod) || []; const a = aaV.get(v.cod) || {};
      const mesAnt = soma(la, (x) => x.val);
      return { cod: v.cod, codigo: v.codigo, nome: v.nome, atual: v.realizado, pedidos: v.pedidos, clientes: v.positivados,
        mesAnt: temMes ? mesAnt : null, varMes: temMes ? varia(v.realizado, mesAnt) : null, clientesMesAnt: temMes ? new Set(la.map((x) => x.c)).size : null,
        anoAnt: temAno ? (a.val || 0) : null, varAno: temAno ? varia(v.realizado, a.val || 0) : null, clientesAnoAnt: temAno ? (a.cli || 0) : null, pedidosAnoAnt: temAno ? (Number(a.ped) || 0) : null };
    }).sort((a, b) => b.atual - a.atual),
    fabricantes: [...new Set([...fabMes.keys(), ...antF.keys(), ...aaF.keys()])].map((f) => {
      const atual = soma(fabMes.get(f) || [], (x) => x.val), mesAnt = soma(antF.get(f) || [], (x) => x.val), a = aaF.get(f) || {};
      return { cod: f, nome: nomeFab(cod, f), atual, mesAnt: temMes ? mesAnt : null, varMes: temMes ? varia(atual, mesAnt) : null,
        anoAnt: temAno ? (a.val || 0) : null, varAno: temAno ? varia(atual, a.val || 0) : null };
    }).filter((f) => f.atual || f.mesAnt || f.anoAnt).sort((a, b) => b.atual - a.atual),
  };
  const anoTot = soma(base.anoAntVend || [], (r) => r.val);
  comparativo.equipe = { atual: equipe.realizado, mesAnt: temMes ? equipe.anterior : null, varMes: temMes ? varia(equipe.realizado, equipe.anterior) : null,
    anoAnt: temAno ? anoTot : null, varAno: temAno ? varia(equipe.realizado, anoTot) : null };

  // ---- mix e ticket: quanto da linha cada cliente compra
  const linhaMix = (l) => {
    const porCli = agrupar(l, (x) => x.c); const peds = agrupar(l, (x) => x.n);
    const fabsCli = [...porCli.values()].map((lc) => new Set(lc.map(fabDe)).size);
    return { ticket: div(soma(l, (x) => x.val), peds.size), itensPedido: div(soma([...peds.values()], (lp) => new Set(lp.map((x) => x.p)).size), peds.size),
      skusCliente: div(soma([...porCli.values()], (lc) => new Set(lc.map((x) => x.p)).size), porCli.size), fabsCliente: div(soma(fabsCli, (x) => x), fabsCli.length),
      clientes: porCli.size, umFab: fabsCli.filter((x) => x === 1).length, pctUmFab: div(fabsCli.filter((x) => x === 1).length, fabsCli.length), pedidos: peds.size };
  };
  const porV = agrupar(vendasMes, (x) => x.v);
  const umFabLista = [...agrupar(vendasMes, (x) => x.c).entries()].filter(([, l]) => new Set(l.map(fabDe)).size === 1)
    .map(([c, l]) => ({ c, v: (cli.get(c) || {}).ven || l[0].v, f: fabDe(l[0]), val: soma(l, (x) => x.val), skus: new Set(l.map((x) => x.p)).size })).sort((a, b) => b.val - a.val);
  const mix = {
    equipe: linhaMix(vendasMes), totalFabricantes: new Set(vendasMes.map(fabDe)).size,
    vendedores: vendedores.map((v) => ({ cod: v.cod, codigo: v.codigo, nome: v.nome, ...linhaMix(porV.get(v.cod) || []) })),
    listaUmFab: { colunas: ['Cliente', 'Vendedor', 'Único fabricante', { t: 'Produtos', n: true }, { t: 'Comprou', n: true }],
      linhas: umFabLista.map((x) => [linkCli(x.c), linkVend(x.v), { t: nomeFab(cod, x.f), h: `#fabricante-${encodeURIComponent(x.f)}` }, num(fN(x.skus)), num(fR(x.val))]) },
  };

  // ---- corte: pedido conferido com quantidade menor que a vendida (Quant × QuantConf)
  const conferidos = [...agrupar(vendasMes, (x) => x.n).values()].filter((l) => l.some((x) => x.qc > 0));
  const itensConf = conferidos.flat();
  const maior = itensConf.filter((x) => x.qc > x.q).length, menor = itensConf.filter((x) => (x.qc || 0) < x.q).length;
  const confiavel = itensConf.length > 0 && maior / itensConf.length < 0.2 && menor / itensConf.length < 0.5;
  const cortes = confiavel ? itensConf.filter((x) => (x.qc || 0) < x.q).map((x) => {
    const qtd = x.q - (x.qc || 0); const unit = x.vi || (x.q ? x.val / x.q : 0);
    return { ...x, corte: qtd, valorCorte: qtd * unit };
  }) : [];
  const valorCorte = soma(cortes, (x) => x.valorCorte);
  const corte = {
    usado: itensConf.length > 0, confiavel, valor: valorCorte, itens: cortes.length, pedidos: new Set(cortes.map((x) => x.n)).size,
    pct: div(valorCorte, equipe.realizado + valorCorte), pedidosConferidos: conferidos.length,
    porVendedor: vendedores.map((v) => { const l = cortes.filter((x) => x.v === v.cod); const val = soma(l, (x) => x.valorCorte);
      return { cod: v.cod, codigo: v.codigo, nome: v.nome, valor: val, itens: l.length, pedidos: new Set(l.map((x) => x.n)).size, pct: div(val, v.realizado + val) }; })
      .filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor),
    porProduto: [...agrupar(cortes, (x) => x.p).entries()].map(([pc, l]) => { const pr = prod.get(pc) || {};
      return { cod: pc, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', qtd: soma(l, (x) => x.corte), valor: soma(l, (x) => x.valorCorte), pedidos: new Set(l.map((x) => x.n)).size, estoque: pr.disp ?? null, unidade: pr.un || '', estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1 }; })
      .sort((a, b) => b.valor - a.valor),
    lista: { colunas: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Produto', { t: 'Vendido', n: true }, { t: 'Atendido', n: true }, { t: 'Cortado', n: true }, { t: 'Valor cortado', n: true }],
      linhas: cortes.sort((a, b) => b.valorCorte - a.valorCorte).slice(0, 1500).map((x) => [x.n, fD(x.d), linkCli(x.c), linkVend(x.v), `${x.p} ${(prod.get(x.p) || {}).des || ''}`.trim(), num(fN(x.q)), num(fN(x.qc || 0)), num(fN(x.corte)), num(fR(x.valorCorte))]) },
  };
  // ---- bonificação e devolução: fora dos números de venda, cada uma no seu quadro
  const bon = base.bonificacoes || [];
  const bonV = agrupar(bon, (x) => x.v);
  const valBon = soma(bon, (x) => x.val);
  const bonificacao = {
    valor: valBon, custo: soma(bon, (x) => x.custo), pedidos: new Set(bon.map((x) => x.n)).size, clientes: new Set(bon.map((x) => x.c)).size,
    pct: div(valBon, equipe.realizado),
    porVendedor: [...bonV.entries()].map(([v, l]) => { const val = soma(l, (x) => x.val); const vv = vendedores.find((y) => y.cod === v);
      return { cod: v, nome: nomeV.get(v) || v, valor: val, pedidos: new Set(l.map((x) => x.n)).size, clientes: new Set(l.map((x) => x.c)).size, pct: div(val, vv ? vv.realizado : 0) }; }).sort((a, b) => b.valor - a.valor),
    produtos: [...agrupar(bon, (x) => x.p).entries()].map(([pc, l]) => ({ cod: pc, nome: (prod.get(pc) || {}).des || '(sem cadastro)', qtd: soma(l, (x) => x.q), valor: soma(l, (x) => x.val) })).sort((a, b) => b.valor - a.valor).slice(0, 8),
    lista: { colunas: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Produto', { t: 'Qtd.', n: true }, { t: 'Valor', n: true }],
      linhas: bon.slice().sort((a, b) => b.val - a.val).slice(0, 2000).map((x) => [x.n, fD(x.d), linkCli(x.c), linkVend(x.v), `${x.p} ${(prod.get(x.p) || {}).des || ''}`.trim(), num(fN(x.q)), num(fR(x.val))]) },
  };
  const dp = base.devolucoesPed && base.devolucoesPed.length ? base.devolucoesPed : (base.devolucoes || []).map((x, i) => ({ n: '—', d: null, ...x, i }));
  const valDev = soma(dp, (x) => x.val);
  const devolucao = {
    valor: valDev, pedidos: new Set(dp.map((x) => x.n)).size, clientes: new Set(dp.map((x) => x.c)).size, pct: div(valDev, equipe.realizado + valDev),
    porVendedor: [...agrupar(dp, (x) => x.v).entries()].map(([v, l]) => { const val = soma(l, (x) => x.val); const vv = vendedores.find((y) => y.cod === v);
      return { cod: v, nome: nomeV.get(v) || v, valor: val, pedidos: new Set(l.map((x) => x.n)).size, pct: div(val, (vv ? vv.realizado : 0) + val) }; }).sort((a, b) => b.valor - a.valor),
    motivos: [...agrupar(dp, (x) => x.mot).entries()].map(([m, l]) => ({ cod: m, nome: (cod.motivosDevolucao || {})[m] || (m ? `Motivo ${m}` : 'Sem motivo'), valor: soma(l, (x) => x.val) })).sort((a, b) => b.valor - a.valor),
    lista: { colunas: ['Pedido', 'Data', 'Cliente', 'Vendedor', 'Motivo', { t: 'Valor', n: true }],
      linhas: dp.slice().sort((a, b) => b.val - a.val).map((x) => [x.n, fD(x.d), linkCli(x.c), linkVend(x.v), (cod.motivosDevolucao || {})[x.mot] || (x.mot ? `Motivo ${x.mot}` : '—'), num(fR(x.val))]) },
  };
  return { ritmoDiario, comparativo, mix, corte, bonificacao, devolucao };
}

/** Margem e desconto: por vendedor, fabricante, produto e cliente, com os itens abaixo do preço mínimo. */
function rentabilidade(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, prod, cli, vendasMes, vends } = ctx;
  const cod = opcoes.codigos, minMargem = (cod.margemMinima || 0) / 100;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const fabDe = (x) => (prod.get(x.p) || {}).fab || '?';
  const pm = parametrosMargem(cod);
  const agg = (l) => {
    const val = soma(l, (x) => x.val), custo = soma(l, (x) => x.custo), des = soma(l, (x) => x.des);
    const ab = l.filter((x) => x.pmin > 0 && x.vi < x.pmin);
    const c = contribuicao(l, ctx.ops, pm);
    return { valor: val, custo, margemR: val - custo, margem: div(val - custo, val), descontoR: des, desconto: div(des, val + des),
      itensAbaixoMin: ab.length, perdaMin: soma(ab, (x) => (x.pmin - x.vi) * x.q), pedidos: new Set(l.map((x) => x.n)).size, ...c };
  };
  const equipe = agg(vendasMes);
  const porV = agrupar(vendasMes, (x) => x.v);
  const porVendedor = vends.map((v) => ({ cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || v.cod, ...agg(porV.get(v.cod) || []) }))
    .filter((x) => x.valor > 0).sort((a, b) => (a.margem ?? 9) - (b.margem ?? 9));
  const porFabricante = [...agrupar(vendasMes, fabDe).entries()].map(([f, l]) => ({ cod: f, nome: nomeFab(cod, f), participacao: div(soma(l, (x) => x.val), equipe.valor), ...agg(l) }))
    .sort((a, b) => b.valor - a.valor);
  const porProduto = [...agrupar(vendasMes, (x) => x.p).entries()].map(([pc, l]) => { const pr = prod.get(pc) || {}; const q = soma(l, (x) => x.q);
    return { cod: pc, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', qtd: q, ...agg(l),
      precoMedio: div(soma(l, (x) => x.val), q), custoMedio: div(soma(l, (x) => x.custo), q), precoMin: Math.max(0, ...l.map((x) => x.pmin || 0)) || null }; })
    .sort((a, b) => b.valor - a.valor);
  const porCliente = [...agrupar(vendasMes, (x) => x.c).entries()].map(([c, l]) => { const cc = cli.get(c) || {};
    return { cod: c, nome: cc.fan || cc.raz || c, vendedor: cc.ven || l[0].v, vendedorNome: nomeV.get(cc.ven || l[0].v) || cc.ven || l[0].v, ...agg(l) }; })
    .sort((a, b) => b.valor - a.valor);
  const abaixoMinimo = vendasMes.filter((x) => x.pmin > 0 && x.vi < x.pmin).map((x) => ({ n: x.n, d: x.d, c: x.c, cliente: (cli.get(x.c) || {}).fan || x.c, v: x.v, vendedor: nomeV.get(x.v) || x.v,
    p: x.p, produto: (prod.get(x.p) || {}).des || '(sem cadastro)', q: x.q, vi: x.vi, pmin: x.pmin, perda: (x.pmin - x.vi) * x.q })).sort((a, b) => b.perda - a.perda);
  const pedidosAbaixoMargem = [...agrupar(vendasMes, (x) => x.n).values()].map((l) => { const val = soma(l, (x) => x.val);
    return { n: l[0].n, d: l[0].d, c: l[0].c, cliente: (cli.get(l[0].c) || {}).fan || l[0].c, v: l[0].v, vendedor: nomeV.get(l[0].v) || l[0].v, valor: val, margem: div(val - soma(l, (x) => x.custo), val), desconto: div(soma(l, (x) => x.des), val + soma(l, (x) => x.des)) }; })
    .filter((x) => minMargem && x.margem !== null && x.margem < minMargem).sort((a, b) => a.margem - b.margem);
  return { periodo: { ini: P.ini, ate: opcoes.hoje, personalizado: P.personalizado }, margemMinima: cod.margemMinima || null, parametros: pm,
    equipe, porVendedor, porFabricante, porProduto, porCliente: porCliente.slice(0, 300), abaixoMinimo: abaixoMinimo.slice(0, 1500), totalAbaixoMinimo: abaixoMinimo.length,
    pedidosAbaixoMargem: pedidosAbaixoMargem.slice(0, 1000), totalPedidosAbaixoMargem: pedidosAbaixoMargem.length };
}

/** Parâmetros da margem de contribuição (Configurações → Margem de contribuição). */
function parametrosMargem(cod) {
  return { taxaMes: Number(cod.taxaFinanceiraMes ?? 2) || 0, fretePct: Number(cod.fretePercentual ?? 0) || 0, descontaICMSF: !!cod.descontaICMSF };
}
/** Margem de contribuição: faturado − custo − impostos (ICMS, PIS, COFINS do item) − comissão − custo do prazo − frete. */
function contribuicao(l, ops, pm) {
  const val = soma(l, (x) => x.val), custo = soma(l, (x) => x.custo);
  const impostos = soma(l, (x) => (Number(x.imp) || 0) + (pm.descontaICMSF ? Number(x.icmsf) || 0 : 0));
  const comissao = soma(l, (x) => x.com);
  const financeiro = soma(l, (x) => x.val * ((ops.get(Number(x.op)) || {}).prazo || 0) / 30 * pm.taxaMes / 100);
  const frete = val * pm.fretePct / 100;
  const mc = val - custo - impostos - comissao - financeiro - frete;
  return { impostos, comissao, financeiro, frete, contribuicaoR: mc, contribuicao: div(mc, val) };
}

/** Visitas da agenda (ClientesVisitas) no período: visitado, com pedido, motivo de não compra. */
function visitas(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, cli, vends } = ctx;
  const cod = opcoes.codigos, hoje = opcoes.hoje;
  const motivos = cod.motivosNaoCompra || {};
  const lista = (base.visitas || []).filter((v) => v.da && v.da >= P.ini && v.da <= hoje);
  if (!base.temVisitas && !lista.length) return { disponivel: false, periodo: { ini: P.ini, ate: hoje } };
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const pedDia = new Set();
  for (const x of base.vendas) { pedDia.add(`${x.c}|${x.dp}`); pedDia.add(`${x.c}|${x.d}`); }
  for (const a of base.abertos) pedDia.add(`${a.c}|${a.d}`);
  const vistos = new Set(), linhas = [];
  for (const v of lista) {
    const k = `${v.c}|${v.da}|${v.ven}`; if (vistos.has(k)) continue; vistos.add(k);
    const comPedido = pedDia.has(`${v.c}|${v.da}`) || (!!v.dv && pedDia.has(`${v.c}|${v.dv}`));
    const visitada = !!v.dv || !!v.mot || comPedido;
    const status = comPedido ? 'pedido' : v.mot ? 'motivo' : visitada ? 'semMotivo' : v.da === hoje ? 'hoje' : 'naoVisitado';
    const cc = cli.get(v.c) || {};
    linhas.push({ cod: v.c, nome: cc.fan || cc.raz || v.c, bairro: cc.bai || '', data: v.da, visita: v.dv || null, vendedor: v.ven, vendedorNome: nomeV.get(v.ven) || `Setor ${v.ven}`,
      vendedorCodigo: codV.get(v.ven) || v.ven, status, motivo: v.mot || null, motivoNome: v.mot ? (motivos[v.mot] || `Motivo ${v.mot}`) : '', situacao: v.sit ?? null });
  }
  const resumo = (l) => {
    const ag = l.filter((x) => x.status !== 'hoje');
    const vis = ag.filter((x) => x.status !== 'naoVisitado').length, ped = ag.filter((x) => x.status === 'pedido').length;
    return { agendadas: l.length, agendaHoje: l.filter((x) => x.data === hoje).length, visitadas: vis, comPedido: ped, comMotivo: ag.filter((x) => x.status === 'motivo').length,
      semMotivo: ag.filter((x) => x.status === 'semMotivo').length, naoVisitadas: ag.filter((x) => x.status === 'naoVisitado').length,
      cobertura: div(vis, ag.length), efetividade: div(ped, vis) };
  };
  const contaMot = (l) => { const m = new Map(); for (const x of l) if (x.status === 'motivo') m.set(x.motivo, (m.get(x.motivo) || 0) + 1); return m; };
  const motTot = contaMot(linhas); const totMot = soma([...motTot.values()], (x) => x);
  const listaMot = [...motTot.entries()].map(([m, n]) => ({ cod: m, nome: motivos[m] || `Motivo ${m}`, qtd: n, pct: div(n, totMot) })).sort((a, b) => b.qtd - a.qtd);
  const codsVend = [...new Set([...vends.map((v) => v.cod), ...linhas.map((x) => x.vendedor)])];
  const porVendedor = codsVend.map((c) => { const l = linhas.filter((x) => x.vendedor === c); const mm = contaMot(l);
    return { cod: c, codigo: codV.get(c) || c, nome: nomeV.get(c) || `Setor ${c}`, ...resumo(l), motivos: Object.fromEntries(mm) }; })
    .sort((a, b) => (b.agendadas > 0) - (a.agendadas > 0) || (a.efetividade ?? 9) - (b.efetividade ?? 9) || String(a.nome).localeCompare(String(b.nome)));   // todos os vendedores; sem agenda vão para o fim
  return { disponivel: true, periodo: { ini: P.ini, ate: hoje, personalizado: P.personalizado }, geral: resumo(linhas), motivos: listaMot, porVendedor,
    linhas: linhas.sort((a, b) => (b.data > a.data ? 1 : b.data < a.data ? -1 : 0)) };
}

/** Resumo do último dia de venda (para a reunião da manhã e para mandar no WhatsApp). */
function resumoDia(base, opcoes) {
  // período do filtro (De … Até); sem "De", só o dia do "Até"
  const hoje = opcoes.hoje, ini = opcoes.ini && opcoes.ini <= hoje ? opcoes.ini : hoje;
  const pn = painel(base, { ...opcoes, ini: null });   // mês do "Até": meta, projeção, ritmo
  const cod = opcoes.codigos;
  const du = Math.max(1, diasUteis(ini, hoje, cod).length), nMes = pn.periodo.nMes || 1;
  const noPer = base.vendas.filter((x) => x.d >= ini && x.d <= hoje);
  const porV = agrupar(noPer, (x) => x.v);
  const vendedores = pn.vendedores.map((v) => { const l = porV.get(v.cod) || [];
    const val = soma(l, (x) => x.val); const metaP = v.meta ? v.meta / nMes * du : null;
    return { cod: v.cod, codigo: v.codigo, nome: v.nome, guerra: v.guerra, valor: val, pedidos: new Set(l.map((x) => x.n)).size, clientes: new Set(l.map((x) => x.c)).size,
      metaPeriodo: metaP, pctPeriodo: div(val, metaP), bateu: metaP ? val >= metaP : null,
      realizado: v.realizado, meta: v.meta, pctMeta: v.pctMeta, ritmo: v.ritmo, status: v.status, positivacao: v.positivacao };
  }).sort((a, b) => b.valor - a.valor);
  const val = soma(noPer, (x) => x.val), peds = new Set(noPer.map((x) => x.n)).size;
  const e = pn.equipe, metaP = e.meta ? e.meta / nMes * du : null;
  return { ini, hoje, umDia: ini === hoje, diasUteis: du, periodo: pn.periodo,
    noPeriodo: { valor: val, pedidos: peds, clientes: new Set(noPer.map((x) => x.c)).size, ticket: div(val, peds),
      margem: div(val - soma(noPer, (x) => x.custo), val), metaPeriodo: metaP, pctPeriodo: div(val, metaP) },
    mes: { realizado: e.realizado, meta: e.meta, pctMeta: e.pctMeta, projecao: e.projecao, pctProjecao: e.pctProjecao, ritmo: e.ritmo, necessarioDia: e.necessarioDia, positivacao: e.positivacao, positivados: e.positivados, carteira: e.carteira, margem: e.margem },
    vendedores, aFaturar: pn.aFaturar, bloqueados: pn.bloqueados,
    bonificacao: { valor: pn.bonificacao.valor, pct: pn.bonificacao.pct }, devolucao: { valor: pn.devolucao.valor, pct: pn.devolucao.pct },
    alertas: pn.alertas.slice(0, 6).map((a) => ({ nivel: a.nivel, titulo: a.titulo, detalhe: a.detalhe })) };
}

/** Distância em metros entre dois pontos (fórmula de haversine). */
function distancia(a, b) {
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const pontoOk = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
/** Dia da semana no formato do roteiro (SeqVis): 1..7, domingo ou segunda primeiro. */
const diaRot = (d, primeiro) => { const js = new Date(d + 'T00:00:00').getDay(); return primeiro === 'segunda' ? (js === 0 ? 7 : js) : js + 1; };

/** Onde o vendedor estava quando fez o pedido ou registrou a não compra: no ponto do cliente ou longe, dentro ou fora da rota. */
function gps(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, cli, vends } = ctx;
  const cod = opcoes.codigos, hoje = opcoes.hoje, raio = Number(cod.raioGps) || 300;
  const pv = (base.prevendas || []), vis = (base.visitas || []);
  if (!pv.length && !vis.some((v) => v.lat || v.lon) && !base.temGps) return { disponivel: false, periodo: { ini: P.ini, ate: hoje } };
  const motivos = cod.motivosNaoCompra || {};
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const loc = new Map(); for (const g of base.geoClientes || []) if (pontoOk(g.lat, g.lon)) loc.set(g.c, { lat: g.lat, lon: g.lon });
  const agenda = new Set(vis.map((v) => `${v.c}|${v.da}`));
  const rotDias = new Map(); for (const c of base.clientes) if (c.rotDias) rotDias.set(`${c.cod}|${c.ven}`, c.rotDias);
  const naRota = (c, v, d) => { if (agenda.has(`${c}|${d}`)) return true; const r = rotDias.get(`${c}|${v}`); return !!r && r[diaRot(d, cod.diaSemana1) - 1] === '1'; };
  const ev = [];
  const add = (o) => {
    const temGps = pontoOk(o.lat, o.lon); const cl = loc.get(o.c);
    const dist = temGps && cl ? distancia(o, cl) : null;
    const cc = cli.get(o.c) || {};
    ev.push({ ...o, nome: cc.fan || cc.raz || o.c, bairro: cc.bai || '', vendedorNome: nomeV.get(o.v) || `Setor ${o.v}`, vendedorCodigo: codV.get(o.v) || o.v,
      cliLat: cl ? cl.lat : null, cliLon: cl ? cl.lon : null, dist, local: !temGps ? 'semGps' : !cl ? 'semCadastro' : dist <= raio ? 'noPonto' : 'longe',
      rota: naRota(o.c, o.v, o.data) ? 'dentro' : 'fora' });
  };
  for (const x of pv) { const data = x.dv || x.d; if (!data || data < P.ini || data > hoje) continue;
    add({ tipo: 'pedido', c: x.c, v: x.v, data, hora: String(x.hora || '').slice(0, 5), lat: x.lat, lon: x.lon, doc: x.ped || x.pv, motivo: '' }); }
  for (const x of vis) { if (!x.mot || !x.da || x.da < P.ini || x.da > hoje) continue;
    add({ tipo: 'naoCompra', c: x.c, v: x.ven, data: x.dvh ? x.dvh.slice(0, 10) : x.da, hora: x.dvh ? x.dvh.slice(11, 16) : '', lat: x.lat, lon: x.lon, doc: '', motivo: motivos[x.mot] || `Motivo ${x.mot}` }); }
  ev.sort((a, b) => (a.v > b.v ? 1 : a.v < b.v ? -1 : 0) || (a.data > b.data ? 1 : a.data < b.data ? -1 : 0) || (a.hora > b.hora ? 1 : a.hora < b.hora ? -1 : 0));
  const resumo = (l) => {
    const med = l.filter((x) => x.local === 'noPonto' || x.local === 'longe');
    return { eventos: l.length, pedidos: l.filter((x) => x.tipo === 'pedido').length, naoCompra: l.filter((x) => x.tipo === 'naoCompra').length,
      noPonto: l.filter((x) => x.local === 'noPonto').length, longe: l.filter((x) => x.local === 'longe').length, semGps: l.filter((x) => x.local === 'semGps').length,
      semCadastro: l.filter((x) => x.local === 'semCadastro').length, dentro: l.filter((x) => x.rota === 'dentro').length, fora: l.filter((x) => x.rota === 'fora').length,
      pctNoPonto: div(med.filter((x) => x.local === 'noPonto').length, med.length), pctFora: div(l.filter((x) => x.rota === 'fora').length, l.length),
      longePedidos: l.filter((x) => x.local === 'longe' && x.tipo === 'pedido').length };
  };
  // km percorridos por vendedor e dia (entre os pontos em ordem de horário)
  const km = new Map();
  for (const [k, l] of agrupar(ev.filter((x) => pontoOk(x.lat, x.lon)), (x) => `${x.v}|${x.data}`)) {
    let t = 0; for (let i = 1; i < l.length; i++) t += distancia(l[i - 1], l[i]); km.set(k, t / 1000);
  }
  const codsV = [...new Set([...vends.map((v) => v.cod), ...ev.map((x) => x.v)])];
  const porVendedor = codsV.map((c) => { const l = ev.filter((x) => x.v === c); const dias = [...new Set(l.map((x) => x.data))];
    return { cod: c, codigo: codV.get(c) || c, nome: nomeV.get(c) || `Setor ${c}`, ...resumo(l), dias: dias.length, kmMedio: div(soma(dias, (d) => km.get(`${c}|${d}`) || 0), dias.length) }; })
    .sort((a, b) => (b.eventos > 0) - (a.eventos > 0) || (a.pctNoPonto ?? 9) - (b.pctNoPonto ?? 9) || String(a.nome).localeCompare(String(b.nome)));
  return { disponivel: true, raio, periodo: { ini: P.ini, ate: hoje, personalizado: P.personalizado }, geral: resumo(ev), porVendedor,
    clientesComLocal: loc.size, linhas: ev, km: Object.fromEntries(km) };
}

/** Como o ATIVO grava a quantidade: Quant = caixas e QuantUnid = unidades soltas (padrão),
 *  ou QuantUnid = total em unidades. Decide olhando os itens (QutUndPro = unidades por caixa). */
function modoUnidades(vendas) {
  let tot = 0, igual = 0;
  for (const x of vendas) { if (!(x.fp > 1) || !x.qu) continue; tot++; if (Math.abs(x.qu - x.q * x.fp) < 0.01) igual++; }
  return tot >= 10 && igual / tot >= 0.6 ? 'total' : 'soltas';
}
const unidadesDe = (q, qu, f, modo) => (modo === 'total' && qu ? qu : (q || 0) * (f || 1) + (qu || 0));

/** Volume (só embalagem do fornecedor fechada) e ruptura (pré-venda × pedido, mais o corte na conferência). */
function volumeRuptura(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, prod, cli, vendasMes, vends } = ctx;
  const cod = opcoes.codigos, hoje = opcoes.hoje;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const modo = modoUnidades(base.vendas);
  const fatorDe = (pc, fp) => fp > 0 ? fp : ((prod.get(pc) || {}).fat || 1);
  // Volume pelo Fator_HL do cadastro: volumes por unidade de venda (1 = cada unidade vendida é 1 volume; 1/15 = fecha 1 volume a cada 15).
  // Só conta volume inteiro. Sem Fator_HL, usa a embalagem do fornecedor (QutUndFor).
  const volumesDe = (pc, unidades, f) => {
    const pr = prod.get(pc) || {}; const qv = unidades / (f || 1);   // quantidade na unidade de venda
    if (pr.fhl > 0) { const inv = 1 / pr.fhl;   // 0,0667 → caixa de 15 (evita erro de arredondamento do fator)
      if (pr.fhl < 1 && Math.abs(inv - Math.round(inv)) < 0.05) return Math.floor(qv / Math.round(inv) + 1e-9);
      return Math.floor(qv * pr.fhl + 0.005); }
    const pk = pr.packFor > 0 ? pr.packFor : (pr.fat > 0 ? pr.fat : 1); return Math.floor(unidades / pk + 1e-9);
  };
  const embalagemDe = (pc) => { const pr = prod.get(pc) || {};
    if (pr.fhl > 0) return pr.fhl < 1 ? `${fN(Math.round(1 / pr.fhl))} ${pr.un || 'UN'} = 1 vol.` : `1 ${pr.un || 'UN'} = ${fN(pr.fhl, pr.fhl % 1 ? 2 : 0)} vol.`;
    return `${pr.unFor || pr.un || 'UN'}/${fN(pr.packFor > 0 ? pr.packFor : (pr.fat || 1))} (sem Fator HL)`; };
  const itens = vendasMes.map((x) => { const f = fatorDe(x.p, x.fp); const un = unidadesDe(x.q, x.qu, f, modo);
    return { v: x.v, c: x.c, p: x.p, n: x.n, unidades: un, volumes: volumesDe(x.p, un, f), val: x.val }; });
  const aggV = (l) => ({ volumes: soma(l, (x) => x.volumes), unidades: soma(l, (x) => x.unidades), itensSemVolume: l.filter((x) => x.volumes === 0).length,
    pedidos: new Set(l.map((x) => x.n)).size, clientes: new Set(l.map((x) => x.c)).size, valor: soma(l, (x) => x.val) });
  const volEquipe = aggV(itens);
  const volVend = vends.map((v) => { const l = itens.filter((x) => x.v === v.cod); return { cod: v.cod, codigo: codV.get(v.cod) || v.cod, nome: nomeV.get(v.cod) || v.cod, ...aggV(l),
    porCliente: div(soma(l, (x) => x.volumes), new Set(l.map((x) => x.c)).size) }; }).filter((x) => x.unidades > 0).sort((a, b) => b.volumes - a.volumes);
  const volProd = [...agrupar(itens, (x) => x.p).entries()].map(([pc, l]) => { const pr = prod.get(pc) || {};
    return { cod: pc, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', embalagem: embalagemDe(pc),
      ...aggV(l), porVendedor: Object.fromEntries([...agrupar(l, (x) => x.v).entries()].map(([v, lv]) => [v, soma(lv, (x) => x.volumes)])) }; })
    .sort((a, b) => b.volumes - a.volumes);

  // ---- ruptura: pré-venda × pedido
  const ped = new Map(); const pedComItem = new Set();
  for (const r of base.ruptPed || []) { ped.set(`${r.n}|${r.p}`, r); pedComItem.add(r.n); }
  const conferido = new Set((base.ruptPed || []).filter((r) => r.qc > 0).map((r) => r.n));
  const linhas = []; const semPedido = new Map();
  for (const r of base.ruptPv || []) {
    if (!r.d || r.d < P.ini || r.d > hoje) continue;
    const f = (prod.get(r.p) || {}).fat || 1;
    const lancado = unidadesDe(r.q, r.qu, f, modo);
    if (!r.n || !pedComItem.has(r.n)) { const k = r.pv; const o = semPedido.get(k) || { pv: r.pv, d: r.d, v: r.v, c: r.c, valor: 0, n: r.n }; o.valor += (r.q || 0) * (r.preco || 0) + (r.qu || 0) * (r.preco || 0) / f; semPedido.set(k, o); continue; }
    const pi = ped.get(`${r.n}|${r.p}`);
    const noPedido = pi ? unidadesDe(pi.q, pi.qu, f, modo) : 0;
    const atendido = pi && conferido.has(r.n) ? Math.min(noPedido, modo === 'total' ? pi.qc : pi.qc * f + (pi.qu || 0)) : noPedido;
    const naoVirou = Math.max(0, lancado - noPedido), corte = Math.max(0, noPedido - atendido);
    const ruptura = naoVirou + corte;
    if (ruptura <= 0.0001) { linhas.push({ ok: true, v: r.v, lancado, valorLancado: lancado * (r.preco || 0) / f }); continue; }
    const precoUn = (r.preco || 0) / f;
    const cc = cli.get(r.c) || {}, pr = prod.get(r.p) || {};
    linhas.push({ ok: false, pv: r.pv, n: r.n, d: r.d, v: r.v, vendedorNome: nomeV.get(r.v) || r.v, vendedorCodigo: codV.get(r.v) || r.v, c: r.c, cliente: cc.fan || cc.raz || r.c,
      p: r.p, produto: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', fator: f, unidade: pr.un || '',
      lancado, noPedido, atendido, naoVirou, corte, ruptura, valor: ruptura * precoUn, valorLancado: lancado * precoUn, estoque: pr.disp ?? null, estoqueUnid: pr.dispUnid ?? null });
  }
  // corte só conta se a conferência for confiável (mesma régua do quadro de corte do painel)
  const lancTot = soma(linhas, (x) => x.lancado), corteTot = soma(linhas, (x) => x.corte || 0);
  const corteConfiavel = !lancTot || corteTot / lancTot < 0.3;
  if (!corteConfiavel) for (const x of linhas) if (!x.ok) { x.ruptura = x.naoVirou; x.valor = x.naoVirou * (x.valorLancado / (x.lancado || 1)); x.corte = 0; if (x.ruptura <= 0.0001) x.ok = true; }
  const rup = linhas.filter((x) => !x.ok);
  const valLanc = soma(linhas, (x) => x.valorLancado), valRup = soma(rup, (x) => x.valor);
  const rupVend = [...new Set(linhas.map((x) => x.v))].map((v) => { const l = linhas.filter((x) => x.v === v), r = l.filter((x) => !x.ok);
    const vl = soma(l, (x) => x.valorLancado), vr = soma(r, (x) => x.valor);
    return { cod: v, codigo: codV.get(v) || v, nome: nomeV.get(v) || v, lancado: vl, valor: vr, pct: div(vr, vl), itens: r.length, naoVirou: soma(r, (x) => x.naoVirou * (x.valor / (x.ruptura || 1))), corte: soma(r, (x) => x.corte * (x.valor / (x.ruptura || 1))) }; })
    .sort((a, b) => b.valor - a.valor);
  const rupProd = [...agrupar(rup, (x) => x.p).entries()].map(([pc, l]) => ({ cod: pc, nome: l[0].produto, fabricante: l[0].fabricante, fabCod: l[0].fabCod, fator: l[0].fator, unidade: l[0].unidade,
    ruptura: soma(l, (x) => x.ruptura), valor: soma(l, (x) => x.valor), pedidos: new Set(l.map((x) => x.n)).size, clientes: new Set(l.map((x) => x.c)).size, estoque: l[0].estoque, estoqueUnid: l[0].estoqueUnid }))
    .sort((a, b) => b.valor - a.valor);
  return {
    periodo: { ini: P.ini, ate: hoje, personalizado: P.personalizado }, modoUnidades: modo,
    volume: { equipe: volEquipe, porVendedor: volVend, porProduto: volProd },
    ruptura: { corteConfiavel, disponivel: !!(base.temRuptura || (base.ruptPv || []).length), valor: valRup, lancado: valLanc, pct: div(valRup, valLanc), itens: rup.length,
      pedidos: new Set(rup.map((x) => x.n)).size, naoVirou: soma(rupVend, (x) => x.naoVirou), corte: soma(rupVend, (x) => x.corte),
      porVendedor: rupVend, porProduto: rupProd, linhas: rup.sort((a, b) => b.valor - a.valor).slice(0, 3000),
      semPedido: { qtd: semPedido.size, valor: soma([...semPedido.values()], (x) => x.valor) } },
  };
}

/** Volumes de uma linha de venda (mesma regra da tela Volume e ruptura: Fator HL, só volume inteiro). */
function fazVolumes(prod, vendas) {
  const modo = modoUnidades(vendas);
  return (x) => {
    const pr = prod.get(x.p) || {}; const f = x.fp > 0 ? x.fp : (pr.fat || 1);
    const un = unidadesDe(x.q, x.qu, f, modo), qv = un / f;
    if (pr.fhl > 0) { const inv = 1 / pr.fhl;
      if (pr.fhl < 1 && Math.abs(inv - Math.round(inv)) < 0.05) return Math.floor(qv / Math.round(inv) + 1e-9);
      return Math.floor(qv * pr.fhl + 0.005); }
    const pk = pr.packFor > 0 ? pr.packFor : (pr.fat > 0 ? pr.fat : 1); return Math.floor(un / pk + 1e-9);
  };
}

/** Rankings ("os maiores"): clientes, produtos, fabricantes, vendedores, categorias, bairros, pedidos, quem mais cresceu e quem mais caiu. */
function maiores(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, prod, cli, vendasMes, vendasAnt } = ctx;
  const cod = opcoes.codigos;
  const vol = fazVolumes(prod, base.vendas);
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const total = soma(vendasMes, (x) => x.val), temAnt = !!P.antIni;
  const fabDe = (x) => (prod.get(x.p) || {}).fab || '?';
  const catDe = (x) => (prod.get(x.p) || {}).cat || '?';
  const baiDe = (x) => ((cli.get(x.c) || {}).bai || '').trim() || '(sem bairro)';
  // linha de ranking com participação, acumulado (curva ABC), margem, volumes e variação contra o mesmo período anterior
  const ranking = (chave, extra) => {
    const atual = agrupar(vendasMes, chave), ant = temAnt ? agrupar(vendasAnt, chave) : new Map();
    const linhas = [...atual.entries()].map(([k, l]) => { const val = soma(l, (x) => x.val), va = soma(ant.get(k) || [], (x) => x.val), peds = new Set(l.map((x) => x.n)).size;
      return { cod: k, valor: val, participacao: div(val, total), pedidos: peds, clientes: new Set(l.map((x) => x.c)).size, ticket: div(val, peds),
        margem: div(val - soma(l, (x) => x.custo), val), volumes: soma(l, vol), qtd: soma(l, (x) => x.q),
        anterior: temAnt ? va : null, variacao: temAnt ? (va ? val / va - 1 : null) : null, diferenca: temAnt ? val - va : null, ...extra(k, l) }; })
      .sort((a, b) => b.valor - a.valor);
    let ac = 0; linhas.forEach((x, i) => { ac += x.participacao || 0; x.pos = i + 1; x.acumulado = ac; x.curva = ac - (x.participacao || 0) < 0.8 ? 'A' : ac - (x.participacao || 0) < 0.95 ? 'B' : 'C'; });
    return linhas;
  };
  const clientes = ranking((x) => x.c, (k, l) => { const c = cli.get(k) || {}; const v = c.ven || l[0].v;
    return { nome: c.fan || c.raz || k, razao: c.raz || '', bairro: c.bai || '', vendedor: v, vendedorNome: nomeV.get(v) || v, vendedorCodigo: codV.get(v) || v,
      produtos: new Set(l.map((x) => x.p)).size, ultima: l.reduce((m, x) => (x.d > m ? x.d : m), '') }; });
  const portfolio = refMix(base, ctx, opcoes, 'empresa').size;   // mix: produtos que a empresa vendeu (todas as regiões) do início do trimestre até hoje
  const sugTot = sugestaoMesTotais(base, opcoes.hoje);   // pedido sugerido do mês vigente (recompra que falta)
  for (const c of clientes) { c.portfolio = portfolio; c.naoComprados = portfolio - c.produtos; c.mixPct = div(c.produtos, portfolio);
    const sg = sugTot.get(c.cod); c.sugestao = sg ? sg.valor : 0; c.sugestaoItens = sg ? sg.itens : 0; }
  const produtos = ranking((x) => x.p, (k) => { const pr = prod.get(k) || {};
    return { nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', categoria: (cod.categorias || {})[pr.cat] || pr.cat || '', unidade: pr.un || '', estoque: pr.disp ?? null, estoqueUnid: pr.dispUnid ?? null, fator: pr.fat || 1 }; });
  const fabricantes = ranking(fabDe, (k, l) => ({ nome: nomeFab(cod, k), produtos: new Set(l.map((x) => x.p)).size, vendedores: new Set(l.map((x) => x.v)).size }));
  const vendedores = ranking((x) => x.v, (k, l) => ({ nome: nomeV.get(k) || k, codigo: codV.get(k) || k, produtos: new Set(l.map((x) => x.p)).size }));
  const categorias = ranking(catDe, (k, l) => ({ nome: (cod.categorias || {})[k] || (k === '?' ? '(sem categoria)' : k), produtos: new Set(l.map((x) => x.p)).size }));
  const bairros = ranking(baiDe, (k, l) => ({ nome: k, vendedores: new Set(l.map((x) => x.v)).size }));
  const pedidos = [...agrupar(vendasMes, (x) => x.n).values()].map((l) => { const c = cli.get(l[0].c) || {}; const val = soma(l, (x) => x.val);
    return { n: l[0].n, d: l[0].d, cliente: l[0].c, nome: c.fan || c.raz || l[0].c, vendedor: l[0].v, vendedorNome: nomeV.get(l[0].v) || l[0].v, valor: val, itens: new Set(l.map((x) => x.p)).size, volumes: soma(l, vol), margem: div(val - soma(l, (x) => x.custo), val), participacao: div(val, total) }; })
    .sort((a, b) => b.valor - a.valor).slice(0, 300);
  // quem mais cresceu / mais caiu (clientes e produtos), contra o mesmo período anterior
  const mov = (lst, todosAnt, chave, nomeDe) => {
    if (!temAnt) return { cresceram: [], cairam: [] };
    const atuais = new Set(lst.map((x) => x.cod));
    const sumidos = [...agrupar(todosAnt, chave).entries()].filter(([k]) => !atuais.has(k)).map(([k, l]) => ({ cod: k, ...nomeDe(k, l), valor: 0, anterior: soma(l, (x) => x.val), variacao: -1, diferenca: -soma(l, (x) => x.val) }));
    const todos = [...lst.filter((x) => x.anterior !== null), ...sumidos];
    return { cresceram: todos.filter((x) => x.diferenca > 0).sort((a, b) => b.diferenca - a.diferenca).slice(0, 100),
      cairam: todos.filter((x) => x.diferenca < 0).sort((a, b) => a.diferenca - b.diferenca).slice(0, 100) };
  };
  const nomeCli = (k, l) => { const c = cli.get(k) || {}; const v = c.ven || l[0].v; return { nome: c.fan || c.raz || k, bairro: c.bai || '', vendedor: v, vendedorNome: nomeV.get(v) || v, vendedorCodigo: codV.get(v) || v }; };
  const nomeProd = (k) => { const pr = prod.get(k) || {}; return { nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?' }; };
  const conc = (l, n) => soma(l.slice(0, n), (x) => x.participacao || 0);
  return {
    periodo: { ini: P.ini, ate: opcoes.hoje, personalizado: P.personalizado, antIni: P.antIni, antAte: P.antAte }, total, temAnterior: temAnt,
    concentracao: { top10Clientes: conc(clientes, 10), top10Produtos: conc(produtos, 10), top3Fabricantes: conc(fabricantes, 3),
      clientesPara80: clientes.filter((x) => x.curva === 'A').length, totalClientes: clientes.length, produtosPara80: produtos.filter((x) => x.curva === 'A').length, totalProdutos: produtos.length },
    clientes, produtos, fabricantes, vendedores, categorias, bairros, pedidos,
    movClientes: mov(clientes, vendasAnt, (x) => x.c, nomeCli), movProdutos: mov(produtos, vendasAnt, (x) => x.p, nomeProd),
  };
}

/** Mapa: clientes com ponto cadastrado (situação e venda no período) e venda por bairro. */
function mapa(base, opcoes) {
  const ce = clientesEquipe(base, opcoes);
  const loc = new Map(); for (const g of base.geoClientes || []) if (pontoOk(g.lat, g.lon)) loc.set(g.c, [g.lat, g.lon]);
  const nomeCid = (x) => (x.cidade || '').toUpperCase() || '(sem cidade)';
  const pts = ce.linhas.filter((x) => loc.has(x.cod)).map((x) => ({ cod: x.cod, nome: x.nome, bairro: x.bairro, cidade: nomeCid(x), vendedor: x.vendedor, vendedorNome: x.vendedorNome, situacao: x.situacao,
    recompraAtrasada: x.recompraAtrasada, valor: x.noPeriodo, curva: x.curva, dias: x.dias, ultimo: x.ultimo, lat: loc.get(x.cod)[0], lon: loc.get(x.cod)[1] }));
  // onde a equipe atua: todas as cidades da carteira (com ou sem localização no cadastro)
  const cidades = [...agrupar(ce.linhas, nomeCid).entries()].map(([nome, l]) => {
    const g = l.filter((x) => loc.has(x.cod));
    return { nome, clientes: l.length, noMapa: g.length, semLocal: l.length - g.length, positivados: l.filter((x) => x.situacao === 'positivado').length,
      nunca: l.filter((x) => x.situacao === 'nunca').length, inativos: l.filter((x) => x.situacao === 'inativo').length, valor: soma(l, (x) => x.noPeriodo),
      vendedores: [...new Set(l.map((x) => x.vendedorNome))].slice(0, 6), ...(() => {
        // centro da cidade: pelos clientes com localização; sem nenhum, pelo cadastro do IBGE (só para o mapa ir até lá)
        const ref = coordCidade((l.find((x) => x.ibge) || {}).ibge, (l.find((x) => x.uf) || {}).uf, nome);
        if (g.length) return { lat: soma(g, (x) => loc.get(x.cod)[0]) / g.length, lon: soma(g, (x) => loc.get(x.cod)[1]) / g.length, centro: ref };
        return { lat: ref ? ref[0] : null, lon: ref ? ref[1] : null, aproximado: !!ref, centro: ref };
      })() };
  }).sort((a, b) => b.clientes - a.clientes);
  const capital = (cidades.find((c) => /MANAUS/.test(c.nome)) || (base.regiao ? {} : cidades[0]) || {}).nome || null;
  // cliente com o ponto a mais de 40 km do centro da cidade dele: localização provavelmente errada no cadastro
  const centroDe = new Map(cidades.map((c) => [c.nome, c.centro]));
  for (const x of pts) { const ce2 = centroDe.get(x.cidade); const d = ce2 ? distancia({ lat: x.lat, lon: x.lon }, { lat: ce2[0], lon: ce2[1] }) : null; x.distCidade = d === null ? null : Math.round(d / 100) / 10; x.foraDaCidade = !!(d !== null && d > 40000); }
  for (const c of cidades) {
    const fora = pts.filter((x) => x.cidade === c.nome && x.foraDaCidade).length; c.localErrado = fora;
  }
  const bairros = [...agrupar(pts, (x) => (x.bairro || '').trim() || '(sem bairro)').entries()].map(([b, l]) => ({ nome: b, clientes: l.length, positivados: l.filter((x) => x.situacao === 'positivado').length,
    valor: soma(l, (x) => x.valor), lat: soma(l, (x) => x.lat) / l.length, lon: soma(l, (x) => x.lon) / l.length })).sort((a, b) => b.valor - a.valor);
  // por cidade × vendedor: quem atende cada região e quantos clientes dele estão no mapa
  const foraSet = new Set(pts.filter((x) => x.foraDaCidade).map((x) => x.cod));
  const cidVend = [...agrupar(ce.linhas, (x) => `${nomeCid(x)}|${x.vendedor}`).values()].map((l) => ({ cidade: nomeCid(l[0]), vendedor: l[0].vendedor, vendedorNome: l[0].vendedorNome,
    vendedorCodigo: l[0].vendedorCodigo, clientes: l.length, noMapa: l.filter((x) => loc.has(x.cod) && !foraSet.has(x.cod)).length, fora: l.filter((x) => foraSet.has(x.cod)).length,
    semLocal: l.filter((x) => !loc.has(x.cod)).length, positivados: l.filter((x) => x.situacao === 'positivado').length, nunca: l.filter((x) => x.situacao === 'nunca').length,
    inativos: l.filter((x) => x.situacao === 'inativo').length, valor: soma(l, (x) => x.noPeriodo) }));
  return { periodo: ce.periodo, clientes: pts, semLocal: ce.linhas.length - pts.length, totalCarteira: ce.linhas.length, bairros, cidades, capital, cidVend,
    vendedores: ce.porVendedor.map((v) => ({ cod: v.cod, codigo: v.codigo, nome: v.nome })) };
}

/** Resultado de uma campanha: o que foi vendido dos fabricantes/produtos dela no período, por vendedor, produto e cliente (sell-out). */
function campanha(base, opcoes, cp) {
  const hoje = opcoes.hoje, ate = cp.fim < hoje ? cp.fim : hoje;
  const cod = opcoes.codigos;
  const prod = new Map(base.produtos.map((p) => [p.cod, p]));
  const cli = new Map(base.clientes.map((c) => [c.cod, c]));
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const fabs = new Set(cp.fabricantes || []), prods = new Set(cp.produtos || []), vends = new Set(cp.vendedores || []);
  const entra = (x) => (prods.has(x.p) || fabs.has((prod.get(x.p) || {}).fab)) && (!vends.size || vends.has(x.v));
  const l = base.vendas.filter((x) => x.d >= cp.ini && x.d <= ate && entra(x));
  const vol = fazVolumes(prod, base.vendas);
  const agg = (ls) => ({ valor: soma(ls, (x) => x.val), volumes: soma(ls, vol), qtd: soma(ls, (x) => x.q), clientes: new Set(ls.map((x) => x.c)).size, pedidos: new Set(ls.map((x) => x.n)).size });
  const r = agg(l);
  const diasTot = Math.max(1, diasUteis(cp.ini, cp.fim, cod).length), diasPas = Math.min(diasTot, diasUteis(cp.ini, ate, cod).length);
  const pctTempo = diasPas / diasTot;
  const pct = (v, m) => (m ? v / m : null);
  const participantes = vends.size ? [...vends] : [...new Set([...base.vendedores.map((v) => v.cod).filter((c) => base.clientes.some((x) => x.ven === c)), ...l.map((x) => x.v)])];
  const n = participantes.length || 1;
  const porVendedor = participantes.map((v) => { const lv = l.filter((x) => x.v === v); const a = agg(lv);
    return { cod: v, codigo: codV.get(v) || v, nome: nomeV.get(v) || v, ...a,
      pctPositivacao: pct(a.clientes, cp.metaPositivacao && cp.metaPositivacao / n), pctValor: pct(a.valor, cp.metaValor && cp.metaValor / n), pctVolume: pct(a.volumes, cp.metaVolume && cp.metaVolume / n) }; })
    .sort((a, b) => b.valor - a.valor);
  const porProduto = [...agrupar(l, (x) => x.p).entries()].map(([p, lp]) => { const pr = prod.get(p) || {}; return { cod: p, nome: pr.des || '(sem cadastro)', fabricante: nomeFab(cod, pr.fab), ...agg(lp) }; }).sort((a, b) => b.valor - a.valor);
  const sellout = [...agrupar(l, (x) => `${x.c}|${x.p}`).values()].map((lx) => { const c = cli.get(lx[0].c) || {}, pr = prod.get(lx[0].p) || {};
    return { cliente: lx[0].c, nome: c.fan || c.raz || lx[0].c, razao: c.raz || '', bairro: c.bai || '', vendedorNome: nomeV.get(lx[0].v) || lx[0].v, produto: lx[0].p, descricao: pr.des || '', fabricante: nomeFab(cod, pr.fab), ...agg(lx) }; })
    .sort((a, b) => b.valor - a.valor);
  return { ...cp, ate, diasTot, diasPas, pctTempo, encerrada: cp.fim < hoje, naoComecou: cp.ini > hoje, resultado: r,
    pctPositivacao: pct(r.clientes, cp.metaPositivacao), pctValor: pct(r.valor, cp.metaValor), pctVolume: pct(r.volumes, cp.metaVolume),
    fabricantesNomes: (cp.fabricantes || []).map((f) => nomeFab(cod, f)), porVendedor, porProduto, sellout };
}

/** Plano de ação: progresso de cada ação (quantos clientes combinados já compraram depois da data da ação). */
function acoesComProgresso(base, lista, hoje) {
  const cli = new Map(base.clientes.map((c) => [c.cod, c]));
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const compras = new Map(); for (const x of base.vendas) { const d = compras.get(x.c); if (!d || x.d > d.ult) compras.set(x.c, { ult: x.d }); }
  const porCli = agrupar(base.vendas, (x) => x.c);
  return lista.map((a) => {
    const cs = (a.clientes || []).map((c) => { const l = (porCli.get(c) || []).filter((x) => x.d >= a.criadaEm);
      return { cod: c, nome: (cli.get(c) || {}).fan || (cli.get(c) || {}).raz || c, comprou: l.length > 0, valor: soma(l, (x) => x.val), quando: l.length ? l.reduce((m, x) => (x.d < m ? x.d : m), l[0].d) : null }; });
    const feitos = cs.filter((c) => c.comprou).length;
    return { ...a, vendedorNome: nomeV.get(a.vendedor) || a.vendedor, clientesInfo: cs, feitos, total: cs.length, progresso: cs.length ? feitos / cs.length : null,
      valorGerado: soma(cs, (c) => c.valor), vencida: a.status === 'aberta' && !!a.prazo && a.prazo < hoje, diasParaPrazo: a.prazo ? diasEntre(hoje, a.prazo) : null };
  }).sort((a, b) => (a.status === 'aberta' ? 0 : 1) - (b.status === 'aberta' ? 0 : 1) || String(a.prazo || '9').localeCompare(String(b.prazo || '9')));
}

/** Oportunidades da equipe: clientes com recompra atrasada e, para cada cliente, o que os parecidos compram e ele não. */
function oportunidades(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { prod, cli, vends } = ctx;
  const hoje = opcoes.hoje, cod = opcoes.codigos;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const meus = new Set(vends.map((v) => v.cod));
  const naCarteira = (c) => { const x = cli.get(c); return x && (!meus.size || meus.has(x.ven)); };
  const ini90 = iso(new Date(new Date(hoje + 'T00:00:00').getTime() - 90 * 864e5));
  const v90 = base.vendas.filter((x) => x.d >= ini90 && x.d <= hoje);
  const porCli = agrupar(v90, (x) => x.c);
  const gasto = [...porCli].map(([c, l]) => ({ c, g: soma(l, (x) => x.val), prods: new Map([...agrupar(l, (x) => x.p)].map(([p, lp]) => [p, soma(lp, (x) => x.val)])) })).sort((a, b) => a.g - b.g);
  const info = (c) => { const x = cli.get(c) || {}; return { cod: c, nome: x.fan || x.raz || c, bairro: x.bai || '', vendedor: x.ven, vendedorNome: nomeV.get(x.ven) || x.ven || '—', vendedorCodigo: codV.get(x.ven) || x.ven || '' }; };
  // sugestões: até 150 clientes de gasto mais próximo (entre metade e o dobro)
  const sugestoes = [];
  gasto.forEach((me, i) => {
    if (!naCarteira(me.c)) return;
    const pares = [];
    for (let d = 1; pares.length < 150 && (i - d >= 0 || i + d < gasto.length); d++) {
      for (const j of [i - d, i + d]) { const o = gasto[j]; if (o && o.g >= me.g / 2 && o.g <= me.g * 2) pares.push(o); }
      if ((i - d < 0 || gasto[i - d].g < me.g / 2) && (i + d >= gasto.length || gasto[i + d].g > me.g * 2)) break;
    }
    if (pares.length < 5) return;
    const conta = new Map(), val = new Map();
    for (const o of pares) for (const [p, v] of o.prods) if (!me.prods.has(p)) { conta.set(p, (conta.get(p) || 0) + 1); val.set(p, (val.get(p) || 0) + v); }
    const l = [...conta].filter(([, n]) => n / pares.length >= 0.4).map(([p, n]) => ({ cod: p, nome: (prod.get(p) || {}).des || p, penetracao: n / pares.length, mensal: val.get(p) / n / 3 }))
      .sort((a, b) => b.penetracao - a.penetracao).slice(0, 5);
    if (l.length) sugestoes.push({ ...info(me.c), mediaMensal: me.g / 3, produtos: l, potencial: soma(l, (x) => x.mensal) });
  });
  const rcp = recompras(base.vendas, hoje);
  const media3 = new Map(gasto.map((x) => [x.c, x.g / 3]));
  const atrasados = [...rcp].filter(([c, r]) => r.atrasado && naCarteira(c)).map(([c, r]) => ({ ...info(c), ...r, mediaMensal: media3.get(c) || 0 }))
    .sort((a, b) => b.mediaMensal - a.mediaMensal);
  const porVendedor = [...new Set([...atrasados, ...sugestoes].map((x) => x.vendedor))].map((v) => ({ cod: v, nome: nomeV.get(v) || v, codigo: codV.get(v) || v,
    atrasados: atrasados.filter((x) => x.vendedor === v).length, valorAtrasado: soma(atrasados.filter((x) => x.vendedor === v), (x) => x.mediaMensal),
    comSugestao: sugestoes.filter((x) => x.vendedor === v).length, potencial: soma(sugestoes.filter((x) => x.vendedor === v), (x) => x.potencial) })).sort((a, b) => b.potencial + b.valorAtrasado - a.potencial - a.valorAtrasado);
  return { hoje, atrasados, sugestoes: sugestoes.sort((a, b) => b.potencial - a.potencial), porVendedor,
    totalAtrasado: soma(atrasados, (x) => x.mediaMensal), totalPotencial: soma(sugestoes, (x) => x.potencial) };
}


// ============================================================ INADIMPLÊNCIA (títulos vencidos por idade)
const FAIXAS = [['1-30', 1, 30], ['31-60', 31, 60], ['61-90', 61, 90], ['90+', 91, 1e9]];
function inadimplencia(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { cli, vendasMes, vends } = ctx; const hoje = opcoes.hoje;
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const daEquipe = new Set(base.clientes.map((c) => c.cod));
  const titulos = (base.receber || []).filter((t) => daEquipe.has(t.c)).map((t) => {
    const dv = t.dv ? String(t.dv).slice(0, 10) : null; const atraso = dv ? diasEntre(dv, hoje) : 0;
    const c = cli.get(t.c) || {};
    return { c: t.c, cliente: c.fan || c.raz || t.c, v: c.ven || t.v, de: t.de ? String(t.de).slice(0, 10) : null, dv, val: Number(t.val) || 0, atraso, prot: !!t.prot,
      faixa: atraso > 0 ? (FAIXAS.find(([, a, b]) => atraso >= a && atraso <= b) || [])[0] : null };
  });
  const vencidos = titulos.filter((t) => t.atraso > 0);
  const aVencer = titulos.filter((t) => t.atraso <= 0);
  const faixas = (l) => Object.fromEntries(FAIXAS.map(([f]) => [f, soma(l.filter((t) => t.faixa === f), (t) => t.val)]));
  const total = soma(titulos, (t) => t.val), totVenc = soma(vencidos, (t) => t.val);
  const venc30 = new Set(vencidos.filter((t) => t.atraso > 30).map((t) => t.c));
  // vendeu no período para quem já tinha título vencido há mais de 30 dias
  const vendaRisco = [...agrupar(vendasMes.filter((x) => venc30.has(x.c)), (x) => x.c).entries()].map(([c, l]) => {
    const tv = vencidos.filter((t) => t.c === c); const cc = cli.get(c) || {};
    return { c, cliente: cc.fan || cc.raz || c, v: l[0].v, vendedor: nomeV.get(l[0].v) || l[0].v, vendido: soma(l, (x) => x.val), pedidos: new Set(l.map((x) => x.n)).size,
      vencido: soma(tv, (t) => t.val), maiorAtraso: Math.max(...tv.map((t) => t.atraso)) };
  }).sort((a, b) => b.vencido - a.vencido);
  const porV = agrupar(vencidos, (t) => t.v);
  const vendaV = agrupar(vendasMes, (x) => x.v);
  const porVendedor = vends.map((v) => { const l = porV.get(v.cod) || []; const vendido = soma(vendaV.get(v.cod) || [], (x) => x.val);
    const carteira = titulos.filter((t) => t.v === v.cod);
    return { cod: v.cod, codigo: codV.get(v.cod), nome: nomeV.get(v.cod), vencido: soma(l, (t) => t.val), clientes: new Set(l.map((t) => t.c)).size, titulos: l.length,
      emAberto: soma(carteira, (t) => t.val), pctVencido: div(soma(l, (t) => t.val), soma(carteira, (t) => t.val)), faixas: faixas(l), vendido,
      vendaRisco: soma(vendaRisco.filter((x) => x.v === v.cod), (x) => x.vendido) }; })
    .sort((a, b) => b.vencido - a.vencido);
  const porCliente = [...agrupar(vencidos, (t) => t.c).entries()].map(([c, l]) => ({ c, cliente: l[0].cliente, v: l[0].v, vendedor: nomeV.get(l[0].v) || l[0].v,
    vencido: soma(l, (t) => t.val), titulos: l.length, maiorAtraso: Math.max(...l.map((t) => t.atraso)), protestado: l.some((t) => t.prot), faixas: faixas(l) }))
    .sort((a, b) => b.vencido - a.vencido);
  return { hoje, total, vencido: totVenc, aVencer: soma(aVencer, (t) => t.val), pctVencido: div(totVenc, total), faixas: faixas(vencidos),
    clientesVencidos: porCliente.length, porVendedor, porCliente: porCliente.slice(0, 500), vendaRisco: vendaRisco.slice(0, 300), totalVendaRisco: soma(vendaRisco, (x) => x.vendido) };
}

// ============================================================ ESTOQUE × VENDA (giro e cobertura)
// lotes em ordem de vencimento (o que vence antes vende antes): em que dia cada lote acaba no ritmo atual e se vence antes disso
function lotesComRisco(lotes, giroDia, hoje) {
  if (!Array.isArray(lotes) || !lotes.length) return [];
  let acum = 0;
  return lotes.map((l) => {
    if (l.q !== null && l.q !== undefined && l.q <= 0) return { ...l, dias: diasEntre(hoje, l.venc), acabaEm: null, risco: false, semSaldo: true };   // lote zerado: só informa
    const dias = diasEntre(hoje, l.venc);
    if (l.q !== null && l.q !== undefined) acum += l.q;
    const acabaEm = giroDia > 0 && l.q !== null && l.q !== undefined ? acum / giroDia : null;   // dias até vender este lote (e os anteriores)
    return { ...l, dias, acabaEm, risco: dias < 0 || (acabaEm !== null ? acabaEm > dias : giroDia <= 0 && dias <= 60) };
  });
}
function riscoDeVencer(pr, disp, giroDia, cobertura, hoje) {
  if (disp <= 0 || !pr.venc) return false;
  const L = lotesComRisco(pr.lotes, giroDia, hoje);
  if (L.length) return L.some((l) => l.risco);
  const d = diasEntre(hoje, pr.venc);
  return d < 0 || (cobertura !== null && cobertura > d) || (cobertura === null && d <= 60);
}
function estoque(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const cod = opcoes.codigos, hoje = opcoes.hoje;
  const ini60 = iso(new Date(new Date(hoje + 'T00:00:00').getTime() - 59 * 864e5));
  const v60 = base.vendas.filter((x) => x.d >= ini60 && x.d <= hoje);
  const porP = agrupar(v60, (x) => x.p);
  const ultVenda = new Map(); for (const x of base.vendas) if (!ultVenda.has(x.p) || x.d > ultVenda.get(x.p)) ultVenda.set(x.p, x.d);
  const linhas = base.produtos.map((pr) => {
    const l = porP.get(pr.cod) || []; const q60 = soma(l, (x) => x.q);
    const mediaDia = q60 / 60; const dd = Number(pr.dd) || 0;
    const giroDia = mediaDia > 0 ? mediaDia : dd;   // venda média dos últimos 60 dias (ou a demanda diária do cadastro)
    const disp = Number(pr.disp) || 0;
    // a quantidade dos sub-locais vem na unidade do banco: divide pelo fator da unidade de venda (igual ao estoque)
    const fat = Number(pr.fat) || 1;
    const lotesU = (pr.lotes || []).map((x) => ({ ...x, qUnid: x.q, q: x.q === null || x.q === undefined ? null : x.q / fat }));
    const custoUn = div(soma(l, (x) => x.custo), q60) || 0;
    const cobertura = giroDia > 0 ? disp / giroDia : null;
    const ult = ultVenda.get(pr.cod) || null;
    let st;
    if (disp <= 0 && giroDia > 0) st = 'falta';
    else if (disp > 0 && !q60) st = 'parado';
    else if (cobertura !== null && cobertura < 7) st = 'vaiFaltar';
    else if (cobertura !== null && cobertura > 90) st = 'excesso';
    else if (disp > 0) st = 'ok'; else st = 'semEstoque';
    return { cod: pr.cod, nome: pr.des || pr.cod, fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', disp, un: pr.un || '', vendido60: q60, valor60: soma(l, (x) => x.val),
      mediaDia: giroDia, cobertura, ultimaVenda: ult, diasSemVenda: ult ? diasEntre(ult, hoje) : null, valorEstoque: disp > 0 ? disp * custoUn : 0, status: st,
      // vencimento (tabela de sublocais): dias até vencer (negativo = já venceu) e se o estoque não vende antes de vencer
      // coluna = ÚLTIMO vencimento; o risco olha os lotes (o que vence antes sai primeiro)
      venc: pr.venc || null, diasVenc: pr.venc ? diasEntre(hoje, pr.venc) : null,
      vencProx: pr.vencProx || pr.venc || null, diasVencProx: (pr.vencProx || pr.venc) ? diasEntre(hoje, pr.vencProx || pr.venc) : null,
      custoUn, fator: fat, dispUnid: pr.dispUnid ?? null, estUnid: pr.estUnid ?? null, est: pr.estUnid === undefined || pr.estUnid === null ? null : pr.estUnid / fat, lotes: lotesComRisco(lotesU, giroDia, hoje),
      riscoVenc: riscoDeVencer({ ...pr, lotes: lotesU }, disp, giroDia, cobertura, hoje) };
  }).filter((x) => x.disp > 0 || x.vendido60 > 0);
  const conta = (st) => linhas.filter((x) => x.status === st);
  const ordem = { falta: 0, vaiFaltar: 1, parado: 2, excesso: 3, ok: 4, semEstoque: 5 };
  return { hoje, produtos: linhas.sort((a, b) => ordem[a.status] - ordem[b.status] || b.valor60 - a.valor60).slice(0, 3000),
    resumo: { falta: conta('falta').length, vaiFaltar: conta('vaiFaltar').length, parado: conta('parado').length, excesso: conta('excesso').length, ok: conta('ok').length,
      valorParado: soma(conta('parado'), (x) => x.valorEstoque), valorExcesso: soma(conta('excesso'), (x) => x.valorEstoque),
      vendaPerdidaDia: soma(conta('falta'), (x) => x.mediaDia * div(x.valor60, x.vendido60 || 1)),
      vencidos: linhas.filter((x) => x.disp > 0 && x.diasVencProx !== null && x.diasVencProx < 0).length,
      vence30: linhas.filter((x) => x.disp > 0 && x.diasVencProx !== null && x.diasVencProx >= 0 && x.diasVencProx <= 30).length,
      riscoVenc: linhas.filter((x) => x.riscoVenc).length, valorRiscoVenc: soma(linhas.filter((x) => x.riscoVenc), (x) => x.valorEstoque) },
    temVencimento: !!base.temVencimento || base.produtos.some((x) => x.venc) };
}

// ============================================================ CANAL / RAMO DO CLIENTE (Tipo de PDV e Categoria do cadastro)
function canais(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { cli, vendasMes, vends } = ctx; const cod = opcoes.codigos;
  const nomes = { pdv: cod.tiposPdv || {}, cat: cod.categoriasCli || {} };
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const pm = parametrosMargem(cod);
  const montar = (campo) => {
    const nome = (k) => (k ? nomes[campo][k] || k : 'Sem informação');
    const carteira = agrupar([...cli.values()], (c) => c[campo] || '');
    const vend = agrupar(vendasMes, (x) => (cli.get(x.c) || {})[campo] || '');
    const tot = soma(vendasMes, (x) => x.val);
    const grupos = [...new Set([...carteira.keys(), ...vend.keys()])].map((k) => {
      const l = vend.get(k) || []; const val = soma(l, (x) => x.val); const peds = agrupar(l, (x) => x.n);
      const cart = (carteira.get(k) || []).length; const posit = new Set(l.map((x) => x.c)).size;
      return { cod: k, nome: nome(k), clientes: cart, positivados: posit, positivacao: div(posit, cart), valor: val, participacao: div(val, tot), pedidos: peds.size,
        ticket: div(val, peds.size), mix: div(soma([...peds.values()], (pl) => new Set(pl.map((x) => x.p)).size), peds.size),
        margem: div(val - soma(l, (x) => x.custo), val), contribuicao: contribuicao(l, ctx.ops, pm).contribuicao };
    }).sort((a, b) => b.valor - a.valor);
    // vendedor × canal: positivação de cada vendedor em cada canal
    const top = grupos.slice(0, 8).map((g) => g.cod);
    const matriz = vends.map((v) => {
      const cartV = [...cli.values()].filter((c) => c.ven === v.cod); const vl = vendasMes.filter((x) => x.v === v.cod);
      return { cod: v.cod, nome: nomeV.get(v.cod), celulas: top.map((k) => { const cc = cartV.filter((c) => (c[campo] || '') === k).length;
        const pos = new Set(vl.filter((x) => ((cli.get(x.c) || {})[campo] || '') === k).map((x) => x.c)).size;
        return { clientes: cc, positivados: pos, positivacao: div(pos, cc), valor: soma(vl.filter((x) => ((cli.get(x.c) || {})[campo] || '') === k), (x) => x.val) }; }) };
    });
    return { grupos, colunas: top.map((k) => ({ cod: k, nome: nome(k) })), matriz };
  };
  return { tipoPdv: montar('pdv'), categoria: montar('cat') };
}

// ============================================================ EVOLUÇÃO SEMANAL (mapa de calor vendedor × semana)
function semanal(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { vends } = ctx; const hoje = opcoes.hoje;
  const d0 = new Date(hoje + 'T00:00:00'); const seg = new Date(d0.getTime() - ((d0.getDay() + 6) % 7) * 864e5);
  const semanas = []; for (let k = 11; k >= 0; k--) { const a = new Date(seg.getTime() - k * 7 * 864e5); const b = new Date(a.getTime() + 6 * 864e5); semanas.push({ ini: iso(a), fim: iso(b) > hoje ? hoje : iso(b), atual: k === 0 }); }
  const ini = semanas[0].ini;
  const l = base.vendas.filter((x) => x.d >= ini && x.d <= hoje);
  const semDe = (d) => semanas.findIndex((s) => d >= s.ini && d <= s.fim);
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const linha = (lista) => semanas.map((s, i) => { const x = lista.filter((y) => semDe(y.d) === i); return { valor: soma(x, (y) => y.val), pedidos: new Set(x.map((y) => y.n)).size, clientes: new Set(x.map((y) => y.c)).size }; });
  const porV = agrupar(l, (x) => x.v);
  const vendedores = vends.map((v) => { const sem = linha(porV.get(v.cod) || []); const cheias = sem.slice(0, -1).map((x) => x.valor);
    const media = cheias.length ? soma(cheias, (x) => x) / cheias.length : 0;
    const ult4 = cheias.slice(-4), ant4 = cheias.slice(-8, -4);
    return { cod: v.cod, nome: nomeV.get(v.cod), semanas: sem, media, tendencia: div(soma(ult4, (x) => x) - soma(ant4, (x) => x), soma(ant4, (x) => x)) }; })
    .sort((a, b) => b.media - a.media);
  // em que semana do mês cada vendedor vende (últimos 3 meses fechados): quem empurra tudo para o fim do mês
  const ini3 = ctx.P.ini3, fim3 = iso(new Date(new Date(ctx.P.ini + 'T00:00:00').getTime() - 864e5));
  const l3 = base.vendas.filter((x) => x.d >= ini3 && x.d <= fim3);
  const semMes = (d) => Math.min(4, Math.floor((Number(d.slice(8, 10)) - 1) / 7));   // 0..4 (dias 1-7, 8-14, 15-21, 22-28, 29+)
  const ritmoMes = vends.map((v) => { const x = l3.filter((y) => y.v === v.cod); const tot = soma(x, (y) => y.val);
    const partes = [0, 1, 2, 3, 4].map((k) => div(soma(x.filter((y) => semMes(y.d) === k), (y) => y.val), tot));
    return { cod: v.cod, nome: nomeV.get(v.cod), partes, fimDeMes: (partes[3] || 0) + (partes[4] || 0) }; }).filter((x) => x.partes.some((p) => p)).sort((a, b) => b.fimDeMes - a.fimDeMes);
  return { semanas, equipe: linha(l), vendedores, ritmoMes, periodoRitmo: { ini: ini3, fim: fim3 } };
}

// ============================================================ HORÁRIO DE TRABALHO (pela hora da pré-venda/visita do SFA)
function horario(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, vends } = ctx; const hoje = opcoes.hoje;
  const hm = (h) => { const m = String(h || '').match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  // atendimentos com hora: pré-vendas (HoraVisita) + visitas da agenda (hora em DataVisita, quando o celular grava)
  const l = [...(base.prevendas || []).map((x) => ({ v: x.v, ped: x.ped, tipo: 'pv', dia: String(x.dv || x.d || '').slice(0, 10), min: hm(x.hora) })),
    ...(base.visitas || []).filter((x) => x.dvh && !/ 00:00/.test(x.dvh)).map((x) => ({ v: x.ven, ped: null, tipo: 'vis', dia: String(x.dvh).slice(0, 10), min: hm(String(x.dvh).slice(11, 16)) }))]
    .filter((x) => x.v && x.min !== null && x.min > 0 && x.dia >= P.ini && x.dia <= hoje);
  if (!l.length) return { disponivel: false, periodo: { ini: P.ini, ate: hoje } };
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const fmt = (m) => { if (m === null || m === undefined || Number.isNaN(m)) return null; const t = Math.round(m); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  const porV = agrupar(l, (x) => x.v);
  const vendedores = vends.map((v) => {
    const x = porV.get(v.cod) || []; if (!x.length) return { cod: v.cod, nome: nomeV.get(v.cod), dias: 0 };
    const dias = [...agrupar(x, (y) => y.dia).entries()].map(([d, dl]) => { const ms = dl.map((y) => y.min); const a = Math.min(...ms), b = Math.max(...ms);
      return { dia: d, primeiro: fmt(a), ultimo: fmt(b), horas: dl.length > 1 ? (b - a) / 60 : null, atendimentos: dl.length, comPedido: dl.filter((y) => y.ped && String(y.ped).trim() && String(y.ped).trim() !== '0').length, _a: a, _b: b }; })
      .sort((a, b) => b.dia.localeCompare(a.dia));
    const med = (f) => soma(dias, f) / dias.length;
    const comHoras = dias.filter((d) => d.horas !== null);
    return { cod: v.cod, nome: nomeV.get(v.cod), dias: dias.length, mediaPrimeiro: fmt(med((d) => d._a)), mediaUltimo: fmt(med((d) => d._b)), mediaHoras: comHoras.length ? soma(comHoras, (d) => d.horas) / comHoras.length : null,
      atendimentosDia: med((d) => d.atendimentos), porHora: comHoras.length ? div(soma(comHoras, (d) => d.atendimentos), soma(comHoras, (d) => Math.max(1, d.horas))) : null,
      diasTarde: dias.filter((d) => d._a > 9 * 60).length, diasCedo: dias.filter((d) => d._b < 16 * 60).length,
      ultimosDias: dias.slice(0, 10).map(({ _a, _b, ...r }) => r) };
  }).sort((a, b) => (b.dias ? 1 : 0) - (a.dias ? 1 : 0) || String(a.mediaPrimeiro || '99').localeCompare(String(b.mediaPrimeiro || '99')));
  const porHora = Array.from({ length: 24 }, (_, h) => l.filter((x) => Math.floor(x.min / 60) === h).length);
  return { disponivel: true, periodo: { ini: P.ini, ate: hoje }, vendedores, porHora, total: l.length, prevendas: l.filter((x) => x.tipo === 'pv').length, visitas: l.filter((x) => x.tipo === 'vis').length };
}


// ============================================================ VENDEDOR × FABRICANTE: pré-venda, pedido e devoluções
/** Para cada vendedor, quanto foi lançado na pré-venda, quanto virou pedido faturado e quanto voltou (devolução), por fabricante.
 *  Pré-venda = PrevendasItens (quantidade × preço) com data no período. Pedido = itens dos pedidos de venda faturados. Devolução = itens de pedidos de devolução. */
function vendedorFabricante(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, vendasMes, vends } = ctx; const cod = opcoes.codigos, hoje = opcoes.hoje;
  const fabDe = new Map(base.produtos.map((p) => [p.cod, p.fab || '?']));
  const noPer = (d) => { const x = String(d || '').slice(0, 10); return x >= P.ini && x <= hoje; };
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const tab = {};   // tab[v][fab] = { pv, ped, dev }
  const somar = (v, p, campo, val) => { if (!v || !val) return; const f = fabDe.get(p) || '?'; ((tab[v] = tab[v] || {})[f] = tab[v][f] || { pv: 0, ped: 0, dev: 0 })[campo] += val; };
  for (const x of base.ruptPv || []) if (noPer(x.d)) somar(x.v, x.p, 'pv', (Number(x.q) || 0) * (Number(x.preco) || 0));
  for (const x of vendasMes) somar(x.v, x.p, 'ped', x.val);
  for (const x of base.devItens || []) if (noPer(x.d)) somar(x.v, x.p, 'dev', Number(x.val) || 0);
  const lista = new Set(vends.map((v) => v.cod));
  const totFab = {};
  for (const [v, fs] of Object.entries(tab)) if (lista.has(v)) for (const [f, t] of Object.entries(fs)) { const a = (totFab[f] = totFab[f] || { pv: 0, ped: 0, dev: 0 }); a.pv += t.pv; a.ped += t.ped; a.dev += t.dev; }
  const fabricantes = Object.entries(totFab).map(([f, t]) => ({ cod: f, nome: nomeFab(cod, f), ...t })).sort((a, b) => (b.ped + b.pv) - (a.ped + a.pv));
  const vendedores = vends.map((v) => ({ cod: v.cod, codigo: codV.get(v.cod), nome: nomeV.get(v.cod), fab: tab[v.cod] || {} }));
  return { periodo: { ini: P.ini, ate: hoje }, temPrevenda: !!base.temRuptura, temDevItens: Array.isArray(base.devItens), fabricantes, vendedores };
}


// ============================================================ METAS: histórico para montar o próximo ciclo e acompanhamento
const mesAdd = (ym, k) => { const [a, m] = ym.split('-').map(Number); const d = new Date(a, m - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** Números de referência por vendedor para sugerir a meta do mês "alvo": últimos 3 meses, ano anterior, meta anterior e quanto bateu. */
function historicoMetas(base, opcoes, alvo, metasAnt) {
  const ctx = preparar(base, opcoes);
  const { P, vends, prod } = ctx; const hoje = opcoes.hoje, mesHoje = hoje.slice(0, 7);
  const vol = fazVolumes(prod, base.vendas);
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const hist = new Map(); for (const h of base.historico) hist.set(`${h.v}|${h.a}-${String(h.m).padStart(2, '0')}`, (hist.get(`${h.v}|${h.a}-${String(h.m).padStart(2, '0')}`) || 0) + Number(h.val || 0));
  const meses = [mesAdd(alvo, -1), mesAdd(alvo, -2), mesAdd(alvo, -3)].filter((m) => m <= mesHoje);
  const ini = base.vendas.reduce((a, x) => (x.d < a ? x.d : a), '9999');
  const temVendas = (m) => `${m}-01` >= ini.slice(0, 8) + '01';   // mês dentro da janela de vendas carregada
  const fator = P.nPassados ? P.nMes / P.nPassados : 1;   // projeção simples do mês corrente
  const porVM = agrupar(base.vendas, (x) => `${x.v}|${x.d.slice(0, 7)}`);
  const anoAnt = `${Number(alvo.slice(0, 4)) - 1}${alvo.slice(4)}`;
  const vendedores = vends.map((v) => {
    const fat = meses.map((m) => { const val = hist.get(`${v.cod}|${m}`) || 0; return { mes: m, val, parcial: m === mesHoje, proj: m === mesHoje ? val * fator : val }; });
    const vols = meses.map((m) => { if (!temVendas(m)) return null; const l = porVM.get(`${v.cod}|${m}`) || []; const q = soma(l, (x) => vol(x)); return m === mesHoje ? q * fator : q; });
    const fechados = fat.filter((f) => !f.parcial);
    const usar = fat.map((f) => f.proj);   // o mês corrente entra pela projeção
    const media3 = usar.length ? soma(usar, (x) => x) / usar.length : 0;
    const vv = vols.filter((x) => x !== null);
    // fabricantes: média mensal dos meses da janela (com o corrente projetado)
    const fabs = {};
    for (const m of meses) if (temVendas(m)) for (const x of porVM.get(`${v.cod}|${m}`) || []) { const f = (prod.get(x.p) || {}).fab || '?'; fabs[f] = (fabs[f] || 0) + x.val * (m === mesHoje ? fator : 1); }
    const nM = meses.filter(temVendas).length || 1;
    for (const f of Object.keys(fabs)) fabs[f] = fabs[f] / nM;
    const ma = (metasAnt.vendedores || {})[v.cod] || {};
    const realAnt = fat.length ? fat[0].proj : 0;
    return { cod: v.cod, codigo: codV.get(v.cod), nome: nomeV.get(v.cod), meses: fat, media3, ultimo: fat.length ? fat[0].proj : 0, ultimoParcial: !!(fat[0] && fat[0].parcial),
      anoAnterior: hist.get(`${v.cod}|${anoAnt}`) || 0, volMedia3: vv.length ? soma(vv, (x) => x) / vv.length : 0, fabMedia: fabs, fechados: fechados.length,
      metaAnt: ma.fat || null, volMetaAnt: ma.vol || null, pctAnt: ma.fat ? realAnt / ma.fat : null };
  });
  const nomesFab = Object.fromEntries([...new Set(vendedores.flatMap((v) => Object.keys(v.fabMedia)))].map((f) => [f, nomeFab(opcoes.codigos, f)]));
  return { alvo, meses, anoAnterior: anoAnt, mesCorrenteParcial: meses.includes(mesHoje), vendedores, nomesFab };
}

/** Acompanhamento das metas do período: faturamento, volume, fabricantes e produtos, por vendedor. */
function acompanhamentoMetas(base, opcoes) {
  const ctx = preparar(base, opcoes);
  const { P, vendasMes, vends, prod } = ctx; const metas = opcoes.metas || {}; const cod = opcoes.codigos;
  const vol = fazVolumes(prod, base.vendas);
  const porV = agrupar(vendasMes, (x) => x.v);
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const proj = (x) => (P.nPassados ? x / P.nPassados * P.nMes : x);
  const linhas = vends.map((v) => {
    const l = porV.get(v.cod) || []; const mv = (metas.vendedores || {})[v.cod] || {};
    const fat = soma(l, (x) => x.val), vl = soma(l, (x) => vol(x));
    const fabs = Object.entries(metas.fabricantes || {}).filter(([, mf]) => (mf.vendedores || {})[v.cod]).map(([f, mf]) => {
      const r = soma(l.filter((x) => ((prod.get(x.p) || {}).fab || '?') === f), (x) => x.val); const m = Number(mf.vendedores[v.cod]);
      return { cod: f, nome: nomeFab(cod, f), meta: m, real: r, pct: div(r, m), projecao: proj(r), pctProj: div(proj(r), m) }; }).sort((a, b) => (a.pctProj ?? 9) - (b.pctProj ?? 9));
    const prods = Object.entries(metas.produtos || {}).filter(([, mp]) => (mp.vendedores || {})[v.cod]).map(([pc, mp]) => {
      const lp = l.filter((x) => x.p === pc); const m = mp.vendedores[v.cod]; const pr = prod.get(pc) || {};
      const q = soma(lp, (x) => x.q), val = soma(lp, (x) => x.val);
      const pcts = [m.qtd ? q / m.qtd : null, m.val ? val / m.val : null].filter((x) => x !== null);
      return { cod: pc, nome: pr.des || pc, metaQtd: m.qtd || null, metaVal: m.val || null, qtd: q, val, pct: pcts.length ? Math.min(...pcts) : null }; }).sort((a, b) => (a.pct ?? 9) - (b.pct ?? 9));
    return { cod: v.cod, codigo: codV.get(v.cod), nome: nomeV.get(v.cod),
      fat: { meta: mv.fat || null, real: fat, pct: div(fat, mv.fat), projecao: proj(fat), pctProj: div(proj(fat), mv.fat) },
      vol: { meta: mv.vol || null, real: vl, pct: div(vl, mv.vol), projecao: proj(vl), pctProj: div(proj(vl), mv.vol) },
      fabs, prods, fabBatidas: fabs.filter((f) => (f.pctProj || 0) >= 1).length, prodBatidas: prods.filter((x) => P.nPassados && (x.pct || 0) / P.pct >= 1).length };
  }).sort((a, b) => (b.fat.real - a.fat.real));
  const tot = (k) => ({ meta: soma(linhas, (x) => x[k].meta || 0) || null, real: soma(linhas, (x) => x[k].real), projecao: soma(linhas, (x) => x[k].projecao) });
  const T = { fat: tot('fat'), vol: tot('vol') }; for (const k of ['fat', 'vol']) { T[k].pct = div(T[k].real, T[k].meta); T[k].pctProj = div(T[k].projecao, T[k].meta); }
  // por fabricante (equipe): meta = soma das metas dos vendedores ou o total digitado
  const fabEq = Object.entries(metas.fabricantes || {}).map(([f, mf]) => { const m = metaFab(mf); const r = soma(vendasMes.filter((x) => ((prod.get(x.p) || {}).fab || '?') === f), (x) => x.val);
    return { cod: f, nome: nomeFab(cod, f), meta: m, real: r, pct: div(r, m), projecao: proj(r), pctProj: div(proj(r), m) }; }).sort((a, b) => b.real - a.real);
  return { periodo: { ini: P.ini, ate: opcoes.hoje, pct: P.pct, dia: P.nPassados, dias: P.nMes }, vendedores: linhas, total: T, fabricantes: fabEq };
}


// ============================================================ MIX DO CLIENTE: o que comprou e o que não comprou
// referência do mix:  empresa = produtos que a empresa vendeu nos últimos 3 meses + este período (todas as regiões)
//                     periodo = vendidos no período com os filtros do cabeçalho · estoque = todo produto com estoque
//                     fabricantes = produtos (vendidos em 3 meses) dos fabricantes que o cliente compra
const MIX_REF = { empresa: 'Tudo que a empresa vendeu nos últimos 3 meses', estoque: 'Todos os produtos com estoque', fabricantes: 'Só dos fabricantes que ele compra' };
function refMix(base, ctx, opcoes, ref, fabsCli) {
  const toda = base.toda || base, { P } = ctx;
  if (ref === 'periodo') return new Set(ctx.vendasMes.map((x) => x.p));
  if (ref === 'estoque') return new Set(toda.produtos.filter((x) => (x.disp || 0) > 0 || (x.dispUnid || 0) > 0).map((x) => x.cod));
  const r = new Set(toda.vendas.filter((x) => x.d >= P.ini3 && x.d <= opcoes.hoje).map((x) => x.p));
  if (ref === 'fabricantes') { for (const p of [...r]) if (!fabsCli.has((ctx.prod.get(p) || {}).fab)) r.delete(p); }
  return r;
}
const semAc = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
function mixCliente(base, opcoes, codCli, ref = 'empresa') {
  if (!MIX_REF[ref]) ref = 'empresa';
  const ctx = preparar(base, opcoes);
  const { prod, cli, vendasMes, P } = ctx; const cod = opcoes.codigos;
  const toda = base.toda || base;
  codCli = String(codCli).trim();
  // o mesmo cliente pode ter mais de um código (cadastro repetido com o mesmo CNPJ/CPF): junta todos
  const dig = (x) => String(x ?? '').replace(/\D/g, '');
  const cad0 = (base.toda || base).clientes.find((x) => String(x.cod).trim() === codCli) || {};
  const doc0 = dig(cad0.insc);
  const codigos = new Set([codCli]);
  if (doc0.length >= 11) for (const x of (base.toda || base).clientes) if (dig(x.insc) === doc0) codigos.add(String(x.cod).trim());
  const ehDele = (x) => codigos.has(String(x.c).trim());
  const doCli = vendasMes.filter(ehDele);
  const c = cli.get(codCli) || toda.clientes.find((x) => String(x.cod).trim() === codCli) || {};
  const fabsCli = new Set(toda.vendas.filter((x) => ehDele(x) && x.d >= P.ini3).map((x) => (prod.get(x.p) || {}).fab));
  const universo = refMix(base, ctx, opcoes, ref, fabsCli);
  const recentes = toda.vendas.filter((x) => x.d >= P.ini3 && x.d <= opcoes.hoje);
  const porP = agrupar(recentes, (x) => x.p);
  const nCli = new Set(recentes.map((x) => x.c)).size;
  const ultCli = new Map(); for (const x of toda.vendas) if (ehDele(x) && x.d < P.ini && (!ultCli.has(x.p) || x.d > ultCli.get(x.p).d)) ultCli.set(x.p, x);
  const info = (p) => { const pr = prod.get(p) || {}; const l = porP.get(p) || []; const nc = new Set(l.map((x) => x.c)).size;
    return { cod: p, nome: pr.des || p, fabricante: nomeFab(cod, pr.fab), fabCod: pr.fab || '?', categoria: (cod.categorias || {})[pr.cat] || pr.cat || '', un: pr.un || '',
      clientesCompram: nc, penetracao: div(nc, nCli), estoque: pr.disp ?? null }; };
  const comprou = [...agrupar(doCli, (x) => x.p).entries()].map(([p, l]) => ({ ...info(p), qtd: soma(l, (x) => x.q), valor: soma(l, (x) => x.val), pedidos: new Set(l.map((x) => x.n)).size,
    ultima: l.reduce((m, x) => (x.d > m ? x.d : m), '') })).sort((a, b) => b.valor - a.valor);
  const ja = new Set(comprou.map((x) => x.cod));
  const naoComprou = [...universo].filter((p) => !ja.has(p)).map((p) => { const u = ultCli.get(p);
    return { ...info(p), comprouAntes: u ? u.d : null, valorAntes: u ? u.val : null }; })
    .sort((a, b) => (b.comprouAntes ? 1 : 0) - (a.comprouAntes ? 1 : 0) || b.clientesCompram - a.clientesCompram || a.nome.localeCompare(b.nome));
  const dentro = comprou.filter((x) => universo.has(x.cod)).length;
  return { cliente: { cod: codCli, nome: c.fan || c.raz || codCli, razao: c.raz || '', bairro: c.bai || '' }, periodo: { ini: P.ini, ate: opcoes.hoje, ini3: P.ini3 },
    ref, refs: MIX_REF, portfolio: universo.size, comprados: comprou.length, naoComprados: naoComprou.length, mixPct: div(dentro, universo.size), valor: soma(doCli, (x) => x.val),
    comprou, naoComprou, clientesNoPeriodo: nCli,
    codigos: [...codigos],
    diag: doCli.length ? null : { regiao: base.regiao || '', totalPeriodo: soma(vendasMes, (x) => x.val), clientesPeriodo: new Set(vendasMes.map((x) => x.c)).size,
      mesmoNome: (() => { const nm = semAc(c.fan || c.raz); if (!nm) return []; const m = new Map();
        for (const x of vendasMes) { const k = String(x.c).trim(); const cc = cli.get(x.c) || {}; if (semAc(cc.fan || cc.raz) === nm || (c.raz && semAc(cc.raz) === semAc(c.raz))) m.set(k, (m.get(k) || 0) + (x.val || 0)); }
        return [...m.entries()].slice(0, 5).map(([k, v]) => ({ cod: k, valor: v })); })(), linhasPeriodo: vendasMes.length, deleForaRegiao: toda.vendas.filter((x) => ehDele(x) && x.d >= P.ini && x.d <= opcoes.hoje).length,
      deleAntes: toda.vendas.filter((x) => ehDele(x) && x.d < P.ini).length, primeira: (toda.vendas.filter(ehDele).map((x) => x.d).sort()[0]) || null } };
}

// ============================================================ SUGESTÃO DE COMPRA DO MÊS (pedido sugerido por cliente)
// Como o mercado faz (força de vendas de atacado/distribuição): parte do histórico do próprio cliente
// (média móvel ponderada dos últimos 3 meses fechados, com mais peso no mês mais recente), desconta o que ele
// já comprou no mês, e completa com o mix que clientes parecidos compram e ele não (venda cruzada).
const PESOS_SUG = [1, 2, 3];   // mês -3, -2, -1
function mesesSug(hoje) {
  const h = new Date(hoje + 'T00:00:00');
  const ini = (k) => iso(new Date(h.getFullYear(), h.getMonth() - k, 1));
  return { iniMes: ini(0), m: [ini(3), ini(2), ini(1)], fimHist: iso(new Date(h.getFullYear(), h.getMonth(), 0)) };
}
const idxMes = (d, M) => (d >= M.m[2] ? 2 : d >= M.m[1] ? 1 : d >= M.m[0] ? 0 : -1);
/** Recompra prevista por cliente × produto: { esperado, meses:[q1,q2,q3], freq, noMes, preco } */
function recompraMes(vendas, hoje, soCliente = null) {
  const M = mesesSug(hoje), r = new Map();
  for (const x of vendas) {
    if (soCliente !== null && x.c !== soCliente) continue;
    if (x.d < M.m[0] || x.d > hoje) continue;
    let pc = r.get(x.c); if (!pc) { pc = new Map(); r.set(x.c, pc); }
    let e = pc.get(x.p); if (!e) { e = { meses: [0, 0, 0], val: [0, 0, 0], noMes: 0, valMes: 0, ultD: '', ultPreco: 0 }; pc.set(x.p, e); }
    if (x.d >= M.iniMes) { e.noMes += x.q || 0; e.valMes += x.val || 0; }
    else { const i = idxMes(x.d, M); if (i >= 0) { e.meses[i] += x.q || 0; e.val[i] += x.val || 0; } }
    if (x.q && x.d >= e.ultD) { e.ultD = x.d; e.ultPreco = (x.val || 0) / x.q; }
  }
  for (const pc of r.values()) for (const e of pc.values()) {
    e.freq = e.meses.filter((q) => q > 0).length;
    e.esperado = (e.meses[0] * PESOS_SUG[0] + e.meses[1] * PESOS_SUG[1] + e.meses[2] * PESOS_SUG[2]) / 6;
    const qMed = e.freq ? e.meses.reduce((a, q) => a + q, 0) / e.freq : 0;   // quanto ele leva quando compra
    e.alvo = e.freq >= 2 ? e.esperado : qMed;                                 // irregular: sugere o tamanho de uma compra
    e.sugerido = Math.max(0, Math.ceil(e.alvo - e.noMes));
    e.preco = e.ultPreco || (e.val.reduce((a, v) => a + v, 0) / Math.max(1, e.meses.reduce((a, q) => a + q, 0)));
  }
  return { porCliente: r, M };
}
function sugestaoMes(base, opcoes, codCli) {
  const hoje = opcoes.hoje, cod = opcoes.codigos;
  const prod = new Map(base.produtos.map((p) => [p.cod, p]));
  const c = base.clientes.find((x) => x.cod === codCli) || {};
  const { porCliente, M } = recompraMes(base.vendas, hoje, codCli);
  const meu = porCliente.get(codCli) || new Map();
  const motivoDe = (e) => (e.freq === 3 ? 'Compra todo mês' : e.freq === 2 && e.meses[2] ? 'Compra quase todo mês' : e.freq === 2 ? 'Comprava e falhou no último mês' : e.meses[2] ? 'Comprou no último mês' : 'Comprava e parou');
  const prio = (e) => (e.freq === 3 ? 0 : e.freq === 2 ? 1 : e.meses[2] ? 2 : 3);
  const recompra = [...meu.entries()].filter(([, e]) => e.freq > 0).map(([p, e]) => { const pr = prod.get(p) || {};
    return { tipo: 'recompra', cod: p, nome: pr.des || p, fabricante: nomeFab(cod, pr.fab), un: pr.un || '', motivo: motivoDe(e), prioridade: prio(e),
      meses: e.meses, mediaMes: e.esperado, noMes: e.noMes, sugerido: e.sugerido, preco: e.preco, valor: e.sugerido * e.preco, estoque: pr.disp ?? null,
      semEstoque: pr.disp !== undefined && pr.disp !== null && pr.disp < e.sugerido }; })
    .sort((a, b) => a.prioridade - b.prioridade || b.valor - a.valor);
  // venda cruzada: o que clientes parecidos compram e ele não comprou nos últimos 3 meses
  const precoMed = new Map(); for (const [p, l] of agrupar(base.vendas.filter((x) => x.d >= M.m[0] && x.d <= hoje), (x) => x.p)) precoMed.set(p, div(soma(l, (x) => x.val), soma(l, (x) => x.q)) || 0);
  const cruzada = sugestoesCliente(base, codCli, hoje, prod).filter((x) => !meu.has(x.cod)).slice(0, 10).map((x) => { const pu = precoMed.get(x.cod) || 0; const q = pu ? Math.max(1, Math.round(x.mensalMedio / pu)) : 1;
    return { tipo: 'novo', cod: x.cod, nome: x.nome, fabricante: nomeFab(cod, x.fabricante), un: x.unidade || '', motivo: `${Math.round(x.penetracao * 100)}% dos clientes parecidos compram`, prioridade: 4,
      meses: [0, 0, 0], mediaMes: 0, noMes: 0, sugerido: q, preco: pu, valor: q * pu, estoque: x.estoque, semEstoque: x.estoque !== null && x.estoque !== undefined && x.estoque < q }; });
  const hist = [0, 1, 2].map((i) => soma([...meu.values()], (e) => e.val[i]));
  const mediaMensal = (hist[0] * 1 + hist[1] * 2 + hist[2] * 3) / 6;
  const compradoMes = soma([...meu.values()], (e) => e.valMes);
  const P = periodo(hoje, cod);
  return { cliente: { cod: codCli, nome: c.fan || c.raz || codCli, bairro: c.bai || '' }, mes: M.iniMes, meses: M.m, hoje,
    resumo: { mediaMensal, historico: hist, compradoMes, faltaParaMedia: Math.max(0, mediaMensal - compradoMes), ritmoMes: P.pct,
      valorRecompra: soma(recompra.filter((x) => x.sugerido > 0), (x) => x.valor), valorNovos: soma(cruzada, (x) => x.valor),
      itensRecompra: recompra.filter((x) => x.sugerido > 0).length, itensNovos: cruzada.length },
    recompra, cruzada };
}
/** Lista de clientes com sugestão de compra no mês vigente (tela "Sugestão de compra"). */
function sugestoesMesLista(base, opcoes) {
  const hoje = opcoes.hoje, cod = opcoes.codigos;
  const ctx = preparar(base, opcoes);
  const equipe = new Set(ctx.vends.map((v) => v.cod));
  const nomeV = new Map(base.vendedores.map((v) => [v.cod, v.nome || v.guerra || v.cod]));
  const codV = new Map(base.vendedores.map((v) => [v.cod, v.codigo || v.cod]));
  const { porCliente, M } = recompraMes(base.vendas, hoje);
  const ultVend = new Map(); for (const x of base.vendas) if (x.d >= M.m[0] && x.d <= hoje) { const u = ultVend.get(x.c); if (!u || x.d >= u.d) ultVend.set(x.c, x); }
  const P = periodo(hoje, cod);
  const linhas = [];
  for (const [c, pc] of porCliente) {
    let valor = 0, itens = 0, todoMes = 0, ult = ''; const hist = [0, 0, 0]; let comprado = 0;
    for (const e of pc.values()) {
      for (let i = 0; i < 3; i++) hist[i] += e.val[i];
      comprado += e.valMes; if (e.ultD > ult) ult = e.ultD;
      if (e.freq > 0 && e.sugerido > 0) { valor += e.sugerido * e.preco; itens++; if (e.freq === 3) todoMes++; }
    }
    if (valor <= 0) continue;
    const cad = ctx.cli.get(c) || {}; const v = cad.ven || (ultVend.get(c) || {}).v;
    if (equipe.size && v && !equipe.has(v)) continue;   // vendedor fora da lista (oculto, demitido)
    const media = (hist[0] + hist[1] * 2 + hist[2] * 3) / 6;
    linhas.push({ cod: c, nome: cad.fan || cad.raz || c, bairro: cad.bai || '', cidade: cad.cid || '', vendedor: v || '', vendedorNome: nomeV.get(v) || v || '—', vendedorCodigo: codV.get(v) || v || '',
      mediaMensal: media, historico: hist, compradoMes: comprado, falta: Math.max(0, media - comprado), pctMedia: div(comprado, media), valorSugerido: valor, itens, itensTodoMes: todoMes, ultimaCompra: ult,
      situacao: comprado <= 0 ? 'sem' : comprado < media * P.pct ? 'abaixo' : 'ritmo' });
  }
  linhas.sort((a, b) => b.valorSugerido - a.valorSugerido);
  const porVend = [...agrupar(linhas, (x) => x.vendedor).entries()].map(([v, l]) => ({ cod: v, nome: nomeV.get(v) || v || '—', codigo: codV.get(v) || v, clientes: l.length, semCompra: l.filter((x) => x.situacao === 'sem').length, valor: soma(l, (x) => x.valorSugerido) }))
    .sort((a, b) => b.valor - a.valor);
  return { mes: M.iniMes, meses: M.m, hoje, ritmoMes: P.pct, clientes: linhas, porVendedor: porVend,
    total: { clientes: linhas.length, valor: soma(linhas, (x) => x.valorSugerido), semCompra: linhas.filter((x) => x.situacao === 'sem').length,
      abaixo: linhas.filter((x) => x.situacao === 'abaixo').length, valorSemCompra: soma(linhas.filter((x) => x.situacao === 'sem'), (x) => x.valorSugerido) } };
}
/** Total da sugestão do mês (recompra que falta) para cada cliente — coluna da tela Maiores. */
function sugestaoMesTotais(base, hoje) {
  const { porCliente } = recompraMes(base.vendas, hoje), out = new Map();
  for (const [c, pc] of porCliente) { let v = 0, n = 0; for (const e of pc.values()) if (e.freq > 0 && e.sugerido > 0) { v += e.sugerido * e.preco; n++; } out.set(c, { valor: v, itens: n }); }
  return out;
}

module.exports = { sugestoesMesLista, sugestaoMes, sugestaoMesTotais, mixCliente, historicoMetas, acompanhamentoMetas, vendedorFabricante, inadimplencia, estoque, canais, semanal, horario, contribuicao, parametrosMargem, oportunidades, campanha, acoesComProgresso, mapa, recompras, sugestoesCliente, maiores, statusPedidos, volumeRuptura, modoUnidades, gps, distancia, rentabilidade, visitas, resumoDia, clientesEquipe, vendedoresDaEquipe, fabricante, painel, vendedor, cliente, diasUteis, periodo, curvaABC, operacoesInfo, status };
