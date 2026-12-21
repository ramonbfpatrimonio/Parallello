// Chamadas ao servidor (HTTP) e avisos em tempo real (Server-Sent Events).
import type { AvisoWhats } from '../shared/types.js';
interface Resposta<T> { ok: boolean; dados?: T; erro?: string }

// ---------- janela com login próprio ----------
// "Entrar com outro usuário" abre uma janela com #outro-usuario: ela ganha um código só dela
// (guardado nesta janela) e o servidor mantém nela uma sessão separada.
const CHAVE_JANELA = 'cob.janela';
const CHAVE_LOGIN = 'cob.janelaLogin';
// Toda janela nova (botão Nova janela, Ctrl+clique, "outro usuário") abre com #outro-usuario|tela:item|usuário:
// ganha um código só dela, uma sessão separada no servidor e sempre pede o login.
function codigoJanela(): string {
  try {
    if (location.hash.startsWith('#outro-usuario')) {
      const [, destino = '', usuario = ''] = decodeURIComponent(location.hash.slice(1)).split('|');
      const novo = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(CHAVE_JANELA, novo);
      sessionStorage.setItem('cob.sugerir', usuario);
      sessionStorage.setItem('cob.destino', destino ? '1' : '');
      // programa desktop: esta janela nova é só a janelinha de login (igual à de quando o programa abre)
      sessionStorage.setItem(CHAVE_LOGIN, /Electron\//.test(navigator.userAgent) ? '1' : '');
      history.replaceState(null, '', location.pathname + (destino ? `#${destino.split(':').map(encodeURIComponent).join(':')}` : ''));
    } else if (location.hash.startsWith('#pos-login.')) {
      // janela grande aberta pela janelinha de login de uma janela nova: #pos-login.<código>.<1|0>.<tela>
      // O código vem no endereço para a janela grande ficar com a MESMA sessão do login que acabou de ser feito.
      const [, codigo = '', comDestino = '', ...resto] = location.hash.slice(1).split('.');
      const destino = resto.join('.');
      if (/^[0-9a-f]{16,64}$/.test(codigo)) sessionStorage.setItem(CHAVE_JANELA, codigo);
      sessionStorage.setItem('cob.destino', comDestino === '1' ? '1' : '');
      sessionStorage.setItem('cob.destinoHash', destino ? `#${destino}` : '');
      sessionStorage.setItem(CHAVE_LOGIN, '');
      history.replaceState(null, '', `${location.pathname}#pos-login`);
    }
    return sessionStorage.getItem(CHAVE_JANELA) ?? '';
  } catch { return ''; }
}
/** Usuário sugerido no login de uma janela nova ('' = outro usuário). */
export function usuarioSugeridoJanela(): string { try { return sessionStorage.getItem('cob.sugerir') ?? ''; } catch { return ''; } }
/** A janela nova foi aberta para uma tela específica (Supervisão, Tela do operador)? */
export function janelaComDestino(): boolean { try { return sessionStorage.getItem('cob.destino') === '1'; } catch { return false; } }
const JANELA = codigoJanela();
/** Esta janela tem login próprio (outro usuário)? */
export const janelaPropria = (): boolean => !!JANELA;
/** Código da sessão própria desta janela ('' = sessão normal). */
export const codigoDaJanela = (): string => JANELA;
/** Janela nova do programa desktop que é só a janelinha de login. */
export function janelaNovaDeLogin(): boolean { try { return sessionStorage.getItem(CHAVE_LOGIN) === '1'; } catch { return false; } }

async function postar<T>(url: string, corpo: BodyInit, tipo: string): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': tipo, 'X-Cobranca': '1', ...(JANELA ? { 'X-Janela': JANELA } : {}) },
      body: corpo,
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('Sem comunicação com o servidor do sistema. Confira a rede ou se o servidor está ligado.');
  }
  let r: Resposta<T>;
  try {
    r = (await resp.json()) as Resposta<T>;
  } catch {
    throw new Error(`O servidor respondeu com erro (${resp.status}).`);
  }
  garantirEventos();
  if (!r.ok) throw new Error(r.erro || 'Erro desconhecido.');
  return r.dados as T;
}

export function chamar<T>(canal: string, ...args: unknown[]): Promise<T> {
  return postar<T>(`/api/${encodeURIComponent(canal)}`, JSON.stringify(args), 'application/json');
}

/** Envia um arquivo (ex.: planilha para importar). */
export function enviarArquivo<T>(rota: string, arquivo: File): Promise<T> {
  return postar<T>(`/api/upload/${rota}`, arquivo, 'application/octet-stream');
}

/** Abre um link de outro programa (ex.: whatsapp://) na máquina do usuário. */
export function abrirExterno(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------- avisos do servidor ----------
const avisos: ((msg: string) => void)[] = [];
const ouvintesWhats: ((a: AvisoWhats) => void)[] = [];
/** Resposta de cliente no WhatsApp (chega em tempo real pelo servidor). */
export function aoReceberWhats(fn: (a: AvisoWhats) => void): void { ouvintesWhats.push(fn); garantirEventos(); }
let progresso: ((p: { atual: number; total: number }) => void) | null = null;
let fonte: EventSource | null = null;

// Só conecta depois da primeira chamada, quando o navegador já tem o cookie da sessão.
function garantirEventos(): void {
  if (fonte) return;
  fonte = new EventSource(JANELA ? `/eventos?janela=${JANELA}` : '/eventos');
  fonte.addEventListener('aviso', (e) => {
    const msg = JSON.parse((e as MessageEvent).data) as string;
    for (const fn of avisos) fn(msg);
  });
  fonte.addEventListener('whats', (e) => {
    const a = JSON.parse((e as MessageEvent).data) as AvisoWhats;
    for (const fn of ouvintesWhats) fn(a);
  });
  fonte.addEventListener('progresso', (e) => {
    progresso?.(JSON.parse((e as MessageEvent).data));
  });
}

export function aoAviso(fn: (msg: string) => void): void {
  avisos.push(fn);
}

export function aoProgresso(fn: (p: { atual: number; total: number }) => void): void {
  progresso = fn;
}

// mantém a presença ("quem está online") atualizada
setInterval(() => { void chamar('app:ping').catch(() => undefined); }, 60000);
