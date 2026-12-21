// Duas regras de distribuição de tarefas, separadas: uma desliga a outra.
//  - REGRAS DA EMPRESA: a regra de sempre, com os campos que o supervisor configura (modo, capacidade, prazo...).
//  - PELA QUANTIDADE DE OPERADORES: regra própria, com campos próprios ("Equipe: ..."); o sistema escolhe
//    como distribuir conforme quantos operadores ativos a empresa tem.
export type PadraoTarefas = 'LISTA_DO_DIA' | 'EQUILIBRADA' | 'POR_NIVEL';

/** Valores do campo "Regra de distribuição". */
export const REGRA_EMPRESA = 'MANUAL (REGRAS DA EMPRESA)';
export const REGRA_EQUIPE = 'AUTOMÁTICO (PELA QUANTIDADE DE OPERADORES E PELA CARTEIRA)';
export const CHAVE_REGRA = 'Regra de distribuição';

/** A regra gravada é a automática? (aceita os nomes antigos "PELA QUANTIDADE DE OPERADORES" e "AUTOMÁTICO PELA EQUIPE") */
export function usaRegraEquipe(valor: string | undefined): boolean {
  const v = String(valor ?? '').trim().toUpperCase();
  return v.startsWith('AUTOM') || v.startsWith('PELA QUANTIDADE');
}

export const ROTULO_PADRAO: Record<PadraoTarefas, string> = {
  LISTA_DO_DIA: 'Lista do dia',
  EQUILIBRADA: 'Divisão equilibrada',
  POR_NIVEL: 'Por nível de cobrador',
};

export const EXPLICA_PADRAO: Record<PadraoTarefas, string> = {
  LISTA_DO_DIA: 'Um operador: todo dia ele recebe a lista dos clientes mais importantes. Pode registrar o cliente da tarefa por qualquer lista.',
  EQUILIBRADA: 'Equipe pequena: quem tem menos tarefas recebe mais (menor carga); o que não for feito no prazo volta e é redistribuído.',
  POR_NIVEL: 'Equipe grande: cada operador recebe só as faixas de atraso do nível dele (níveis de cobrador), em rodízio.',
};

export interface EscolhaPadrao { padrao: PadraoTarefas; operadores: number; aviso: string }

/**
 * Qual padrão usar: 1 operador = lista do dia; 2 até o limite (padrão 5) = divisão equilibrada; acima = por nível.
 * Por nível só se a maioria dos operadores tiver nível de cobrador cadastrado; senão, divisão equilibrada com aviso.
 */
export function escolherPadrao(operadores: number, comNivel: number, limitePequena = 5): EscolhaPadrao {
  const lim = Math.max(2, Math.floor(limitePequena) || 5);
  if (operadores <= 1) return { padrao: 'LISTA_DO_DIA', operadores, aviso: '' };
  if (operadores <= lim) return { padrao: 'EQUILIBRADA', operadores, aviso: '' };
  if (comNivel * 2 >= operadores) return { padrao: 'POR_NIVEL', operadores, aviso: '' };
  return {
    padrao: 'EQUILIBRADA', operadores,
    aviso: `Equipe de ${operadores} operadores: o ideal é distribuir por nível de cobrador, mas só ${comNivel} têm nível cadastrado. Usando divisão equilibrada até os níveis serem cadastrados (Supervisão → Usuários).`,
  };
}

/** Campos próprios da regra pela quantidade de operadores (chave, padrão, opções, ajuda). */
export const CAMPOS_EQUIPE: { chave: string; padrao: string; opcoes?: string[]; ajuda?: string }[] = [
  { chave: 'Equipe: horário da distribuição', padrao: '08:00', ajuda: 'Todo dia, nesse horário, o sistema monta as tarefas sozinho (hh:mm).' },
  { chave: 'Equipe: operadores na equipe pequena (até)', padrao: '5', ajuda: '1 operador = Lista do dia. De 2 até este número = Divisão equilibrada. Acima = Por nível de cobrador.' },
  { chave: 'Equipe: quantidade por operador', padrao: 'META MENOS AGENDADOS', opcoes: ['META MENOS AGENDADOS', 'PELA CARTEIRA', 'FIXA'], ajuda: 'META MENOS AGENDADOS: a meta de ligações do operador menos os clientes agendados para o dia (mínimo 5). PELA CARTEIRA: inadimplentes ÷ operadores ÷ dias do ciclo (ex.: 450 ÷ 1 ÷ 15 = 30), sem passar da meta menos agendados. FIXA: o número do campo abaixo.' },
  { chave: 'Equipe: quantidade fixa por operador', padrao: '30', ajuda: 'Usado quando a quantidade é FIXA, ou para operador sem meta de ligações.' },
  { chave: 'Equipe: ciclo começa no dia', padrao: '1', ajuda: 'Dia do mês em que o ciclo começa. Em cada ciclo, todos os inadimplentes devem receber pelo menos uma ligação.' },
  { chave: 'Equipe: ciclo termina no dia', padrao: '31', ajuda: 'Dia do mês em que o ciclo termina (31 = último dia do mês). Ex.: 1 a 31 = o mês inteiro; 26 a 25 = do dia 26 ao dia 25 do mês seguinte.' },
  { chave: 'Equipe: cobra aos sábados', padrao: 'NÃO', opcoes: ['NÃO', 'SIM'], ajuda: 'Domingo nunca conta. Sábado só conta se marcar SIM.' },
  { chave: 'Equipe: dias sem cobrança no ciclo', padrao: '', ajuda: 'Feriados, folgas e dias parados, separados por vírgula: dd/mm (vale todo ano) ou dd/mm/aaaa. Ex.: 25/12, 01/01, 24/12/2026. Esses dias não contam como dia de cobrança.' },
  { chave: 'Equipe: parte da lista para os urgentes (%)', padrao: '60', ajuda: 'Da lista do dia, quanto vai para os urgentes (maior valor × chance de pagar, atraso começando). O resto é rodízio: quem está há mais tempo sem contato, para ninguém ficar esquecido.' },
  { chave: 'Equipe: dias mínimos de atraso', padrao: '1' },
  { chave: 'Equipe: valor mínimo vencido (R$)', padrao: '0' },
  { chave: 'Equipe: dias sem cobrança para voltar à tarefa', padrao: '2', ajuda: 'Cliente cobrado há menos dias que isso não entra.' },
  { chave: 'Equipe: 1 operador - prazo (dias)', padrao: '1' },
  { chave: 'Equipe: equipe pequena - prazo (dias)', padrao: '1' },
  { chave: 'Equipe: por nível - prazo (dias)', padrao: '2' },
];

const valorEquipe = (cfg: Record<string, string>, chave: string): string =>
  String(cfg[chave] ?? CAMPOS_EQUIPE.find((c) => c.chave === chave)?.padrao ?? '').trim();

/**
 * Configuração completa da distribuição na regra pela quantidade de operadores, montada só com os campos
 * "Equipe: ..." (os campos da regra da empresa não entram). Os nomes são os que a distribuição já usa.
 */
export function configDaEquipe(cfg: Record<string, string>, p: PadraoTarefas): Record<string, string> {
  const v = (k: string) => valorEquipe(cfg, k);
  const pref = p === 'LISTA_DO_DIA' ? 'Equipe: 1 operador' : p === 'EQUILIBRADA' ? 'Equipe: equipe pequena' : 'Equipe: por nível';
  const hora = v('Equipe: horário da distribuição');
  return {
    'Distribuição automática': 'HORARIO',
    'Horário da distribuição automática': /^\d{1,2}:\d{2}$/.test(hora) ? hora : '08:00',
    'Modo de distribuição': p === 'POR_NIVEL' ? 'RODIZIO' : 'MENOR CARGA',
    'Prioridade de distribuição': 'VALOR',   // no automático quem decide a ordem é a mistura urgentes + rodízio
    'Prazo da tarefa (dias)': v(`${pref} - prazo (dias)`) || '1',
    'Dias mínimos de atraso': v('Equipe: dias mínimos de atraso') || '1',
    'Dias máximos de atraso (0 = sem limite)': '0',
    'Valor mínimo vencido (R$)': v('Equipe: valor mínimo vencido (R$)') || '0',
    'Faixas incluídas': '1-30,31-60,61-90,+90',
    'Mínimo de dias sem cobrança': v('Equipe: dias sem cobrança para voltar à tarefa') || '2',
    'Ignorar clientes com agendamento futuro': 'SIM',
    'Ignorar títulos protestados': 'SIM',
    'Capacidade padrão por operador': v('Equipe: quantidade fixa por operador') || '30',
    'Máximo de tarefas novas por distribuição (0 = sem limite)': '0',
    'Concluir tarefa ao registrar cobrança': 'SIM',
    'Devolver tarefas de operador inativo': 'SIM',
    'Devolver tarefas com prazo vencido': 'SIM',
  };
}

export type ModoQuantidade = 'META' | 'CARTEIRA' | 'FIXA';

/** Como a quantidade da lista do dia é calculada. */
export function modoQuantidade(cfg: Record<string, string>): ModoQuantidade {
  const v = valorEquipe(cfg, 'Equipe: quantidade por operador').toUpperCase();
  return v.startsWith('FIXA') ? 'FIXA' : v.includes('CARTEIRA') ? 'CARTEIRA' : 'META';
}

/** A capacidade parte da meta de ligações (META e PELA CARTEIRA, que usa a meta como limite)? */
export function usaMetaNaQuantidade(cfg: Record<string, string>): boolean {
  return modoQuantidade(cfg) !== 'FIXA';
}

/** Clientes por dia, por operador, para passar pela carteira no ciclo: inadimplentes ÷ operadores ÷ dias. */
export function quantidadePelaCarteira(inadimplentes: number, operadores: number, diasCiclo: number): number {
  if (inadimplentes <= 0) return 0;
  return Math.ceil(inadimplentes / Math.max(1, operadores) / Math.max(1, Math.floor(diasCiclo) || 15));
}

/**
 * Tamanho da lista do dia de um operador: meta de ligações menos os clientes agendados para hoje
 * (eles já ocupam o dia), no mínimo 5. Sem meta (0), usa a quantidade fixa.
 */
export function capacidadeDoDia(metaLigacoes: number, agendadosHoje: number, capacidadeFixa: number): number {
  if (!(metaLigacoes > 0)) return capacidadeFixa;
  return Math.max(5, Math.round(metaLigacoes - Math.max(0, agendadosHoje)));
}

/** Com um operador só a trava "registre pela lista de tarefas" não serve para nada: fica desligada. */
export function travaDaTarefa(p: PadraoTarefas | null): boolean {
  return p !== 'LISTA_DO_DIA';
}

// ---------- plano de cobertura da carteira (regra pela quantidade de operadores) ----------

export interface CandidatoCobertura { cod: string; valor: number; dias: number }

/**
 * Ordem da lista do dia: mistura os URGENTES (maior valor esperado = valor × chance, com peso para o
 * atraso começando, 1 a 30 dias, quando é mais fácil receber) com o RODÍZIO (quem está há mais tempo
 * sem contato; nunca cobrado primeiro), na proporção pedida. Assim toda a carteira gira dentro do ciclo.
 */
export type MotivoLista = 'URGENTE' | 'RODIZIO';

export function ordenarParaCobertura<C extends CandidatoCobertura>(
  cands: readonly C[], chance: (cod: string) => number, ultimoContato: (cod: string) => Date | undefined,
  hoje: Date, pctUrgente: number,
): (C & { motivoLista: MotivoLista })[] {
  const pct = Math.min(100, Math.max(0, pctUrgente)) / 100;
  const peso = (c: C) => c.valor * (Math.max(0, Math.min(100, chance(c.cod))) / 100) * (c.dias <= 30 ? 1.3 : 1);
  const semContato = (c: C) => {
    const u = ultimoContato(c.cod);
    return u ? Math.floor((hoje.getTime() - u.getTime()) / 86400000) : Number.MAX_SAFE_INTEGER;
  };
  const urg = [...cands].sort((a, b) => peso(b) - peso(a));
  const rod = [...cands].sort((a, b) => semContato(b) - semContato(a) || b.valor - a.valor);
  const usados = new Set<string>();
  const saida: (C & { motivoLista: MotivoLista })[] = [];
  let iu = 0, ir = 0, nu = 0;
  while (saida.length < cands.length) {
    // escolhe a fila que mantém a proporção de urgentes mais perto do pedido
    const querUrgente = pct >= 1 || (pct > 0 && nu < pct * (saida.length + 1));
    const fila = querUrgente ? urg : rod;
    let i = querUrgente ? iu : ir;
    while (i < fila.length && usados.has(fila[i].cod)) i++;
    if (i >= fila.length) {
      // a fila escolhida acabou: completa com a outra
      const outra = querUrgente ? rod : urg;
      const c = outra.find((x) => !usados.has(x.cod));
      if (!c) break;
      usados.add(c.cod); saida.push({ ...c, motivoLista: querUrgente ? 'RODIZIO' : 'URGENTE' });
      continue;
    }
    usados.add(fila[i].cod); saida.push({ ...fila[i], motivoLista: querUrgente ? 'URGENTE' : 'RODIZIO' });
    if (querUrgente) { iu = i + 1; nu++; } else ir = i + 1;
  }
  return saida;
}

/** Data de N dias úteis atrás (segunda a sexta; com sábado se a empresa trabalha aos sábados). */
export function diasUteisAtras(hoje: Date, n: number, sabado = false): Date {
  const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  let falta = Math.max(0, Math.floor(n));
  while (falta > 0) {
    d.setDate(d.getDate() - 1);
    const dow = d.getDay();
    if (dow === 0 || (dow === 6 && !sabado)) continue;
    falta--;
  }
  return d;
}

// ---------- ciclo da carteira (ex.: dia 1 a 31) e os dias de cobrança dentro dele ----------
const ultimoDia = (ano: number, mes: number) => new Date(ano, mes + 1, 0).getDate();
const semHora = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export interface Ciclo { inicio: Date; fim: Date }

/**
 * Ciclo em que "hoje" está. Dia início ≤ dia fim: dentro do mesmo mês (1 a 31 = o mês todo; dia 31 vira o
 * último dia do mês). Dia início > dia fim: atravessa o mês (26 a 25). Se hoje ficar fora (ex.: ciclo 1 a 20
 * e hoje dia 25), vale o próximo ciclo.
 */
export function cicloAtual(hoje: Date, diaInicio: number, diaFim: number): Ciclo {
  const h = semHora(hoje);
  const di = Math.min(31, Math.max(1, Math.floor(diaInicio) || 1));
  const df = Math.min(31, Math.max(1, Math.floor(diaFim) || 31));
  const montar = (ano: number, mes: number): Ciclo => {
    const ini = new Date(ano, mes, Math.min(di, ultimoDia(ano, mes)));
    const mf = di <= df ? mes : mes + 1;
    const af = ano + Math.floor(mf / 12), mfn = ((mf % 12) + 12) % 12;
    return { inicio: ini, fim: new Date(af, mfn, Math.min(df, ultimoDia(af, mfn))) };
  };
  for (const k of [-1, 0, 1]) {
    const c = montar(h.getFullYear(), h.getMonth() + k);
    if (h >= c.inicio && h <= c.fim) return c;
  }
  // hoje entre dois ciclos (ex.: 1 a 20 e hoje é 25): o próximo
  const prox = montar(h.getFullYear(), h.getMonth() + 1);
  return prox;
}

/** Lê "25/12, 01/01, 24/12/2026": dd/mm vale todo ano; dd/mm/aaaa só naquele ano. */
export function lerDiasSemCobranca(texto: string): (d: Date) => boolean {
  const todoAno = new Set<string>(), datas = new Set<string>();
  for (const p of String(texto ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(p);
    if (!m) continue;
    const dd = m[1].padStart(2, '0'), mm = m[2].padStart(2, '0');
    if (m[3]) datas.add(`${m[3].length === 2 ? `20${m[3]}` : m[3]}-${mm}-${dd}`); else todoAno.add(`${mm}-${dd}`);
  }
  return (d: Date) => {
    const mm = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
    return todoAno.has(`${mm}-${dd}`) || datas.has(`${d.getFullYear()}-${mm}-${dd}`);
  };
}

/** Dias de cobrança entre duas datas (inclusive): tira domingo, sábado (se não cobra) e os dias sem cobrança. */
export function diasDeCobranca(de: Date, ate: Date, sabado: boolean, semCobranca: (d: Date) => boolean): number {
  let n = 0;
  for (let d = semHora(de); d <= semHora(ate); d.setDate(d.getDate() + 1)) {
    const dow = d.getDay();
    if (dow === 0 || (dow === 6 && !sabado) || semCobranca(d)) continue;
    n++;
  }
  return n;
}

export interface CicloCalculado {
  inicio: Date; fim: Date;
  diasCiclo: number;      // dias de cobrança no ciclo inteiro
  diasRestantes: number;  // de hoje (inclusive) até o fim
  tirados: number;        // dias do calendário que não contam (domingos, sábados, feriados)
}

/** Ciclo da configuração "Equipe: ..." com os dias de cobrança contados. */
export function calcularCiclo(cfg: Record<string, string>, hoje: Date): CicloCalculado {
  const v = (k: string) => valorEquipe(cfg, k);
  const c = cicloAtual(hoje, parseInt(v('Equipe: ciclo começa no dia'), 10), parseInt(v('Equipe: ciclo termina no dia'), 10));
  const sab = v('Equipe: cobra aos sábados').toUpperCase() === 'SIM';
  const sem = lerDiasSemCobranca(v('Equipe: dias sem cobrança no ciclo'));
  const total = Math.round((semHora(c.fim).getTime() - semHora(c.inicio).getTime()) / 86400000) + 1;
  const diasCiclo = diasDeCobranca(c.inicio, c.fim, sab, sem);
  const desde = semHora(hoje) > c.inicio ? semHora(hoje) : c.inicio;
  return { inicio: c.inicio, fim: c.fim, diasCiclo, diasRestantes: diasDeCobranca(desde, c.fim, sab, sem), tirados: total - diasCiclo };
}

export interface ResumoCobertura {
  inadimplentes: number; cobertos: number; faltam: number; pctCoberto: number;
  capacidadeDia: number; operadores: number; diasParaCobrir: number;
  diasCiclo: number; diasRestantes: number;
  dentroDaMeta: boolean; operadoresNecessarios: number;
  necessarioDia: number;          // faltam ÷ dias restantes (equipe toda)
  necessarioPorOperador: number;  // faltam ÷ operadores ÷ dias restantes
  sobraDia: number;               // capacidade − necessário (negativo = falta)
}

/**
 * Contas do plano dentro do ciclo: os que ainda faltam receber ligação no ciclo, divididos pelos dias de
 * cobrança que ainda restam. Por isso a lista do dia acompanha a carteira e o calendário.
 */
export function calcularCobertura(
  inadimplentes: number, cobertos: number, capacidadeDia: number, operadores: number,
  diasCiclo: number, diasRestantes: number,
  listaDia?: number,   // quanto a equipe recebe por dia de fato (PELA CARTEIRA pode ser menos que a capacidade)
): ResumoCobertura {
  const cap = Math.max(0, capacidadeDia);
  const faltam = Math.max(0, inadimplentes - cobertos);
  const rest = Math.max(1, Math.floor(diasRestantes) || 1);
  const ritmo = listaDia !== undefined ? Math.max(0, Math.min(cap, listaDia)) : cap;
  const dias = ritmo > 0 ? Math.ceil(faltam / ritmo) : 0;
  const porOp = operadores > 0 && cap > 0 ? cap / operadores : 0;
  const necDia = faltam > 0 ? Math.ceil(faltam / rest) : 0;
  return {
    inadimplentes, cobertos: Math.min(cobertos, inadimplentes), faltam,
    pctCoberto: inadimplentes ? Math.min(100, (cobertos / inadimplentes) * 100) : 100,
    capacidadeDia: cap, operadores, diasParaCobrir: dias,
    diasCiclo: Math.max(0, Math.floor(diasCiclo)), diasRestantes: rest,
    dentroDaMeta: faltam === 0 || (ritmo > 0 && dias <= rest),
    operadoresNecessarios: porOp > 0 ? Math.max(1, Math.ceil(faltam / (rest * porOp))) : 0,
    necessarioDia: necDia,
    necessarioPorOperador: quantidadePelaCarteira(faltam, operadores, rest),
    sobraDia: cap - necDia,
  };
}
