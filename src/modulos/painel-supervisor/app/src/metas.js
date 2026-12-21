// ============================================================
// METAS (dados\metas.json) — o ERP não tem metas, então ficam aqui.
// { "2026-12": { "vendedores": { "001": { "fat": 500000, "vol": 1200, "posit": 75, "mix": 9, "novos": 4, "margem": 25 } },
//                "categorias": { "MER": 700000 },
//                "fabricantes": { "002": { "total": 300000, "vendedores": { "12": 40000 } } },   ← meta em R$ (equipe e por vendedor)
//                "produtos": { "000629": { "vendedores": { "12": { "qtd": 50, "val": 2000 } } } } } }  ← equipe = soma dos vendedores
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');

const ARQ = () => path.join(config.PASTA_DADOS, 'metas.json');
const CAMPOS = ['fat', 'vol', 'posit', 'mix', 'novos', 'margem'];   // vol = meta de volume (caixas/fardos pelo Fator HL)

function lerTudo() {
  let t; try { t = JSON.parse(fs.readFileSync(ARQ(), 'utf8')); } catch { return {}; }
  for (const m of Object.values(t)) { if (m && m.vendedores) m.vendedores = normV(m.vendedores); if (m && m.fabricantes) m.fabricantes = normF(m.fabricantes); }
  return t;
}
const normV = (vs) => Object.fromEntries(Object.entries(vs || {}).map(([k, v]) => [config.normCod(k), v]));
function doMes(mes) {
  const t = lerTudo()[mes] || {};
  return { vendedores: normV(t.vendedores), categorias: t.categorias || {}, fabricantes: normF(t.fabricantes), produtos: t.produtos || {} };
}
const normF = (fs0) => Object.fromEntries(Object.entries(fs0 || {}).map(([k, f]) => [config.normCod(k), { ...f, vendedores: normV((f || {}).vendedores) }]));
/** tem alguma meta digitada no mês? */
const temMetas = (m) => !!(m && (Object.keys(m.vendedores || {}).length || Object.keys(m.fabricantes || {}).length || Object.keys(m.produtos || {}).length || Object.keys(m.categorias || {}).length));

function salvarMes(mes, { vendedores = {}, categorias = {}, fabricantes = {}, produtos = {} }, soEstes = null) {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw Object.assign(new Error('Mês inválido.'), { status: 400 });
  const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
  const vs = {};
  for (const [cod, m] of Object.entries(vendedores)) {
    const o = {}; for (const c of CAMPOS) { const n = num(m && m[c]); if (n !== null) o[c] = n; }
    if (Object.keys(o).length) vs[config.normCod(cod)] = o;
  }
  const cs = {};
  for (const [cat, v] of Object.entries(categorias)) { const n = num(v); if (n !== null) cs[String(cat).trim()] = n; }
  const fs2 = {};
  for (const [fab, f] of Object.entries(fabricantes || {})) {
    const o = { vendedores: {} };
    const t = num(f && f.total); if (t !== null) o.total = t;
    for (const [v, val] of Object.entries((f && f.vendedores) || {})) { const n = num(val); if (n !== null) o.vendedores[config.normCod(v)] = n; }
    if (o.total !== undefined || Object.keys(o.vendedores).length) fs2[config.normCod(fab)] = o;
  }
  const ps = {};
  for (const [prod, m] of Object.entries(produtos || {})) {
    const o = {}; for (const c of ['qtd', 'val', 'clientes']) { const n = num(m && m[c]); if (n !== null) o[c] = n; }
    const pv = {};
    for (const [v, mv2] of Object.entries((m && m.vendedores) || {})) {
      const x = {}; for (const c of ['qtd', 'val']) { const n = num(mv2 && mv2[c]); if (n !== null) x[c] = n; }
      if (Object.keys(x).length) pv[config.normCod(v)] = x;
    }
    if (Object.keys(pv).length) o.vendedores = pv;
    if (Object.keys(o).length) ps[String(prod).trim()] = o;
  }
  const tudo = lerTudo();
  if (soEstes) {   // a tela mostrava só parte dos vendedores (região): mantém a meta dos outros como estava
    const quem = new Set(soEstes.map((c) => config.normCod(c)));
    const ant = tudo[mes] || {};
    for (const [cod, m] of Object.entries(ant.vendedores || {})) if (!quem.has(config.normCod(cod)) && !vs[config.normCod(cod)]) vs[config.normCod(cod)] = m;
    for (const [f, mf] of Object.entries(ant.fabricantes || {})) for (const [v, val] of Object.entries((mf && mf.vendedores) || {})) {
      if (quem.has(config.normCod(v))) continue; const o = (fs2[config.normCod(f)] = fs2[config.normCod(f)] || { vendedores: {} }); if (o.vendedores[config.normCod(v)] === undefined) o.vendedores[config.normCod(v)] = val; }
    for (const [pc, mp] of Object.entries(ant.produtos || {})) for (const [v, x] of Object.entries((mp && mp.vendedores) || {})) {
      if (quem.has(config.normCod(v))) continue; const o = (ps[pc] = ps[pc] || {}); o.vendedores = o.vendedores || {}; if (!o.vendedores[config.normCod(v)]) o.vendedores[config.normCod(v)] = x; }
    if (!Object.keys(cs).length && ant.categorias) Object.assign(cs, ant.categorias);
  }
  tudo[mes] = { vendedores: vs, categorias: cs, fabricantes: fs2, produtos: ps };
  fs.mkdirSync(config.PASTA_DADOS, { recursive: true });
  fs.writeFileSync(ARQ() + '.tmp', JSON.stringify(tudo, null, 2));
  fs.renameSync(ARQ() + '.tmp', ARQ());
}

module.exports = { lerTudo, doMes, salvarMes, temMetas, CAMPOS };
