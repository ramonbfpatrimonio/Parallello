// ============================================================
// PAUSA DECLARADA (botão no topo da tela do operador)
// "● Disponível" vira "⏸ Almoço desde 12:03". A supervisão vê o motivo e o operador
// em pausa não aparece como parado. Registrar uma cobrança ou sair encerra a pausa.
// ============================================================
import { chamar } from '../api.js';
import { h, toast } from '../ui.js';

const MOTIVOS = ['Almoço', 'Café / banheiro', 'Reunião', 'Treinamento', 'Outro'];
interface PausaAtual { motivo: string; inicio: string }

let botao: HTMLButtonElement | null = null;
let menu: HTMLElement | null = null;
let atual: PausaAtual | null = null;

const hm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function pintar(): void {
  if (!botao) return;
  botao.classList.toggle('em-pausa', !!atual);
  botao.textContent = atual ? `Em pausa: ${atual.motivo} desde ${hm(atual.inicio)} ▾` : '● Disponível ▾';
  botao.title = atual ? 'Você está em pausa. Clique para voltar ao trabalho.' : 'Avise a supervisão quando sair para almoço, café, reunião...';
}

function montarMenu(): void {
  if (!menu) return;
  menu.replaceChildren(
    ...(atual ? [h('button', { class: 'menu-item', onclick: () => void voltar() }, '● Voltar: Disponível'), h('hr')] : []),
    h('div', { class: 'pop-rot', style: 'padding:2px 10px' }, atual ? 'Trocar o motivo' : 'Entrar em pausa'),
    ...MOTIVOS.map((m) => h('button', { class: 'menu-item', onclick: () => void entrar(m) }, m)));
}

async function entrar(motivo: string): Promise<void> {
  if (menu) menu.hidden = true;
  try { atual = await chamar<PausaAtual>('pausa:iniciar', motivo); pintar(); toast(`Pausa: ${motivo}. Clique no botão do topo quando voltar.`, 'info'); }
  catch (e) { toast((e as Error).message, 'erro'); }
}

async function voltar(): Promise<void> {
  if (menu) menu.hidden = true;
  try { await chamar('pausa:encerrar'); atual = null; pintar(); toast('Bom trabalho! Você está disponível.', 'ok'); }
  catch (e) { toast((e as Error).message, 'erro'); }
}

/** Relê a pausa no servidor (ex.: depois de registrar, que encerra a pausa sozinho). */
export async function atualizarPausa(): Promise<void> {
  atual = await chamar<PausaAtual | null>('pausa:minha').catch(() => atual);
  pintar();
}

export function botaoPausa(): HTMLElement {
  botao = h('button', { class: 'btn btn-fantasma btn-pausa', 'aria-haspopup': 'true' }) as HTMLButtonElement;
  menu = h('div', { class: 'menu-pop pop-pausa', hidden: true });
  botao.addEventListener('click', (e) => { e.stopPropagation(); montarMenu(); if (menu) menu.hidden = !menu.hidden; });
  document.addEventListener('click', () => { if (menu) menu.hidden = true; });
  pintar();
  void atualizarPausa();
  return h('span', { class: 'menu-ancora' }, botao, menu);
}
