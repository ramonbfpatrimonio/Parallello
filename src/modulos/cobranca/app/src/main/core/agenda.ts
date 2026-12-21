// Regra única do agendamento: qual é o agendamento pendente de cada título e quem é o dono.
// Usada pela lista "Agendados para hoje", pela contagem do botão e pelos lembretes, para os
// números nunca mais divergirem (antes cada tela calculava de um jeito).
import { chaveDoc, dataSemHora } from './regras';

/** Prefixos gravados na observação dos registros AGENDA. */
export const PREFIXO_DIRECIONADO = 'DIRECIONADO POR ';
export const PREFIXO_ALTERACAO = 'AGENDAMENTO ALTERADO POR ';

/** Linha mínima do histórico que a regra precisa (ordem crescente de Id). */
export interface LinhaAgendaHist {
  id: number; tipo: string; doc: string; venc?: string; usuario?: string; obs?: string;
  cod: string; dataPrevista: Date | null; horaPrevista: string; resultado?: string; situacao?: string;
}

/**
 * O registro passa o agendamento para o usuário dele?
 * - REGISTRO (cobrança feita): sim, quem registrou é o dono;
 * - AGENDA "DIRECIONADO POR ...": sim, o operador que recebeu vira o dono;
 * - outros AGENDA (reagendamento da supervisão, Editar): não, o dono continua o mesmo.
 */
export function mudaDono(tipo: string, obs: string): boolean {
  const t = (tipo || 'REGISTRO').toUpperCase();
  return t === 'REGISTRO' || (t === 'AGENDA' && (obs ?? '').toUpperCase().startsWith(PREFIXO_DIRECIONADO));
}

/** A mesma regra em SQL (alias da tabela Cob_Historico). */
export const SQL_MUDA_DONO = (a: string): string =>
  `(${a}.Tipo = 'REGISTRO' OR (${a}.Tipo = 'AGENDA' AND ${a}.Observacao LIKE '${PREFIXO_DIRECIONADO}%'))`;

const chaveTit = (doc: string, venc: string): string => (venc ? `${doc}#${venc}` : doc);

export interface SituacaoTitulo<L extends LinhaAgendaHist> { chave: string; ultimo: L; dono: string }

/**
 * Último registro (REGISTRO/AGENDA) e dono de cada título (documento + vencimento).
 * Registro sem vencimento (reagendamento antigo) vale para os títulos desse documento já vistos,
 * mantendo o dono deles; se nenhum foi visto, fica na chave só do documento.
 */
export function situacaoDosTitulos<L extends LinhaAgendaHist>(hist: readonly L[]): Map<string, SituacaoTitulo<L>> {
  const m = new Map<string, SituacaoTitulo<L>>();
  const chavesDoDoc = new Map<string, Set<string>>();
  for (const l of hist) {
    const tipo = (l.tipo || 'REGISTRO').toUpperCase();
    if ((tipo !== 'REGISTRO' && tipo !== 'AGENDA') || !l.doc.trim()) continue;
    const d = chaveDoc(l.doc);
    let ks: string[];
    if (l.venc) {
      const k = chaveTit(d, l.venc);
      chavesDoDoc.set(d, (chavesDoDoc.get(d) ?? new Set<string>()).add(k));
      ks = [k];
    } else {
      ks = [...(chavesDoDoc.get(d) ?? [d])];
    }
    const usu = (l.usuario ?? '').trim();
    const novoDono = mudaDono(tipo, l.obs ?? '') && usu ? usu : '';
    for (const k of ks) {
      const antes = m.get(k);
      m.set(k, { chave: k, ultimo: l, dono: novoDono || antes?.dono || usu });
    }
  }
  return m;
}

/**
 * Agendamentos pendentes para o dia: o último registro do título marca esse dia.
 * Com `usuario`, só os que são dele (dono); sem, os da equipe toda.
 */
export function agendamentosDoDia<L extends LinhaAgendaHist>(hist: readonly L[], dia: Date, usuario?: string): SituacaoTitulo<L>[] {
  const alvo = dataSemHora(dia).getTime();
  const eu = (usuario ?? '').trim().toUpperCase();
  const saida: SituacaoTitulo<L>[] = [];
  for (const s of situacaoDosTitulos(hist).values()) {
    if (!s.ultimo.dataPrevista || dataSemHora(s.ultimo.dataPrevista).getTime() !== alvo) continue;
    if (eu && s.dono.toUpperCase() !== eu) continue;
    saida.push(s);
  }
  return saida;
}
