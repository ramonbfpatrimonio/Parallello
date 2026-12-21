// Menu do usuário no topo (nome ▾): Cores, Trocar senha e Sair num lugar só.
import { h } from './ui.js';
import { escolherCores } from './temas.js';
import { trocarSenha } from './pages/login.js';
import { sair } from './app.js';
import { abrirMeuDia } from './dialogs/equipe.js';

function iniciais(nome: string): string {
  return nome.trim().split(/\s+/).slice(0, 2).map((p) => p[0] ?? '').join('').toUpperCase();
}

export function menuUsuario(nome: string): HTMLElement {
  const botao = h('button', { class: 'usuario usuario-menu', title: 'Cores, trocar senha e sair', 'aria-haspopup': 'menu' },
    h('span', { class: 'avatar' }, iniciais(nome)), h('span', { class: 'usuario-nome' }, nome), h('span', { class: 'usuario-seta', 'aria-hidden': 'true' }, '▾')) as HTMLButtonElement;
  botao.addEventListener('click', () => {
    if (document.querySelector('.pop-usuario')) { document.querySelector('.pop-usuario')!.remove(); return; }
    const r = botao.getBoundingClientRect();
    const fechar = () => { pop.remove(); document.removeEventListener('mousedown', fora, true); };
    const fora = (e: MouseEvent) => { if (!pop.contains(e.target as Node) && !botao.contains(e.target as Node)) fechar(); };
    const item = (rot: string, dica: string, fn: () => void, cls = '') => h('button', { role: 'menuitem', class: cls, onclick: () => { fechar(); fn(); } }, h('b', null, rot), h('span', null, dica));
    const pop = h('div', { class: 'pop-janela pop-usuario', role: 'menu', style: `top:${r.bottom + 6}px;left:${Math.max(8, r.right - 250)}px;width:250px` },
      item('🎨 Cores da tela', 'Escolher o tema de cores', () => escolherCores()),
      item('Trocar senha', 'Mudar a sua senha de acesso', () => void trocarSenha()),
      item('Sair', 'Voltar para a tela de login', () => {
        // operador saindo à tarde: mostra o Meu dia antes (o que fez e o que ficou para amanhã)
        const operador = location.hash === '#operador';
        if (operador && new Date().getHours() >= 15) void abrirMeuDia(() => void sair());
        else void sair();
      }, 'pop-sair'));
    document.body.appendChild(pop);
    setTimeout(() => document.addEventListener('mousedown', fora, true), 0);
    pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { fechar(); botao.focus(); } });
    (pop.querySelector('button') as HTMLButtonElement).focus();
  });
  return botao;
}
