// ============================================================
// JUNTAR VÁRIAS BASES DO ATIVO EM UMA SÓ VISÃO ("Todas as bases")
//   Mesmo cliente nas duas bases  → pelo NroInsc (CNPJ/CPF, só os números)
//   Mesmo vendedor nas duas bases → pelo CPF do cadastro de pessoal
//   Produto, fabricante, pedido e nota NUNCA se juntam: cada base tem os seus (mesmo com número igual).
//   Pedido e nota levam o nome da conexão ("11404 · Filial B"); produto e fabricante também mostram o nome da base.
//   Nas bases extras o código interno de produto/fabricante ganha "@id" ("000123@2") para não colidir com a principal.
// O código que aparece é o da primeira base onde o cliente/vendedor existe. Quem só existe numa base extra
// e tem um código que já é de outro na principal ganha o prefixo da base ("2.00071").
// ============================================================
'use strict';
const config = require('./config');

const digitos = (x) => String(x ?? '').replace(/\D/g, '');
const normNome = (x) => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * bases: [{ id, nome, base, codigos }] na ordem (a principal primeiro).
 * Devolve uma base no mesmo formato das outras, com os códigos trocados, mais:
 *   mapas.clientes / vendedores / produtos: código unificado → [{ base, cod }]  (para abrir o detalhe em cada base)
 *   codigosUnificados: nomes de fabricantes, motivos etc. juntos
 */
function unificar(bases) {
  const mapC = {}, mapV = {}, mapP = {}, mapF = {}, mapN = {};
  const volta = { clientes: {}, vendedores: {}, produtos: {} };
  const usados = { c: new Map(), v: new Map(), p: new Map() };   // código unificado → chave de identidade
  const guarda = (tipo, chaveId, cod, baseId, idx) => {
    const u = usados[tipo];
    for (const [cu, ch] of u) if (ch === chaveId) return cu;   // mesma pessoa/cliente/produto já visto
    let cu = cod; if (u.has(cu)) cu = `${idx + 1}.${cod}`;
    u.set(cu, chaveId); return cu;
  };
  // 1) vendedores pelo CPF
  for (const [i, b] of bases.entries()) {
    mapV[b.id] = {};
    for (const v of b.base.vendedores) {
      const cpf = digitos(v.cpf); const id = cpf.length >= 11 ? `cpf:${cpf}` : `${b.id}|v|${v.cod}`;
      const cu = guarda('v', id, v.cod, b.id, i); mapV[b.id][v.cod] = cu;
      (volta.vendedores[cu] = volta.vendedores[cu] || []).push({ base: b.id, cod: v.cod });
    }
  }
  // 2) clientes pelo NroInsc
  for (const [i, b] of bases.entries()) {
    mapC[b.id] = {};
    const vistos = new Set();
    for (const c of b.base.clientes) {
      if (vistos.has(c.cod)) continue; vistos.add(c.cod);
      const doc = digitos(c.insc); const id = doc.length >= 11 ? `doc:${doc}` : `${b.id}|c|${c.cod}`;
      const cu = guarda('c', id, c.cod, b.id, i); mapC[b.id][c.cod] = cu;
      (volta.clientes[cu] = volta.clientes[cu] || []).push({ base: b.id, cod: c.cod });
    }
  }
  // 3) produtos e fabricantes: cada base com os seus
  const fabNome = {};
  for (const [i, b] of bases.entries()) {
    mapF[b.id] = {}; mapP[b.id] = {};
    const nomes = (b.codigos && b.codigos.fabricantes) || {};
    for (const pr of b.base.produtos) {
      const cu = i === 0 ? pr.cod : `${pr.cod}@${b.id}`; mapP[b.id][pr.cod] = cu;
      (volta.produtos[cu] = volta.produtos[cu] || []).push({ base: b.id, cod: pr.cod });
      if (pr.fab && mapF[b.id][pr.fab] === undefined) { const fu = i === 0 ? pr.fab : `${pr.fab}@${b.id}`; mapF[b.id][pr.fab] = fu; fabNome[fu] = `${nomes[pr.fab] || pr.fab} · ${b.nome}`; }
    }
  }
  // 4) troca os códigos em todas as listas
  const out = { vendas: [], clientesCompras: [], historico: [], abertos: [], abertosItens: [], clientes: [], vendedores: [], produtos: [], receber: [], devolucoes: [], operacoes: [],
    anoAntVend: [], anoAntFab: [], visitas: [], bonificacoes: [], devolucoesPed: [], prevendas: [], geoClientes: [], ruptPv: [], ruptPed: [], statusPed: [], devItens: [] };
  for (const [i, b] of bases.entries()) {
    const id = b.id, B = b.base, pre = (n) => (n === null || n === undefined || n === '' ? n : `${String(n).trim()} · ${b.nome}`);
    mapN[id] = pre;
    const c = (x) => (x === null || x === undefined ? x : mapC[id][x] ?? (i ? `${i + 1}.${x}` : x));
    const v = (x) => (x === null || x === undefined ? x : mapV[id][x] ?? x);
    const p = (x) => (x === null || x === undefined ? x : mapP[id][x] ?? (i ? `${x}@${id}` : x));
    const f = (x) => (x === null || x === undefined ? x : mapF[id][x] ?? (i ? `${x}@${id}` : x));
    const op = (x) => (i === 0 || x === null || x === undefined ? x : Number(x) + (i + 1) * 100000);
    const tag = { _base: id };
    out.vendas.push(...B.vendas.map((x) => ({ ...x, ...tag, n: pre(x.n), v: v(x.v), c: c(x.c), p: p(x.p), op: op(x.op) })));
    out.clientesCompras.push(...B.clientesCompras.map((x) => ({ ...x, c: c(x.c) })));
    out.historico.push(...B.historico.map((x) => ({ ...x, v: v(x.v) })));
    out.abertos.push(...B.abertos.map((x) => ({ ...x, ...tag, n: pre(x.n), v: v(x.v), c: c(x.c) })));
    out.abertosItens.push(...B.abertosItens.map((x) => ({ ...x, p: p(x.p) })));
    out.clientes.push(...B.clientes.map((x) => ({ ...x, ...tag, cod: c(x.cod), ven: v(x.ven) })));
    out.vendedores.push(...B.vendedores.map((x) => ({ ...x, ...tag, codigoOriginal: x.codigo || x.cod, cod: v(x.cod) })));
    out.produtos.push(...B.produtos.map((x) => ({ ...x, ...tag, codOriginal: x.cod, cod: p(x.cod), fab: f(x.fab), des: `${x.des || x.cod} · ${b.nome}` })));
    out.receber.push(...B.receber.map((x) => ({ ...x, c: c(x.c), v: v(x.v) })));
    out.devolucoes.push(...B.devolucoes.map((x) => ({ ...x, v: v(x.v), c: c(x.c) })));
    out.operacoes.push(...B.operacoes.map((x) => ({ ...x, cod: op(Number(x.cod)) })));
    out.anoAntVend.push(...(B.anoAntVend || []).map((x) => ({ ...x, v: v(x.v) })));
    out.anoAntFab.push(...(B.anoAntFab || []).map((x) => ({ ...x, fab: f(x.fab) })));
    out.visitas.push(...(B.visitas || []).map((x) => ({ ...x, c: c(x.c), ven: v(x.ven) })));
    out.bonificacoes.push(...(B.bonificacoes || []).map((x) => ({ ...x, n: pre(x.n), v: v(x.v), c: c(x.c), p: p(x.p) })));
    out.devolucoesPed.push(...(B.devolucoesPed || []).map((x) => ({ ...x, n: pre(x.n), v: v(x.v), c: c(x.c) })));
    out.prevendas.push(...(B.prevendas || []).map((x) => ({ ...x, c: c(x.c), v: v(x.v), ped: pre(x.ped) })));
    out.geoClientes.push(...(B.geoClientes || []).map((x) => ({ ...x, c: c(x.c) })));
    out.ruptPv.push(...(B.ruptPv || []).map((x) => ({ ...x, n: pre(x.n), c: c(x.c), v: v(x.v), p: p(x.p), pv: pre(x.pv) })));
    out.ruptPed.push(...(B.ruptPed || []).map((x) => ({ ...x, n: pre(x.n), p: p(x.p) })));
    out.devItens.push(...(B.devItens || []).map((x) => ({ ...x, v: v(x.v), c: c(x.c), p: p(x.p) })));
    out.statusPed.push(...(B.statusPed || []).map((x) => ({ ...x, n: pre(x.n), nf: x.nf && String(x.nf).trim() !== '' && String(x.nf).trim() !== '0' ? pre(x.nf) : x.nf })));
  }
  // 5) cadastros repetidos viram um só (cliente/vendedor/produto que existe nas duas bases)
  const umPor = (l, k) => { const m = new Map(); for (const x of l) { const ch = k(x); if (!m.has(ch)) m.set(ch, x); } return [...m.values()]; };
  const codsVend = {}; for (const x of out.vendedores) (codsVend[x.cod] = codsVend[x.cod] || new Set()).add(String(x.codigoOriginal));
  // mesmo vendedor nas bases: só fica admitido (A) se estiver A em TODAS; um D em qualquer base já tira ele
  const regs = {}; for (const x of out.vendedores) (regs[x.cod] = regs[x.cod] || []).push(x);
  const pior = (l, campo, bom) => { const vs = l.map((x) => String(x[campo] || '').trim().toUpperCase()); return vs.every((v) => v === bom) ? bom : (vs.find((v) => v !== bom) || ''); };
  out.vendedores = umPor(out.vendedores, (x) => x.cod).map((x) => ({ ...x, codigo: [...codsVend[x.cod]].join(' / '),
    sit: regs[x.cod].length > 1 ? pior(regs[x.cod], 'sit', 'A') : x.sit, cargo: regs[x.cod].length > 1 ? pior(regs[x.cod], 'cargo', 'V') : x.cargo,
    situacoes: regs[x.cod].map((r) => ({ base: r._base, sit: r.sit, cargo: r.cargo })) }));
  out.produtos = umPor(out.produtos, (x) => x.cod);
  out.clientes = umPor(out.clientes, (x) => `${x.cod}|${x.eq}|${x.ven}`);
  out.geoClientes = umPor(out.geoClientes, (x) => x.c);
  const cc = new Map(); for (const x of out.clientesCompras) { const a = cc.get(x.c);
    if (!a) cc.set(x.c, { ...x }); else { if (x.pri && (!a.pri || x.pri < a.pri)) a.pri = x.pri; if (x.ult && (!a.ult || x.ult > a.ult)) a.ult = x.ult; if (x.ultAntes && (!a.ultAntes || x.ultAntes > a.ultAntes)) a.ultAntes = x.ultAntes; } }
  out.clientesCompras = [...cc.values()];
  // 6) nomes juntos (fabricantes pelo nome; o resto vem da principal, completado pelas outras)
  const cod0 = bases[0].codigos || {};
  const juntar = (campo) => Object.assign({}, ...bases.slice().reverse().map((b) => (b.codigos || {})[campo] || {}));
  const codigosUnificados = { ...cod0, fabricantes: fabNome, categorias: juntar('categorias'), motivosDevolucao: juntar('motivosDevolucao'), motivosNaoCompra: juntar('motivosNaoCompra'),
    equipes: juntar('equipes'), categoriasCli: juntar('categoriasCli'), tiposPdv: juntar('tiposPdv'), situacoesBloqueio: juntar('situacoesBloqueio'), familias: juntar('familias') };
  out.nomesCatCli = Object.assign({}, ...bases.slice().reverse().map((b) => b.base.nomesCatCli || {}));
  Object.assign(out, {
    temRuptura: bases.some((b) => b.base.temRuptura), temGps: bases.some((b) => b.base.temGps), temAnoAnterior: bases.some((b) => b.base.temAnoAnterior), temVisitas: bases.some((b) => b.base.temVisitas), temVencimento: bases.some((b) => b.base.temVencimento),
    metasBanco: bases[0].base.metasBanco, unificada: true, bases: bases.map((b) => ({ id: b.id, nome: b.nome })), codigosUnificados,
    mapas: volta, mapP, mapV, resumoUniao: {
      clientesEmMaisDeUmaBase: Object.values(volta.clientes).filter((l) => new Set(l.map((x) => x.base)).size > 1).length,
      vendedoresEmMaisDeUmaBase: Object.values(volta.vendedores).filter((l) => new Set(l.map((x) => x.base)).size > 1).length,
      clientesSemDocumento: bases.reduce((a, b) => a + b.base.clientes.filter((x) => digitos(x.insc).length < 11).length, 0),
      vendedoresSemCpf: bases.reduce((a, b) => a + b.base.vendedores.filter((x) => digitos(x.cpf).length < 11).length, 0),
    },
  });
  return out;
}

/** Junta o detalhe de um cliente vindo de cada base (itens, histórico, títulos). */
function unificarCliente(dets, ids, uni) {
  const out = { historico: [], itens: [], receber: [], cadastro: [] };
  const hist = new Map();
  for (const [i, d] of dets.entries()) {
    if (!d) continue;
    const nomeB = ((uni.bases || [])[i] || {}).nome || ids[i]; const pre = (n) => `${String(n).trim()} · ${nomeB}`;
    for (const h of d.historico) { const k = `${h.a}-${h.m}`; hist.set(k, { a: h.a, m: h.m, val: (hist.get(k) || { val: 0 }).val + Number(h.val || 0) }); }
    const mp = (uni.mapP || {})[ids[i]] || {}, mv = (uni.mapV || {})[ids[i]] || {};
    out.itens.push(...d.itens.map((x) => ({ ...x, n: pre(x.n), p: mp[x.p] ?? (i ? `${x.p}@${ids[i]}` : x.p), v: mv[x.v] ?? x.v, op: i === 0 || x.op == null ? x.op : Number(x.op) + (i + 1) * 100000 })));
    out.receber.push(...d.receber);
    if (!out.cadastro.length && d.cadastro.length) out.cadastro = d.cadastro;
  }
  out.historico = [...hist.values()];
  return out;
}

module.exports = { unificar, unificarCliente, digitos };
