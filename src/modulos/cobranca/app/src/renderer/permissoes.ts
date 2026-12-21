// Autorização do supervisor nas funções da tela da supervisão.
// Usuários com perfil de supervisor (menos o SUPERVISOR fixo) precisam da senha do SUPERVISOR para abrir
// cada função, card ou atalho, a não ser que ela já esteja liberada para eles em "Liberar acesso".
import { estado } from './app.js';
import { chamar } from './api.js';
import { comEspera, h, limpar, modal, toast } from './ui.js';

export const CARDS = 'Cards e atalhos da Visão do dia';

/** Pede a senha do SUPERVISOR quando a função não está liberada. true = pode abrir. */
export async function liberado(funcao: string): Promise<boolean> {
  const r = await chamar<{ liberado: boolean }>('perm:verificar', funcao).catch(() => null);
  if (r?.liberado) return true;
  return pedirSenha(funcao);
}

/** Embrulha uma ação: só roda depois da autorização. */
export function protegido(funcao: string, fn: () => unknown): () => void {
  return () => { void liberado(funcao).then((ok) => { if (ok) fn(); }); };
}

function pedirSenha(funcao: string): Promise<boolean> {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal('Autorização do supervisor', { largura: '440px', ajuda: false });
    // 'new-password': o navegador não preenche com a senha salva de quem está logado nem joga o nome dele em outro campo
    const senha = h('input', { type: 'password', class: 'campo', style: 'width:100%', placeholder: 'senha do SUPERVISOR', autocomplete: 'new-password', name: 'senha-autorizacao', 'data-lpignore': 'true' }) as HTMLInputElement;
    // se mesmo assim o navegador preencher a busca do menu, desfaz (senão o menu some)
    const busca = document.querySelector<HTMLInputElement>('.menu-busca');
    const buscaAntes = busca?.value ?? '';
    const desfazBusca = () => { if (busca && busca.value !== buscaAntes) { busca.value = buscaAntes; busca.dispatchEvent(new Event('input')); } };
    setTimeout(() => { desfazBusca(); senha.value = ''; }, 250);
    const sempre = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const erro = h('div', { class: 'pior', style: 'min-height:18px;margin-top:6px' });
    const liberar = async () => {
      if (!senha.value) { senha.focus(); return; }
      try {
        await chamar<string>('perm:autorizar', funcao, senha.value, sempre.checked);
        ok = true; m.fechar();
        if (sempre.checked) toast(`${funcao}: liberado de vez para ${estado.sessao?.nome ?? ''}.`, 'ok');
      } catch (e) {
        limpar(erro).append((e as Error).message || 'Senha incorreta.'); senha.select();
      }
    };
    senha.addEventListener('keydown', (e) => { if (e.key === 'Enter') void liberar(); });
    m.corpo.append(
      h('div', { class: 'perm-cab' }, h('span', { class: 'perm-cadeado', 'aria-hidden': 'true' }, '🔒'),
        h('div', null, h('div', { class: 'cinza' }, `${estado.sessao?.nome ?? 'Este usuário'} quer abrir:`), h('strong', null, funcao))),
      h('label', { class: 'rotulo', style: 'display:block;margin:12px 0 4px' }, 'Senha do SUPERVISOR para liberar'), senha, erro,
      h('label', { class: 'auto-liga', style: 'margin-top:4px' }, sempre, h('span', null, `Liberar sempre esta função para ${estado.sessao?.nome ?? 'este usuário'}`)));
    m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), h('button', { class: 'btn btn-primario', onclick: () => void liberar() }, 'Liberar'));
    m.aoFechar(() => { desfazBusca(); resolve(ok); });
    setTimeout(() => senha.focus(), 60);
  });
}

interface AcessoUsuario { nome: string; perfil: string; funcoes: string[] }

/** Tela "Liberar acesso": o que cada supervisor pode abrir sem pedir a senha. */
export async function telaLiberarAcesso(grupos: [string, string[]][]): Promise<void> {
  const dados = await comEspera(() => chamar<{ exigir: boolean; usuarios: AcessoUsuario[] }>('perm:listar'));
  if (!dados) return;
  const todosGrupos: [string, string[]][] = [...grupos, ['Visão do dia', [CARDS]]];
  const m = modal('Liberar acesso às funções da supervisão', { largura: 'min(980px, 96vw)' });
  const souPadrao = (estado.sessao?.nome ?? '').trim().toUpperCase() === 'SUPERVISOR';
  const exigir = h('input', { type: 'checkbox' }) as HTMLInputElement; exigir.checked = dados.exigir;
  const semUsuario = !dados.usuarios.length;
  const sel = h('select', { class: 'campo', disabled: semUsuario }, ...(semUsuario ? [h('option', { value: '' }, 'nenhum supervisor cadastrado')]
    : dados.usuarios.map((u) => h('option', { value: u.nome }, `${u.nome} (${u.perfil === 'AMBOS' ? 'supervisor e operador' : 'supervisor'})`)))) as HTMLSelectElement;
  const marcados = new Map(dados.usuarios.map((u) => [u.nome, new Set(u.funcoes)]));
  const area = h('div', { class: 'perm-grade' });
  const resumo = h('span', { class: 'cinza' });
  const desenhar = () => {
    // sem usuário cadastrado a grade aparece igual, só que travada
    const set = marcados.get(sel.value) ?? new Set<string>();
    const trava = semUsuario;
    const tudo = set.has('*');
    const chkTudo = h('input', { type: 'checkbox', disabled: trava }) as HTMLInputElement; chkTudo.checked = tudo;
    chkTudo.addEventListener('change', () => { set.clear(); if (chkTudo.checked) set.add('*'); desenhar(); });
    limpar(area).append(
      h('label', { class: 'auto-liga perm-tudo' }, chkTudo, h('span', null, h('strong', null, 'Acesso total'), ' · abre tudo sem pedir senha')),
      ...todosGrupos.map(([g, itens]) => {
        const chkG = h('input', { type: 'checkbox', disabled: tudo || trava }) as HTMLInputElement;
        chkG.checked = tudo || itens.every((i) => set.has(i));
        chkG.indeterminate = !chkG.checked && itens.some((i) => set.has(i));
        chkG.addEventListener('change', () => { itens.forEach((i) => (chkG.checked ? set.add(i) : set.delete(i))); desenhar(); });
        return h('div', { class: 'perm-grupo' }, h('label', { class: 'perm-grupo-tit' }, chkG, h('span', null, g)),
          ...itens.map((i) => {
            const c = h('input', { type: 'checkbox', disabled: tudo || trava }) as HTMLInputElement;
            c.checked = tudo || set.has(i);
            c.addEventListener('change', () => { c.checked ? set.add(i) : set.delete(i); desenhar(); });
            return h('label', { class: 'perm-item' }, c, h('span', null, i));
          }));
      }));
    limpar(resumo).append(trava ? 'Cadastre um usuário com perfil de supervisor em Cadastros → Usuários para liberar as funções.'
      : `${sel.value}: ${tudo ? 'todas' : String(set.size)} função(ões) liberada(s)`);
  };
  sel.addEventListener('change', desenhar);
  const senha = h('input', { type: 'password', class: 'campo', placeholder: 'senha do SUPERVISOR', style: 'width:180px', autocomplete: 'new-password', name: 'senha-liberar', 'data-lpignore': 'true' }) as HTMLInputElement;
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Marque o que cada usuário pode abrir sem pedir a senha do SUPERVISOR. O que não estiver marcado abre a janela de autorização na hora. O SUPERVISOR sempre tem acesso a tudo. Tudo fica na Auditoria.'),
    h('div', { style: 'display:flex;gap:16px;align-items:end;flex-wrap:wrap;margin-bottom:10px' },
      h('label', null, h('div', { class: 'rotulo' }, 'Usuário'), sel), resumo),
    area,
    h('label', { class: 'auto-liga', style: 'margin-top:12px' }, exigir, h('span', null, 'Exigir a senha do SUPERVISOR para os outros supervisores (desmarque para liberar tudo para todos)')));
  m.rodape.append(
    souPadrao ? '' : senha,
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      if (!souPadrao && !senha.value) { toast('Digite a senha do SUPERVISOR para salvar.', 'erro'); senha.focus(); return; }
      const lista = [...marcados.entries()].map(([nome, set]) => ({ nome, perfil: '', funcoes: [...set] }));
      const r = await comEspera(() => chamar<string>('perm:salvar', lista, exigir.checked, senha.value), 'Salvando...');
      if (r) { toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
  desenhar();
}
