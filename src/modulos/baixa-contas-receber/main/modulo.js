// Baixar Contas a Receber por Tipo de Documento dentro do Parallello (base: programa avulso 1.0.0).
// As empresas são as conexões do Parallello (cada conexão = um banco do ERP); a baixa usa as mesmas
// regras do programa avulso (erp.js). "Baixado por" = usuário do Parallello (dá para trocar neste computador).
const { shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const sql = require('mssql');
const { criarErp } = require('./erp');
const { ehSenhaMaster } = require('../../../compartilhado/master.js');

const NA_PARALLELLO = 'As conexões com o banco ficam no Parallello: Ctrl+Shift+B na tela inicial (Configuração > Conexão com o banco).';

function montar(c) {
  let servidor = String(c.servidor || '').trim();
  let instancia = String(c.instancia || '').trim();
  if (!instancia && servidor.includes('\\')) [servidor, instancia] = servidor.split('\\');
  const o = {
    server: servidor, user: c.usuario, password: c.senha, database: c.banco || 'master',
    options: { encrypt: !!c.criptografar, trustServerCertificate: true, enableArithAbort: true, useUTC: false },
    pool: { max: 4, min: 0, idleTimeoutMillis: 60000 }, connectionTimeout: 15000, requestTimeout: 180000,
  };
  if (instancia) o.options.instanceName = instancia;
  else if (c.porta) o.port = Number(c.porta);
  return o;
}

function parametros(req, prm) {
  for (const [k, v] of Object.entries(prm || {})) {
    if (v === null || v === undefined) req.input(k, sql.NVarChar(200), null);
    else if (v instanceof Date) req.input(k, sql.Date, v);
    else if (typeof v === 'number') req.input(k, Number.isInteger(v) && Math.abs(v) < 2147483647 ? sql.Int : sql.Decimal(18, 2), v);
    else if (typeof v === 'boolean') req.input(k, sql.Bit, v);
    else req.input(k, sql.NVarChar(Math.max(200, String(v).length)), String(v));
  }
  return req;
}

module.exports = function criarModulo(ctx) {
  const arqCfg = path.join(ctx.pastaDados, 'config.json');
  const arqLog = path.join(ctx.pastaDados, 'baixas.log');
  const lerCfg = () => { try { return JSON.parse(fs.readFileSync(arqCfg, 'utf8')); } catch { return {}; } };
  const gravarCfg = (c) => { fs.mkdirSync(ctx.pastaDados, { recursive: true }); fs.writeFileSync(arqCfg, JSON.stringify(c, null, 2), 'utf8'); };

  // uma conexão (pool + regras do ERP) por conexão do Parallello
  const porConexao = new Map(); // id -> { chave, pool (promessa), erp }
  async function daConexao(id) {
    const perfis = await ctx.conexoes.listar();
    const p = perfis.find((x) => x.id === id);
    if (!p) throw new Error(`Empresa (conexão) não encontrada. ${NA_PARALLELLO}`);
    const senha = await ctx.conexoes.senha(p.id);
    if (!senha) throw new Error(`A conexão "${p.nome}" está sem senha neste computador. ${NA_PARALLELLO}`);
    const chave = JSON.stringify([p.servidor, p.instancia, p.porta, p.banco, p.usuario, senha, p.criptografar]);
    let r = porConexao.get(id);
    if (!r || r.chave !== chave) {
      if (r) r.pool.then((x) => x.close()).catch(() => {});
      const pool = new sql.ConnectionPool(montar({ ...p, senha })).connect().then((x) => { x.on('error', () => {}); return x; });
      pool.catch(() => porConexao.delete(id));
      const db = {
        async consultar(texto, prm) { return (await parametros((await pool).request(), prm).query(texto)).recordset || []; },
        async transacao(fn) {
          const t = new sql.Transaction(await pool);
          await t.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
          const tx = {
            consultar: async (texto, prm) => (await parametros(new sql.Request(t), prm).query(texto)).recordset || [],
            executar: async (texto, prm) => (await parametros(new sql.Request(t), prm).query(texto)).rowsAffected,
          };
          try { const v = await fn(tx); await t.commit(); return v; } catch (e) { try { await t.rollback(); } catch { /* já desfeita */ } throw e; }
        },
      };
      r = { chave, pool, erp: criarErp(db), perfil: p };
      porConexao.set(id, r);
    }
    r.perfil = p;
    return r;
  }
  async function fecharTudo() {
    for (const r of porConexao.values()) await r.pool.then((x) => x.close()).catch(() => {});
    porConexao.clear();
  }

  const nomeEmpresa = (p) => String(p.nome || p.banco || '').trim().toUpperCase().slice(0, 30);
  async function empresas() {
    return (await ctx.conexoes.listar()).map((p) => ({ banco: p.id, nome: nomeEmpresa(p) }));
  }
  function usuario() {
    const salvo = lerCfg().usuario;
    if (salvo) return salvo;
    const u = ctx.usuario();
    return String(u?.usuario || u?.nome || os.userInfo().username || '').trim().toUpperCase().slice(0, 30);
  }
  function registrar(entrada) {
    try { fs.mkdirSync(ctx.pastaDados, { recursive: true }); fs.appendFileSync(arqLog, JSON.stringify(entrada) + '\n', 'utf8'); } catch { /* ignora */ }
  }

  // Configurações (Ctrl+Shift+B no módulo): no Parallello a senha é a master; vale 20 min ou até fechar a janela
  let configLiberadaAte = 0, tentativas = 0, bloqueioAte = 0;
  const exigirConfig = () => {
    if (Date.now() > configLiberadaAte) throw new Error('Configurações bloqueadas. Aperte Ctrl+Shift+B e digite a senha.');
  };

  const api = {
    async estado() {
      const lista = await empresas();
      return { versao: ctx.versao, conexao: lista.length ? { parallello: true } : null, empresas: lista, usuario: usuario(), usuarioParallello: !lerCfg().usuario };
    },
    async salvarUsuario(nome) {
      const n = String(nome || '').trim().toUpperCase().slice(0, 30);
      const cfg = lerCfg();
      if (n) cfg.usuario = n; else delete cfg.usuario; // vazio: volta a ser o usuário do Parallello
      gravarCfg(cfg);
      return usuario();
    },
    async dadosEmpresa(id) {
      const { erp, perfil } = await daConexao(id);
      const banco = perfil.banco;
      const [tipos, formas, rets, per] = await Promise.all([erp.tiposDocumento(banco), erp.tiposRecebimento(banco), erp.tiposRetencao(banco).catch((e) => ({ lista: [], aviso: e.message })),
        erp.periodoAberto(banco).catch((e) => ({ aviso: e.message }))]);
      const iso = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '');
      return { tiposDoc: tipos, formas: formas.lista, avisoFormas: formas.aviso, retencoes: rets.lista, avisoRetencoes: rets.aviso,
        periodo: { de: iso(per.de), ate: iso(per.ate), aviso: per.aviso || '' } };
    },
    async localizar({ banco: id, filtros }) {
      const { erp, perfil } = await daConexao(id);
      return erp.localizar(perfil.banco, filtros || {});
    },
    async baixar({ banco: id, tipoRecebimento, itens }) {
      const { erp, perfil } = await daConexao(id);
      const quem = usuario();
      const empresa = nomeEmpresa(perfil);
      const r = await erp.baixar({ banco: perfil.banco, empresa, tipoRecebimento, usuario: quem, estacao: os.hostname() }, itens);
      registrar({ quando: new Date().toISOString(), usuario: quem, parallello: ctx.usuario()?.usuario || '', empresa, banco: perfil.banco, tipoRecebimento: r.tipoRecebimento, baixas: r.baixas });
      return r;
    },
    async historico() {
      try {
        return fs.readFileSync(arqLog, 'utf8').split('\n').filter(Boolean).slice(-300).map((l) => JSON.parse(l)).reverse();
      } catch { return []; }
    },
    async recarregar() { for (const r of porConexao.values()) r.erp.limparCache(); return true; },
    /* ---- botão direito: recebimentos do título, crédito do cliente, situação das cargas ---- */
    async recebimentos({ banco, codigo, documento }) { const { erp, perfil } = await daConexao(banco); return erp.recebimentosDoTitulo(perfil.banco, codigo, documento); },
    async creditos({ banco, codigo }) { const { erp, perfil } = await daConexao(banco); return erp.creditosDoCliente(perfil.banco, codigo); },
    async cargas({ banco, titulos }) { const { erp, perfil } = await daConexao(banco); return erp.cargas(perfil.banco, titulos); },
    async abrirPastaDados() { exigirConfig(); await shell.openPath(ctx.pastaDados); return true; },
    /* ---- configurações (Ctrl+Shift+B): senha master do Parallello ---- */
    async senhaConfigDefinida() { return true; },
    async entrarConfig(senha) {
      if (Date.now() < bloqueioAte) throw new Error(`Muitas tentativas erradas. Espere ${Math.ceil((bloqueioAte - Date.now()) / 1000)} segundos.`);
      if (!ehSenhaMaster(String(senha || ''))) {
        tentativas += 1;
        if (tentativas >= 5) { bloqueioAte = Date.now() + 60000; tentativas = 0; throw new Error('Senha errada. Bloqueado por 1 minuto.'); }
        throw new Error('Senha errada (é a senha master do Parallello).');
      }
      tentativas = 0;
      configLiberadaAte = Date.now() + 20 * 60000;
      return true;
    },
    async definirSenhaConfig() { throw new Error('No Parallello a senha das configurações é a senha master.'); },
    async sairConfig() { configLiberadaAte = 0; return true; },
  };

  ctx.ipc.handle('api', async (_e, { metodo, dados } = {}) => {
    try {
      if (!ctx.usuario()) throw new Error('Entre no Parallello.');
      if (!Object.prototype.hasOwnProperty.call(api, metodo)) throw new Error('Função desconhecida: ' + metodo);
      return { ok: true, dados: await api[metodo](dados) };
    } catch (e) {
      return { ok: false, erro: (e && e.message) || String(e) };
    }
  });

  return { encerrar: () => fecharTudo() };
};
