// ============================================================
// COMO ABORDAR: roteiro da ligação conforme a faixa de atraso do cliente.
// Abre como janela flutuante (não trava a tela): o operador lê enquanto liga e registra.
// O supervisor edita os textos em Supervisão → Cadastros → Roteiros de abordagem.
// ============================================================
import { chamar } from '../api.js';
import { estado } from '../app.js';
import { comEspera, confirmar, h, limpar, modal, moeda, toast } from '../ui.js';
import type { ClientePainel, Titulo } from '../../shared/types.js';

type FaixaRoteiro = 'A_VENCER' | 'VENCE_HOJE' | 'F1_30' | 'F31_60' | 'F61_90' | 'F90';
interface Roteiro { faixa: FaixaRoteiro; nome: string; objetivo: string; tom: string; falas: string; oferecer: string; evitar: string }
interface Objecao { pergunta: string; resposta: string }
interface Roteiros { roteiros: Roteiro[]; objecoes: Objecao[] }

let cache: { em: number; d: Roteiros } | null = null;
async function roteiros(): Promise<Roteiros | null> {
  if (cache && Date.now() - cache.em < 5 * 60_000) return cache.d;
  const d = await comEspera(() => chamar<Roteiros>('roteiros:ler'));
  if (d) cache = { em: Date.now(), d };
  return d ?? null;
}

const dataBR = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');

/** Faixa do cliente: pelo título mais atrasado. */
export function faixaDoCliente(c: ClientePainel): FaixaRoteiro {
  const d = Math.max(...c.titulos.map((t) => t.dias));
  if (d > 90) return 'F90';
  if (d > 60) return 'F61_90';
  if (d > 30) return 'F31_60';
  if (d > 0) return 'F1_30';
  if (d === 0) return 'VENCE_HOJE';
  return 'A_VENCER';
}

/** Troca as marcas {cliente}, {valor}... pelos dados do cliente. */
function preencher(texto: string, c: ClientePainel, faixa: FaixaRoteiro): string {
  const vencidos = c.titulos.filter((t) => t.dias > 0);
  const hoje = c.titulos.filter((t) => t.dias === 0);
  const alvo: Titulo[] = faixa === 'A_VENCER'
    ? [...c.titulos].sort((a, b) => b.dias - a.dias).slice(0, 1)
    : faixa === 'VENCE_HOJE' ? hoje : vencidos.length ? vencidos : c.titulos;
  const ref = [...alvo].sort((a, b) => b.dias - a.dias)[0] ?? c.titulos[0];
  const prazo = new Date(); prazo.setDate(prazo.getDate() + 3);
  const primeiroNome = (estado.sessao?.nome ?? '').split(' ')[0];
  const operador = primeiroNome ? primeiroNome[0] + primeiroNome.slice(1).toLowerCase() : 'o(a) cobrador(a)';
  const valores: Record<string, string> = {
    cliente: c.nome,
    operador,
    empresa: estado.empresa?.nome || 'nossa empresa',
    valor: moeda(alvo.reduce((a, t) => a + t.valorAtual, 0)),
    valorOriginal: moeda(alvo.reduce((a, t) => a + t.valor, 0)),
    qtd: String(alvo.length),
    documento: ref ? ref.documento : '',
    vencimento: ref ? dataBR(ref.vencimento) : '',
    dias: ref ? String(Math.max(0, ref.dias)) : '0',
    prazo: prazo.toLocaleDateString('pt-BR'),
  };
  return texto.replace(/\{(\w+)\}/g, (m, k: string) => valores[k] ?? m);
}

const NOME_FAIXA: Record<FaixaRoteiro, string> = { A_VENCER: 'A vencer', VENCE_HOJE: 'Vence hoje', F1_30: '1 a 30 dias de atraso', F31_60: '31 a 60 dias de atraso', F61_90: '61 a 90 dias de atraso', F90: 'Mais de 90 dias de atraso' };
// chave nova: a preferência antiga (que vinha ligada) não vale mais
const PREF_SOZINHO = 'cobranca.roteiroAbrirSozinho';
/** Abrir o roteiro sozinho ao clicar no cliente (padrão: não; abre pelo botão 📋 Como abordar). */
export function roteiroSozinho(): boolean { try { return localStorage.getItem(PREF_SOZINHO) === 'sim'; } catch { return false; } }

let aberto: { mostrar: (c: ClientePainel) => void; fechar: () => void; centralizar: () => void } | null = null;
let ultimoAuto = '';

/** Põe a janela do roteiro no centro da janela "Registrar cobrança" (se estiver aberta) ou no centro da tela. */
function centralizarRoteiro(caixa: HTMLElement): void {
  if (caixa.classList.contains('maximizada')) return;
  const registro = [...document.querySelectorAll<HTMLElement>('.modal-fundo:not(.minimizada) > .modal')]
    .find((el) => el !== caixa && (el.querySelector('.modal-titulo > span')?.textContent ?? '').trim().startsWith('Registrar'));
  const ref = registro?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  caixa.classList.add('solta');           // posição fixa, igual a quando a janela é arrastada
  caixa.style.transform = '';             // sem o deslocamento "em cascata"
  const r = caixa.getBoundingClientRect();
  const x = Math.min(Math.max(ref.left + (ref.width - r.width) / 2, 8), window.innerWidth - r.width - 8);
  const y = Math.min(Math.max(ref.top + (ref.height - r.height) / 2, 8), window.innerHeight - r.height - 8);
  caixa.style.left = `${Math.max(8, x)}px`;
  caixa.style.top = `${Math.max(8, y)}px`;
}

/** Chamado toda vez que o operador entra num cliente: a janela (se aberta) passa para ele,
 *  e se a opção "abrir sozinho" estiver ligada (padrão: desligada) ela abre já na faixa desse cliente. */
export function roteiroSegueCliente(c: ClientePainel, manual = true): void {
  if (aberto) { aberto.mostrar(c); return; }
  if (!manual) return;                            // cliente escolhido pelo sistema (ao entrar, ao atualizar): não abre
  if (c.codigo === ultimoAuto) return;            // fechou neste cliente: não reabre a cada atualização da tela
  ultimoAuto = c.codigo;
  if (roteiroSozinho()) void abrirRoteiro(c);
}

/** Roteiro da ligação: sempre na faixa de atraso do cliente (o operador não troca de faixa). */
export async function abrirRoteiro(c: ClientePainel): Promise<void> {
  if (aberto) { aberto.mostrar(c); aberto.centralizar(); return; }
  const d = await roteiros();
  if (!d) return;
  if (aberto) { const a = aberto as { mostrar: (c: ClientePainel) => void; centralizar: () => void }; a.mostrar(c); a.centralizar(); return; }
  const m = modal('Como abordar', { largura: '460px', classe: 'roteiro-flutuante', semFoco: true });
  const conteudo = h('div', { class: 'rot-conteudo' });
  let falasAtuais = '';

  const mostrar = (cli: ClientePainel) => {
    ultimoAuto = cli.codigo;
    const faixa = faixaDoCliente(cli);
    const r = d.roteiros.find((x) => x.faixa === faixa)!;
    const maior = Math.max(...cli.titulos.map((t) => t.dias));
    const falas = r.falas.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => preencher(l, cli, faixa));
    falasAtuais = falas.join('\n');
    limpar(conteudo).append(
      h('div', { class: `rot-cab rot-${faixa}` },
        h('strong', null, cli.nome),
        h('span', null, NOME_FAIXA[faixa], maior > 0 ? ` · o título mais antigo está com ${maior} dia(s) de atraso` : '')),
      h('div', { class: 'rot-bloco rot-objetivo' }, h('span', { class: 'rot-rot' }, 'Objetivo'), h('p', null, r.objetivo)),
      h('div', { class: 'rot-bloco' }, h('span', { class: 'rot-rot' }, 'Tom'), h('p', null, r.tom)),
      h('div', { class: 'rot-bloco' }, h('span', { class: 'rot-rot' }, 'Passo a passo da ligação'),
        h('ol', { class: 'rot-falas' }, ...falas.map((f) => h('li', null, f)))),
      ...(r.oferecer ? [h('div', { class: 'rot-bloco rot-ofereca' }, h('span', { class: 'rot-rot' }, 'Ofereça'), h('p', null, r.oferecer))] : []),
      ...(r.evitar ? [h('div', { class: 'rot-bloco rot-evite' }, h('span', { class: 'rot-rot' }, 'Evite'), h('p', null, r.evitar))] : []),
      ...(d.objecoes.length ? [h('div', { class: 'rot-bloco' }, h('span', { class: 'rot-rot' }, 'Se o cliente disser...'),
        ...d.objecoes.map((o) => h('details', { class: 'rot-objecao' }, h('summary', null, o.pergunta), h('p', null, preencher(o.resposta, cli, faixa)))))] : []),
      h('p', { class: 'rot-lembrete' }, 'Sempre registre o resultado e o próximo passo com data. Nunca constranja o cliente nem fale da dívida com terceiros.'));
    (conteudo.closest('.modal-corpo') as HTMLElement | null)?.scrollTo({ top: 0 });
  };
  mostrar(c);
  m.corpo.append(conteudo);
  const sozinho = h('input', { type: 'checkbox', checked: roteiroSozinho() }) as HTMLInputElement;
  sozinho.addEventListener('change', () => { try { localStorage.setItem(PREF_SOZINHO, sozinho.checked ? 'sim' : 'nao'); } catch { /* sem armazenamento */ } });
  m.rodape.append(
    h('label', { class: 'rot-sozinho', title: 'Ligado: ao clicar num cliente, o roteiro abre sozinho na faixa dele' }, sozinho, ' Abrir sozinho'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn', title: 'Copia o passo a passo já com os dados do cliente', onclick: async () => {
      try { await navigator.clipboard.writeText(falasAtuais); toast('Falas copiadas.', 'ok'); } catch { toast('Não foi possível copiar.', 'erro'); }
    } }, 'Copiar falas'),
    h('button', { class: 'btn', onclick: m.fechar }, 'Fechar'));
  const caixa = m.fundo.querySelector<HTMLElement>('.modal')!;
  const centralizar = () => {
    caixa.dispatchEvent(new Event('focusin'));   // traz para a frente (a janela já estava aberta)
    centralizarRoteiro(caixa);
  };
  centralizarRoteiro(caixa);
  aberto = { mostrar, fechar: m.fechar, centralizar };
  m.aoFechar(() => { aberto = null; });
}

// ---------- cadastro (supervisor) ----------
export async function cadastroRoteiros(): Promise<void> {
  const d = await comEspera(() => chamar<Roteiros>('roteiros:ler'));
  if (!d) return;
  const m = modal('Roteiros de abordagem', { largura: '880px' });
  const dados: Roteiros = JSON.parse(JSON.stringify(d));
  let aba: FaixaRoteiro | 'OBJ' = 'F1_30';
  const abas = h('div', { class: 'rot-abas' });
  const area = h('div', { class: 'rot-edicao' });
  const campo = (rot: string, ajuda: string, valor: string, linhas: number, aoMudar: (v: string) => void) => {
    const t = h('textarea', { class: 'campo', rows: String(linhas) }, valor) as HTMLTextAreaElement;
    t.value = valor;
    t.addEventListener('input', () => aoMudar(t.value));
    return h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, rot), ajuda ? h('small', null, ajuda) : null, t);
  };
  const desenhar = () => {
    limpar(abas);
    for (const r of dados.roteiros) abas.appendChild(h('button', { class: `rot-aba rot-${r.faixa}${aba === r.faixa ? ' ativa' : ''}`, onclick: () => { aba = r.faixa; desenhar(); } }, r.nome));
    abas.appendChild(h('button', { class: `rot-aba${aba === 'OBJ' ? ' ativa' : ''}`, onclick: () => { aba = 'OBJ'; desenhar(); } }, 'Objeções'));
    limpar(area);
    if (aba === 'OBJ') {
      const lista = h('div', { class: 'rot-obj-lista' });
      const montar = () => {
        limpar(lista);
        dados.objecoes.forEach((o, i) => {
          const p = h('input', { class: 'campo', value: o.pergunta, placeholder: 'O que o cliente diz' }) as HTMLInputElement;
          const r = h('textarea', { class: 'campo', rows: '2', placeholder: 'Como responder' }) as HTMLTextAreaElement;
          r.value = o.resposta;
          p.addEventListener('input', () => { o.pergunta = p.value; });
          r.addEventListener('input', () => { o.resposta = r.value; });
          lista.appendChild(h('div', { class: 'rot-obj' }, p, r, h('button', { class: 'btn btn-mini', title: 'Remover', onclick: () => { dados.objecoes.splice(i, 1); montar(); } }, 'Remover')));
        });
      };
      montar();
      area.append(lista, h('button', { class: 'btn', onclick: () => { dados.objecoes.push({ pergunta: '', resposta: '' }); montar(); } }, '+ Nova objeção'));
      return;
    }
    const r = dados.roteiros.find((x) => x.faixa === aba)!;
    area.append(
      h('p', { class: 'rot-ajuda' }, 'Marcas que viram dados do cliente: {cliente} {operador} {empresa} {valor} {valorOriginal} {qtd} {documento} {vencimento} {dias} {prazo} (hoje + 3 dias).'),
      campo('Objetivo', '', r.objetivo, 2, (v) => { r.objetivo = v; }),
      campo('Tom', '', r.tom, 2, (v) => { r.tom = v; }),
      campo('Passo a passo da ligação', 'Uma fala por linha', r.falas, 7, (v) => { r.falas = v; }),
      campo('Ofereça', '', r.oferecer, 2, (v) => { r.oferecer = v; }),
      campo('Evite', '', r.evitar, 2, (v) => { r.evitar = v; }));
  };
  desenhar();
  m.corpo.append(abas, area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: async () => {
      if (!(await confirmar('Voltar todos os roteiros e objeções para o texto padrão do sistema?', 'Restaurar padrão'))) return;
      const r = await comEspera(() => chamar<string>('roteiros:restaurar'));
      if (r) { cache = null; toast(r, 'ok'); m.fechar(); void cadastroRoteiros(); }
    } }, 'Restaurar padrão'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: m.fechar }, 'Cancelar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const r = await comEspera(() => chamar<string>('roteiros:salvar', dados));
      if (r) { cache = null; toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
}
