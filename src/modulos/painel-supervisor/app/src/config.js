// ============================================================
// CONFIGURAÇÃO (dados\config.json)
//   banco      conexão com o SQL Server do ERP (só leitura)
//   tabelas    nome real de cada tabela do ERP
//   codigos    o significado dos códigos do ERP (situação, tipo de operação...)
// A senha do banco fica criptografada (AES-256-GCM) com a chave em dados\chave.key.
// ============================================================
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PASTA_DADOS = process.env.PAINEL_DADOS || path.join(__dirname, '..', 'dados');
const ARQ = path.join(PASTA_DADOS, 'config.json');
const ARQ_CHAVE = path.join(PASTA_DADOS, 'chave.key');

const PADRAO = {
  porta: 3300,
  acessoRede: false,            // true = outros computadores da rede abrem pelo navegador
  banco: null,                  // { servidor, banco, usuario, senhaCifrada, porta? }
  tabelas: {                    // >>> nomes reais das tabelas do ERP
    // nomes das tabelas no ATIVO (informados pelo Thiago); se algum não existir, o Conectar procura pelas colunas
    // (o banco diferencia maiúsculas e minúsculas: escrever exatamente como no SQL Server)
    pedido: 'dbo.Pedidos', item: 'dbo.Itens de Pedido', produto: 'dbo.Produtos', cliente: 'dbo.Clientes',
    vendedor: 'dbo.Pessoal', estoque: 'dbo.Estoque', receber: 'dbo.Contas a Receber', operacao: 'dbo.Operações',
  },
  codigos: {
    opVenda: [], opDevolucao: [],   // códigos das operações: descobertos sozinhos pelo nome (calibrar)
    tipoOpVenda: ['V'],         // TipoOp das operações de venda
    tipoOpDevolucao: ['D'],     // TipoOp das devoluções
    situacaoCancelado: ['C'],   // Situacao de pedido cancelado
    situacoesBloqueio: {},      // Situacao de pedido parado → motivo, ex.: { "B": "Crédito" }
    vendedorAtivo: [],          // Situacao de vendedor ativo (vazio = todos os que têm carteira ou venda)
    cargoVendedor: [],          // Cargo de vendedor (vazio = todos)
    diaSemana1: 'domingo',      // no roteiro (SeqVis), o dia 1 é domingo ou segunda
    sabadoUtil: true,
    feriados: [],               // ["2026-12-25", ...]
    margemMinima: 18,           // % de margem abaixo da qual o pedido aparece em alerta
    equipes: {},                // Equipe → nome, ex.: { "1": "Equipe Norte" }
    categorias: {},             // Categoria do produto → nome
    motivosDevolucao: {},       // CodRet → nome
    raioGps: 300,               // até quantos metros do cliente o pedido conta como feito "no ponto do cliente"
    filtroTipoProduto: [],      // Produtos.Tipo que entram nos relatórios (vazio = todos)
    filtroTipoOp: [],           // Operações.TipoOp que entram no painel (vazio = automático pelo nome). D = devolução, B = bonificação, o resto = venda
  },
};

function garantirPasta() { fs.mkdirSync(PASTA_DADOS, { recursive: true }); }
function chave() {
  garantirPasta();
  if (!fs.existsSync(ARQ_CHAVE)) fs.writeFileSync(ARQ_CHAVE, crypto.randomBytes(32));
  return fs.readFileSync(ARQ_CHAVE);
}
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const d = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
}
function decifrar(b64) {
  if (!b64) return '';
  try {
    const b = Buffer.from(b64, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', chave(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}

// ---------- várias bases (conexões) ----------
// A base principal ("1") é a conexão de sempre (banco/tabelas/codigos no topo do config.json).
// As outras ficam em conexoesExtras: [{ id, nome, banco, tabelas, codigos, ultimaVenda }].
// Tudo que roda dentro de comBase(id, fn) enxerga ler()/gravar() daquela base, sem mudar o resto do código.
const { AsyncLocalStorage } = require('async_hooks');
const contexto = new AsyncLocalStorage();
const POR_BASE = ['banco', 'tabelas', 'codigos', 'ultimaVenda'];
const selecao = () => (contexto.getStore() || {}).base || '1';           // '1', '2'... ou 'todas'
const baseAtual = () => (selecao() === 'todas' ? '1' : selecao());       // config que vale (em "todas", a principal)
const comBase = (id, fn) => contexto.run({ base: String(id || '1') }, fn);

// ---------- conexões do Parallello ----------
// Dentro do Parallello a conexão com o banco NÃO é cadastrada aqui: cada conexão do Parallello
// (Ctrl+Shift+B na tela inicial > Conexão com o banco) é uma base do painel. O Parallello passa a lista
// ao ligar este servidor (PARALLELLO_CONEXOES, apagada do ambiente em seguida); as senhas ficam só na memória.
// Tabelas, códigos e calibração continuam guardados por base (a ligação base ↔ conexão fica em ligacaoParallello).
const CONEXOES_PARALLELLO = (() => {
  const t = process.env.PARALLELLO_CONEXOES;
  if (t === undefined) return null;
  delete process.env.PARALLELLO_CONEXOES;
  try { return JSON.parse(t).filter((c) => c && c.id); } catch { return []; }
})();
const noParallello = () => CONEXOES_PARALLELLO !== null;
const MSG_PARALLELLO = 'A conexão com o banco é a do Parallello: na tela inicial do Parallello, aperte Ctrl+Shift+B e vá em Conexão com o banco. Cada conexão de lá é uma base aqui.';

function lerArquivo() { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } }

/** Liga cada conexão do Parallello a uma base do painel (a primeira fica na base principal, "1"). */
function sincronizarParallello() {
  if (!noParallello()) return;
  const f = lerArquivo();
  const atuais = new Set(CONEXOES_PARALLELLO.map((p) => p.id));
  const lig = Object.fromEntries(Object.entries(f.ligacaoParallello || {}).filter(([pid]) => atuais.has(pid)));
  const usadas = new Set(Object.values(lig));
  const extras = f.conexoesExtras || [];
  for (const p of CONEXOES_PARALLELLO) {
    if (lig[p.id]) continue;
    let id = !usadas.has('1') ? '1' : (extras.find((e) => !usadas.has(e.id)) || {}).id;
    if (!id) {   // base nova para esta conexão
      id = String(Math.max(1, ...extras.map((e) => Number(e.id) || 1)) + 1);
      extras.push({ id, nome: p.nome, banco: null, tabelas: {}, codigos: {} });
    }
    lig[p.id] = id; usadas.add(id);
  }
  // o nome de cada base é o da conexão do Parallello
  for (const p of CONEXOES_PARALLELLO) {
    const id = lig[p.id];
    if (id === '1') f.nomeBase1 = p.nome; else { const e = extras.find((x) => x.id === id); if (e) e.nome = p.nome; }
  }
  f.conexoesExtras = extras; f.ligacaoParallello = lig;
  escrever(f);
}
/** A conexão do Parallello ligada a uma base, ou null. */
function conexaoDaBase(id, f = lerArquivo()) {
  if (!noParallello()) return null;
  const pid = Object.keys(f.ligacaoParallello || {}).find((k) => f.ligacaoParallello[k] === String(id));
  return CONEXOES_PARALLELLO.find((p) => p.id === pid) || null;
}
/** Conexão no formato do painel (a senha vem pronta, sem cifra). */
function bancoDoParallello(p) {
  if (!p || p.windows) return null;
  return { servidor: p.servidor, banco: p.banco, usuario: p.usuario, porta: p.porta || undefined, senha: p.senha, criptografar: !!p.criptografar, parallello: true };
}
function completar(c) { return { ...PADRAO, ...c, tabelas: { ...PADRAO.tabelas, ...(c.tabelas || {}) }, codigos: { ...PADRAO.codigos, ...(c.codigos || {}) } }; }
function ler() {
  const c = lerArquivo(); const id = baseAtual();
  const pl = noParallello() ? { banco: bancoDoParallello(conexaoDaBase(id, c)) } : {};   // no Parallello a conexão é a dele
  if (id !== '1') { const x = (c.conexoesExtras || []).find((e) => e.id === id);
    if (x) return completar({ ...c, banco: x.banco || null, tabelas: x.tabelas || {}, codigos: x.codigos || {}, ultimaVenda: x.ultimaVenda || null, baseId: id, baseNome: x.nome, ...pl }); }
  return completar({ ...c, baseId: '1', baseNome: c.nomeBase1 || 'Base 1', ...pl });
}
function escrever(out) {
  garantirPasta();
  fs.writeFileSync(ARQ + '.tmp', JSON.stringify(out, null, 2));
  fs.renameSync(ARQ + '.tmp', ARQ);
}
function gravar(c) {
  const id = baseAtual(); const f = lerArquivo();
  if (id !== '1') {   // numa base extra só muda o que é dela (conexão, tabelas, códigos); o resto do arquivo fica como está
    const extra = {}; for (const k of POR_BASE) extra[k] = c[k];
    if (noParallello()) delete extra.banco;   // a conexão do Parallello nunca vai para o arquivo
    return escrever({ ...f, conexoesExtras: (f.conexoesExtras || []).map((e) => (e.id === id ? { ...e, ...extra } : e)) });
  }
  const out = { ...c }; delete out.baseId; delete out.baseNome;
  out.conexoesExtras = f.conexoesExtras; out.nomeBase1 = f.nomeBase1;   // a lista de conexões só muda pelas funções de conexão
  if (noParallello()) { out.banco = f.banco ?? null; out.ligacaoParallello = f.ligacaoParallello; }   // a conexão do Parallello nunca vai para o arquivo
  escrever(out);
}
/** Lista as bases: [{ id, nome, configurada }]. */
function conexoes() {
  const f = lerArquivo();
  if (noParallello()) {
    // as bases são as conexões do Parallello; sem nenhuma, fica a principal sem conexão (demonstração)
    const l = CONEXOES_PARALLELLO.map((p) => ({ id: (f.ligacaoParallello || {})[p.id], nome: p.nome, windows: !!p.windows }))
      .filter((x) => x.id).sort((a, b) => (a.id === '1' ? -1 : b.id === '1' ? 1 : 0));
    if (!l.some((x) => x.id === '1')) l.unshift({ id: '1', nome: f.nomeBase1 || 'Base 1' });
    return l.map((x) => ({ ...x, configurada: comBase(x.id, () => erpConfigurado()) }));
  }
  return [{ id: '1', nome: f.nomeBase1 || 'Base 1', configurada: comBase('1', () => erpConfigurado()) },
    ...(f.conexoesExtras || []).map((e) => ({ id: e.id, nome: e.nome || `Base ${e.id}`, configurada: comBase(e.id, () => erpConfigurado()) }))];
}
function novaConexao(nome) {
  if (noParallello()) throw erro(MSG_PARALLELLO);
  const f = lerArquivo(); const l = f.conexoesExtras || [];
  const id = String(Math.max(1, ...l.map((e) => Number(e.id) || 1)) + 1);
  f.conexoesExtras = [...l, { id, nome: String(nome || `Base ${id}`).trim().slice(0, 40), banco: null, tabelas: {}, codigos: {} }];
  escrever(f);
  return id;
}
function renomearConexao(id, nome) {
  if (noParallello()) throw erro('O nome da base é o da conexão no Parallello. ' + MSG_PARALLELLO);
  const f = lerArquivo(); const n = String(nome || '').trim().slice(0, 40); if (!n) return;
  if (String(id) === '1') f.nomeBase1 = n; else f.conexoesExtras = (f.conexoesExtras || []).map((e) => (e.id === String(id) ? { ...e, nome: n } : e));
  escrever(f);
}
function excluirConexao(id) {
  if (noParallello()) throw erro(MSG_PARALLELLO);
  if (String(id) === '1') throw erro('A base principal não pode ser excluída.');
  const f = lerArquivo(); f.conexoesExtras = (f.conexoesExtras || []).filter((e) => e.id !== String(id));
  escrever(f);
}
/** Sufixo dos arquivos de diagnóstico de cada base ("" na principal, "-base2" nas outras). */
const sufixo = () => (baseAtual() === '1' ? '' : `-base${baseAtual()}`);

// Nome de tabela: aceita espaço e acento ("itens de pedido", "operações"); pode ter esquema na frente (dbo.pedidos).
// Não aceita colchetes, aspas, ponto e vírgula nem caracteres de controle: o nome vai sempre entre [ ] na consulta.
const PARTE = "[^.\\[\\]\\x00-\\x1f;'\"]*[^.\\[\\]\\x00-\\x1f;'\" ][^.\\[\\]\\x00-\\x1f;'\"]*";
const IDENT = new RegExp(`^${PARTE}(\\.${PARTE}){0,2}$`);
const erro = (m) => Object.assign(new Error(m), { status: 400 });

/** Salva conexão, tabelas e códigos vindos da tela de configurações (cada parte é opcional). */
function salvar({ banco, tabelas, codigos, acessoRede }) {
  const c = ler();
  if (banco && noParallello()) throw erro(MSG_PARALLELLO);
  if (banco) {
    const ant = c.banco || {};
    c.banco = {
      servidor: String(banco.servidor || '').trim(), banco: String(banco.banco || '').trim(),
      usuario: String(banco.usuario || '').trim(), porta: banco.porta ? parseInt(banco.porta, 10) : undefined,
      senhaCifrada: banco.senha ? cifrar(banco.senha) : ant.senhaCifrada,
    };
  }
  if (tabelas) {
    for (const k of Object.keys(PADRAO.tabelas)) {
      const v = String(tabelas[k] ?? c.tabelas[k] ?? '').trim();
      if (v && !IDENT.test(v)) throw erro(`Nome de tabela inválido em "${k}": não use colchetes, aspas nem ponto e vírgula.`);
      c.tabelas[k] = v;
    }
  }
  if (codigos) {
    const lista = (x) => (Array.isArray(x) ? x : String(x || '').split(',')).map((s) => String(s).trim()).filter(Boolean);
    const mapa = (x) => (typeof x === 'object' && x ? x : Object.fromEntries(String(x || '').split(/\r?\n/).map((l) => l.split('=')).filter((p) => p.length >= 2 && p[0].trim()).map((p) => [p[0].trim(), p.slice(1).join('=').trim()])));
    const k = c.codigos;
    for (const n of ['tipoOpVenda', 'tipoOpDevolucao', 'situacaoCancelado', 'vendedorAtivo', 'cargoVendedor']) if (codigos[n] !== undefined) k[n] = lista(codigos[n]);
    for (const n of ['situacoesBloqueio', 'equipes', 'categorias', 'motivosDevolucao']) if (codigos[n] !== undefined) k[n] = mapa(codigos[n]);
    if (codigos.feriados !== undefined) {
      k.feriados = lista(String(codigos.feriados).replace(/\s+/g, ',')).map((d) => {
        const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : d;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw erro(`Feriado inválido: ${d} (use dd/mm/aaaa).`);
        return iso;
      });
    }
    if (codigos.diaSemana1 !== undefined) k.diaSemana1 = codigos.diaSemana1 === 'segunda' ? 'segunda' : 'domingo';
    if (codigos.sabadoUtil !== undefined) k.sabadoUtil = !!codigos.sabadoUtil;
    if (codigos.margemMinima !== undefined) { const v = Number(codigos.margemMinima); if (!(v >= 0 && v <= 100)) throw erro('Margem mínima inválida.'); k.margemMinima = v; }
  }
  if (acessoRede !== undefined) c.acessoRede = !!acessoRede;
  gravar(c);
}

/** Filtros dos relatórios: tipos de produto e de operação (códigos curtos do cadastro). */
const TIPO_OK = /^[A-Za-z0-9]{0,3}$/;
function salvarFiltros({ tiposProduto, tiposOp, raioGps }) {
  const limpa = (l) => [...new Set((Array.isArray(l) ? l : []).map((x) => String(x ?? '').trim()))].filter((x) => {
    if (!TIPO_OK.test(x)) throw erro(`Tipo inválido: ${x}`); return true; });
  const c = ler();
  c.codigos.filtroTipoProduto = limpa(tiposProduto);
  c.codigos.filtroTipoOp = limpa(tiposOp);
  if (raioGps !== undefined && raioGps !== null && raioGps !== '') { const r = Number(raioGps); if (!(r >= 20 && r <= 5000)) throw erro('Distância do ponto do cliente: use de 20 a 5000 metros.'); c.codigos.raioGps = Math.round(r); }
  c.codigos.calibradoEm = null;   // refaz a lista de operações de venda na próxima leitura
  gravar(c);
  return c.codigos;
}

/** Pronto para ler o ERP: conexão e todas as tabelas preenchidas. Senão o painel roda em demonstração. */
function erpConfigurado(c = ler()) {
  return !!(c.banco && c.banco.servidor && c.banco.banco && c.banco.usuario && Object.values(c.tabelas).every(Boolean));
}

/** Código de vendedor/fabricante comparável entre tabelas: sem espaços e sem zeros à esquerda ("012" = "12"). */
function normCod(c) { const t = String(c ?? '').trim(); return /^\d+$/.test(t) ? String(Number(t)) : t; }

sincronizarParallello();

module.exports = { noParallello, MSG_PARALLELLO, conexaoDaBase, comBase, baseAtual, selecao, conexoes, novaConexao, renomearConexao, excluirConexao, sufixo, salvarFiltros, TIPO_OK, normCod, PASTA_DADOS, PADRAO, ler, gravar, salvar, cifrar, decifrar, erpConfigurado, IDENT };
