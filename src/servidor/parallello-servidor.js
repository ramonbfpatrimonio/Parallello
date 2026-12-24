// ============================================================
// PARALLELLO SERVIDOR ("versão pai")
// Roda no servidor do cliente, como tarefa do Windows (liga com o computador, conta SYSTEM),
// usando o próprio Parallello.exe como Node (ELECTRON_RUN_AS_NODE=1). Guarda as SENHAS do SQL
// das conexões da empresa e entrega para o Parallello dos outros computadores da rede, só para
// quem entrou com um usuário válido daquela empresa (conferido na nuvem, no Supabase).
// As senhas ficam cifradas na pasta do servidor e nunca vão para a nuvem.
//
//   HTTP  porta 47800: /info, /senha (pedir), /guardar (admin envia)
//   UDP   porta 47801: responde "PARALLELLO-SERVIDOR?" para os computadores acharem o servidor
// ============================================================
const http = require('http');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { recebido, fechar, abrir, chavePublicaDer, impressao } = require('./cripto.js');
const nuvemConfig = require('../compartilhado/nuvem-config.js');
// PARALLELLO_SERVIDOR_NUVEM_TESTE: só para os testes automáticos (a tarefa do Windows não define)
const URL_NUVEM = process.env.PARALLELLO_SERVIDOR_NUVEM_TESTE || nuvemConfig.URL_NUVEM;
const { CHAVE_NUVEM } = nuvemConfig;

const VERSAO = '1.0.0';
const PORTA = Number(process.env.PARALLELLO_SERVIDOR_PORTA) || 47800;
const PORTA_UDP = PORTA + 1;
// PARALLELLO_SERVIDOR_HOST=127.0.0.1 só nos testes (sem aviso do firewall); de verdade, ouve a rede toda
const HOST = process.env.PARALLELLO_SERVIDOR_HOST || '0.0.0.0';
const PASTA = process.env.PARALLELLO_SERVIDOR_PASTA || path.join(process.env.ProgramData || 'C:\\ProgramData', 'Parallello Servidor');
const ARQ_CHAVES = path.join(PASTA, 'chaves.json');
const ARQ_SENHAS = path.join(PASTA, 'senhas.json');
const ARQ_LOG = path.join(PASTA, 'servidor.log');

fs.mkdirSync(PASTA, { recursive: true });
function log(...partes) {
  const linha = `[${new Date().toLocaleString('pt-BR')}] ${partes.join(' ')}`;
  console.log(linha);
  try {
    fs.appendFileSync(ARQ_LOG, linha + '\r\n');
    if (fs.statSync(ARQ_LOG).size > 2_000_000) fs.renameSync(ARQ_LOG, ARQ_LOG + '.1');
  } catch { /* log não impede o servidor */ }
}

// ---------- chaves do servidor (criadas uma vez) ----------
function carregarChaves() {
  try {
    const c = JSON.parse(fs.readFileSync(ARQ_CHAVES, 'utf8'));
    return { privada: crypto.createPrivateKey(c.privada), publicaB64: c.publica, guarda: Buffer.from(c.guarda, 'base64') };
  } catch {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
    const c = {
      privada: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      publica: chavePublicaDer(publicKey),
      guarda: crypto.randomBytes(32).toString('base64'), // cifra das senhas guardadas
    };
    fs.writeFileSync(ARQ_CHAVES, JSON.stringify(c), { mode: 0o600 });
    log('Chaves do servidor criadas.');
    return { privada: privateKey, publicaB64: c.publica, guarda: Buffer.from(c.guarda, 'base64') };
  }
}
const CHAVES = carregarChaves();

// ---------- senhas guardadas: { [idDaConexao]: { nome, empresaId, pacote, em, por } } ----------
const lerSenhas = () => { try { return JSON.parse(fs.readFileSync(ARQ_SENHAS, 'utf8')); } catch { return {}; } };
function gravarSenhas(s) {
  const tmp = ARQ_SENHAS + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, ARQ_SENHAS);
}

// ---------- quem está pedindo (conferido na nuvem com o login do Parallello) ----------
async function nuvem(caminho, token) {
  const r = await fetch(URL_NUVEM + caminho, { headers: { apikey: CHAVE_NUVEM, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error(`nuvem ${r.status}`), { status: r.status });
  return r.json();
}
/** Usuário do token e se ele enxerga a conexão (as regras da nuvem só mostram as da empresa dele). */
async function conferir(token, conexaoId) {
  if (!token) throw Object.assign(new Error('Entre no Parallello com o seu usuário.'), { http: 401 });
  let usuario;
  try {
    usuario = await nuvem('/auth/v1/user', token);
  } catch (e) {
    throw Object.assign(new Error(e.status === 401 || e.status === 403 ? 'Login do Parallello vencido: entre de novo.' : 'O servidor não conseguiu conferir o login na nuvem (internet).'), { http: e.status ? 401 : 503 });
  }
  const [perfil] = await nuvem(`/rest/v1/perfis?id=eq.${encodeURIComponent(usuario.id)}&select=papel,ativo,empresa_id`, token);
  if (!perfil || perfil.ativo === false) throw Object.assign(new Error('Usuário sem acesso.'), { http: 403 });
  const [conexao] = await nuvem(`/rest/v1/conexoes_empresa?id=eq.${encodeURIComponent(conexaoId)}&select=id,empresa_id,dados`, token);
  if (!conexao) throw Object.assign(new Error('Esta conexão não é da sua empresa.'), { http: 403 });
  return { usuario, perfil, conexao };
}

// ---------- limite de tentativas por computador ----------
const falhas = new Map(); // ip -> { n, ate }
function conferirLimite(ip) {
  const f = falhas.get(ip);
  if (f && f.ate > Date.now()) throw Object.assign(new Error('Muitas tentativas. Espere um minuto.'), { http: 429 });
}
function contarFalha(ip) {
  const f = falhas.get(ip) || { n: 0, ate: 0 };
  f.n += 1;
  if (f.n >= 10) { f.ate = Date.now() + 60_000; f.n = 0; }
  falhas.set(ip, f);
}

// ---------- HTTP ----------
function lerCorpo(req) {
  return new Promise((ok, falha) => {
    let t = 0; const partes = [];
    req.on('data', (b) => { t += b.length; if (t > 64_000) { falha(new Error('Pedido grande demais.')); req.destroy(); } else partes.push(b); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); } catch { falha(new Error('Pedido inválido.')); } });
    req.on('error', falha);
  });
}
function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const info = () => ({
  nome: 'Parallello Servidor', versao: VERSAO, computador: os.hostname(), porta: PORTA,
  chavePublica: CHAVES.publicaB64, impressao: impressao(CHAVES.publicaB64), conexoes: Object.keys(lerSenhas()).length,
});

const servidor = http.createServer(async (req, res) => {
  const ip = req.socket.remoteAddress || '';
  try {
    const rota = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && rota === '/info') return json(res, 200, info());
    if (req.method !== 'POST' || !['/senha', '/guardar'].includes(rota)) return json(res, 404, { erro: 'Não encontrado.' });
    conferirLimite(ip);
    const corpo = await lerCorpo(req);
    let canal;
    try { canal = recebido(CHAVES.privada, corpo); } catch { contarFalha(ip); return json(res, 400, { erro: 'Pedido inválido (chave do servidor mudou?).' }); }
    const d = canal.dados;
    try {
      const { usuario, perfil, conexao } = await conferir(String(d.token || ''), String(d.conexaoId || ''));
      const senhas = lerSenhas();
      if (rota === '/senha') {
        const s = senhas[conexao.id];
        if (!s) return json(res, 200, canal.responder({ ok: false, erro: 'O servidor ainda não tem a senha desta conexão.' }));
        log(`Senha da conexão "${s.nome}" entregue para ${usuario.email || usuario.id} (${ip}).`);
        return json(res, 200, canal.responder({ ok: true, senha: abrir(CHAVES.guarda, s.pacote).senha }));
      }
      // /guardar: só administrador da empresa ou o master
      if (!['admin', 'super_admin'].includes(perfil.papel)) return json(res, 200, canal.responder({ ok: false, erro: 'Só o administrador envia senhas para o servidor.' }));
      const senha = String(d.senha ?? '');
      if (!senha) return json(res, 200, canal.responder({ ok: false, erro: 'Senha vazia.' }));
      senhas[conexao.id] = { nome: conexao.dados?.nome || conexao.id, empresaId: conexao.empresa_id, pacote: fechar(CHAVES.guarda, { senha }), em: new Date().toISOString(), por: usuario.email || usuario.id };
      gravarSenhas(senhas);
      log(`Senha da conexão "${senhas[conexao.id].nome}" guardada por ${usuario.email || usuario.id} (${ip}).`);
      return json(res, 200, canal.responder({ ok: true }));
    } catch (e) {
      if (e.http === 401 || e.http === 403) contarFalha(ip);
      return json(res, 200, canal.responder({ ok: false, erro: e.message }));
    }
  } catch (e) {
    return json(res, e.http || 500, { erro: e.message || 'Erro no servidor.' });
  }
});
servidor.on('error', (e) => { log('Erro no servidor HTTP:', e.message); process.exit(1); });
servidor.listen(PORTA, HOST, () => log(`Parallello Servidor ${VERSAO} no ar: porta ${PORTA} (${os.hostname()}). Pasta: ${PASTA}`));

// ---------- descoberta na rede ----------
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (msg, rinfo) => {
  if (String(msg).trim() !== 'PARALLELLO-SERVIDOR?') return;
  const r = Buffer.from(JSON.stringify({ nome: 'Parallello Servidor', computador: os.hostname(), porta: PORTA, impressao: impressao(CHAVES.publicaB64) }));
  udp.send(r, rinfo.port, rinfo.address);
});
udp.on('error', (e) => log('Descoberta na rede (UDP) indisponível:', e.message));
udp.bind(PORTA_UDP, HOST);

// ---------- atualização: o Parallello foi atualizado? sai e a tarefa liga de novo com o código novo ----------
const inicio = (() => { try { return fs.statSync(__filename).mtimeMs; } catch { return 0; } })();
setInterval(() => {
  try {
    if (fs.statSync(__filename).mtimeMs !== inicio) { log('Parallello atualizado: reiniciando o servidor.'); process.exit(0); }
  } catch { /* arquivo sendo trocado: tenta no próximo */ }
}, 60_000).unref();
process.on('uncaughtException', (e) => log('Erro:', e && e.stack ? e.stack : e));
