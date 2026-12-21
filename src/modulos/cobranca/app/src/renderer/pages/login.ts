// Login, primeiro acesso e primeiro supervisor.
import type { UsuarioSessao } from '../../shared/types.js';
import { LOGO_PARALLELLO } from '../logoParallello.js';
import { chamar } from '../api.js';
import { campo, comEspera, h, limpar, perguntar, toast } from '../ui.js';
import { ehJanelaLogin, entrar, estado, raiz } from '../app.js';

type RespostaLogin = { ok: true; sessao: UsuarioSessao } | { ok: false; mensagem: string; criarSenha?: boolean; bloqueado?: boolean };

const CHAVE_USUARIO = 'cobranca.ultimoUsuario';

/** Último usuário que entrou neste navegador. */
export function usuarioLembrado(): string {
  try { return localStorage.getItem(CHAVE_USUARIO) ?? ''; } catch { return ''; }
}

function lembrarUsuario(nome: string): void {
  try { localStorage.setItem(CHAVE_USUARIO, nome); } catch { /* sem armazenamento */ }
}

export function telaLogin(sugerido: string): void {
  const usuario = h('input', { class: 'campo', value: sugerido, autocomplete: 'username' });
  const senha = h('input', { class: 'campo', type: 'password', autocomplete: 'current-password' });
  const msg = h('div', { class: 'erro-texto' });
  const btn = h('button', { class: 'btn btn-verde btn-grande' }, 'Entrar');
  // mostrar/esconder a senha e aviso de Caps Lock
  const olho = h('button', { type: 'button', class: 'btn-olho', title: 'Mostrar a senha', 'aria-label': 'Mostrar a senha', 'aria-pressed': 'false' });
  olho.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  olho.addEventListener('click', () => {
    const ver = senha.type === 'password';
    senha.type = ver ? 'text' : 'password';
    olho.setAttribute('aria-pressed', String(ver));
    olho.title = ver ? 'Esconder a senha' : 'Mostrar a senha';
    olho.setAttribute('aria-label', olho.title);
    senha.focus();
  });
  const caixaSenha = h('div', { class: 'campo-senha' }, senha, olho);
  const avisoCaps = h('div', { class: 'aviso-caps', hidden: true, role: 'status' }, 'Caps Lock está ligado');
  const conferirCaps = (e: KeyboardEvent) => { if (typeof e.getModifierState === 'function') avisoCaps.hidden = !e.getModifierState('CapsLock'); };
  senha.addEventListener('keydown', conferirCaps);
  senha.addEventListener('keyup', conferirCaps);
  senha.addEventListener('blur', () => { avisoCaps.hidden = true; });

  const tentar = async () => {
    msg.textContent = '';
    const r = await comEspera(() => chamar<RespostaLogin>('auth:login', usuario.value, senha.value), 'Entrando...');
    if (!r) return;
    if (r.ok && r.sessao.senhaPadrao) {
      // SUPERVISOR com a senha padrão: troca obrigatória antes de entrar
      if (!(await trocarSenhaPadrao(senha.value))) { msg.textContent = 'Troque a senha padrão para entrar.'; void chamar('auth:sair').catch(() => undefined); senha.value = ''; return; }
      r.sessao.senhaPadrao = false;
    }
    if (r.ok) { lembrarUsuario(r.sessao.nome); return entrar(r.sessao, true); }
    if (r.criarSenha) return primeiroAcesso(usuario.value, msg);
    msg.textContent = r.mensagem;
    senha.value = '';
    senha.focus();
  };
  btn.addEventListener('click', () => void tentar());
  senha.addEventListener('keydown', (e) => { if (e.key === 'Enter') void tentar(); });
  usuario.addEventListener('keydown', (e) => { if (e.key === 'Enter') senha.focus(); });

  limpar(raiz()).appendChild(h('div', { class: 'tela-centro' },
    h('div', { class: 'painel-login' },
      // janela pequena do programa (sem a barra do Windows): botões de minimizar e fechar no quadro
      ehJanelaLogin() ? h('div', { class: 'login-janela-botoes' },
        h('button', { type: 'button', title: 'Fechar o programa', 'aria-label': 'Fechar', onclick: () => window.close() }, '✕')) : null,
      estado.empresa.logo ? h('img', { class: 'login-logo', src: estado.empresa.logo, alt: estado.empresa.nome }) : null,
      h('h1', null, estado.empresa.nome || 'Cobrança'),
      h('p', { class: 'sub' }, estado.empresa.nome ? 'Sistema de cobrança · entre com seu usuário e senha.' : 'Entre com seu usuário e senha.'),
      campo('Usuário', usuario), campo('Senha', caixaSenha), avisoCaps, msg,
      h('div', { class: 'acoes' }, btn),
      // quem desenvolve o sistema
      h('div', { class: 'login-dev' }, h('span', null, 'Desenvolvido por'),
        h('img', { src: LOGO_PARALLELLO, alt: 'Parallello Soluções', class: 'login-dev-logo' })),
      h('div', { class: 'versao' }, `versão ${estado.versao}`))));
  setTimeout(() => (sugerido ? senha : usuario).focus(), 50);
}

/** Troca obrigatória da senha padrão do SUPERVISOR no primeiro login. */
async function trocarSenhaPadrao(atual: string): Promise<boolean> {
  for (;;) {
    const nova = await perguntar('Este usuário ainda está com a senha padrão. Por segurança, crie uma senha nova (mínimo 4 caracteres) para entrar:', 'Trocar a senha padrão', '', true);
    if (nova === null) return false;
    if (nova.length < 4 || nova.toLowerCase() === 'pa') { toast('Use uma senha com 4 ou mais caracteres e diferente da padrão.', 'erro'); continue; }
    const conf = await perguntar('Digite a senha nova de novo para confirmar:', 'Trocar a senha padrão', '', true);
    if (conf === null) return false;
    if (conf !== nova) { toast('As senhas não conferem.', 'erro'); continue; }
    const ok = await comEspera(() => chamar('auth:trocarSenha', atual, nova).then(() => true));
    if (ok) { toast('Senha trocada. Guarde a senha nova em local seguro.', 'ok', 6000); return true; }
  }
}

async function primeiroAcesso(nome: string, msg: HTMLElement): Promise<void> {
  const nova = await perguntar('Primeiro acesso. Crie sua senha (mínimo 4 caracteres):', 'Criar senha', '', true);
  if (nova === null) return;
  if (nova.length < 4) { msg.textContent = 'Senha não criada (mínimo 4).'; return; }
  const conf = await perguntar('Digite a senha de novo para confirmar:', 'Criar senha', '', true);
  if (conf !== nova) { msg.textContent = 'As senhas não conferem.'; return; }
  const r = await comEspera(() => chamar<RespostaLogin>('auth:criarSenha', nome, nova));
  if (!r) return;
  if (r.ok) { toast('Senha criada.', 'ok'); lembrarUsuario(r.sessao.nome); entrar(r.sessao, true); } else msg.textContent = r.mensagem;
}

/** Banco novo, sem nenhum usuário: cria o primeiro supervisor. */
export function telaPrimeiroSupervisor(): void {
  const nome = h('input', { class: 'campo' });
  const senha = h('input', { class: 'campo', type: 'password' });
  const conf = h('input', { class: 'campo', type: 'password' });
  const msg = h('div', { class: 'erro-texto' });
  limpar(raiz()).appendChild(h('div', { class: 'tela-centro' },
    h('div', { class: 'painel-login', style: 'width:480px' },
      h('h1', null, 'Primeiro supervisor'),
      h('p', { class: 'sub' }, 'Ainda não há usuários neste banco. Crie o supervisor que vai cadastrar a equipe. Depois, em Supervisão → Importar planilha, você pode trazer os usuários e o histórico do Excel.'),
      campo('Nome (como aparece nas cobranças)', nome), campo('Senha', senha), campo('Confirmar senha', conf), msg,
      h('div', { class: 'acoes' }, h('button', { class: 'btn btn-verde btn-grande', onclick: async () => {
        msg.textContent = '';
        if (senha.value !== conf.value) { msg.textContent = 'As senhas não conferem.'; return; }
        const s = await comEspera(() => chamar<UsuarioSessao>('auth:primeiroSupervisor', nome.value, senha.value));
        if (s) { lembrarUsuario(s.nome); entrar(s, true); }
      } }, 'Criar e entrar')))));
  setTimeout(() => nome.focus(), 50);
}

export async function trocarSenha(): Promise<void> {
  const atual = await perguntar('Senha atual:', 'Trocar senha', '', true);
  if (atual === null) return;
  const nova = await perguntar('Nova senha (mínimo 4 caracteres):', 'Trocar senha', '', true);
  if (nova === null) return;
  const conf = await perguntar('Confirme a nova senha:', 'Trocar senha', '', true);
  if (conf !== nova) { toast('As senhas não conferem.', 'erro'); return; }
  const ok = await comEspera(() => chamar('auth:trocarSenha', atual, nova).then(() => true));
  if (ok) { toast('Senha alterada.', 'ok'); if (estado.sessao) estado.sessao.senhaPadrao = nova.toLowerCase() === 'pa'; }
}
