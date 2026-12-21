// ============================================================
// SAIR SOZINHO POR INATIVIDADE
// Se ninguém mexer no sistema (mouse, teclado, rolagem) pelo tempo da configuração, volta para o login.
// A última atividade é compartilhada entre as janelas abertas (localStorage): mexendo em qualquer uma,
// nenhuma sai. Um minuto antes aparece o aviso com o botão "Continuar".
// ============================================================
import { chamar } from './api.js';
import { h, modal, type Modal } from './ui.js';

const CHAVE = 'cobranca.ultimaAtividade';
let minutos = 0;
let timer: number | undefined;
let aviso: Modal | null = null;
let aoSair: (() => Promise<void>) | null = null;
let ultimaLocal = Date.now();
let ouvindo = false;

const ultima = () => { try { return Math.max(ultimaLocal, Number(localStorage.getItem(CHAVE)) || 0); } catch { return ultimaLocal; } };
let gravadaEm = 0;
// O navegador manda um "mouse mexeu" falso quando a tela muda embaixo do cursor parado (ex.: a Visão do dia
// se atualizando a cada 5 minutos). Isso não é gente mexendo: só conta se o ponteiro mudou de lugar de verdade.
let px = -1, py = -1;
function moveu(e: Event): void {
  const p = e as PointerEvent;
  if (p.screenX === px && p.screenY === py) return;
  px = p.screenX; py = p.screenY;
  atividade();
}
function atividade(): void {
  ultimaLocal = Date.now();
  if (ultimaLocal - gravadaEm > 5000) { gravadaEm = ultimaLocal; try { localStorage.setItem(CHAVE, String(ultimaLocal)); } catch { /* sem armazenamento */ } }
  if (aviso) { aviso.fechar(); aviso = null; }
}

function conferir(): void {
  if (!minutos || !aoSair) return;
  const parado = Date.now() - ultima();
  const limite = minutos * 60000;
  if (parado >= limite) { const f = aoSair; parar(); aviso?.fechar(); aviso = null; void f(); return; }
  if (parado >= limite - 60000 && !aviso) {
    const seg = h('strong', null, '60');
    aviso = modal('Você ainda está aí?', { largura: '420px', ajuda: false });
    aviso.corpo.append(h('p', null, 'O sistema está parado há um tempo. Por segurança ele vai sair sozinho em ', seg, ' segundos.'));
    aviso.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => atividade() }, 'Continuar usando'));
    const conta = window.setInterval(() => {
      if (!aviso) return window.clearInterval(conta);
      seg.textContent = String(Math.max(0, Math.ceil((limite - (Date.now() - ultima())) / 1000)));
    }, 500);
    aviso.aoFechar(() => { window.clearInterval(conta); aviso = null; });
  }
}

/** Liga a contagem depois do login. `sair` volta para a tela de login. */
export async function iniciarInatividade(sair: () => Promise<void>): Promise<void> {
  aoSair = sair;
  minutos = await chamar<number>('app:inatividade').catch(() => 0);
  atividade();
  if (!ouvindo) {
    ouvindo = true;
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, atividade, { passive: true, capture: true });
    window.addEventListener('pointermove', moveu, { passive: true, capture: true });
  }
  if (timer !== undefined) window.clearInterval(timer);
  timer = minutos ? window.setInterval(conferir, 10000) : undefined;
}

export function parar(): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined; aoSair = null;
}
