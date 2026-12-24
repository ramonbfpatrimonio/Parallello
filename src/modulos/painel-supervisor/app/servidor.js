// ============================================================
// SERVIDOR DO PAINEL DO SUPERVISOR
//   GET  /                         telas (pasta public)
//   GET  /api/estado               modo (ERP ou demonstração), equipes, data
//   GET  /api/painel?equipe=&data= tela principal
//   GET  /api/vendedor/<cod>       detalhe do vendedor
//   GET  /api/rentabilidade · /api/visitas · /api/resumo   margem e desconto, agenda de visitas, resumo do último dia
//   GET  /api/clientes             carteira da equipe: positivados, sem compra, parados, inativos
//   GET  /api/fabricante/<cod>     produtos, vendedores e clientes do fabricante (?vendedor= filtra)
//   GET  /api/cliente/<cod>        detalhe do cliente
//   GET  /api/metas?mes=AAAA-MM    POST /api/metas
//   GET  /api/filtros              POST /api/filtros   tipos de produto e de operação que entram nos relatórios
//   GET  /api/config               POST /api/config   POST /api/config/testar   POST /api/config/descobrir
// O ERP é lido só com SELECT. Resultado guardado 5 minutos (botão Atualizar refaz).
// Porta: dados\config.json (padrão 3300) ou variável PORTA.
// ============================================================
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const config = require('./src/config');
const metas = require('./src/metas');
const calc = require('./src/calculos');
const consultas = require('./src/consultas');
const demo = require('./src/demo');
const gestao = require('./src/gestao');
const avisos = require('./src/avisos');
const acesso = require('./src/acesso');
const unir = require('./src/unificar');
const assistente = require('./src/assistente');
const whats = require('./src/whatsapp');

// dentro do Parallello o servidor vai compilado num arquivo só: as telas e o Leaflet vêm pelas variáveis
const PUBLIC = process.env.PAINEL_PUBLIC || path.join(__dirname, 'public');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };
// mapa: biblioteca Leaflet servida da própria instalação; as ruas vêm do OpenStreetMap (precisa de internet)
const LEAFLET = process.env.PAINEL_LEAFLET || (() => { try { return path.join(path.dirname(require.resolve('leaflet/package.json')), 'dist'); } catch { return null; } })();
const SEG = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://server.arcgisonline.com https://services.arcgisonline.com; connect-src 'self'; frame-ancestors 'none'",
};

function enviar(req, res, status, corpo, tipo = 'application/json; charset=utf-8') {
  let d = Buffer.isBuffer(corpo) ? corpo : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  const cab = { ...SEG, 'Content-Type': tipo, 'Cache-Control': 'no-store' };
  if (d.length > 2048 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { d = zlib.gzipSync(d); cab['Content-Encoding'] = 'gzip'; }
  res.writeHead(status, cab); res.end(d);
}
const erro = (req, res, s, m) => enviar(req, res, s, { erro: m });
const invalido = (m) => Object.assign(new Error(m), { status: 400 });
function lerJson(req) {
  return new Promise((ok, falha) => {
    const p = []; let t = 0;
    req.on('data', (c) => { t += c.length; if (t > 2e6) { falha(invalido('Pedido grande demais.')); req.destroy(); } else p.push(c); });
    req.on('end', () => { try { ok(p.length ? JSON.parse(Buffer.concat(p).toString('utf8')) : {}); } catch { falha(invalido('Pedido inválido.')); } });
    req.on('error', falha);
  });
}
function hojeLocal() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function dataPedida(q) { const d = q.get('data'); if (!d) return hojeLocal(); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw invalido('Data inválida.'); return d; }

// ---------- base (ERP ou demonstração) com cache ----------
const cache = new Map();
const MIN5 = 5 * 60 * 1000;
function modo() { return config.erpConfigurado() ? 'erp' : 'demo'; }
// ---------- várias bases: '1', '2'... ou 'todas' (juntas: cliente pelo NroInsc, vendedor pelo CPF) ----------
const basesProntas = () => config.conexoes().filter((x) => x.configurada);
const selecaoPadrao = () => (basesProntas().length > 1 ? 'todas' : '1');
/** Base pedida na tela (?base=). Configurações sempre mexem numa base só (a principal, se não disser). */
function escolherBase(rota, q) {
  const pedida = q.get('base'); const soUma = /^(config|filtros)/.test(rota);
  const ids = config.conexoes().map((x) => x.id);
  if (pedida && ids.includes(pedida)) return pedida;
  if (soUma) return '1';
  if (pedida === 'todas' || !pedida) return selecaoPadrao();
  return '1';
}
const juntas = () => config.selecao() === 'todas' && basesProntas().length > 1;
let codigosJuntos = null;   // nomes (fabricantes, motivos...) da última junção
async function carregarJuntas(hoje, equipe, ini) {
  const partes = await Promise.all(basesProntas().map((x) => config.comBase(x.id, async () => {
    const base = await consultas.carregarBase({ hoje, equipe, ini });
    return { id: x.id, nome: x.nome, base, codigos: config.ler().codigos };
  })));
  const b = unir.unificar(partes);
  codigosJuntos = b.codigosUnificados;
  return b;
}
// ---------- filtro de região (cabeçalho): Manaus, interior ou uma cidade. Filtra tudo pelo cliente. ----------
const { AsyncLocalStorage } = require('async_hooks');
const ctxReq = new AsyncLocalStorage();
const regiaoAtual = () => (ctxReq.getStore() || {}).regiao || '';
const normCid = (x) => String(x || '').trim().toUpperCase() || '(SEM CIDADE)';
function capitalDe(b) {
  const n = new Map(); for (const c of b.clientes) n.set(normCid(c.cid), (n.get(normCid(c.cid)) || 0) + 1);
  return [...n.keys()].find((k) => /MANAUS/.test(k)) || [...n.entries()].sort((a, c) => c[1] - a[1]).map((x) => x[0])[0] || null;
}
function regioesDe(b) {
  const n = new Map(); for (const c of b.clientes) n.set(normCid(c.cid), (n.get(normCid(c.cid)) || new Set()).add(c.cod));
  return { capital: capitalDe(b), cidades: [...n.entries()].map(([nome, s]) => ({ nome, clientes: s.size })).sort((a, c) => c.clientes - a.clientes) };
}
const filtradas = new WeakMap();
function filtrarRegiao(b, reg) {
  if (!reg || !b) return b;
  let por = filtradas.get(b); if (!por) { por = new Map(); filtradas.set(b, por); }
  if (por.has(reg)) return por.get(reg);
  const cap = capitalDe(b);
  const vale = (cid) => { const k = normCid(cid); return reg === '@capital' ? k === cap : reg === '@interior' ? k !== cap : k === reg; };
  const cods = new Set(b.clientes.filter((c) => vale(c.cid)).map((c) => c.cod));
  const so = (l, k = 'c') => (Array.isArray(l) ? l.filter((x) => cods.has(x[k])) : l);
  const r = { ...b, clientes: so(b.clientes, 'cod'), vendas: so(b.vendas), clientesCompras: so(b.clientesCompras), abertos: so(b.abertos), receber: so(b.receber),
    devolucoes: so(b.devolucoes), visitas: so(b.visitas), bonificacoes: so(b.bonificacoes), devolucoesPed: so(b.devolucoesPed), prevendas: so(b.prevendas),
    geoClientes: so(b.geoClientes), ruptPv: so(b.ruptPv), devItens: so(b.devItens), regiao: reg, toda: b };
  const peds = new Set(r.ruptPv ? r.ruptPv.map((x) => String(x.n)) : []);
  if (Array.isArray(b.ruptPed)) r.ruptPed = b.ruptPed.filter((x) => peds.has(String(x.n)));
  por.set(reg, r);
  return r;
}
// ---------- filtro de categoria do cliente (cabeçalho): filtra tudo pelos clientes da categoria ----------
const categoriaAtual = () => (ctxReq.getStore() || {}).catCli || '';
const normCat = (x) => String(x || '').trim().toUpperCase();
const filtradasCat = new WeakMap();
function filtrarCategoria(b, cat) {
  if (!cat || !b) return b;
  let por = filtradasCat.get(b); if (!por) { por = new Map(); filtradasCat.set(b, por); }
  if (por.has(cat)) return por.get(cat);
  const alvo = normCat(cat);
  const cods = new Set(b.clientes.filter((c) => (alvo === '(SEM)' ? !normCat(c.cat) : normCat(c.cat) === alvo)).map((c) => c.cod));
  const so = (l, k = 'c') => (Array.isArray(l) ? l.filter((x) => cods.has(x[k])) : l);
  const r = { ...b, clientes: so(b.clientes, 'cod'), vendas: so(b.vendas), clientesCompras: so(b.clientesCompras), abertos: so(b.abertos), receber: so(b.receber),
    devolucoes: so(b.devolucoes), visitas: so(b.visitas), bonificacoes: so(b.bonificacoes), devolucoesPed: so(b.devolucoesPed), prevendas: so(b.prevendas),
    geoClientes: so(b.geoClientes), ruptPv: so(b.ruptPv), devItens: so(b.devItens), categoriaCli: cat, toda: b.toda || b };
  const peds = new Set(r.ruptPv ? r.ruptPv.map((x) => String(x.n)) : []);
  if (Array.isArray(b.ruptPed)) r.ruptPed = b.ruptPed.filter((x) => peds.has(String(x.n)));
  por.set(cat, r);
  return r;
}
function categoriasCliDe(b) {
  const nomes = { ...((b && b.codigosUnificados && b.codigosUnificados.categoriasCli) || codigos().categoriasCli || {}), ...((b && b.nomesCatCli) || {}) };
  const n = new Map(); for (const c of b.clientes) { const k = normCat(c.cat) || '(SEM)'; n.set(k, (n.get(k) || 0) + 1); }
  const nomeDe = (k) => { if (k === '(SEM)') return 'Sem categoria'; const e = Object.entries(nomes).find(([c]) => normCat(c) === k); return e ? e[1] : k; };
  return [...n.entries()].map(([cod, clientes]) => ({ cod, nome: nomeDe(cod), clientes })).sort((a, c) => c.clientes - a.clientes);
}
async function obterBase(hoje, equipe, renovar, ini = null) {
  const b = filtrarCategoria(filtrarRegiao(await obterBaseToda(hoje, equipe, renovar, ini), regiaoAtual()), categoriaAtual());
  const st = ctxReq.getStore() || {};
  if (st.porVend && st.regiaoVend) return filtrarPorVendedores(b, vendedoresDaRegiao(b) || []);
  return b;
}
// base só com o que é dos vendedores escolhidos (venda, carteira, pedidos, visitas...): usada quando a região escolhe os vendedores
const filtradasVend = new WeakMap();
function filtrarPorVendedores(b, lista) {
  const chave = lista.slice().sort().join('|');
  let por = filtradasVend.get(b); if (!por) { por = new Map(); filtradasVend.set(b, por); }
  if (por.has(chave)) return por.get(chave);
  const vs = new Set(lista);
  const sv = (l, k = 'v') => (Array.isArray(l) ? l.filter((x) => vs.has(x[k])) : l);
  const clientes = sv(b.clientes, 'ven'), cc = new Set(clientes.map((c) => c.cod));
  const sc = (l) => (Array.isArray(l) ? l.filter((x) => cc.has(x.c)) : l);
  const r = { ...b, clientes, vendas: sv(b.vendas), devItens: sv(b.devItens), bonificacoes: sv(b.bonificacoes), devolucoesPed: sv(b.devolucoesPed), prevendas: sv(b.prevendas),
    ruptPv: sv(b.ruptPv), abertos: sv(b.abertos), receber: sv(b.receber), devolucoes: sv(b.devolucoes), historico: sv(b.historico), anoAntVend: sv(b.anoAntVend),
    visitas: sv(b.visitas, 'ven'), clientesCompras: sc(b.clientesCompras), geoClientes: sc(b.geoClientes), vendedoresDaRegiao: lista };
  const peds = new Set((r.ruptPv || []).map((x) => String(x.n))); if (Array.isArray(b.ruptPed)) r.ruptPed = b.ruptPed.filter((x) => peds.has(String(x.n)));
  const ab = new Set((r.abertos || []).map((x) => String(x.n))); if (Array.isArray(b.abertosItens)) r.abertosItens = b.abertosItens.filter((x) => ab.has(String(x.n)));
  por.set(chave, r);
  return r;
}
// ---------- fabricantes escolhidos em Configurações (vale para todas as bases). Vazio/desligado = todos. ----------
function fabSel() { return comBasePrincipal(() => config.ler().fabricantesSel || { ativo: false, lista: [] }); }
const chaveFab = (baseId, fab) => `${baseId}|${String(fab ?? '').trim()}`;
const fabOriginal = (pr) => { const f = String(pr.fab ?? '').trim(); const b = pr._base; return b && f.endsWith('@' + b) ? f.slice(0, -(b.length + 1)) : f; };
const filtradasFab = new WeakMap();
function filtrarFabricantes(b) {
  const sel = fabSel(); if (!b || !sel.ativo) return b;
  const assin = JSON.stringify(sel.lista);
  const memo = filtradasFab.get(b); if (memo && memo.assin === assin) return memo.r;
  const ok = new Set(sel.lista), baseSo = config.selecao() === 'todas' ? '1' : config.selecao();
  const prodOk = new Set(b.produtos.filter((pr) => ok.has(chaveFab(pr._base || baseSo, fabOriginal(pr)))).map((pr) => pr.cod));
  const so = (l) => (Array.isArray(l) ? l.filter((x) => prodOk.has(x.p)) : l);
  const fabsOk = new Set(b.produtos.filter((pr) => prodOk.has(pr.cod)).map((pr) => pr.fab));
  const r = { ...b, produtos: b.produtos.filter((pr) => prodOk.has(pr.cod)), vendas: so(b.vendas), abertosItens: so(b.abertosItens), bonificacoes: so(b.bonificacoes),
    devItens: so(b.devItens), ruptPv: so(b.ruptPv), ruptPed: so(b.ruptPed), anoAntFab: Array.isArray(b.anoAntFab) ? b.anoAntFab.filter((x) => fabsOk.has(x.fab)) : b.anoAntFab };
  filtradasFab.set(b, { assin, r });
  return r;
}
async function obterBaseToda(hoje, equipe, renovar, ini = null) { return filtrarFabricantes(await obterBaseBruta(hoje, equipe, renovar, ini)); }
async function obterBaseBruta(hoje, equipe, renovar, ini = null) {
  const m = modo();
  const chave = `${m}|${config.selecao()}|${ini || ''}|${hoje}|${equipe || ''}`;
  const c = cache.get(chave);
  if (c && !renovar && Date.now() - c.quando < MIN5) return c.dados;
  let dados;
  if (m === 'erp') {
    const p = juntas() ? carregarJuntas(hoje, equipe, ini) : consultas.carregarBase({ hoje, equipe, ini });
    cache.set(chave, { quando: Date.now(), dados: p });   // pedidos ao mesmo tempo usam a mesma consulta
    try { dados = await p; } catch (e) { cache.delete(chave); throw e; }
  } else {
    const b = demo.base(hoje);
    dados = equipe && equipe !== '1' ? { ...b, vendas: [], abertos: [], clientes: [], historico: [], visitas: [], anoAntVend: [], anoAntFab: [], bonificacoes: [], devolucoesPed: [], devolucoes: [], prevendas: [], ruptPv: [], ruptPed: [] } : b;
  }
  cache.set(chave, { quando: Date.now(), dados });
  return dados;
}
function codigos() { return modo() !== 'erp' ? demo.CODIGOS_DEMO : juntas() && codigosJuntos ? codigosJuntos : config.ler().codigos; }
// metas: as digitadas no painel (metas.json) valem; sem elas, usa as do banco (tabela painel_metas)
function metasDoMes(hoje, b) {
  const mes = hoje.slice(0, 7);
  let m = metas.doMes(mes);
  if (!Object.keys(m.vendedores).length && b && b.metasBanco && b.metasBanco[mes]) m = { ...m, vendedores: b.metasBanco[mes].vendedores, categorias: Object.keys(m.categorias).length ? m.categorias : b.metasBanco[mes].categorias };
  if (modo() === 'demo' && !metas.temMetas(m)) return demo.metas(hoje);
  return m;
}
function metasTodas(hoje, b) {
  const t = { ...((b && b.metasBanco) || {}) };
  for (const [k, v] of Object.entries(metas.lerTudo())) if (metas.temMetas(v)) t[k] = { ...(t[k] || {}), ...v, vendedores: Object.keys(v.vendedores || {}).length ? v.vendedores : (t[k] || {}).vendedores || {} };
  if (modo() === 'demo') {   // na demonstração os meses anteriores também têm meta
    const h = new Date(hoje + 'T00:00:00');
    for (let i = 0; i < 12; i++) {
      const d = new Date(h.getFullYear(), h.getMonth() - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!t[k]) t[k] = demo.metas(hoje);
    }
  }
  return t;
}
// ---------- vendedores tirados da lista pelo gerente (saíram da empresa) ----------
// Guardados uma vez só para todas as bases: pelo CPF; quem não tem CPF, pela base + código.
const digitosCpf = (x) => String(x ?? '').replace(/\D/g, '');
function listaOcultos() { return comBasePrincipal(() => config.ler().vendedoresOcultos || []); }
function comBasePrincipal(fn) { return config.comBase('1', fn); }
function chaveVend(v, b) {
  const cpf = digitosCpf(v.cpf);
  if (cpf.length >= 11) return { cpf };
  return { base: v._base || (config.selecao() === 'todas' ? '1' : config.selecao()), cod: String(v.codigoOriginal || v.cod) };
}
const mesmaChave = (a, k) => (k.cpf ? a.cpf === k.cpf : !a.cpf && a.base === k.base && a.cod === k.cod);
function ocultosDaBase(b) {
  const l = listaOcultos(); if (!l.length || !b) return [];
  return b.vendedores.filter((v) => { const k = chaveVend(v, b); return l.some((a) => mesmaChave(a, k)); }).map((v) => v.cod);
}
/** Com região nas telas de metas: só os vendedores que atendem a região (têm cliente ou venda lá). */
function vendedoresDaRegiao(b) {
  const reg = (ctxReq.getStore() || {}).regiaoVend; if (!reg || !b) return null;
  const f = filtrarRegiao(b, reg);
  return [...new Set([...f.clientes.map((c) => c.ven), ...f.vendas.map((x) => x.v)].filter(Boolean))];
}
const comOcultos = (cod, b) => { const so = vendedoresDaRegiao(b); return { ...cod, vendedoresOcultos: ocultosDaBase(b), ...(so ? { soVendedores: so } : {}) }; };
function opcoes(hoje, b, ini = null) {
  // com região escolhida, a meta (que é do vendedor inteiro) não vale: mostra sem meta para não comparar banana com laranja
  const semMeta = !!regiaoAtual();
  // CICLO: a meta vem do ciclo escolhido no cabeçalho; sem escolha, o ciclo do mês do "Até". As datas só filtram a venda.
  const ciclo = (ctxReq.getStore() || {}).ciclo || hoje.slice(0, 7);
  return { hoje, ini, ciclo, codigos: comOcultos((b && b.codigosUnificados) || codigos(), b),
    metas: semMeta ? { vendedores: {}, categorias: {}, fabricantes: {}, produtos: {} } : metasDoMes(ciclo + hoje.slice(7), b), metasTodas: semMeta ? {} : metasTodas(hoje, b) };
}
/** "De" do período (?de=AAAA-MM-DD); sem ele, o mês de "Até". */
function dePedido(q, hoje) { const d = q.get('de'); if (!d) return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > hoje) throw invalido('Data inicial inválida.'); return d; }
function registrarErro(m) {
  try { fs.appendFileSync(path.join(config.PASTA_DADOS, 'erros.log'), `${new Date().toLocaleString('pt-BR')}  ${m}\r\n`); } catch { /* sem log */ }
}
function mensagemErp(e) {
  const m = e.message || String(e);
  registrarErro(m);
  if (e.amigavel) return m;
  if (/Login failed|ELOGIN/i.test(m)) return 'O SQL Server recusou o usuário ou a senha. Confira e clique em Conectar de novo.';
  if (/ESOCKET|ETIMEOUT|getaddrinfo|ECONNREFUSED/i.test(m)) return 'Não consegui falar com o SQL Server (servidor desligado, nome errado ou firewall).';
  if (/Invalid object name/i.test(m)) return 'Uma das tabelas configuradas não existe no banco: ' + m;
  if (/Invalid column name/i.test(m)) return 'Uma coluna esperada não existe na tabela: ' + m;
  return 'Erro ao ler o ERP: ' + m;
}

// ---------- rotas ----------
async function api(req, res, rota, q) {
  const M = req.method;
  // ---- login (pela rede) e perfis
  if (rota === 'login' && M === 'POST') {
    const c = await lerJson(req);
    const { token, usuario } = acesso.entrar(req.socket.remoteAddress || '', c.login, c.senha);
    res.setHeader('Set-Cookie', `ps_sessao=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
    return enviar(req, res, 200, { ok: true, usuario });
  }
  if (rota === 'sair' && M === 'POST') {
    const u0 = acesso.quem(req); if (u0 && u0.token) acesso.sair(u0.token);
    res.setHeader('Set-Cookie', 'ps_sessao=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return enviar(req, res, 200, { ok: true });
  }
  const u = acesso.quem(req);
  if (rota === 'eu' && M === 'GET') return enviar(req, res, 200, { usuario: u ? { ...u, token: undefined } : null, versao: require('./package.json').version });
  if (!u) return erro(req, res, 401, 'Entre com seu usuário e senha.');
  const bloqueio = acesso.aplicarPerfil(u, rota, M, q);
  if (bloqueio) return erro(req, res, 403, bloqueio);
  req.usuario = u;
  if (rota === 'usuarios' && M === 'GET') return enviar(req, res, 200, { usuarios: acesso.usuarios(), parallello: config.noParallello(), acessoRede: !config.noParallello() && !!config.ler().acessoRede, enderecos: acesso.enderecos(porta()), local: !!u.local });
  if (rota === 'usuarios' && M === 'POST') {
    const c = await lerJson(req);
    if (c.excluir) { acesso.excluirUsuario(String(c.excluir)); return enviar(req, res, 200, { ok: true }); }
    if (c.acessoRede !== undefined) { if (config.noParallello()) throw invalido('Dentro do Parallello o painel não abre pela rede: cada pessoa usa o próprio Parallello.'); if (!u.local) throw invalido('Ligue o acesso pela rede no próprio computador do painel.'); config.salvar({ acessoRede: !!c.acessoRede }); return enviar(req, res, 200, { ok: true, reiniciar: true }); }
    return enviar(req, res, 200, { ok: true, usuario: acesso.salvarUsuario(c) });
  }
  if (rota === 'estado' && M === 'GET') {
    const c = config.ler(), cod = codigos();
    const bases = config.conexoes();
    return enviar(req, res, 200, { bases: bases.filter((x) => x.configurada).map((x) => ({ id: x.id, nome: x.nome })), base: config.selecao(), modo: modo(), hoje: hojeLocal(), ultimaVenda: modo() === 'erp' ? (c.ultimaVenda || null) : null, equipes: cod.equipes || {}, erp: { banco: c.banco ? c.banco.banco : null, servidor: c.banco ? c.banco.servidor : null } });
  }
  if (rota === 'painel' && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null;
    const ini = dePedido(q, hoje);
    let b; try { b = await obterBase(hoje, equipe, q.get('novo') === '1', ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    return enviar(req, res, 200, { modo: modo(), ...calc.painel(b, opcoes(hoje, b, ini)) });
  }
  const mv = rota.match(/^vendedor\/([\w.-]{1,10})$/);
  if (mv && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null;
    const ini = dePedido(q, hoje);
    let b; try { b = await obterBase(hoje, equipe, false, ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const v = calc.vendedor(b, opcoes(hoje, b, ini), mv[1]);
    if (!v) return erro(req, res, 404, 'Vendedor não encontrado nesta equipe.');
    return enviar(req, res, 200, { modo: modo(), ...v });
  }
  const simples = { rentabilidade: calc.rentabilidade, visitas: calc.visitas, resumo: calc.resumoDia, gps: calc.gps, volume: calc.volumeRuptura, maiores: calc.maiores, mapa: calc.mapa, oportunidades: calc.oportunidades,
    metasacomp: calc.acompanhamentoMetas, vendfab: calc.vendedorFabricante, inadimplencia: calc.inadimplencia, estoque: calc.estoque, canais: calc.canais, semanal: calc.semanal, horario: calc.horario, sugestoes: calc.sugestoesMesLista };
  if (simples[rota] && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null, ini = dePedido(q, hoje);
    let b; try { b = await obterBase(hoje, equipe, q.get('novo') === '1', ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    return enviar(req, res, 200, { modo: modo(), ...simples[rota](b, opcoes(hoje, b, ini)) });
  }
  // ---- campanhas
  if (rota === 'campanhas' && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null;
    const lista = gestao.campanhas();
    const out = [];
    for (const cp of lista.sort((a2, b2) => (b2.ini > a2.ini ? 1 : -1))) {
      try { const b = await obterBase(cp.fim < hoje ? cp.fim : hoje < cp.ini ? cp.ini : hoje, equipe, false, cp.ini);
        const r = calc.campanha(b, opcoes(hoje, b, cp.ini), cp); delete r.sellout; delete r.porProduto; out.push(r); }
      catch (e) { out.push({ ...cp, erro: mensagemErp(e) }); }
    }
    return enviar(req, res, 200, { modo: modo(), campanhas: out });
  }
  const mcp = rota.match(/^campanhas\/([a-f0-9]{12})$/);
  if (mcp && M === 'GET') {
    const cp = gestao.campanhas().find((x) => x.id === mcp[1]);
    if (!cp) return erro(req, res, 404, 'Campanha não encontrada.');
    const hoje = dataPedida(q), equipe = q.get('equipe') || null;
    let b; try { b = await obterBase(cp.fim < hoje ? cp.fim : hoje < cp.ini ? cp.ini : hoje, equipe, false, cp.ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    return enviar(req, res, 200, { modo: modo(), ...calc.campanha(b, opcoes(hoje, b, cp.ini), cp) });
  }
  if (rota === 'campanhas' && M === 'POST') {
    const c = await lerJson(req);
    if (c.excluir) { gestao.excluirCampanha(String(c.excluir)); return enviar(req, res, 200, { ok: true }); }
    return enviar(req, res, 200, { ok: true, campanha: gestao.salvarCampanha(c) });
  }
  // ---- plano de ação
  if (rota === 'acoes' && M === 'GET') {
    const hoje = dataPedida(q), vend = q.get('vendedor') || null;
    let lista = gestao.acoes(); if (vend) lista = lista.filter((a2) => a2.vendedor === config.normCod(vend));
    const ini = lista.reduce((m, a2) => (a2.criadaEm < m ? a2.criadaEm : m), hoje);
    let b; try { b = await obterBase(hoje, q.get('equipe') || null, false, ini < hoje ? ini : null); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const vendedores = calc.vendedoresDaEquipe(b, comOcultos(codigos(), b), []).map((v) => ({ cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || v.cod }));
    if (q.get('equipe')) { const daEquipe = new Set(vendedores.map((v) => v.cod)); lista = lista.filter((a2) => daEquipe.has(a2.vendedor)); }
    const clientes = b.clientes.filter((c) => !vend || c.ven === config.normCod(vend)).map((c) => ({ cod: c.cod, nome: c.fan || c.raz || c.cod, ven: c.ven, bai: c.bai || '' }));
    return enviar(req, res, 200, { modo: modo(), acoes: calc.acoesComProgresso(b, lista, hoje), vendedores, clientes });
  }
  if (rota === 'acoes' && M === 'POST') {
    const c = await lerJson(req);
    if (c.excluir) { gestao.excluirAcao(String(c.excluir)); return enviar(req, res, 200, { ok: true }); }
    return enviar(req, res, 200, { ok: true, acao: gestao.salvarAcao({ ...c, autor: req.usuario ? req.usuario.nome : '' }) });
  }
  // ---- avisos por e-mail
  if (rota === 'avisos' && M === 'GET') return enviar(req, res, 200, avisos.ler());
  if (rota === 'avisos' && M === 'POST') return enviar(req, res, 200, { ok: true, avisos: avisos.salvar(await lerJson(req)) });
  if (rota === 'avisos/testar' && M === 'POST') {
    try { await avisos.enviar(await gerarAviso()); return enviar(req, res, 200, { ok: true }); }
    catch (e) { registrarErro(`teste de e-mail: ${e.message}`); return enviar(req, res, 200, { ok: false, erro: e.message }); }
  }
  if (rota === 'clientes' && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null, ini = dePedido(q, hoje);
    let b; try { b = await obterBase(hoje, equipe, false, ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    return enviar(req, res, 200, { modo: modo(), ...calc.clientesEquipe(b, opcoes(hoje, b, ini)) });
  }
  const mf = rota.match(/^fabricante\/([^/]{1,20})$/);
  if (mf && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null, vend = q.get('vendedor') || null;
    const ini = dePedido(q, hoje);
    let b; try { b = await obterBase(hoje, equipe, false, ini); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const f = calc.fabricante(b, opcoes(hoje, b, ini), decodeURIComponent(mf[1]), vend);
    if (!f) return erro(req, res, 404, 'Nenhuma venda desse fabricante no período.');
    return enviar(req, res, 200, { modo: modo(), ...f });
  }
  const mc = rota.match(/^cliente\/([\w.-]{1,16})$/);
  if (mc && M === 'GET') {
    const hoje = dataPedida(q), equipe = q.get('equipe') || null;
    let b, det;
    try {
      b = await obterBase(hoje, equipe, false, dePedido(q, hoje));
      if (modo() === 'erp' && b.unificada) {   // o mesmo cliente pode estar nas duas bases: lê cada uma com o código de lá
        const onde = (b.mapas.clientes[mc[1]] || []).filter((x, i, l) => l.findIndex((y) => y.base === x.base) === i);
        const ids = b.bases.map((x) => x.id);
        const dets = await Promise.all(ids.map((id) => { const o = onde.find((x) => x.base === id); return o ? config.comBase(id, () => consultas.carregarCliente({ hoje, cliente: o.cod })) : null; }));
        det = unir.unificarCliente(dets, ids, b);
      } else det = modo() === 'erp' ? await consultas.carregarCliente({ hoje, cliente: mc[1] }) : demo.cliente(hoje, mc[1]);
    } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const c = calc.cliente(det, b, opcoes(hoje, b, dePedido(q, hoje)), mc[1]);
    if (!c) return erro(req, res, 404, 'Cliente não encontrado.');
    if (u.perfil === 'vendedor') {   // vendedor só abre cliente da carteira dele
      const cad = (det.cadastro || [])[0] || {}; const dele = [cad.v1, cad.v2, cad.v3, cad.v4, cad.v5].map((x) => x && config.normCod(String(x))).includes(u.vendedor) || b.clientes.some((x) => x.cod === mc[1] && x.ven === u.vendedor);
      if (!dele) return erro(req, res, 403, 'Esse cliente não é da sua carteira.');
    }
    return enviar(req, res, 200, { modo: modo(), ...c });
  }
  if (rota === 'metas' && M === 'GET') {
    const mes = q.get('mes') || hojeLocal().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) throw invalido('Mês inválido.');
    let vendedores = [], categorias = [], fabricantes = [], produtos = [], doBanco = null, erroLeitura = null;
    try {
      const b = await obterBase(`${mes}-01` > hojeLocal() ? hojeLocal() : `${mes}-01`, null, false);
      const cod = comOcultos(codigos(), b);
      const salvasJa = Object.keys(metas.doMes(mes).vendedores || {});   // quem já tem meta também aparece
      vendedores = calc.vendedoresDaEquipe(b, cod, salvasJa).map((v) => ({ cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || v.cod }))
        .sort((a2, b2) => String(a2.nome).localeCompare(String(b2.nome)));
      categorias = [...new Set(b.produtos.map((p) => p.cat).filter(Boolean))].sort().map((c) => ({ cod: c, nome: (cod.categorias || {})[c] || c }));
      doBanco = (b.metasBanco || {})[mes] || null;
      // fabricantes e produtos do cadastro (os que têm venda nos últimos meses primeiro)
      const vendeu = new Map(); for (const x of b.vendas) vendeu.set(x.p, (vendeu.get(x.p) || 0) + x.val);
      const fabVal = new Map(); for (const pr of b.produtos) if (pr.fab) fabVal.set(pr.fab, (fabVal.get(pr.fab) || 0) + (vendeu.get(pr.cod) || 0));
      fabricantes = [...fabVal.entries()].sort((a2, b2) => b2[1] - a2[1]).map(([f]) => ({ cod: f, nome: (cod.fabricantes || {})[f] || f }));
      produtos = b.produtos.map((pr) => ({ cod: pr.cod, des: pr.des || pr.cod, fab: (cod.fabricantes || {})[pr.fab] || pr.fab || '', vendido: vendeu.get(pr.cod) || 0 }))
        .sort((a2, b2) => b2.vendido - a2.vendido || String(a2.des).localeCompare(String(b2.des)));
    } catch (e) { erroLeitura = mensagemErp(e); }
    const salvas = metas.doMes(mes);
    const atuais = metas.temMetas(salvas) ? salvas : modo() === 'demo' ? { ...salvas, ...demo.metas(`${mes}-01`) } : { ...salvas, ...(doBanco || {}) };
    return enviar(req, res, 200, { mes, vendedores, categorias, fabricantes, produtos, metas: { vendedores: {}, categorias: {}, fabricantes: {}, produtos: {}, ...atuais }, salvas: metas.temMetas(salvas), erro: erroLeitura });
  }
  if (rota === 'metas/historico' && M === 'GET') {
    const alvo = q.get('mes') || hojeLocal().slice(0, 7); if (!/^\d{4}-\d{2}$/.test(alvo)) throw invalido('Mês inválido.');
    const hoje = hojeLocal(); const b = await obterBase(hoje, q.get('equipe') || null, false);
    const [a0, m0] = alvo.split('-').map(Number); const ant = `${new Date(a0, m0 - 2, 1).getFullYear()}-${String(new Date(a0, m0 - 2, 1).getMonth() + 1).padStart(2, '0')}`;
    return enviar(req, res, 200, { ...calc.historicoMetas(b, opcoes(hoje, b), alvo, metas.doMes(ant)), mesAnterior: ant, metasAnteriores: metas.doMes(ant) });
  }
  if (rota === 'metas' && M === 'POST') {
    const c = await lerJson(req);
    metas.salvarMes(String(c.mes || ''), c, Array.isArray(c.soEstes) ? c.soEstes.map(String) : null);   // soEstes: tela filtrada por região, não apaga a meta dos outros
    return enviar(req, res, 200, { ok: true });
  }
  if (rota === 'assistente/estado' && M === 'GET') return enviar(req, res, 200, { ligado: assistente.ler().ligado });
  if (rota === 'assistente' && M === 'POST') {
    const c = await lerJson(req);
    let dados = '';
    if (u.perfil !== 'vendedor') {   // o vendedor tira dúvida sobre o painel; os números da equipe ficam de fora
      try {
        const hoje = dataPedida(q), ini = dePedido(q, hoje), equipe = q.get('equipe') || null;
        const b = await obterBase(hoje, equipe, false, ini); const op = opcoes(hoje, b, ini);
        const cod = op.codigos || {};
        dados = assistente.resumoDados(calc.painel(b, op), calc.maiores(b, op), [equipe ? 'Equipe ' + ((cod.equipes || {})[equipe] || equipe) : 'Todas as equipes', b.unificada ? 'Bases: todas juntas' : ''].filter(Boolean).join(' · '));
      } catch (e) { dados = 'Não consegui ler os números agora: ' + mensagemErp(e); }
    }
    const resposta = await assistente.perguntar({ pergunta: c.pergunta, historico: c.historico, tela: c.tela, dados, perfil: u.perfil });
    return enviar(req, res, 200, { resposta });
  }
  if (rota === 'config/margem' && M === 'GET') { const k = config.ler().codigos; return enviar(req, res, 200, { margemMinima: k.margemMinima ?? 18, ...calc.parametrosMargem(k) }); }
  if (rota === 'config/margem' && M === 'POST') {
    const n = await lerJson(req); const c = config.ler();
    const num = (v, min, max, nome) => { const x = Number(String(v).replace(',', '.')); if (!(x >= min && x <= max)) throw invalido(`${nome}: use um número de ${min} a ${max}.`); return x; };
    c.codigos.margemMinima = num(n.margemMinima, 0, 100, 'Margem mínima');
    c.codigos.taxaFinanceiraMes = num(n.taxaMes, 0, 20, 'Juros ao mês');
    c.codigos.fretePercentual = num(n.fretePct, 0, 50, 'Frete');
    c.codigos.descontaICMSF = !!n.descontaICMSF;
    config.gravar(c); cache.clear();
    return enviar(req, res, 200, { ok: true });
  }
  if (rota === 'config/whatsapp' && M === 'GET') return enviar(req, res, 200, whats.ler());
  if (rota === 'config/whatsapp' && M === 'POST') return enviar(req, res, 200, whats.salvar(await lerJson(req)));
  if (rota === 'config/whatsapp/testar' && M === 'POST') {
    const c = await lerJson(req);
    const texto = c.tipo === 'alerta' ? (await whatsAlerta()) || 'Alerta do meio do dia: nada que precise de ação agora ✅' : await whatsResumo();
    return enviar(req, res, 200, await whats.enviarTodos(texto, c.telefone ? String(c.telefone).replace(/\D/g, '') : null));
  }
  if (rota === 'config/assistente' && M === 'GET') return enviar(req, res, 200, assistente.ler());
  if (rota === 'config/assistente' && M === 'POST') return enviar(req, res, 200, assistente.salvar(await lerJson(req)));
  // ---- vendedores que saíram: tirar/voltar à lista (vale para todas as bases, pelo CPF)
  if (rota === 'equipe/ocultos' && M === 'GET') {
    const hoje = hojeLocal();
    let b; try { b = await obterBase(hoje, null, false); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const ocultos = new Set(ocultosDaBase(b));
    // só quem é vendedor de verdade: cargo V, admitido (situação A) e com CPF.
    // Em "Todas (juntas)": só quem tem o mesmo CPF achado nas duas bases (é assim que vira um vendedor só).
    const nasBases = (v) => new Set(((b.mapas && b.mapas.vendedores[v.cod]) || []).map((x) => x.base)).size;
    const vale = (v) => String(v.cargo || '').trim().toUpperCase() === 'V' && String(v.sit || '').trim().toUpperCase() === 'A'
      && digitosCpf(v.cpf).length >= 11 && (!b.unificada || nasBases(v) >= b.bases.length);
    const vendedores = b.vendedores.filter(vale).map((v) => ({ cod: v.cod, codigo: v.codigo || v.cod, nome: v.nome || v.guerra || v.cod, oculto: ocultos.has(v.cod) }))
      .sort((x, y) => (x.oculto - y.oculto) || String(x.nome).localeCompare(String(y.nome)));
    return enviar(req, res, 200, { vendedores });
  }
  if (rota === 'equipe/ocultos' && M === 'POST') {
    if (u.perfil !== 'gerente') throw invalido('Só o gerente tira vendedor da lista.');
    const c = await lerJson(req); const cod = String(c.cod || '');
    let b; try { b = await obterBase(hojeLocal(), null, false); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    const v = b.vendedores.find((x) => x.cod === cod); if (!v) throw invalido('Vendedor não encontrado.');
    const k = chaveVend(v, b);
    comBasePrincipal(() => {
      const cfg = config.ler(); let l = (cfg.vendedoresOcultos || []).filter((a) => !mesmaChave(a, k));
      if (c.ocultar) l = [...l, { ...k, nome: v.nome || v.guerra || v.cod, em: hojeLocal() }];
      cfg.vendedoresOcultos = l; config.gravar(cfg);
    });
    return enviar(req, res, 200, { ok: true, oculto: !!c.ocultar });
  }
  if (rota === 'sugestaomes' && M === 'GET') {
    const cc = String(q.get('cliente') || '').trim().slice(0, 80); if (!cc) throw invalido('Cliente não informado.');
    const hoje = dataPedida(q);
    const b = await obterBase(hoje, q.get('equipe') || null, false, null);   // sempre o mês vigente da data escolhida (carrega os 3 meses anteriores)
    return enviar(req, res, 200, calc.sugestaoMes(b, opcoes(hoje, b, null), cc));
  }
  if (rota === 'mixcliente' && M === 'GET') {
    const cc = String(q.get('cliente') || '').slice(0, 80); if (!cc) throw invalido('Cliente não informado.');
    if (u.perfil === 'vendedor') throw invalido('Sem permissão.', 403);
    const hoje = dataPedida(q), ini = dePedido(q, hoje);
    const b = await obterBase(hoje, q.get('equipe') || null, false, ini);
    return enviar(req, res, 200, calc.mixCliente(b, opcoes(hoje, b, ini), cc, String(q.get('ref') || 'empresa')));
  }
  if (rota === 'ciclos' && M === 'GET') {   // ciclos de meta para o seletor do cabeçalho
    const hoje = dataPedida(q); let b = null; try { b = await obterBase(hoje, null, false, null); } catch { /* só os salvos */ }
    const com = new Set(Object.entries(metasTodas(hoje, b)).filter(([, v]) => v && Object.keys(v.vendedores || {}).length).map(([k]) => k));
    const h = new Date(hoje + 'T00:00:00'), l = [];
    for (let i = 1; i >= -12; i--) { const d = new Date(h.getFullYear(), h.getMonth() + i, 1); const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; l.push({ ciclo: k, temMeta: com.has(k) }); }
    for (const k of com) if (!l.some((x) => x.ciclo === k)) l.push({ ciclo: k, temMeta: true });
    l.sort((a, z) => z.ciclo.localeCompare(a.ciclo));
    return enviar(req, res, 200, { ciclos: l, atual: hoje.slice(0, 7) });
  }
  if (rota === 'regioes' && M === 'GET') {
    let b; try { b = await obterBaseToda(hojeLocal(), q.get('equipe') || null, false); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    return enviar(req, res, 200, { ...regioesDe(b), categoriasCli: categoriasCliDe(b) });
  }
  if (rota === 'conexoes' && M === 'GET') return enviar(req, res, 200, { conexoes: config.conexoes() });
  if (rota === 'conexoes' && M === 'POST') {
    if (u.perfil !== 'gerente') throw invalido('Só o gerente mexe nas conexões.');
    const c = await lerJson(req); let id = null;
    if (c.nova) id = config.novaConexao(c.nome);
    else if (c.excluir) config.excluirConexao(String(c.excluir));
    else if (c.renomear) config.renomearConexao(String(c.renomear), c.nome);
    cache.clear(); codigosJuntos = null;
    return enviar(req, res, 200, { ok: true, id, conexoes: config.conexoes() });
  }
  if (rota === 'config' && M === 'GET') {
    const c = config.ler();
    const pl = config.noParallello() ? { mensagem: config.MSG_PARALLELLO, windows: !!(config.conexaoDaBase(c.baseId) || {}).windows, temConexao: !!config.conexaoDaBase(c.baseId) } : null;
    return enviar(req, res, 200, { parallello: pl, banco: c.banco ? { ...c.banco, senha: undefined, senhaCifrada: undefined, temSenha: !!(c.banco.senhaCifrada || c.banco.senha) } : null, tabelas: c.tabelas, codigos: c.codigos, acessoRede: c.acessoRede, modo: modo(), base: { id: c.baseId, nome: c.baseNome }, conexoes: config.conexoes() });
  }
  if (rota === 'config' && M === 'POST') {
    const corpo = await lerJson(req);
    config.salvar(corpo);
    cache.clear();
    // salvou a conexão: conecta e acha as tabelas sozinho (ninguém precisa saber os nomes)
    if (corpo.conectar && (corpo.banco || config.noParallello())) {   // no Parallello a conexão já vem pronta
      try {
        const achou = await consultas.descobrirTabelas();
        const cfg = config.ler();
        const p = await consultas.conectarPublico(cfg);
        const ops = await consultas.calibrar(p, cfg);   // operações, equipes, categorias, bairros, feriados, metas do banco
        cache.clear();
        const diag = await consultas.diagnostico(hojeLocal());
        return enviar(req, res, 200, { ok: true, modo: modo(), achou, tabelas: config.ler().tabelas, operacoes: { venda: ops.opVenda.length, devolucao: ops.opDevolucao.length, fora: ops.opFora.length }, diag });
      } catch (e) { return enviar(req, res, 200, { ok: false, modo: modo(), erro: mensagemErp(e) }); }
    }
    return enviar(req, res, 200, { ok: true, modo: modo() });
  }
  if (rota === 'filtros' && M === 'GET') {
    if (modo() !== 'erp') return enviar(req, res, 200, { disponivel: false });
    try { return enviar(req, res, 200, { disponivel: true, ...(await consultas.opcoesFiltros()) }); }
    catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
  }
  // ---- fabricantes que fazem parte dos números (Configurações)
  if (rota === 'config/fabricantes' && M === 'GET') {
    const sel = fabSel(), hoje = hojeLocal(), bases = modo() === 'erp' ? config.conexoes().filter((x) => x.configurada) : [{ id: '1', nome: 'Demonstração' }];
    const lista = [];
    for (const bx of bases) {
      let b; try { b = await config.comBase(bx.id, () => obterBaseBruta(hoje, null, false, null)); } catch (e) { continue; }
      const nomes = modo() === 'erp' ? config.comBase(bx.id, () => config.ler().codigos.fabricantes || {}) : (demo.CODIGOS_DEMO.fabricantes || {});
      const desde = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
      const porFab = new Map();
      const vendeu = new Map(); for (const v of b.vendas) if (v.d >= desde) vendeu.set(v.p, (vendeu.get(v.p) || 0) + (v.val || 0));
      for (const pr of b.produtos) { const f = String(pr.fab ?? '').trim(); const x = porFab.get(f) || { produtos: 0, venda90: 0 }; x.produtos++; x.venda90 += vendeu.get(pr.cod) || 0; porFab.set(f, x); }
      for (const [f, x] of porFab) lista.push({ chave: chaveFab(bx.id, f), base: bx.id, baseNome: bx.nome, cod: f, nome: nomes[f] || f || 'Sem fabricante', ...x });
    }
    lista.sort((a, b2) => b2.venda90 - a.venda90 || a.nome.localeCompare(b2.nome));
    return enviar(req, res, 200, { ativo: !!sel.ativo, marcados: sel.lista || [], fabricantes: lista, variasBases: bases.length > 1 });
  }
  if (rota === 'config/fabricantes' && M === 'POST') {
    if (u.perfil && u.perfil !== 'gerente' && u.perfil !== 'admin') throw invalido('Só o gerente pode mudar isso.', 403);
    const corpo = await lerJson(req);
    const lista = [...new Set((Array.isArray(corpo.lista) ? corpo.lista : []).map((x) => String(x).slice(0, 80)))];
    comBasePrincipal(() => { const c = config.ler(); c.fabricantesSel = { ativo: !!corpo.ativo && lista.length > 0, lista }; config.gravar(c); });
    cache.clear();
    return enviar(req, res, 200, { ok: true, ativo: !!corpo.ativo && lista.length > 0, marcados: lista.length });
  }
  if (rota === 'filtros' && M === 'POST') {
    const corpo = await lerJson(req);
    config.salvarFiltros(corpo);
    // o tipo de produto vale para todas as bases (os códigos de tipo são os mesmos no ATIVO)
    // os filtros desta tela valem para TODAS as bases (os códigos de tipo são os mesmos no ATIVO)
    const atual = config.baseAtual(), k0 = config.ler().codigos;
    for (const cx of config.conexoes()) if (cx.id !== atual) config.comBase(cx.id, () => { const c2 = config.ler(); c2.codigos.filtroTipoProduto = k0.filtroTipoProduto || []; c2.codigos.filtroTipoOp = k0.filtroTipoOp || []; if (k0.raioGps) c2.codigos.raioGps = k0.raioGps; c2.codigos.calibradoEm = null; config.gravar(c2); });
    cache.clear();
    let operacoes = null;
    if (modo() === 'erp') {   // refaz a lista de operações de venda com o filtro novo
      try { const cfg = config.ler(); const k = await consultas.calibrar(await consultas.conectarPublico(cfg), cfg); operacoes = { venda: k.opVenda.length, devolucao: k.opDevolucao.length, bonificacao: k.opBonificacao.length, fora: k.opFora.length }; }
      catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
    }
    return enviar(req, res, 200, { ok: true, operacoes });
  }
  if (rota === 'config/testar' && M === 'POST') {
    try { return enviar(req, res, 200, await consultas.testarConexao()); } catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
  }
  if (rota === 'config/descobrir' && M === 'POST') {
    try { const achou = await consultas.descobrirTabelas(); cache.clear(); return enviar(req, res, 200, { achou, tabelas: config.ler().tabelas, modo: modo() }); }
    catch (e) { throw Object.assign(new Error(mensagemErp(e)), { status: 502 }); }
  }
  return erro(req, res, 404, 'Rota desconhecida.');
}

function criarServidor() {
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://x');
      if (u.pathname.startsWith('/api/')) {
        if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return erro(req, res, 403, 'Origem não permitida.');
        const rotaApi = u.pathname.slice(5).replace(/\/+$/, '');
        const regPedida = String(u.searchParams.get('regiao') || '').slice(0, 60);
        const ehMeta = /^metas/.test(rotaApi);   // metas: números do vendedor inteiro; a região só escolhe QUAIS vendedores aparecem
        // painel e telas de meta/vendedor: a região escolhe OS VENDEDORES que atendem a cidade; os números são deles inteiros (venda completa x meta do ciclo)
        const porVend = /^(painel|vendedor|resumo|vendfab)/.test(rotaApi);
        const reg = /^(config|filtros|conexoes|equipe\/ocultos)/.test(rotaApi) || ehMeta || porVend ? '' : regPedida;
        const catPedida = /^(config|filtros|conexoes|equipe\/ocultos)/.test(rotaApi) ? '' : String(u.searchParams.get('catcli') || '').slice(0, 20);
        const cicloPedido = /^\d{4}-\d{2}$/.test(u.searchParams.get('ciclo') || '') ? u.searchParams.get('ciclo') : '';   // ciclo de venda da META (AAAA-MM)
        return await ctxReq.run({ regiao: reg, regiaoVend: ehMeta || porVend ? regPedida : '', porVend: porVend && !!regPedida, ciclo: cicloPedido, catCli: catPedida }, () => config.comBase(escolherBase(rotaApi, u.searchParams), () => api(req, res, rotaApi, u.searchParams)));
      }
      if (req.method !== 'GET') return erro(req, res, 405, 'Método não permitido.');
      if (u.pathname.startsWith('/vendor/leaflet/') && LEAFLET) {
        const a = path.normalize(path.join(LEAFLET, decodeURIComponent(u.pathname.slice('/vendor/leaflet/'.length))));
        if (!a.startsWith(LEAFLET) || !fs.existsSync(a) || !fs.statSync(a).isFile()) return erro(req, res, 404, 'Não encontrado.');
        return enviar(req, res, 200, fs.readFileSync(a), TIPOS[path.extname(a)] || 'application/octet-stream');
      }
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/' || !path.extname(rel)) rel = '/index.html';
      const arq = path.normalize(path.join(PUBLIC, rel));
      if (!arq.startsWith(PUBLIC) || !fs.existsSync(arq)) return erro(req, res, 404, 'Não encontrado.');
      return enviar(req, res, 200, fs.readFileSync(arq), TIPOS[path.extname(arq)] || 'application/octet-stream');
    } catch (e) {
      if (!e.status) console.error(new Date().toLocaleString('pt-BR'), req.url, e.stack || e.message);
      if (!res.headersSent) erro(req, res, e.status || 500, e.message || 'Erro inesperado.');
    }
  });
}

/** E-mail do dia: resumo do último dia útil + pontos de atenção do painel. */
async function gerarAviso() {
  const hoje = hojeLocal(), cod = codigos();
  const h = new Date(hoje + 'T00:00:00'); const dez = new Date(h.getTime() - 10 * 864e5);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dia = calc.diasUteis(iso(dez), iso(new Date(h.getTime() - 864e5)), cod).slice(-1)[0] || hoje;
  const b = await obterBase(dia, null, true, dia);
  const resumo = calc.resumoDia(b, opcoes(dia, b, dia));
  const bh = await obterBase(hoje, null, false);
  const pn = calc.painel(bh, opcoes(hoje, bh));
  return avisos.montar({ resumo, painel: pn, equipeNome: 'Todas as equipes' });
}
async function dadosDoDia() {
  const hoje = hojeLocal(), cod = codigos();
  const h = new Date(hoje + 'T00:00:00'); const dez = new Date(h.getTime() - 10 * 864e5);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dia = calc.diasUteis(iso(dez), iso(new Date(h.getTime() - 864e5)), cod).slice(-1)[0] || hoje;
  const b = await obterBase(dia, null, true, dia);
  const resumo = calc.resumoDia(b, opcoes(dia, b, dia));
  const bh = await obterBase(hoje, null, false);
  return { resumo, painel: calc.painel(bh, opcoes(hoje, bh)), equipeNome: 'Todas as equipes' };
}
const whatsResumo = async () => whats.textoResumo(await dadosDoDia());
const whatsAlerta = async () => { const hoje = hojeLocal(); const bh = await obterBase(hoje, null, true); return whats.textoAlerta({ painel: calc.painel(bh, opcoes(hoje, bh)), equipeNome: 'Todas as equipes' }); };

function porta() { return parseInt(process.env.PORTA || config.ler().porta || 3300, 10); }
function iniciar() {
  return new Promise((ok, falha) => {
    const srv = criarServidor();
    // dentro do Parallello o painel é só do Parallello: nunca abre para a rede (nada de abrir pelo navegador)
    const host = config.ler().acessoRede && !config.noParallello() ? '0.0.0.0' : '127.0.0.1';
    if (config.ler().acessoRede && !acesso.usuarios().length) console.log('Acesso pela rede ligado, mas nenhum usuário cadastrado: crie os usuários em Configurações.');
    srv.once('error', falha);
    whats.agendar(() => config.comBase(selecaoPadrao(), whatsResumo), () => config.comBase(selecaoPadrao(), whatsAlerta), (m) => { console.log(`${new Date().toLocaleString('pt-BR')} ${m}`); registrarErro(m); });
    avisos.agendar(() => config.comBase(selecaoPadrao(), gerarAviso), (m) => { console.log(`${new Date().toLocaleString('pt-BR')} ${m}`); registrarErro(m); });
    srv.listen(porta(), host, () => { console.log(`${new Date().toLocaleString('pt-BR')} Painel do supervisor no ar: http://localhost:${porta()} (${modo() === 'erp' ? 'lendo o ERP' : 'dados de demonstração'})`); ok({ servidor: srv, porta: porta() }); });
  });
}
if (require.main === module) iniciar().catch((e) => { console.error(e.code === 'EADDRINUSE' ? `A porta ${porta()} já está em uso: o painel já está aberto?` : e.message); process.exit(1); });

module.exports = { criarServidor, iniciar, porta };
