// ============================================================
// ASSISTENTE DO SISTEMA: busca inteligente no manual, sem internet.
// Entende palavras parecidas (pagar/pagou/pagamento), sinônimos
// (zap = WhatsApp, baixa = pagamento) e erros de digitação.
// O índice (manual-indice.json) é gerado por scripts/manual/gerar.py.
// ============================================================
import { h, modal } from '../ui.js';

interface Trecho {
  id: number; tipo: 'titulo' | 'topico' | 'campo' | 'linha' | 'texto'; texto: string; campo?: string; num?: number; img?: string;
  secao: string; sub: string; topico: string; ancora: string;
}
interface Doc { t: Trecho; raizes: string[]; peso: Map<string, number>; tam: number }

const VAZIAS = new Set(('a o e é de da do das dos em no na nos nas um uma uns umas para pra por pelo pela com sem que se ao aos à às como faço faco fazer onde qual quais quando ' +
  'eu meu minha meus minhas o os as esse essa este esta isso isto tem ter ser está esta estão sao são mais muito pode posso consigo devo deve preciso ' +
  'quero vou vai já ja não nao sim ou mas tambem também lá la aqui sistema tela dele dela ele ela eles elas seu sua seus suas cada outro outra'
).split(' ').map(norm));

// grupos de palavras que significam a mesma coisa para quem pergunta
const SINONIMOS: string[][] = [
  ['escritorio', 'assessoria', 'juridico', 'advogado', 'terceirizada', 'terceirizacao', 'processo', 'ajuizar', 'judicial'],
  ['honorarios', 'repasse', 'repassado', 'prestacao de contas', 'contrato', 'remuneracao'],
  ['anuencia', 'carta', 'cancelar protesto', 'cancelamento', 'cartorio', 'quitacao', 'declaracao'],
  ['bordero', 'relacao de titulos', 'remessa'],
  ['cores', 'cor', 'tema', 'paleta', 'aparencia', 'personalizar'],
  ['permissao', 'liberar', 'acesso', 'autorizacao', 'autorizar', 'bloqueado', 'senha do supervisor'],
  ['pagar', 'pago', 'pagou', 'pagamento', 'baixa', 'baixar', 'quitar', 'quitado', 'recebido', 'recebimento', 'pagou'],
  ['acordo', 'parcelamento', 'parcelar', 'renegociar', 'renegociacao', 'negociar', 'simular'],
  ['parcela', 'parcelas', 'prestacao', 'entrada'],
  ['ligacao', 'ligar', 'ligacoes', 'telefone', 'chamada', 'atendeu', 'atendido', 'atendimento'],
  ['whatsapp', 'whats', 'zap', 'wpp', 'zapzap', 'mensagem'],
  ['email', 'mail', 'correio'],
  ['senha', 'login', 'entrar', 'acesso', 'acessar', 'logar'],
  ['agendar', 'agendamento', 'agendado', 'retorno', 'retornar', 'lembrete', 'lembrar', 'aviso', 'marcar', 'horario'],
  ['tarefa', 'tarefas', 'distribuir', 'distribuicao', 'fila'],
  ['promessa', 'prometeu', 'prometer', 'prometido', 'promessas'],
  ['negativar', 'negativacao', 'serasa', 'spc', 'protesto', 'protestar', 'cartorio', 'boavista'],
  ['cliente', 'devedor', 'clientes'],
  ['titulo', 'documento', 'boleto', 'duplicata', 'nota'],
  ['tipo', 'sigla', 'especie', 'abrev'],
  ['integracao', 'carga', 'oracle', 'postgres', 'mysql', 'firebird', 'depara', 'importacao'],
  ['registrar', 'registro', 'anotar', 'lancar', 'cobranca'],
  ['usuario', 'operador', 'cobrador', 'funcionario'],
  ['excluir', 'apagar', 'remover', 'deletar', 'limpar'],
  ['imprimir', 'impressao', 'pdf'],
  ['desconto', 'abatimento'],
  ['atraso', 'atrasado', 'vencido', 'vencimento', 'faixa'],
  ['meta', 'objetivo'],
  ['vendedor', 'representante'],
  ['relatorio', 'relatorios', 'resumo'],
  ['aprovar', 'aprovacao', 'autorizar', 'liberar'],
  ['cancelar', 'cancelamento', 'desfazer'],
  ['empresa', 'logo', 'logotipo'],
  ['pronto', 'prontos', 'padrao', 'frase', 'frases', 'digitar', 'observacao', 'descricao', 'ocorrencia'],
  ['ordem', 'prioridade', 'primeiro', 'roteiro', 'roteirizacao', 'sequencia', 'priorizar'],
  ['bi', 'grafico', 'graficos', 'dashboard', 'inadimplencia', 'previsao'],
  ['chance', 'porcentagem', 'percentual', 'percentagem', 'porcento', 'score', 'pontuacao', 'pagador', 'probabilidade', 'selo'],
];

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ');
}
/** Raiz simples do português: tira plural e terminações comuns (pagamento, pagar, pagou → pag). */
function raiz(p: string): string {
  if (p.length <= 3 || /^\d+$/.test(p)) return p;
  for (const suf of ['amentos', 'amento', 'imentos', 'imento', 'acoes', 'icoes', 'acao', 'icao', 'mente', 'idades', 'idade', 'adores', 'ador', 'aram', 'eram', 'iram',
    'ados', 'adas', 'idos', 'idas', 'ando', 'endo', 'indo', 'ado', 'ada', 'ido', 'ida', 'ou', 'ar', 'er', 'ir', 'oes', 'aes', 'es', 'os', 'as', 's', 'o', 'a', 'e']) {
    if (p.endsWith(suf) && p.length - suf.length >= 3) return p.slice(0, -suf.length);
  }
  return p;
}
function palavras(s: string): string[] {
  return norm(s).split(/\s+/).filter((w) => w && !VAZIAS.has(w));
}
const GRUPO = new Map<string, number>();
SINONIMOS.forEach((g, i) => g.forEach((w) => GRUPO.set(raiz(norm(w).trim()), i)));

/** Distância de edição com troca de letras vizinhas (acrodo → acordo conta 1). */
function distancia(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let menor = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      menor = Math.min(menor, d[i][j]);
    }
    if (menor > max) return max + 1;
  }
  return d[a.length][b.length];
}

let indice: { docs: Doc[]; df: Map<string, number>; media: number; vocab: string[] } | null = null;

async function carregar(): Promise<NonNullable<typeof indice>> {
  if (indice) return indice;
  const lista = await fetch('manual-indice.json', { cache: 'no-cache' }).then((r) => r.json()) as Trecho[];
  const docs: Doc[] = lista.map((t) => {
    const peso = new Map<string, number>();
    const somar = (txt: string, p: number) => { for (const w of palavras(txt)) { const r = raiz(w); peso.set(r, (peso.get(r) ?? 0) + p); } };
    somar(t.texto, t.tipo === 'titulo' ? 3 : t.tipo === 'topico' ? 2.5 : 1);
    if (t.campo) somar(t.campo, 2.5);
    somar(`${t.sub} ${t.topico}`, 0.6);   // contexto: o título da seção ajuda a achar
    somar(t.secao, 0.3);
    return { t, raizes: [...peso.keys()], peso, tam: [...peso.values()].reduce((a, b) => a + b, 0) };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const r of d.raizes) df.set(r, (df.get(r) ?? 0) + 1);
  indice = { docs, df, media: docs.reduce((a, d) => a + d.tam, 0) / docs.length, vocab: [...df.keys()] };
  return indice;
}

interface Resultado { chave: string; secao: string; sub: string; topico: string; ancora: string; img: string; pontos: number; trechos: Trecho[] }

/** Expande a pergunta: raízes + sinônimos + correção de erro de digitação. */
function termos(pergunta: string, ix: NonNullable<typeof indice>): Map<string, number> {
  const out = new Map<string, number>();
  const por = (r: string, p: number) => out.set(r, Math.max(out.get(r) ?? 0, p));
  for (const w of palavras(pergunta)) {
    let r = raiz(w);
    if (!ix.df.has(r) && r.length >= 4) {   // não existe no manual: procura a palavra mais parecida
      const max = r.length >= 7 ? 2 : 1;
      let melhor = '', md = max + 1;
      for (const v of ix.vocab) { const d = distancia(r, v, max); if (d < md) { md = d; melhor = v; } }
      if (melhor) r = melhor;
    }
    por(r, 1);
    const g = GRUPO.get(r) ?? GRUPO.get(raiz(norm(w)));
    if (g !== undefined) for (const s of SINONIMOS[g]) por(raiz(norm(s).trim()), 0.6);
  }
  return out;
}

async function buscar(pergunta: string): Promise<{ resultados: Resultado[]; termos: Set<string> }> {
  const ix = await carregar();
  const q = termos(pergunta, ix);
  const N = ix.docs.length, k1 = 1.2, b = 0.6;
  const notas: { d: Doc; s: number; acertos: number }[] = [];
  for (const d of ix.docs) {
    let s = 0, acertos = 0;
    for (const [r, pq] of q) {
      const tf = d.peso.get(r);
      if (!tf) continue;
      const idf = Math.log(1 + (N - (ix.df.get(r) ?? 0) + 0.5) / ((ix.df.get(r) ?? 0) + 0.5));
      s += pq * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * d.tam / ix.media));
      if (pq === 1) acertos++;
    }
    if (s > 0) notas.push({ d, s: s * (1 + 0.35 * acertos), acertos });
  }
  notas.sort((a, b2) => b2.s - a.s);
  const comoFazer = /\b(como|onde)\b/.test(norm(pergunta));
  const grupos = new Map<string, Resultado>();
  for (const n of notas.slice(0, 60)) {
    const t = n.d.t;
    const chave = `${t.secao}|${t.sub}|${t.topico}`;
    let g = grupos.get(chave);
    if (!g) { g = { chave, secao: t.secao, sub: t.sub, topico: t.topico, ancora: t.ancora, img: '', pontos: 0, trechos: [] }; grupos.set(chave, g); }
    if (g.trechos.length < 4) { g.trechos.push(t); g.pontos += n.s * (g.trechos.length === 1 ? 1 : 0.35); }
    if (!g.img && t.img) g.img = t.img;
  }
  for (const g of grupos.values()) {
    const tit = new Set(palavras(g.topico || `${g.sub} ${g.secao}`).map(raiz));
    let bate = 0;
    for (const [r, pq] of q) if (pq === 1 && tit.has(r)) bate++;
    g.pontos *= 1 + 0.4 * bate;
    if (comoFazer && g.trechos.some((t) => t.tipo === 'campo')) g.pontos *= 1.3;   // "como faço": a tela com os campos ajuda mais
  }
  const resultados = [...grupos.values()].sort((a, b2) => b2.pontos - a.pontos).slice(0, 6);
  return { resultados, termos: new Set(q.keys()) };
}

/** Destaca as palavras encontradas sem usar innerHTML. */
function destacar(txt: string, achar: Set<string>): (string | HTMLElement)[] {
  return txt.split(/(\s+)/).map((w) => {
    const n = norm(w).trim();
    return n && achar.has(raiz(n)) ? h('mark', null, w) : w;
  });
}

const EXEMPLOS = ['Como faço um acordo?', 'Cliente prometeu pagar, como registro?', 'Como agendar retorno', 'Esqueci a senha',
  'Como distribuir tarefas', 'Cliente pagou a entrada do acordo', 'Negativar no Serasa', 'Mandar zap pro cliente'];

export async function abrirAjuda(): Promise<void> {
  const m = modal('Assistente do sistema', { largura: 'min(900px, 96vw)', classe: 'modal-ajuda' });
  const campo = h('input', { class: 'campo ajuda-pergunta', type: 'search', placeholder: 'Digite sua dúvida. Ex.: como registro que o cliente pagou a entrada?', 'aria-label': 'Sua dúvida' }) as HTMLInputElement;
  const area = h('div', { class: 'ajuda-resultados', 'aria-live': 'polite' });
  const exemplos = h('div', { class: 'ajuda-exemplos' }, h('span', { class: 'cinza' }, 'Exemplos: '),
    ...EXEMPLOS.map((e) => h('button', { class: 'chip', onclick: () => { campo.value = e; void responder(); } }, e)));

  let ultima = 0;
  const responder = async () => {
    const p = campo.value.trim();
    const minha = ++ultima;
    if (p.length < 2) { area.replaceChildren(); exemplos.hidden = false; return; }
    exemplos.hidden = true;
    let r: Awaited<ReturnType<typeof buscar>>;
    try { r = await buscar(p); } catch { area.replaceChildren(h('div', { class: 'ajuda-vazio' }, 'Não consegui abrir o manual. Clique em Atualizar (Ctrl+F5) e tente de novo.')); return; }
    if (minha !== ultima) return;
    if (!r.resultados.length) {
      area.replaceChildren(h('div', { class: 'ajuda-vazio' }, 'Não achei nada sobre isso no manual. Tente outras palavras, por exemplo o nome do botão ou da tela.'));
      return;
    }
    area.replaceChildren(...r.resultados.map((g, i) => cartao(g, r.termos, i === 0)));
  };
  let espera: number | undefined;
  campo.addEventListener('input', () => { clearTimeout(espera); espera = window.setTimeout(() => void responder(), 220); });
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(espera); void responder(); } });

  m.corpo.append(campo, exemplos, area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => void window.open('manual.html', '_blank') }, 'Abrir o manual completo'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  void carregar().catch(() => undefined);
  setTimeout(() => campo.focus(), 50);
}

function cartao(g: Resultado, achar: Set<string>, aberto: boolean): HTMLElement {
  const linhas = h('ul', { class: 'ajuda-linhas' }, ...g.trechos.filter((t) => t.tipo !== 'titulo' && t.tipo !== 'topico').map((t) =>
    h('li', null,
      t.tipo === 'campo' ? h('span', { class: 'ajuda-num', title: 'Número na imagem' }, String(t.num)) : null,
      t.campo ? h('b', null, ...destacar(t.campo, achar), ': ') : null,
      ...destacar(t.texto, achar))));
  const imagem = g.img ? h('details', { class: 'ajuda-img' }, h('summary', null, 'Ver a tela com os campos numerados'), h('img', { src: g.img, alt: g.sub, loading: 'lazy' })) : null;
  if (imagem && aberto) imagem.setAttribute('open', '');
  return h('div', { class: `ajuda-cartao${aberto ? ' principal' : ''}` },
    h('div', { class: 'ajuda-onde' }, [g.secao.replace(/^\d+\.\s*/, ''), g.sub.replace(/^[\d.]+\s*/, ''), g.topico].filter(Boolean).join(' › ')),
    linhas.childNodes.length ? linhas : h('div', { class: 'cinza' }, 'Veja esta parte do manual.'),
    imagem,
    h('a', { class: 'link-discreto', onclick: () => void window.open(`manual.html#${g.ancora}`, '_blank') }, 'Abrir esta parte no manual'));
}
