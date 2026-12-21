// O que cobrar de um cliente com acordo: entrada, qual parcela, quanto e quando.
import type { AcordoAcompanhado, ParcelaAcompanhada } from '../../shared/types.js';
import { chamar } from '../api.js';
import { h, moeda } from '../ui.js';

const cache = new Map<string, { quando: number; lista: Promise<AcordoAcompanhado[]> }>();

/** Acordos ativos do cliente (guarda por 1 minuto para não repetir a consulta a cada clique). */
export function acordosAtivos(codigo: string, renovar = false): Promise<AcordoAcompanhado[]> {
  const c = cache.get(codigo);
  if (!renovar && c && Date.now() - c.quando < 60_000) return c.lista;
  const lista = chamar<AcordoAcompanhado[]>('acordo:ativosCliente', codigo).then((r) => r ?? []).catch(() => []);
  cache.set(codigo, { quando: Date.now(), lista });
  return lista;
}

/** Acordos que incluem algum dos documentos. */
export function acordosDosDocs(lista: AcordoAcompanhado[], docs: string[]): AcordoAcompanhado[] {
  const alvo = new Set(docs.map((d) => d.trim().toUpperCase()));
  return lista.filter((a) => a.documentos.some((d) => alvo.has(d.trim().toUpperCase())));
}

const qtdParcelas = (a: AcordoAcompanhado) => a.parcelas.filter((p) => p.numero > 0).length;
export const nomeParcela = (a: AcordoAcompanhado, p: { numero: number }) =>
  p.numero === 0 ? 'a ENTRADA' : `a ${p.numero}ª parcela de ${qtdParcelas(a)}`;

function quando(p: ParcelaAcompanhada): string {
  if (p.status === 'ATRASADA') return `venceu em ${p.vencimento} (${p.diasAtraso} dia${p.diasAtraso > 1 ? 's' : ''} de atraso)`;
  if (p.status === 'VENCE HOJE') return `vence HOJE (${p.vencimento})`;
  if (p.status === 'PARCIAL') return `vence em ${p.vencimento}, pagou ${moeda(p.pago)}`;
  return `vence em ${p.vencimento}`;
}

/** Parcela a cobrar agora e a seguinte (para agendar a próxima cobrança). */
export function proximasDoAcordo(a: AcordoAcompanhado): { agora?: ParcelaAcompanhada; depois?: ParcelaAcompanhada } {
  const abertas = a.parcelas.filter((p) => p.status !== 'PAGA');
  return { agora: abertas[0], depois: abertas[1] };
}

/** Quadro "Acordo nº X: o que cobrar". */
export function caixaAcordo(a: AcordoAcompanhado): HTMLElement {
  const { agora, depois } = proximasDoAcordo(a);
  const ruim = a.status === 'ATRASADO' || a.status === 'QUEBRADO';
  const pagas = a.parcelas.filter((p) => p.status === 'PAGA');
  return h('div', { class: `caixa-acordo${ruim ? ' atrasado' : ''}` },
    h('div', { class: 'ca-tit' }, h('strong', null, `Acordo nº ${a.id}`), ` · ${a.status} · feito em ${a.dataHora} por ${a.usuario || '-'}`),
    agora
      ? h('div', { class: 'ca-cobrar' }, 'Cobrar ', h('strong', null, `${nomeParcela(a, agora)}: ${moeda(Math.round((agora.valor - agora.pago) * 100) / 100)}`), ` — ${quando(agora)}.`)
      : h('div', { class: 'ca-cobrar' }, 'Todas as parcelas estão pagas.'),
    depois ? h('div', { class: 'mt' }, `Depois: ${nomeParcela(a, depois)} de ${moeda(depois.valor)} em ${depois.vencimento}.`) : null,
    h('div', { class: 'mt' }, `Pago até agora ${moeda(a.pago)} de ${moeda(a.totalPagar)}`
      + (pagas.length ? ` · já pagou ${pagas.map((p) => (p.numero === 0 ? 'entrada' : `${p.numero}ª`)).join(', ')}` : '')),
    h('div', { class: 'ca-parcelas' }, ...a.parcelas.map((p) => h('span', { class: `ca-p ${p.status === 'PAGA' ? 'paga' : p.status === 'ATRASADA' ? 'atras' : p.status === 'VENCE HOJE' ? 'hoje' : ''}`, title: `${p.status} · ${moeda(p.valor)}` },
      `${p.numero === 0 ? 'Entrada' : `${p.numero}ª`} ${p.vencimento.slice(0, 5)}${p.status === 'PAGA' ? ' ✓' : ''}`))));
}
