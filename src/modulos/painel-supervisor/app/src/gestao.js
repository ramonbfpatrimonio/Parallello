// ============================================================
// GESTÃO DO SUPERVISOR (dados\campanhas.json, dados\acoes.json)
//   Campanhas de fabricante/produto: período, metas de positivação, valor e volume.
//   Plano de ação: o que o supervisor combinou com cada vendedor, com prazo e clientes;
//   o painel acompanha sozinho se os clientes compraram depois da data combinada.
// ============================================================
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const invalido = (m) => Object.assign(new Error(m), { status: 400 });
const arq = (n) => path.join(config.PASTA_DADOS, n);
function ler(n) { try { const t = JSON.parse(fs.readFileSync(arq(n), 'utf8')); return Array.isArray(t) ? t : []; } catch { return []; } }
function gravar(n, l) { fs.mkdirSync(config.PASTA_DADOS, { recursive: true }); fs.writeFileSync(arq(n) + '.tmp', JSON.stringify(l, null, 2)); fs.renameSync(arq(n) + '.tmp', arq(n)); }
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const txt = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const cods = (l, max = 500) => [...new Set((Array.isArray(l) ? l : []).map((x) => txt(x, 20)).filter(Boolean))].slice(0, max);
const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
const novoId = () => crypto.randomBytes(6).toString('hex');

// ---------- campanhas ----------
const campanhas = () => ler('campanhas.json');
function salvarCampanha(c) {
  const nome = txt(c.nome, 80);
  if (!nome) throw invalido('Dê um nome para a campanha.');
  if (!DATA.test(c.ini || '') || !DATA.test(c.fim || '') || c.ini > c.fim) throw invalido('Confira as datas da campanha.');
  const fabricantes = cods(c.fabricantes).map(config.normCod), produtos = cods(c.produtos, 2000);
  if (!fabricantes.length && !produtos.length) throw invalido('Escolha pelo menos um fabricante ou produto.');
  const l = campanhas();
  const o = { id: c.id && l.some((x) => x.id === c.id) ? c.id : novoId(), nome, ini: c.ini, fim: c.fim, fabricantes, produtos,
    vendedores: cods(c.vendedores).map(config.normCod), metaPositivacao: num(c.metaPositivacao), metaValor: num(c.metaValor), metaVolume: num(c.metaVolume),
    obs: txt(c.obs, 300), criadaEm: (l.find((x) => x.id === c.id) || {}).criadaEm || new Date().toISOString() };
  gravar('campanhas.json', [...l.filter((x) => x.id !== o.id), o]);
  return o;
}
function excluirCampanha(id) { gravar('campanhas.json', campanhas().filter((x) => x.id !== id)); }

// ---------- plano de ação ----------
const acoes = () => ler('acoes.json');
const STATUS = ['aberta', 'concluida', 'cancelada'];
function salvarAcao(a) {
  const texto = txt(a.texto, 300);
  if (!texto) throw invalido('Escreva o que foi combinado.');
  const vendedor = config.normCod(txt(a.vendedor, 20));
  if (!vendedor) throw invalido('Escolha o vendedor.');
  if (a.prazo && !DATA.test(a.prazo)) throw invalido('Prazo inválido.');
  const l = acoes(); const ant = l.find((x) => x.id === a.id);
  const status = STATUS.includes(a.status) ? a.status : (ant ? ant.status : 'aberta');
  const o = { id: ant ? ant.id : novoId(), vendedor, texto, prazo: a.prazo || null, clientes: cods(a.clientes, 200), status,
    criadaEm: ant ? ant.criadaEm : new Date().toISOString().slice(0, 10), concluidaEm: status === 'concluida' ? (ant && ant.concluidaEm) || new Date().toISOString().slice(0, 10) : null,
    autor: txt(a.autor, 60) || (ant && ant.autor) || '' };
  gravar('acoes.json', [...l.filter((x) => x.id !== o.id), o]);
  return o;
}
function excluirAcao(id) { gravar('acoes.json', acoes().filter((x) => x.id !== id)); }

module.exports = { campanhas, salvarCampanha, excluirCampanha, acoes, salvarAcao, excluirAcao };
