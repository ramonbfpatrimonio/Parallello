// Paletas de cores da tela. O tema troca só as variáveis de cor do styles.css (topo, menu, botões,
// fundo); as cores de situação (vencido, pago, alerta) ficam iguais em todos os temas.
// A escolha é de cada usuário: fica gravada no banco (vale em qualquer computador) e, para abrir rápido,
// também numa cópia local por usuário. Na tela de login vale o padrão.
import { chamar } from './api.js';
import { h, limpar, modal, toast } from './ui.js';

type Vars = Record<string, string>;
interface Tema { id: string; nome: string; vars: Vars }

const VARS_TEMA = ['--tinta', '--tinta-2', '--marinho-2', '--marinho-txt', '--acento', '--acento-escuro', '--foco', '--papel', '--linha', '--linha-forte', '--fx-avencer'];

function tema(id: string, nome: string, tinta: string, tinta2: string, menu: string, menuTxt: string, acento: string, acentoEsc: string, foco: string, papel: string, linha: string, linhaForte: string): Tema {
  return { id, nome, vars: { '--tinta': tinta, '--tinta-2': tinta2, '--marinho-2': menu, '--marinho-txt': menuTxt, '--acento': acento, '--acento-escuro': acentoEsc, '--foco': foco, '--papel': papel, '--linha': linha, '--linha-forte': linhaForte } };
}

export const TEMAS: Tema[] = [
  { id: 'padrao', nome: 'Padrão', vars: {} },
  tema('oceano', 'Azul oceano', '#0F3557', '#2C5378', '#1C4A73', '#C7DAEC', '#1565A8', '#0F4F86', '#1565A8', '#F1F5F9', '#DDE5EE', '#C6D2E0'),
  tema('floresta', 'Verde floresta', '#173B2F', '#2F5546', '#24503F', '#CBE0D6', '#2E7D4F', '#22603C', '#2E6E8E', '#F2F6F3', '#DDE6E0', '#C5D3CA'),
  tema('petroleo', 'Petróleo', '#0E3B43', '#2B5A62', '#18505A', '#C5E0E3', '#0F7C80', '#0B6064', '#0F7C80', '#F0F6F6', '#DAE6E7', '#C2D5D7'),
  tema('grafite', 'Grafite', '#2B2F36', '#4A505A', '#3A3F48', '#D3D7DD', '#3D6B8C', '#2F5570', '#3D6B8C', '#F3F4F5', '#E1E3E6', '#CDD1D6'),
  tema('roxo', 'Roxo', '#2E2450', '#4B3F73', '#3E3268', '#D8D1EE', '#5B4BA8', '#47398A', '#5B4BA8', '#F5F4F9', '#E3E0EE', '#CFCAE2'),
  tema('vinho', 'Vinho', '#4A1C2C', '#6B3445', '#632638', '#EBCFD7', '#8C2F47', '#6F2438', '#8C2F47', '#F7F3F4', '#EBE0E3', '#DAC8CD'),
  tema('terracota', 'Terracota', '#4A2A1A', '#6B4632', '#5E3824', '#EDD9CC', '#A94F28', '#8A3F1F', '#A94F28', '#F8F4F1', '#EBE1DA', '#DACBC0'),
];

const chaveLocal = (u: string) => `cob-tema:${u.toUpperCase()}`;
let usuarioAtual: string | null = null;
interface Escolha { id: string; topo?: string; acento?: string }

// ---------- cor: clarear / escurecer e contraste ----------
const hexRgb = (x: string) => { const n = parseInt(x.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
/** f > 0 mistura com branco; f < 0 mistura com preto. */
const misturar = (x: string, f: number) => { const [r, g, b] = hexRgb(x); const alvo = f > 0 ? 255 : 0; const k = Math.abs(f); return rgbHex(r + (alvo - r) * k, g + (alvo - g) * k, b + (alvo - b) * k); };
const luz = (x: string) => { const c = hexRgb(x).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
/** contraste do texto branco sobre a cor (WCAG): 4,5 ou mais é bom de ler. */
const contrasteBranco = (x: string) => 1.05 / (luz(x) + 0.05);

/** Tema a partir de duas cores escolhidas: a do topo/menu e a dos botões. */
function personalizado(topo: string, acento: string): Tema {
  return { id: 'personalizado', nome: 'Personalizado', vars: {
    '--tinta': topo, '--tinta-2': misturar(topo, 0.18), '--marinho-2': misturar(topo, 0.12), '--marinho-txt': misturar(topo, 0.78),
    '--acento': acento, '--acento-escuro': misturar(acento, -0.2), '--foco': acento,
    '--papel': misturar(topo, 0.94), '--linha': misturar(topo, 0.86), '--linha-forte': misturar(topo, 0.76),
  } };
}

function lerEscolha(): Escolha {
  if (!usuarioAtual) return { id: 'padrao' };
  try { return JSON.parse(localStorage.getItem(chaveLocal(usuarioAtual)) ?? '') as Escolha; } catch { return { id: 'padrao' }; }
}

function interpretar(json: string): Escolha | null {
  try { const e = JSON.parse(json) as Escolha; return e && typeof e.id === 'string' ? e : null; } catch { return null; }
}

/** Chamado no login (com o usuário) e ao sair (null): aplica as cores de quem entrou. */
export async function aplicarTemaDoUsuario(usuario: string | null): Promise<void> {
  usuarioAtual = usuario;
  aplicar(temaDaEscolha(lerEscolha()));          // cópia local: aplica na hora
  if (!usuario) return;
  const doBanco = interpretar(await chamar<string>('tema:ler').catch(() => '') ?? '');
  if (usuarioAtual !== usuario) return;           // trocou de usuário enquanto buscava
  const e = doBanco ?? { id: 'padrao' };
  try { localStorage.setItem(chaveLocal(usuario), JSON.stringify(e)); } catch { /* sem armazenamento local */ }
  aplicar(temaDaEscolha(e));
}

function aplicar(t: Tema): void {
  const raiz = document.documentElement;
  for (const v of VARS_TEMA) raiz.style.removeProperty(v);
  for (const [k, v] of Object.entries(t.vars)) raiz.style.setProperty(k, v);
}

function temaDaEscolha(e: Escolha): Tema {
  if (e.id === 'personalizado' && e.topo && e.acento) return personalizado(e.topo, e.acento);
  return TEMAS.find((t) => t.id === e.id) ?? TEMAS[0];
}

function amostra(t: Tema): HTMLElement {
  const v = (k: string, pad: string) => t.vars[k] ?? getComputedStyle(document.documentElement).getPropertyValue(k).trim() ?? pad;
  return h('div', { class: 'tema-amostra', style: `background:${v('--papel', '#F4F6F8')}` },
    h('div', { style: `background:${v('--tinta', '#14213D')};height:16px;border-radius:4px 4px 0 0` }),
    h('div', { style: 'display:flex;gap:4px;padding:6px' },
      h('div', { style: `background:${v('--tinta', '#14213D')};width:22px;height:30px;border-radius:3px;opacity:.9` }),
      h('div', { style: 'flex:1;display:flex;flex-direction:column;gap:4px' },
        h('div', { style: 'background:#fff;height:12px;border-radius:3px' }),
        h('div', { style: `background:${v('--acento', '#1F7A54')};height:10px;width:55%;border-radius:3px` }))));
}

/** Janela para escolher a paleta (ou montar uma com duas cores). */
export function escolherCores(): void {
  const antes = lerEscolha();
  let escolha: Escolha = { ...antes };
  let salvo = false;
  const m = modal('Cores da tela', { largura: 'min(760px, 95vw)' });
  m.aoFechar(() => { if (!salvo) aplicar(temaDaEscolha(antes)); });
  const grade = h('div', { class: 'tema-grade' });
  const topo = h('input', { type: 'color', value: antes.topo ?? '#1F3A5F' }) as HTMLInputElement;
  const acento = h('input', { type: 'color', value: antes.acento ?? '#1F7A54' }) as HTMLInputElement;
  const aviso = h('div', { class: 'ajuda' });
  const desenhar = () => {
    limpar(grade).append(...TEMAS.map((t) => h('button', { class: `tema-cartao${escolha.id === t.id ? ' ativo' : ''}`, onclick: () => { escolha = { id: t.id }; aplicar(t); desenhar(); } },
      amostra(t.id === 'padrao' ? { ...t, vars: { '--tinta': '#14213D', '--acento': '#1F7A54', '--papel': '#F4F6F8' } } : t), h('span', null, t.nome))));
    const c1 = contrasteBranco(topo.value); const c2 = contrasteBranco(acento.value);
    limpar(aviso).append(c1 < 4.5 || c2 < 4.5 ? h('span', { class: 'pior' }, 'Cor clara demais: o texto branco fica difícil de ler. Escolha um tom mais escuro.') : 'As duas cores precisam ser escuras, porque o texto em cima delas é branco.');
  };
  const usarPersonalizado = () => { escolha = { id: 'personalizado', topo: topo.value, acento: acento.value }; aplicar(temaDaEscolha(escolha)); desenhar(); };
  topo.addEventListener('input', usarPersonalizado); acento.addEventListener('input', usarPersonalizado);
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, `Clique numa paleta para ver na hora. As cores de situação (vencido, pago, alerta) não mudam. A escolha vale só para o seu usuário${usuarioAtual ? ` (${usuarioAtual})` : ''}, em qualquer computador.`),
    grade,
    h('div', { class: `tema-pers${escolha.id === 'personalizado' ? ' ativo' : ''}` },
      h('strong', null, 'Personalizado: monte com duas cores'),
      h('div', { style: 'display:flex;gap:18px;align-items:center;margin-top:6px;flex-wrap:wrap' },
        h('label', { class: 'tema-cor' }, topo, 'Topo e menu'), h('label', { class: 'tema-cor' }, acento, 'Botões e destaques')),
      aviso));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => { escolha = { id: 'padrao' }; aplicar(TEMAS[0]); desenhar(); } }, 'Voltar ao padrão'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: () => {
      if (escolha.id === 'personalizado' && (contrasteBranco(escolha.topo!) < 4.5 || contrasteBranco(escolha.acento!) < 4.5)) { toast('Escolha cores mais escuras: o texto branco não fica legível.', 'erro'); return; }
      if (usuarioAtual) try { localStorage.setItem(chaveLocal(usuarioAtual), JSON.stringify(escolha)); } catch { /* sem armazenamento local */ }
      salvo = true; m.fechar();
      void chamar<string>('tema:salvar', JSON.stringify(escolha)).then(() => toast('Cores salvas para o seu usuário.', 'ok')).catch(() => toast('Cores aplicadas, mas não consegui gravar no banco.', 'erro'));
    } }, 'Salvar'));
  desenhar();
}

// ao abrir o app (tela de login) vale o padrão; a cor de cada um entra no login
try { localStorage.removeItem('cob-tema'); } catch { /* nada */ }
aplicar(TEMAS[0]);

// o botão "Cores" fica no menu do usuário (nome ▾) no topo: ver menuUsuario.ts

