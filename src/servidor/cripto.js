// Cifra do caminho entre o Parallello e o Parallello Servidor (rede da empresa, sem HTTPS):
// troca de chaves X25519 + AES-256-GCM. A chave do servidor é fixa (fica na pasta dele);
// a do Parallello é nova a cada pedido. Nada de senha anda aberto pela rede.
const crypto = require('crypto');

const derivar = (segredo) => crypto.hkdfSync('sha256', segredo, Buffer.alloc(0), Buffer.from('parallello-servidor-v1'), 32);

function chavePublicaDer(chave) {
  return chave.export({ type: 'spki', format: 'der' }).toString('base64');
}
function chavePublicaDeDer(b64) {
  return crypto.createPublicKey({ key: Buffer.from(String(b64), 'base64'), format: 'der', type: 'spki' });
}
/** Impressão curta da chave do servidor (para o Parallello conferir que é o mesmo servidor). */
function impressao(b64) {
  return crypto.createHash('sha256').update(Buffer.from(String(b64), 'base64')).digest('hex').slice(0, 16);
}
function fechar(chave, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(chave), iv);
  const dados = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), dados: dados.toString('base64') };
}
function abrir(chave, pacote) {
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(chave), Buffer.from(String(pacote.iv), 'base64'));
  d.setAuthTag(Buffer.from(String(pacote.tag), 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(String(pacote.dados), 'base64')), d.final()]).toString('utf8'));
}

/** Lado do Parallello: cifra o pedido para o servidor e devolve como abrir a resposta. */
function pedido(chavePublicaServidorB64, obj) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const chave = derivar(crypto.diffieHellman({ privateKey, publicKey: chavePublicaDeDer(chavePublicaServidorB64) }));
  return { corpo: { chave: chavePublicaDer(publicKey), ...fechar(chave, obj) }, abrirResposta: (r) => abrir(chave, r) };
}
/** Lado do servidor: abre o pedido e devolve como cifrar a resposta. */
function recebido(chavePrivadaServidor, corpo) {
  const chave = derivar(crypto.diffieHellman({ privateKey: chavePrivadaServidor, publicKey: chavePublicaDeDer(corpo.chave) }));
  return { dados: abrir(chave, corpo), responder: (obj) => fechar(chave, obj) };
}

module.exports = { pedido, recebido, fechar, abrir, chavePublicaDer, impressao };
