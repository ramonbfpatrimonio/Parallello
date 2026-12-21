// ============================================================
// ACESSO PELA REDE / CELULAR: usuários, perfis e sessão
//   No computador onde o painel está instalado (localhost) não pede senha: é o gerente.
//   Pela rede (celular, outro computador) pede login. Perfis:
//     gerente    — vê tudo e mexe nas configurações
//     supervisor — vê só a equipe dele (não mexe em conexão, filtros, avisos e usuários)
//     vendedor   — vê só o próprio painel, a carteira dele e os clientes dele
//   Senhas guardadas com scrypt (sal + hash). Sessão em cookie HttpOnly, 12 horas.
// ============================================================
'use strict';
const crypto = require('crypto');
const os = require('os');
const config = require('./config');

const invalido = (m, s = 400) => Object.assign(new Error(m), { status: s });
const PERFIS = ['gerente', 'supervisor', 'vendedor'];
const LOGIN = /^[a-z0-9._-]{3,30}$/;
const sessoes = new Map();   // token → { login, expira }
const tentativas = new Map(); // ip → { n, ate }
const H12 = 12 * 3600 * 1000;

const hashSenha = (senha, sal) => crypto.scryptSync(String(senha), sal, 32).toString('hex');
function usuarios() { return (config.ler().usuarios || []).map((u) => ({ ...u })); }
const publico = (u) => ({ login: u.login, nome: u.nome, perfil: u.perfil, equipe: u.equipe || null, vendedor: u.vendedor || null });

function salvarUsuario(n) {
  const login = String(n.login || '').trim().toLowerCase();
  if (!LOGIN.test(login)) throw invalido('Login: de 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.');
  const perfil = PERFIS.includes(n.perfil) ? n.perfil : null;
  if (!perfil) throw invalido('Escolha o perfil.');
  const nome = String(n.nome || '').trim().slice(0, 60) || login;
  const equipe = perfil === 'supervisor' ? String(n.equipe || '').trim() : null;
  const vendedor = perfil === 'vendedor' ? config.normCod(String(n.vendedor || '').trim()) : null;
  if (perfil === 'supervisor' && !equipe) throw invalido('Escolha a equipe do supervisor.');
  if (perfil === 'vendedor' && !vendedor) throw invalido('Escolha o vendedor.');
  const c = config.ler(); const l = c.usuarios || []; const ant = l.find((u) => u.login === login);
  let { sal, hash } = ant || {};
  if (n.senha) { if (String(n.senha).length < 6) throw invalido('Senha com pelo menos 6 caracteres.'); sal = crypto.randomBytes(16).toString('hex'); hash = hashSenha(n.senha, sal); }
  if (!hash) throw invalido('Defina a senha.');
  c.usuarios = [...l.filter((u) => u.login !== login), { login, nome, perfil, equipe, vendedor, sal, hash }];
  config.gravar(c);
  if (n.senha) for (const [t, s] of sessoes) if (s.login === login) sessoes.delete(t);   // trocou a senha: derruba as sessões
  return publico(c.usuarios.find((u) => u.login === login));
}
function excluirUsuario(login) {
  const c = config.ler(); c.usuarios = (c.usuarios || []).filter((u) => u.login !== login); config.gravar(c);
  for (const [t, s] of sessoes) if (s.login === login) sessoes.delete(t);
}

function entrar(ip, login, senha) {
  const t = tentativas.get(ip);
  if (t && t.n >= 5 && t.ate > Date.now()) throw invalido('Muitas tentativas. Espere 1 minuto.', 429);
  const u = usuarios().find((x) => x.login === String(login || '').trim().toLowerCase());
  const ok = u && crypto.timingSafeEqual(Buffer.from(hashSenha(senha || '', u.sal), 'hex'), Buffer.from(u.hash, 'hex'));
  if (!ok) { const n = t && t.ate > Date.now() ? t.n + 1 : 1; tentativas.set(ip, { n, ate: Date.now() + 60000 }); throw invalido('Login ou senha incorretos.', 401); }
  tentativas.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  sessoes.set(token, { login: u.login, expira: Date.now() + H12 });
  return { token, usuario: publico(u) };
}
function sair(token) { sessoes.delete(token); }

// local = este computador. Se o pedido veio por um túnel/proxy (Cloudflare, etc.), ele chega como 127.0.0.1
// mas traz o endereço de fora nesses cabeçalhos: aí NÃO é local e pede login.
const ehLocal = (req) => {
  const h = req.headers || {};
  if (h['x-forwarded-for'] || h['cf-connecting-ip'] || h['forwarded'] || h['x-real-ip']) return false;
  const a = (req.socket && req.socket.remoteAddress) || ''; return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
};
function cookie(req, nome) { const m = (req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(nome + '=')); return m ? decodeURIComponent(m.slice(nome.length + 1)) : null; }
/** Quem está pedindo: local = gerente; pela rede = usuário da sessão (ou ninguém). */
function quem(req) {
  if (ehLocal(req)) return { login: 'local', nome: 'Este computador', perfil: 'gerente', local: true };
  const t = cookie(req, 'ps_sessao'); const s = t && sessoes.get(t);
  if (!s || s.expira < Date.now()) { if (t) sessoes.delete(t); return null; }
  const u = usuarios().find((x) => x.login === s.login); if (!u) return null;
  s.expira = Date.now() + H12;
  return { ...publico(u), token: t };
}

/** Regras por perfil: devolve o motivo do bloqueio (ou null) e ajusta os filtros (equipe/vendedor fixos). */
function aplicarPerfil(u, rota, metodo, q) {
  if (u.perfil === 'gerente') return null;
  if (rota === 'assistente/estado' || (rota === 'assistente' && metodo === 'POST')) { if (u.perfil === 'supervisor') q.set('equipe', u.equipe); return null; }   // todos podem tirar dúvida (vendedor sem os números)
  const soGerente = /^(config|filtros|avisos|usuarios|conexoes|equipe\/ocultos)(\/|$)/;
  if (soGerente.test(rota) && !(rota === 'config' && metodo === 'GET')) return 'Só o gerente mexe nas configurações.';
  if (u.perfil === 'supervisor') { q.set('equipe', u.equipe); return null; }
  // vendedor: só o que é dele
  q.delete('equipe');
  const mv = rota.match(/^vendedor\/(.+)$/);
  if (mv) return config.normCod(decodeURIComponent(mv[1])) === u.vendedor ? null : 'Você só vê o seu painel.';
  if (/^cliente\//.test(rota) || rota === 'estado' || rota === 'campanhas' || /^campanhas\/[a-f0-9]{12}$/.test(rota)) return metodo === 'GET' ? null : 'Sem permissão.';
  if (rota === 'acoes' && metodo === 'GET') { q.set('vendedor', u.vendedor); return null; }
  return 'Sem permissão.';
}

/** Endereços para abrir pelo celular (mesma rede). */
function enderecos(porta) {
  const out = [];
  for (const l of Object.values(os.networkInterfaces())) for (const a of l || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${porta}`);
  return out;
}

module.exports = { PERFIS, usuarios: () => usuarios().map(publico), salvarUsuario, excluirUsuario, entrar, sair, quem, aplicarPerfil, ehLocal, enderecos };
