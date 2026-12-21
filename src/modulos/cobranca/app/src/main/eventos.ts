// ============================================================
// AVISOS DO SERVIDOR PARA AS TELAS (Server-Sent Events)
// Cada navegador mantém uma conexão em /eventos.
// ============================================================
import type { ServerResponse } from 'http';

interface Cliente { sessaoId: string; res: ServerResponse }
const clientes = new Set<Cliente>();

export function conectarCliente(sessaoId: string, res: ServerResponse): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');
  const c: Cliente = { sessaoId, res };
  clientes.add(c);
  res.on('close', () => clientes.delete(c));
}

/** Envia um evento para um navegador (sessaoId) ou para todos (null). */
export function emitir(sessaoId: string | null, evento: 'aviso' | 'progresso' | 'whats', dados: unknown): void {
  const linha = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
  for (const c of clientes) {
    if (sessaoId === null || c.sessaoId === sessaoId) c.res.write(linha);
  }
}

// ---------- avisos para um usuário específico ----------
let quemE: (sessaoId: string) => { nome: string; ehSupervisor: boolean } | null = () => null;
/** O servidor informa como descobrir o usuário de cada navegador conectado. */
export function definirResolvedorUsuario(fn: typeof quemE): void { quemE = fn; }

/** Aviso só para os navegadores do usuário informado (ou de todos os supervisores). */
export function avisarUsuario(alvo: string | { supervisores: true }, msg: string): void {
  const linha = `event: aviso\ndata: ${JSON.stringify(msg)}\n\n`;
  for (const c of clientes) {
    const u = quemE(c.sessaoId);
    if (!u) continue;
    if (typeof alvo === 'string' ? u.nome.trim().toUpperCase() === alvo.trim().toUpperCase() : u.ehSupervisor) c.res.write(linha);
  }
}

// mantém as conexões vivas através de proxies e firewalls
setInterval(() => {
  for (const c of clientes) c.res.write(': ping\n\n');
}, 25000).unref();
