// ============================================================
// SERVIDOR WEB DO SISTEMA DE COBRANÇA
// - Telas:    GET /            (arquivos de dist/renderer)
// - API:      POST /api/<canal>   corpo = lista de argumentos (JSON)
// - Upload:   POST /api/upload/planilha   corpo = arquivo .xlsm/.xlsx
// - Avisos:   GET /eventos     (Server-Sent Events)
// Porta: variável PORTA (padrão 3000).
// ============================================================
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { agendarDistribuicao, executarCanal, importarArquivo, tentarConectar, versaoSistema } from './canais';
import { conectado, desconectar } from './db';
import { conectarCliente, definirResolvedorUsuario, emitir } from './eventos';
import { chaveWebhook, extrairMensagens, registrarRecebidas } from './services/whatsEntrada';
import { acordoPortal, dadosPortal, lerConfigPortal, mensagemPortal, pixPortal, simularPortalToken, statusPixPortal } from './services/portal';
import { paginaExpirada, paginaPortal } from './services/portalPagina';
import { salvarCertificado } from './services/pix';
import { empresa, preaquecerPainel } from './services/painel';
import { contexto, type Contexto } from './services/usuarios';
import { pastaDados } from './config';
import { auditar } from './services/auditoria';
import { erroInesperado, estadoSaude } from './services/monitor';

const PORTA = parseInt(process.env.PORTA || '3000', 10);
// Modo programa (Cobranca.exe em cada computador): só atende este próprio computador
// e se desliga sozinho alguns minutos depois que a última janela for fechada.
const MODO_LOCAL = process.env.COBRANCA_LOCAL === '1';
const ENDERECO = MODO_LOCAL ? '127.0.0.1' : '0.0.0.0';
let ultimaChamada = Date.now();
if (MODO_LOCAL) {
  // sem janela de console: o que o servidor escreve vai para dados\logs\servidor-AAAAMMDD.log
  try {
    const pasta = path.join(pastaDados(), 'logs');
    fs.mkdirSync(pasta, { recursive: true });
    const d = new Date();
    const arq = path.join(pasta, `servidor-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.log`);
    const saida = fs.createWriteStream(arq, { flags: 'a' });
    const escrever = (nivel: string, a: unknown[]) => saida.write(`[${new Date().toLocaleString('pt-BR')}] ${nivel}${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
    console.log = (...a: unknown[]) => escrever('', a);
    console.error = (...a: unknown[]) => escrever('ERRO ', a);
    for (const f of fs.readdirSync(pasta)) {
      const p = path.join(pasta, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 30 * 86400_000) fs.rmSync(p, { force: true });
    }
  } catch { /* sem log: segue */ }
}
const PASTA_TELAS = path.join(__dirname, '..', 'renderer');
const COOKIE = 'cob_sessao';
const HORAS_SESSAO = 12;
const LIMITE_JSON = 5 * 1024 * 1024;
const LIMITE_UPLOAD = 60 * 1024 * 1024;

const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const CABECALHOS_SEGURANCA = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'",
};

// ---------- sessões (uma por navegador) ----------
interface Sessao { ctx: Contexto; ultimoAcesso: number }
const sessoes = new Map<string, Sessao>();
definirResolvedorUsuario((id) => sessoes.get(id)?.ctx.sessao ?? null);

function lerCookie(req: http.IncomingMessage, nome: string): string {
  for (const parte of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return decodeURIComponent(v.join('='));
  }
  return '';
}

function enderecoCliente(req: http.IncomingMessage): string {
  return (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
}

function ehLocal(req: http.IncomingMessage): boolean {
  const ip = enderecoCliente(req);
  return ip === '127.0.0.1' || ip === '::1';
}

/** Janela com login próprio ("Entrar com outro usuário"): a tela manda um código no cabeçalho X-Janela
 *  (ou ?janela= no /eventos). A sessão passa a ser a do navegador + esse código, então cada janela
 *  pode ter um usuário diferente sem derrubar a outra. Sem o código, vale a sessão do navegador. */
function lerJanela(req: http.IncomingMessage): string {
  let j = String(req.headers['x-janela'] ?? '');
  if (!j) { try { j = new URL(req.url ?? '/', 'http://localhost').searchParams.get('janela') ?? ''; } catch { j = ''; } }
  return /^[A-Za-z0-9_-]{8,64}$/.test(j) ? j : '';
}

/** Devolve a sessão do navegador (ou da janela com login próprio); cria uma nova se não existir. */
function obterSessao(req: http.IncomingMessage, res: http.ServerResponse): Sessao {
  let cookie = lerCookie(req, COOKIE);
  if (!cookie || !/^[A-Za-z0-9_-]{20,80}$/.test(cookie)) {
    cookie = crypto.randomBytes(32).toString('base64url');
    res.setHeader('Set-Cookie', `${COOKIE}=${cookie}; Path=/; HttpOnly; SameSite=Strict${(req.socket as { encrypted?: boolean }).encrypted ? '; Secure' : ''}`);
  }
  const janela = lerJanela(req);
  const id = janela ? `${cookie}.${janela}` : cookie;
  let s = sessoes.get(id);
  if (!s) {
    s = { ctx: { id, sessao: null, maquina: '', local: false }, ultimoAcesso: Date.now() };
    sessoes.set(id, s);
  }
  s.ultimoAcesso = Date.now();
  s.ctx.maquina = enderecoCliente(req);
  s.ctx.local = ehLocal(req);
  return s;
}

// sessões paradas há mais de HORAS_SESSAO são descartadas
setInterval(() => {
  const limite = Date.now() - HORAS_SESSAO * 3600 * 1000;
  for (const [id, s] of sessoes) if (s.ultimoAcesso < limite) sessoes.delete(id);
}, 10 * 60 * 1000).unref();

// ---------- utilidades ----------
function lerCorpo(req: http.IncomingMessage, limite: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = [];
    let total = 0;
    req.on('data', (p: Buffer) => {
      total += p.length;
      if (total > limite) {
        reject(new Error('Arquivo ou dados grandes demais.'));
        req.destroy();
        return;
      }
      partes.push(p);
    });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

function responderJson(res: http.ServerResponse, status: number, corpo: unknown): void {
  res.writeHead(status, { ...CABECALHOS_SEGURANCA, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(corpo));
}

function servirArquivo(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  if (pathname === '/') pathname = '/index.html';
  let alvo: string;
  try {
    alvo = path.normalize(path.join(PASTA_TELAS, decodeURIComponent(pathname)));
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (!alvo.startsWith(PASTA_TELAS + path.sep)) {
    res.writeHead(403).end('Proibido');
    return;
  }
  fs.readFile(alvo, (err, conteudo) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Não encontrado');
      return;
    }
    res.writeHead(200, {
      ...CABECALHOS_SEGURANCA,
      'Content-Type': TIPOS[path.extname(alvo).toLowerCase()] || 'application/octet-stream',
      // as telas mudam a cada versão: o navegador sempre confere se há arquivo novo
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : conteudo);
  });
}

// ---------- rotas ----------
async function tratar(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const { pathname } = url;

  if (req.method === 'GET' && pathname === '/eventos') {
    const s = obterSessao(req, res);
    conectarCliente(s.ctx.id, res);
    return;
  }

  // link de autoatendimento do cliente (página pública protegida pelo token do link)
  if (pathname.startsWith('/pagar/')) return rotaPortal(req, res, url);
  // para monitores externos (UptimeRobot, Zabbix...): 200 = tudo certo, 503 = banco fora
  if (req.method === 'GET' && pathname === '/saude') {
    const e = estadoSaude(conectado(), versaoSistema());
    return responderJson(res, e.ok ? 200 : 503, e);
  }

  // respostas dos clientes no WhatsApp (chamado pela API: Meta, Evolution, Z-API ou webhook)
  if (pathname.startsWith('/webhook/whatsapp/')) return webhookWhats(req, res, url);

  if (pathname.startsWith('/api/')) {
    ultimaChamada = Date.now();
    if (req.method !== 'POST') return responderJson(res, 405, { ok: false, erro: 'Use POST.' });
    // Proteção contra chamadas vindas de outros sites: só as telas do sistema enviam este cabeçalho.
    if (req.headers['x-cobranca'] !== '1') return responderJson(res, 403, { ok: false, erro: 'Chamada recusada.' });
    const s = obterSessao(req, res);

    if (pathname === '/api/upload/certificado') {
      let corpo: Buffer;
      try { corpo = await lerCorpo(req, 512 * 1024); } catch (e) { return responderJson(res, 413, { ok: false, erro: (e as Error).message }); }
      const r = await contexto.run(s.ctx, async () => {
        try { const d = await salvarCertificado(corpo); void auditar('upload:certificado', `${corpo.length} bytes`, true); return { ok: true, dados: d }; }
        catch (e) { void auditar('upload:certificado', '', false, (e as Error).message); return { ok: false, erro: (e as Error).message }; }
      });
      return responderJson(res, 200, r);
    }

    if (pathname === '/api/upload/planilha') {
      let corpo: Buffer;
      try {
        corpo = await lerCorpo(req, LIMITE_UPLOAD);
      } catch (e) {
        return responderJson(res, 413, { ok: false, erro: (e as Error).message });
      }
      const r = await contexto.run(s.ctx, async () => {
        const x = await importarArquivo(corpo);
        if (conectado()) void auditar('upload:planilha', `${corpo.length} bytes`, x.ok, x.ok ? '' : String(x.erro ?? ''));
        return x;
      });
      return responderJson(res, 200, r);
    }

    const nome = decodeURIComponent(pathname.slice('/api/'.length));
    let args: unknown[];
    try {
      const corpo = await lerCorpo(req, LIMITE_JSON);
      args = corpo.length ? JSON.parse(corpo.toString('utf8')) : [];
      if (!Array.isArray(args)) throw new Error('formato');
    } catch {
      return responderJson(res, 400, { ok: false, erro: 'Dados inválidos.' });
    }
    const r = await contexto.run(s.ctx, () => executarCanal(nome, args));
    return responderJson(res, 200, r);
  }

  if (req.method === 'GET' || req.method === 'HEAD') return servirArquivo(req, res, pathname);
  res.writeHead(405).end();
}

// ---------- link de autoatendimento ----------
const tentativas = new Map<string, { n: number; desde: number }>();
function limitar(ip: string, max: number): boolean {
  const agora = Date.now();
  const x = tentativas.get(ip);
  if (!x || agora - x.desde > 60000) { tentativas.set(ip, { n: 1, desde: agora }); return true; }
  x.n++;
  return x.n <= max;
}

async function rotaPortal(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  const partes = url.pathname.split('/').filter(Boolean);       // ['pagar', token, acao?, extra?]
  const token = partes[1] ?? '';
  const acao = partes[2] ?? '';
  const html = (status: number, corpo: string) => {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.writeHead(status, {
      ...CABECALHOS_SEGURANCA, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    });
    res.end(corpo.replace('<script>', `<script nonce="${nonce}">`));
  };
  if (!conectado()) return html(503, '<p>Sistema em manutenção. Tente de novo em alguns minutos.</p>');
  if (!limitar(ip, 40)) return responderJson(res, 429, { erro: 'Muitas tentativas. Aguarde um minuto.' });
  const portal = await lerConfigPortal();
  if (!portal.ativo) return html(404, paginaExpirada(''));
  try {
    if (req.method === 'GET' && !acao) {
      const d = await dadosPortal(token);
      return d ? html(200, paginaPortal(d, token)) : html(404, paginaExpirada((await empresaNome()) ?? ''));
    }
    if (req.method === 'GET' && acao === 'status') return responderJson(res, 200, { status: await statusPixPortal(token, partes[3] ?? '') });
    if (req.method !== 'POST') return responderJson(res, 405, { erro: 'Método inválido.' });
    const corpo = JSON.parse((await lerCorpo(req, 64 * 1024)).toString('utf8') || '{}') as { docs?: string[]; parcelas?: number; texto?: string };
    const docs = Array.isArray(corpo.docs) ? corpo.docs.map(String).slice(0, 200) : [];
    if (acao === 'pix') return responderJson(res, 200, await pixPortal(token, docs));
    if (acao === 'simular') return responderJson(res, 200, await simularPortalToken(token, docs, Number(corpo.parcelas)));
    if (acao === 'acordo') {
      const mensagem = await acordoPortal(token, docs, Number(corpo.parcelas), ip);
      emitir(null, 'aviso', 'Um cliente fechou acordo pelo link de autoatendimento. Veja em Acompanhamento → Acordos.');
      return responderJson(res, 200, { mensagem });
    }
    if (acao === 'mensagem') {
      const avisos = await mensagemPortal(token, String(corpo.texto ?? ''));
      for (const a of avisos) emitir(null, 'whats', a);
      return responderJson(res, 200, { ok: true });
    }
    return responderJson(res, 404, { erro: 'Ação desconhecida.' });
  } catch (e) {
    return responderJson(res, 400, { erro: (e as Error).message });
  }
}

async function empresaNome(): Promise<string | null> {
  try { return (await empresa()).nome; } catch { return null; }
}

async function webhookWhats(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  if (!conectado()) return responderJson(res, 503, { ok: false });
  const chave = decodeURIComponent(url.pathname.slice('/webhook/whatsapp/'.length));
  const certa = await chaveWebhook();
  if (!chave || chave !== certa) return responderJson(res, 404, { ok: false });
  // verificação da Meta: GET ?hub.mode=subscribe&hub.verify_token=<chave>&hub.challenge=...
  if (req.method === 'GET') {
    if (url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === certa) {
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end(url.searchParams.get('hub.challenge') ?? '');
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Webhook do sistema de cobrança ativo.');
    }
    return;
  }
  if (req.method !== 'POST') return responderJson(res, 405, { ok: false });
  let corpo: unknown;
  try {
    corpo = JSON.parse((await lerCorpo(req, LIMITE_JSON)).toString('utf8') || '{}');
  } catch {
    return responderJson(res, 400, { ok: false });
  }
  responderJson(res, 200, { ok: true });      // responde logo: as APIs reenviam se demorar
  try {
    const avisos = await registrarRecebidas(extrairMensagens(corpo));
    for (const a of avisos) emitir(null, 'whats', a);
  } catch (e) {
    console.error('[webhook whatsapp]', (e as Error).message);
  }
}

const atender = (req: http.IncomingMessage, res: http.ServerResponse) => {
  tratar(req, res).catch((e) => {
    console.error('Erro na requisição:', e);
    if (!res.headersSent) responderJson(res, 500, { ok: false, erro: 'Erro interno no servidor.' });
    else res.end();
  });
};
const servidor = http.createServer(atender);
/** Conexões mantidas abertas (keep-alive): o padrão do Node fecha a conexão parada depois de 5 s, e um cliente
 *  que reaproveita essa conexão no mesmo instante recebe "ECONNRESET" (visto no teste de carga com 20 operadores).
 *  Mantém por 65 s, acima do tempo que navegadores e o teste de carga guardam a conexão parada. */
function ajustarConexoes(s: http.Server | https.Server): void {
  s.keepAliveTimeout = 65000;
  s.headersTimeout = 66000;
}
ajustarConexoes(servidor);

/**
 * HTTPS opcional: coloque em dados\https um certificado.pfx (e a senha em senha.txt, se tiver)
 * ou certificado.pem + chave.pem. O sistema passa a atender também em https na porta PORTA_HTTPS (padrão 3443).
 */
const PORTA_HTTPS = parseInt(process.env.PORTA_HTTPS || '3443', 10);
function opcoesHttps(): https.ServerOptions | null {
  const pasta = path.join(pastaDados(), 'https');
  const ler = (n: string) => { try { return fs.readFileSync(path.join(pasta, n)); } catch { return null; } };
  const pfx = ler('certificado.pfx') ?? ler('certificado.p12');
  if (pfx) return { pfx, passphrase: (ler('senha.txt')?.toString('utf8') ?? '').trim() || undefined };
  const cert = ler('certificado.pem') ?? ler('certificado.crt'), key = ler('chave.pem') ?? ler('chave.key');
  return cert && key ? { cert, key } : null;
}
let servidorHttps: https.Server | null = null;
function iniciarHttps(): void {
  if (MODO_LOCAL) return; // dentro do Parallello: só este computador (127.0.0.1), nada aberto na rede
  const op = opcoesHttps();
  if (!op) return;
  try {
    servidorHttps = https.createServer(op, atender);
    ajustarConexoes(servidorHttps);
    servidorHttps.on('error', (e) => console.error(`HTTPS não iniciou: ${(e as Error).message}`));
    servidorHttps.listen(PORTA_HTTPS, '0.0.0.0', () => {
      console.log(`  Com HTTPS:          https://${os.hostname()}:${PORTA_HTTPS}`);
    });
  } catch (e) {
    console.error(`HTTPS não iniciou (confira o certificado em ${path.join(pastaDados(), 'https')}): ${(e as Error).message}`);
  }
}

function enderecosRede(): string[] {
  const lista: string[] = [];
  for (const ifs of Object.values(os.networkInterfaces())) {
    for (const i of ifs ?? []) if (i.family === 'IPv4' && !i.internal) lista.push(i.address);
  }
  return lista;
}

servidor.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') console.error(`A porta ${PORTA} já está em uso. Feche o outro programa ou defina outra porta: set PORTA=3001`);
  else console.error(e);
  process.exit(1);
});

servidor.listen(PORTA, ENDERECO, async () => {
  console.log('Sistema de Cobrança no ar.');
  console.log(`  Neste computador:  http://localhost:${PORTA}`);
  if (MODO_LOCAL) console.log('  Modo programa: só este computador acessa (Cobranca.exe).');
  else {
    for (const ip of enderecosRede()) console.log(`  Na rede:           http://${ip}:${PORTA}`);
    console.log(`  Nome do computador: http://${os.hostname()}:${PORTA}`);
  }
  if (MODO_LOCAL) {
    // as janelas chamam o servidor a cada minuto; 5 minutos sem nenhuma = programa fechado
    // (no programa de desktop quem fecha é o próprio programa, junto com a janela)
    if (process.env.COBRANCA_DESKTOP !== '1') setInterval(() => { if (Date.now() - ultimaChamada > 5 * 60_000) void encerrar(); }, 30_000).unref();
  } else {
    iniciarHttps();
  }
  if (await tentarConectar()) {
    console.log('Banco de dados conectado.');
    agendarDistribuicao();
    // deixa o histórico e os títulos em memória: o primeiro login não espera a leitura completa
    preaquecerPainel();
  } else {
    console.log('Banco ainda não configurado ou fora do ar: abra o endereço acima para configurar.');
  }
});

async function encerrar(): Promise<void> {
  console.log('Encerrando...');
  servidor.close();
  servidorHttps?.close();
  await desconectar();
  process.exit(0);
}
process.on('unhandledRejection', (e) => erroInesperado(e));
process.on('uncaughtException', (e) => {
  erroInesperado(e);
  // o executar.cmd do serviço liga de novo em seguida
  setTimeout(() => process.exit(1), 3000).unref();
});
process.on('SIGINT', () => void encerrar());
process.on('SIGTERM', () => void encerrar());
