// Lembretes na tela do operador (só avisam, não bloqueiam nada):
//  - agendamento comum: na hora marcada
//  - promessa de pagamento: na hora marcada, e um resumo das promessas do dia
//  - acordo: resumo das parcelas que vencem hoje e dos acordos atrasados
// Promessa e acordo não se misturam com agendamento: cada um abre o seu botão.
import type { LembreteDia, LembretesAgenda } from '../shared/types.js';
import { chamar } from './api.js';
import { h, moeda } from './ui.js';

export type DestinoLembrete = 'AGENDADOS' | 'PROMESSAS HOJE' | 'ACORDOS AGENDADOS' | 'ACORDOS ATRASADOS';
interface Hora { chave: string; tipo: 'AGENDAMENTO' | 'PROMESSA'; codigo: string; cliente: string; documentos: string[]; hora: string; observacao: string }

let agenda: LembretesAgenda | null = null;
let dia: LembreteDia | null = null;
let abrir: (destino: DestinoLembrete, codigo?: string) => void = () => undefined;
let iniciado = false;
const caixa = h('div', { class: 'lembretes', role: 'region', 'aria-label': 'Lembretes' });

const hojeChave = () => { const d = new Date(); return `${d.getFullYear()}${d.getMonth() + 1}${d.getDate()}`; };
// estado só na memória: ao abrir (ou recarregar) o sistema, tudo o que está pendente avisa de novo
const estado = new Map<string, string>();
const chaveSessao = (k: string) => `${hojeChave()}.${k}`;
function ler(k: string): string { return estado.get(chaveSessao(k)) ?? ''; }
function gravar(k: string, v: string): void { estado.set(chaveSessao(k), v); }
function minutosDoDia(hhmm: string): number { const [a, b] = hhmm.split(':').map(Number); return a * 60 + (b || 0); }
const agoraMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const semPrefixo = (d: string) => d.replace(/^[A-Z0-9]{1,6}:/i, '');
function fechar(el: HTMLElement): void { el.classList.add('saindo'); setTimeout(() => el.remove(), 200); }

/** Os lembretes com hora: agendamentos comuns e promessas. */
function comHora(): Hora[] {
  const l: Hora[] = [];
  if (agenda?.ativo) for (const a of agenda.itens) if (a.hora) l.push({ ...a, tipo: 'AGENDAMENTO' });
  if (dia?.ativo && agenda) {
    for (const p of dia.promessas) if (p.hora) l.push({ chave: `P|${p.codigo}|${p.hora}`, tipo: 'PROMESSA', codigo: p.codigo, cliente: p.cliente, documentos: p.documentos, hora: p.hora, observacao: '' });
  }
  return l;
}

/** Recarrega as listas (ao abrir, a cada 3 minutos e depois de cada registro). */
export async function atualizarLembretes(): Promise<void> {
  const [a, d] = await Promise.all([
    chamar<LembretesAgenda>('agenda:lembretes').catch(() => null),
    chamar<LembreteDia>('agenda:lembreteDia').catch(() => null),
  ]);
  if (a) agenda = a;
  if (d) dia = d;
  // tira da tela o que já foi registrado
  const vivos = new Set(comHora().map((l) => l.chave));
  for (const el of Array.from(caixa.querySelectorAll<HTMLElement>('.lembrete[data-chave]'))) if (!vivos.has(el.dataset.chave ?? '')) el.remove();
  // cartão dos agendamentos aberto: atualiza a lista (quem foi registrado sai)
  const cartaoAg = caixa.querySelector('.lembrete-agenda-dia');
  if (cartaoAg) { const pend = pendentesAgenda(); if (!pend.length) cartaoAg.remove(); else mostrarAgendaDia(pend, false); }
  verificar();
}

function verificar(): void {
  const minAntes = agenda?.minutosAntes ?? 5;
  const agora = agoraMin();
  for (const l of comHora()) {
    if (caixa.querySelector(`.lembrete[data-chave="${CSS.escape(l.chave)}"]`)) continue;
    // fechado: volta depois do intervalo de repetição, enquanto o cliente não for registrado
    const est = ler(l.chave);
    if (est === 'fechado') continue;
    if (est.startsWith('volta:') && Date.now() < Number(est.slice(6))) continue;
    if (agora >= minutosDoDia(l.hora) - minAntes) mostrarHora(l);
  }
  // agendamentos de hoje (com e sem hora): ao abrir; os sem hora voltam no intervalo até serem registrados
  if (agenda?.ativo && !caixa.querySelector('.lembrete-agenda-dia')) {
    const rep = agenda.repetirMin;
    const pend = pendentesAgenda();
    const semH = pend.filter((l) => !l.hora);
    const primeiro = !ler('agenda-abertura');
    if (pend.length && (primeiro || (semH.length && rep > 0 && Date.now() >= Number(ler('agenda-volta') || 0)))) {
      gravar('agenda-abertura', '1');
      mostrarAgendaDia(primeiro ? pend : semH, !primeiro);
    }
  }
  // promessas e acordos: ao abrir e de novo no horário configurado
  if (!dia?.ativo) return;
  let momento = '';
  if (!ler('abertura')) momento = 'abertura';
  else if (dia?.repetirAs && agora >= minutosDoDia(dia.repetirAs) && !ler(`repetir-${dia.repetirAs}`)) momento = `repetir-${dia.repetirAs}`;
  if (!momento) return;
  gravar(momento, '1');
  if (momento === 'abertura' && dia?.repetirAs && agora >= minutosDoDia(dia.repetirAs)) gravar(`repetir-${dia.repetirAs}`, '1');   // já passou: não repete hoje
  mostrarResumos(momento === 'abertura');
}

function mostrarHora(l: Hora): void {
  const falta = minutosDoDia(l.hora) - agoraMin();
  const quando = falta > 0 ? `em ${falta} min` : falta === 0 ? 'agora' : `atrasado ${-falta} min`;
  const ehProm = l.tipo === 'PROMESSA';
  const destino: DestinoLembrete = ehProm ? 'PROMESSAS HOJE' : 'AGENDADOS';
  const rep = agenda?.repetirMin ?? 10;
  const adiar = () => gravar(l.chave, rep > 0 ? `volta:${Date.now() + rep * 60000}` : 'fechado');
  const el = h('div', { class: `lembrete ${ehProm ? 'lembrete-prom' : ''}${falta < 0 ? ' atrasado' : ''}`, 'data-chave': l.chave, role: 'alert' },
    h('div', { class: 'lembrete-cab' }, h('b', null, `${ehProm ? '💰' : '⏰'} ${l.hora} · ${ehProm ? 'Promessa' : 'Agendamento'}`), h('span', { class: 'lembrete-quando' }, quando),
      h('button', { class: 'lembrete-x', title: rep > 0 ? `Fechar (volta em ${rep} min se não registrar)` : 'Fechar', 'aria-label': 'Fechar', onclick: () => { adiar(); fechar(el); } }, '✕')),
    h('div', { class: 'lembrete-cli' }, `${l.codigo} - ${l.cliente}`),
    l.documentos.length ? h('div', { class: 'lembrete-doc' }, `Título(s): ${l.documentos.map(semPrefixo).join(', ')}`) : null,
    l.observacao ? h('div', { class: 'lembrete-obs', title: l.observacao }, l.observacao.length > 140 ? `${l.observacao.slice(0, 138)}…` : l.observacao) : null,
    ehProm ? h('div', { class: 'lembrete-doc' }, 'Ligue para confirmar o pagamento prometido para hoje.') : null,
    h('div', { class: 'lembrete-acoes' },
      h('button', { class: 'btn btn-verde lembrete-btn', onclick: () => { adiar(); fechar(el); abrir(destino, l.codigo); } }, ehProm ? 'Ver promessa' : 'Ver agendamento'),
      h('button', { class: 'btn lembrete-btn', onclick: () => { adiar(); fechar(el); } }, rep > 0 ? `Lembrar em ${rep} min` : 'Fechar')));
  caixa.prepend(el);
}

/** Agendamentos de hoje ainda sem registro (os sem hora só se a configuração mandar avisar). */
/** Item com hora cujo alerta próprio já aparece (a hora chegou): não entra no resumo, para não repetir. */
function temAlertaProprio(hora: string): boolean {
  return !!hora && agoraMin() >= minutosDoDia(hora) - (agenda?.minutosAntes ?? 5);
}

function pendentesAgenda() {
  if (!agenda?.ativo) return [];
  return agenda.itens.filter((l) => (l.hora || agenda!.semHora) && !temAlertaProprio(l.hora)).sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
}

/** Cartão "Agendamentos de hoje": ao abrir (todos) e, enquanto houver sem hora, de novo a cada intervalo. */
function mostrarAgendaDia(itens: { cliente: string; codigo: string; hora: string }[], soSemHora: boolean): void {
  caixa.querySelector('.lembrete-agenda-dia')?.remove();
  const rep = agenda?.repetirMin ?? 10;
  const marcarVolta = () => gravar('agenda-volta', String(Date.now() + rep * 60000));
  const MAX = 6;
  const el: HTMLElement = h('div', { class: 'lembrete lembrete-agenda-dia', role: 'status' },
    h('div', { class: 'lembrete-cab' }, h('b', null, soSemHora ? `📅 Agendamentos sem hora ainda não registrados (${itens.length})` : `📅 Agendamentos de hoje (${itens.length})`),
      h('button', { class: 'lembrete-x', title: rep > 0 ? `Fechar (volta em ${rep} min enquanto houver agendamento sem registro)` : 'Fechar', 'aria-label': 'Fechar', onclick: () => { marcarVolta(); fechar(el); } }, '✕')),
    h('div', { class: 'lembrete-lista' },
      ...itens.slice(0, MAX).map((l) => h('div', { class: 'lembrete-item' }, h('span', { class: 'lembrete-hora' }, l.hora || 'sem hora'), h('span', null, l.cliente || l.codigo))),
      itens.length > MAX ? h('div', { class: 'lembrete-doc' }, `e mais ${itens.length - MAX}`) : null),
    h('div', { class: 'lembrete-acoes' },
      h('button', { class: 'btn btn-verde lembrete-btn', onclick: () => { marcarVolta(); fechar(el); abrir('AGENDADOS'); } }, 'Ver agendados')));
  caixa.append(el);
}

/** Resumos do dia, cada um no seu cartão: promessas e acordos. */
function mostrarResumos(abrindo: boolean): void {
  const linha = (texto: string, detalhe: string) => h('div', { class: 'lembrete-item' }, h('span', { class: 'lembrete-hora' }, texto), h('span', null, detalhe));
  const cartao = (cls: string, titulo: string, itens: HTMLElement[], resto: number, botoes: [string, DestinoLembrete][]) => {
    caixa.querySelector(`.${cls}`)?.remove();
    const el: HTMLElement = h('div', { class: `lembrete ${cls}`, role: 'status' },
      h('div', { class: 'lembrete-cab' }, h('b', null, titulo), h('button', { class: 'lembrete-x', 'aria-label': 'Fechar', onclick: () => fechar(el) }, '✕')),
      h('div', { class: 'lembrete-lista' }, ...itens, resto > 0 ? h('div', { class: 'lembrete-doc' }, `e mais ${resto}`) : null),
      h('div', { class: 'lembrete-acoes' }, ...botoes.map(([rot, dest], i) =>
        h('button', { class: `btn ${i === 0 ? 'btn-verde ' : ''}lembrete-btn`, onclick: () => { fechar(el); abrir(dest); } }, rot))));
    caixa.append(el);
  };
  const MAX = 5;
  void abrindo;
  if (!dia?.ativo) return;
  // promessa cuja hora já chegou tem o alerta dela (com o botão Ver promessa): fica fora do resumo
  const proms = dia.promessas.filter((p) => !temAlertaProprio(p.hora));
  if (proms.length) cartao('lembrete-prom-dia', `💰 Promessas de hoje (${proms.length})`,
    proms.slice(0, MAX).map((p) => linha(p.hora || 'sem hora', p.cliente || p.codigo)), proms.length - MAX, [['Ver promessas', 'PROMESSAS HOJE']]);
  const ac = dia.acordosHoje, at = dia.acordosAtrasados;
  if (ac.length || at.length) {
    const itens = [
      ...ac.slice(0, MAX).map((a) => linha('vence hoje', `${a.cliente} · ${a.texto} · ${moeda(a.valor)}`)),
      ...at.slice(0, Math.max(0, MAX - ac.length)).map((a) => linha(`atrasado ${a.diasAtraso}d`, `${a.cliente} · saldo ${moeda(a.saldo)}`)),
    ];
    const botoes: [string, DestinoLembrete][] = [];
    if (ac.length) botoes.push(['Ver acordos de hoje', 'ACORDOS AGENDADOS']);
    if (at.length) botoes.push(['Ver atrasados', 'ACORDOS ATRASADOS']);
    cartao('lembrete-acordo-dia', `📄 Acordos: ${ac.length} parcela(s) hoje${at.length ? ` · ${at.length} atrasado(s)` : ''}`, itens, ac.length + at.length - itens.length, botoes);
  }
}

/** Liga os lembretes uma vez por janela. `ir` abre o botão certo (e o cliente, quando houver). */
export function iniciarLembretes(ir: (destino: DestinoLembrete, codigo?: string) => void): void {
  abrir = ir;
  if (!document.body.contains(caixa)) document.body.appendChild(caixa);
  if (iniciado) return;
  iniciado = true;
  void atualizarLembretes();
  setInterval(() => void atualizarLembretes(), 3 * 60000);
  setInterval(verificar, 20000);
}
