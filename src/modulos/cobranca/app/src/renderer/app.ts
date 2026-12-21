// ============================================================
// INÍCIO DO APLICATIVO: decide qual tela abrir
// ============================================================
import type { EstadoInicial, UsuarioSessao } from '../shared/types.js';
import { aoAviso, chamar, codigoDaJanela, janelaComDestino, janelaNovaDeLogin, janelaPropria, usuarioSugeridoJanela } from './api.js';
import { erro, h, limpar, registrarSiglas, registrarTipos, toast } from './ui.js';
import './comoFunciona.js';
import { aplicarTemaDoUsuario } from './temas.js';
import { iniciarInatividade, parar as pararInatividade } from './inatividade.js';
import { iniciarFaixaLicenca, pararFaixaLicenca } from './dialogs/licenca.js';
import { telaBanco } from './pages/banco.js';
import { telaLogin, telaPrimeiroSupervisor, usuarioLembrado } from './pages/login.js';
import { telaOperador } from './pages/operador.js';
import { telaSupervisao } from './pages/supervisao.js';

export const raiz = (): HTMLElement => document.getElementById('app')!;

export const estado: { sessao: UsuarioSessao | null; versao: string; empresa: { nome: string; logo: string }; travaTarefa: boolean } = { sessao: null, versao: '', empresa: { nome: '', logo: '' }, travaTarefa: true };

/** Guarda o nome e o logo da empresa e atualiza o título da aba e o topo que estiver aberto. */
export function definirEmpresa(emp: { nome: string; logo: string } | undefined): void {
  estado.empresa = { nome: emp?.nome ?? '', logo: emp?.logo ?? '' };
  document.title = estado.empresa.nome ? `Cobrança · ${estado.empresa.nome}` : 'Cobrança';
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('.topo-marca'))) el.replaceWith(marcaTopo(el.dataset.sub ?? ''));
}

/** Marca do topo: logo (ou o "C") + nome da empresa + nome da tela. */
export function marcaTopo(sub: string): HTMLElement {
  const { nome, logo } = estado.empresa;
  return h('div', { class: 'topo-marca', 'data-sub': sub },
    h('span', { class: `marca${logo ? ' com-logo' : ''}`, title: nome || 'Cobrança' },
      logo ? h('img', { class: 'marca-logo', src: logo, alt: '' }) : null, nome || 'Cobrança'),
    h('span', { class: 'topo-sub' }, nome ? `Cobrança · ${sub}` : sub));
}

const ehProgramaDesktop = (): boolean => /Electron\//.test(navigator.userAgent);

// ---------- programa desktop: login numa janela pequena, só com o quadro do login ----------
// O Cobranca.exe abre primeiro uma janela sem barra (#janela-login). Ao entrar, ela abre a janela
// grande do sistema (#pos-login, que usa a sessão recém-criada) e se fecha. Ao sair, o caminho inverso.
const HASH_LOGIN = '#janela-login';
const HASH_POS = '#pos-login';
// janela nova (botão "Nova janela") também é só a janelinha de login
export const ehJanelaLogin = (): boolean => ehProgramaDesktop() && (location.hash === HASH_LOGIN || janelaNovaDeLogin());
const chegouDoLogin = ehProgramaDesktop() && location.hash === HASH_POS;
if (chegouDoLogin) {
  // volta para a tela pedida pela janela nova (#supervisao, #operador:item), se houver
  let destino = '';
  try { destino = sessionStorage.getItem('cob.destinoHash') ?? ''; sessionStorage.removeItem('cob.destinoHash'); } catch { /* segue */ }
  try { history.replaceState(null, '', location.pathname + location.search + destino); } catch { /* segue */ }
}
if (ehJanelaLogin()) document.documentElement.classList.add('janela-login');

/** Troca esta janela por outra do programa (a pequena de login ou a grande do sistema). */
function trocarJanela(hash: string): void {
  // janela nova com sessão própria: a janela grande recebe o código da sessão e a tela pedida
  if (hash === HASH_POS && codigoDaJanela()) hash = `${HASH_POS}.${codigoDaJanela()}.${janelaComDestino() ? '1' : '0'}.${location.hash.replace(/^#/, '')}`;
  window.open(`${location.origin}/${hash}`, '_blank');
  // Quem fecha esta janela é o programa (desktop\main.js), assim que a nova aparecer.
  // Fechar aqui na hora descartava a janela nova e o programa se encerrava.
  // Garantia para um main.js antigo: fecha sozinha depois de alguns segundos.
  window.setTimeout(() => window.close(), 8000);
}

/** Janela grande do programa sem login: volta para a janela pequena de login. */
function irParaJanelaLogin(): boolean {
  if (!ehProgramaDesktop() || janelaPropria() || ehJanelaLogin()) return false;
  trocarJanela(HASH_LOGIN);
  return true;
}
/** Entrou nesta carga da janela? Fica só na memória: abrir o programa, abrir outra janela ou
 *  recarregar a tela sempre começa sem login (pedido da supervisão: sempre pedir o login). */
let entrouNestaCarga = false;
function marcarLogin(sim: boolean): void { entrouNestaCarga = sim; }

export async function iniciar(): Promise<void> {
  limpar(raiz()).appendChild(h('div', { class: 'tela-centro' }, h('div', { class: 'spinner' })));
  try {
    const e = await chamar<EstadoInicial>('inicio:estado');
    estado.versao = e.versao;
    definirEmpresa(e.empresa);
    // configuração do banco e primeiro supervisor ficam na janela grande
    if (ehJanelaLogin() && (!e.bancoConfigurado || !e.bancoConectado || !e.existeUsuario)) return trocarJanela(HASH_POS);
    if (!e.bancoConfigurado || !e.bancoConectado) return telaBanco(e);
    if (!e.existeUsuario) return telaPrimeiroSupervisor();
    // janela grande aberta agora pela janela de login: usa o login que acabou de ser feito
    if (e.sessao && chegouDoLogin && !entrouNestaCarga) return entrar(e.sessao, true);
    // sem exceção: programa aberto de novo, janela nova ou tela recarregada sempre pede o login.
    // A sessão que estava no servidor é encerrada para não ser reaproveitada.
    if (e.sessao && !entrouNestaCarga) {
      await chamar('auth:sair').catch(() => undefined);
      if (irParaJanelaLogin()) return;
      return telaLogin(janelaPropria() ? usuarioSugeridoJanela() : e.sessao.nome);
    }
    if (e.sessao) return entrar(e.sessao);
    // janela nova: sugere o usuário que a abriu ("Mesmo usuário") ou nenhum ("Outro usuário")
    if (irParaJanelaLogin()) return;
    return telaLogin(janelaPropria() ? usuarioSugeridoJanela() : (e.usuarioSugerido || usuarioLembrado()));
  } catch (err) {
    erro(err);
  }
}

/** Depois do login: a janela abre na tela pedida no endereço (#supervisao, #operador);
 *  sem pedido, supervisor puro vai para a supervisão e os demais para o painel do operador. */
/** Siglas dos tipos de documento (ao lado do número em todas as telas); atualiza a cada 10 minutos. */
let timerSiglas: number | undefined;
async function carregarSiglas(): Promise<void> {
  try { registrarSiglas(await chamar<Record<string, string[]>>('doc:siglas')); } catch { /* sem ERP: fica só com as do painel */ }
  try { registrarTipos(await chamar<{ sigla: string; descricao: string }[]>('doc:tipos')); } catch { /* sem descrição */ }
  if (timerSiglas === undefined) timerSiglas = window.setInterval(() => void carregarSiglas(), 10 * 60000);
}

/** login = veio da tela de login: o usuário AMBOS sempre escolhe a tela (não vale a tela do endereço). */
export function entrar(s: UsuarioSessao, login = false): void {
  // janela pequena de login: abre a janela grande do sistema e se fecha
  if (ehJanelaLogin()) return trocarJanela(HASH_POS);
  estado.sessao = s;
  marcarLogin(true);
  void aplicarTemaDoUsuario(s.nome);
  void carregarSiglas();
  iniciarFaixaLicenca(!!s.ehSupervisor);
  void iniciarInatividade(async () => { await sair(); toast('Você saiu sozinho porque o sistema ficou parado. Entre de novo.', 'info', 15000); });
  // AMBOS escolhe a tela a cada login, menos na janela nova aberta para uma tela específica
  if (login && s.perfil === 'AMBOS' && !janelaComDestino()) return escolherTela(s);
  const pedido = telaPedida();
  if (pedido.tela === 'supervisao' && s.ehSupervisor) void telaSupervisao();
  else if (pedido.tela === 'operador' && s.ehOperador) void telaOperador();
  else if (s.perfil === 'SUPERVISOR') void telaSupervisao();
  else if (s.perfil === 'AMBOS') escolherTela(s);
  else void telaOperador();
}

// ---------- usuário AMBOS: escolhe onde entrar (sempre, a cada login) ----------
function escolherTela(s: UsuarioSessao): void {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('cobranca.telaInicial:')) localStorage.removeItem(k); } catch { /* sem armazenamento */ }
  const ir = (tela: 'operador' | 'supervisao') => void (tela === 'supervisao' ? telaSupervisao() : telaOperador());
  limpar(raiz()).appendChild(h('div', { class: 'tela-centro' },
    h('div', { class: 'painel-login escolha-tela' },
      estado.empresa.logo ? h('img', { class: 'login-logo', src: estado.empresa.logo, alt: estado.empresa.nome }) : null,
      h('h1', null, `Olá, ${s.nome.split(' ')[0]}`),
      h('p', { class: 'sub' }, 'Você é operador e supervisor. Onde quer entrar agora?'),
      h('div', { class: 'escolha-opcoes' },
        h('button', { class: 'escolha-opcao', onclick: () => ir('operador') }, h('strong', null, 'Tela do operador'), h('span', null, 'Cobrar os clientes, suas tarefas e agendamentos')),
        h('button', { class: 'escolha-opcao', onclick: () => ir('supervisao') }, h('strong', null, 'Supervisão'), h('span', null, 'Visão do dia, equipe, relatórios e cadastros'))),
      h('p', { class: 'ajuda', style: 'margin:12px 0 0' }, 'Dá para trocar a qualquer momento pelos botões Supervisão e Tela do operador no topo.'),
      h('div', { class: 'versao' }, `versão ${estado.versao}`))));
}

// ---------- várias janelas ao mesmo tempo ----------
/** Tela (e opção do menu) pedida no endereço: #supervisao, #operador ou #supervisao:Agendamentos */
export function telaPedida(): { tela: string; item: string } {
  const [tela, item] = decodeURIComponent(location.hash.replace(/^#/, '')).split(':');
  return { tela: tela ?? '', item: item ?? '' };
}

/** Marca no endereço e no título da janela qual tela está aberta (para distinguir as janelas na barra de tarefas). */
export function marcarTela(tela: 'supervisao' | 'operador', rotulo: string): void {
  history.replaceState(null, '', `#${tela}`);
  document.title = `${rotulo} · ${estado.sessao?.nome ?? ''} · ${estado.empresa.nome || 'Cobrança'}`;
}

/** Abre uma janela nova sem login, para entrar com outro usuário (ex.: o operador) sem sair desta. */
export function janelaOutroUsuario(): void {
  const larg = Math.min(1400, screen.availWidth - 40), alt = Math.min(900, screen.availHeight - 40);
  // noopener: a janela nova não herda a sessão desta
  // programa desktop: abre só a janelinha de login (o tamanho e a posição vêm do desktop\main.js)
  window.open(`${location.origin}/#outro-usuario`, '_blank', ehProgramaDesktop() ? 'noopener' : `noopener,popup=yes,width=${larg},height=${alt},left=60,top=40`);
  toast('Janela nova aberta: entre com o usuário e a senha.', 'info');
}

/** Menu do botão "Nova janela": mesmo usuário ou outro usuário. */
export function menuNovaJanela(botao: HTMLElement, tela: 'supervisao' | 'operador'): void {
  document.querySelector('.pop-janela')?.remove();
  const r = botao.getBoundingClientRect();
  const fechar = () => { pop.remove(); document.removeEventListener('mousedown', fora, true); };
  const fora = (e: MouseEvent) => { if (!pop.contains(e.target as Node) && e.target !== botao) fechar(); };
  const pop = h('div', { class: 'pop-janela', role: 'menu', style: `top:${r.bottom + 6}px;left:${Math.max(8, r.right - 290)}px` },
    h('button', { role: 'menuitem', onclick: () => { fechar(); novaJanela(tela); } },
      h('b', null, 'Mesmo usuário'), h('span', null, `Outra janela como ${estado.sessao?.nome ?? ''} (pede a senha)`)),
    h('button', { role: 'menuitem', onclick: () => { fechar(); janelaOutroUsuario(); } },
      h('b', null, 'Entrar com outro usuário'), h('span', null, 'Abre a tela de login (ex.: para entrar como operador)')));
  document.body.appendChild(pop);
  setTimeout(() => document.addEventListener('mousedown', fora, true), 0);
  (pop.querySelector('button') as HTMLButtonElement).focus();
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
}

/** Abre outra janela do sistema, opcionalmente numa opção do menu da supervisão.
 *  Sempre pede o login (já vem com o usuário desta janela preenchido) e tem sessão própria. */
export function novaJanela(tela: 'supervisao' | 'operador', item = ''): void {
  const destino = `${tela}${item ? `:${item}` : ''}`;
  const alvo = `${location.origin}/#${encodeURIComponent(`outro-usuario|${destino}|${estado.sessao?.nome ?? ''}`)}`;
  const larg = Math.min(1400, screen.availWidth - 40), alt = Math.min(900, screen.availHeight - 40);
  if (ehProgramaDesktop()) { window.open(alvo, '_blank', 'noopener'); return; }   // só a janelinha de login
  window.open(alvo, '_blank', `noopener,popup=yes,width=${larg},height=${alt},left=${Math.round(Math.random() * 120) + 20},top=${Math.round(Math.random() * 80) + 20}`);
}

/** Ctrl+clique, Shift+clique ou clique com a rodinha = abrir em outra janela. */
export function querNovaJanela(e: MouseEvent): boolean {
  return e.ctrlKey || e.shiftKey || e.metaKey || e.button === 1;
}

export async function sair(): Promise<void> {
  marcarLogin(false);
  pararInatividade();
  pararFaixaLicenca();
  await chamar('auth:sair');
  estado.sessao = null;
  void aplicarTemaDoUsuario(null);
  // esquece a tela do endereço (#operador / #supervisao): no próximo login o usuário AMBOS escolhe de novo
  try { history.replaceState(null, '', location.pathname + location.search); } catch { location.hash = ''; }
  await iniciar();
}

aoAviso((msg) => toast(msg, 'info', 8000));
// F1 abre o assistente (busca no manual) em qualquer tela depois do login
document.addEventListener('keydown', (e) => {
  if (e.key === 'F1' && estado.sessao) { e.preventDefault(); void import('./dialogs/ajuda.js').then((m) => m.abrirAjuda()); }
});
void iniciar();
