// Classificação das tarefas pelos dias de atraso (ex.: 1 a 30 = PRIORIDADE, 31 a 60 = URGENTE).
import type { ClasseAtraso, CorClasse, NivelCobrador } from '../../shared/types.js';
import { chamar } from '../api.js';
import { comEspera, h, limpar, modal, selecao, toast } from '../ui.js';

export const CORES: Record<CorClasse, string> = {
  VERDE: 'Verde', AZUL: 'Azul', AMARELO: 'Amarelo', LARANJA: 'Laranja', VERMELHO: 'Vermelho', ROXO: 'Roxo', CINZA: 'Cinza',
};

export async function carregarClasses(): Promise<ClasseAtraso[]> {
  return (await chamar<ClasseAtraso[]>('cad:classesAtraso').catch(() => null)) ?? [];
}

/** Classificação de um atraso em dias (null quando nenhuma faixa cobre). */
export function classeDe(dias: number, lista: ClasseAtraso[]): ClasseAtraso | null {
  return lista.find((c) => dias >= c.diasDe && (c.diasAte === null || dias <= c.diasAte)) ?? null;
}

export function faixaTexto(c: ClasseAtraso): string {
  return c.diasAte === null ? `${c.diasDe} dias ou mais` : `${c.diasDe} a ${c.diasAte} dias`;
}

export function tagClasse(c: ClasseAtraso | null): HTMLElement {
  return c ? h('span', { class: `tag-classe cor-${c.cor.toLowerCase()}`, title: faixaTexto(c) }, c.nome) : h('span', { class: 'cinza' }, '-');
}

export async function cadastroClassesAtraso(): Promise<void> {
  const lista = await comEspera(() => carregarClasses());
  if (!lista) return;
  const linhas: ClasseAtraso[] = lista.map((c) => ({ ...c }));
  const m = modal('Classificação das tarefas por atraso', { largura: '760px' });
  const area = h('div');
  const desenhar = () => {
    const tb = h('tbody');
    linhas.forEach((c, i) => {
      const nome = h('input', { class: 'campo', value: c.nome, maxlength: 40, style: 'text-transform:uppercase' }) as HTMLInputElement;
      const de = h('input', { class: 'campo', type: 'number', min: '0', value: String(c.diasDe), style: 'width:90px' }) as HTMLInputElement;
      const ate = h('input', { class: 'campo', type: 'number', min: '0', value: c.diasAte === null ? '' : String(c.diasAte), placeholder: 'sem limite', style: 'width:110px' }) as HTMLInputElement;
      const cor = selecao(Object.values(CORES), CORES[c.cor]);
      const previa = h('span');
      const atualizar = () => {
        c.nome = nome.value.trim().toUpperCase();
        c.diasDe = Number(de.value || 0);
        c.diasAte = ate.value.trim() === '' ? null : Number(ate.value);
        c.cor = (Object.entries(CORES).find(([, v]) => v === cor.value)?.[0] ?? 'CINZA') as CorClasse;
        limpar(previa).appendChild(tagClasse(c.nome ? c : null));
      };
      [nome, de, ate].forEach((x) => x.addEventListener('input', atualizar));
      cor.addEventListener('change', atualizar);
      atualizar();
      tb.appendChild(h('tr', null,
        h('td', null, nome), h('td', { class: 'c' }, de), h('td', { class: 'c' }, ate), h('td', null, cor), h('td', { class: 'c' }, previa),
        h('td', { class: 'c' }, h('button', { class: 'btn btn-mini', title: 'Remover esta faixa', onclick: () => { linhas.splice(i, 1); desenhar(); } }, 'Remover'))));
    });
    limpar(area).append(
      h('table', { class: 'tabela' },
        h('thead', null, h('tr', null, h('th', null, 'Classificação'), h('th', { class: 'c' }, 'De (dias)'), h('th', { class: 'c' }, 'Até (dias)'), h('th', null, 'Cor'), h('th', { class: 'c' }, 'Como aparece'), h('th', null, ''))),
        tb),
      h('div', { class: 'barra-acoes', style: 'margin-top:8px' },
        h('button', { class: 'btn', onclick: () => {
          const ult = linhas[linhas.length - 1];
          const de = ult ? (ult.diasAte ?? ult.diasDe) + 1 : 1;
          if (ult && ult.diasAte === null) ult.diasAte = de - 1;
          linhas.push({ nome: '', diasDe: de, diasAte: null, cor: 'CINZA' });
          desenhar();
        } }, '+ Nova faixa')),
      h('p', { class: 'ajuda' }, 'Os dias são do título mais atrasado do cliente. Deixe "Até" vazio na última faixa para valer daí em diante. A classificação aparece na Nova tarefa manual e na lista de tarefas.'));
  };
  desenhar();
  m.corpo.append(area);
  const salvar = h('button', { class: 'btn btn-verde', onclick: async () => {
    const r = await comEspera(() => chamar<string>('cad:salvarClassesAtraso', linhas), 'Salvando...');
    if (r) { toast(r, 'ok'); m.fechar(); }
  } }, 'Salvar');
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), salvar);
}

// ---------------------------------------------------------------- perfis de cobrador
export async function carregarNiveis(): Promise<NivelCobrador[]> {
  return (await chamar<NivelCobrador[]>('cad:niveis').catch(() => null)) ?? [];
}

export async function cadastroNiveis(): Promise<void> {
  const dados = await comEspera(() => Promise.all([carregarNiveis(), carregarClasses()]));
  if (!dados) return;
  const [lista, classes] = dados;
  const linhas: NivelCobrador[] = lista.map((n) => ({ ...n, classes: [...n.classes] }));
  const m = modal('Perfis de cobrador', { largura: '900px' });
  const area = h('div');
  const desenhar = () => {
    limpar(area);
    linhas.forEach((n, i) => {
      const nome = h('input', { class: 'campo', value: n.nome, maxlength: 40, style: 'text-transform:uppercase;max-width:200px' }) as HTMLInputElement;
      nome.addEventListener('input', () => { n.nome = nome.value.trim().toUpperCase(); });
      const desc = h('input', { class: 'campo', value: n.descricao, maxlength: 200, placeholder: 'Para que tipo de cliente (opcional)' }) as HTMLInputElement;
      desc.addEventListener('input', () => { n.descricao = desc.value; });
      const chips = h('div', { class: 'emp-chips' });
      const desenharChips = () => {
        const todas = n.classes.length === 0;
        limpar(chips).append(
          h('button', { type: 'button', class: `chip${todas ? ' ativo' : ''}`, onclick: () => { n.classes = []; desenharChips(); } }, 'Todas as faixas'),
          ...classes.map((c) => h('button', {
            type: 'button', class: `chip${n.classes.includes(c.nome) ? ' ativo' : ''}`, title: faixaTexto(c),
            onclick: () => { n.classes = n.classes.includes(c.nome) ? n.classes.filter((x) => x !== c.nome) : [...n.classes, c.nome]; desenharChips(); },
          }, tagClasse(c), ` ${faixaTexto(c)}`)),
          ...n.classes.filter((x) => !classes.some((c) => c.nome === x)).map((x) => h('span', { class: 'status st-erro', title: 'Esta classificação não existe mais no cadastro' }, `${x} (não existe)`)));
      };
      desenharChips();
      area.appendChild(h('div', { class: 'nivel-bloco' },
        h('div', { class: 'barra-acoes', style: 'align-items:center;gap:8px' }, nome, desc,
          h('button', { class: 'btn btn-mini', onclick: () => { linhas.splice(i, 1); desenhar(); } }, 'Remover')),
        h('div', { class: 'ajuda', style: 'margin:4px 0 2px' }, 'Recebe na distribuição automática os clientes com atraso em:'), chips));
    });
    area.append(
      h('div', { class: 'barra-acoes', style: 'margin-top:8px' }, h('button', { class: 'btn', onclick: () => { linhas.push({ nome: '', classes: [], descricao: '' }); desenhar(); } }, '+ Novo perfil')),
      h('p', { class: 'ajuda' }, 'Depois, em Supervisão → Usuários, escolha o perfil de cada operador. O operador com perfil recebe só os clientes dessas faixas; sem perfil, vale o campo "Faixas que atende" do usuário. As faixas vêm da Classificação por atraso.'));
  };
  desenhar();
  m.corpo.append(area);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const r = await comEspera(() => chamar<string>('cad:salvarNiveis', linhas), 'Salvando...');
      if (r) { toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
}
