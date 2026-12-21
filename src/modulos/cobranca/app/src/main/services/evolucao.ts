// ============================================================
// EVOLUÇÃO DESDE O INÍCIO (supervisão)
// Mostra ao dono da empresa como a cobrança estava antes de usar o sistema e como ficou:
// vencido e +90 em aberto no fim de cada período, recebido de títulos vencidos, recuperado
// pela cobrança e a atividade da equipe (registros, clientes contatados, acordos).
// O "antes" é refeito pelo próprio ERP: o vencido de um dia passado = o que ainda está em aberto
// e já vencia naquele dia + o que vencia naquele dia e foi pago depois.
// ============================================================
import { consultar, docHist, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import { EXPR_RECEBIDO, basesErp, sqlReceber, sqlRecebidas } from '../erp';
import { addDias, codPadrao, dataSemHora, fmtData, lerData, round2 } from '../core/regras';
import { lerConfiguracao, lerValorSistema, gravarValorSistema } from './configuracoes';
import { exigirSupervisor } from './usuarios';
import { auditar } from './auditoria';
import type { DadosEvolucao, PeriodoEvolucao } from '../../shared/evolucao';

const CHAVE_INICIO = 'Evolução: início do uso do sistema';
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const ddmm = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Dia em que a empresa começou a usar o sistema: o definido pelo supervisor ou o primeiro registro de cobrança. */
async function lerInicio(): Promise<{ inicio: Date; definido: boolean }> {
  const salvo = lerData(await lerValorSistema(CHAVE_INICIO).catch(() => ''));
  if (salvo) return { inicio: dataSemHora(salvo), definido: true };
  const r = await consultar<{ D: Date | null }>("SELECT MIN(DataHora) AS D FROM dbo.Cob_Historico WHERE Tipo = 'REGISTRO'").catch(() => []);
  return { inicio: dataSemHora(r[0]?.D ? new Date(r[0].D) : new Date()), definido: false };
}

/** Supervisor define (ou limpa, com '') o dia de início do uso. */
export async function salvarInicio(texto: string): Promise<string> {
  const s = exigirSupervisor();
  const t = String(texto ?? '').trim();
  if (!t) {
    await gravarValorSistema(CHAVE_INICIO, '');
    return 'Início do uso volta a ser o dia do primeiro registro de cobrança.';
  }
  const d = lerData(t);
  if (!d) throw new Error('Data inválida. Use dd/mm/aaaa.');
  if (d.getTime() > Date.now()) throw new Error('A data de início não pode estar no futuro.');
  await gravarValorSistema(CHAVE_INICIO, fmtData(d));
  void auditar('EVOLUÇÃO', `início do uso definido em ${fmtData(d)}`, true, '', s.nome);
  return `Início do uso definido em ${fmtData(d)}.`;
}

interface Periodo { de: Date; ate: Date; fase: 'ANTES' | 'DEPOIS'; rotulo: string }   // ate = dia seguinte ao último (exclusivo)

/** Semanas (até 120 dias de uso) ou meses, com um trecho antes do início para comparar. */
function montarPeriodos(inicio: Date, hoje: Date): { granularidade: 'SEMANA' | 'MES'; periodos: Periodo[] } {
  const amanha = addDias(hoje, 1);
  const dias = Math.round((hoje.getTime() - inicio.getTime()) / 86400000);
  const periodos: Periodo[] = [];
  if (dias < 120) {
    // 8 semanas antes do início + semanas desde o início (a última termina hoje)
    for (let k = 8; k >= 1; k--) {
      const de = addDias(inicio, -7 * k);
      periodos.push({ de, ate: addDias(de, 7), fase: 'ANTES', rotulo: ddmm(de) });
    }
    for (let de = inicio; de.getTime() < amanha.getTime(); de = addDias(de, 7)) {
      const ate = addDias(de, 7);
      periodos.push({ de, ate: ate.getTime() > amanha.getTime() ? amanha : ate, fase: 'DEPOIS', rotulo: ddmm(de) });
    }
    return { granularidade: 'SEMANA', periodos };
  }
  // meses: 3 antes do mês do início + desde o mês do início (o mês do início já conta como "depois")
  const mesIni = new Date(inicio.getFullYear(), inicio.getMonth(), 1);
  for (let d = new Date(mesIni.getFullYear(), mesIni.getMonth() - 3, 1); d.getTime() <= hoje.getTime(); d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const fim = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    periodos.push({ de: d, ate: fim.getTime() > amanha.getTime() ? amanha : fim, fase: d.getTime() < mesIni.getTime() ? 'ANTES' : 'DEPOIS', rotulo: `${MESES[d.getMonth()]}/${String(d.getFullYear()).slice(2)}` });
  }
  return { granularidade: 'MES', periodos };
}

export async function evolucaoUso(empresa: string): Promise<DadosEvolucao> {
  exigirSupervisor();
  return calcularEvolucao(empresa);
}

/** Mesmo cálculo, sem exigir login (usado pelo e-mail automático do resultado do mês). */
export async function calcularEvolucao(empresa: string): Promise<DadosEvolucao> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  const emp = bases.some((b) => b.nome === empresa) ? empresa : '';
  const filtroR = emp ? 'AND R.[Base] = @emp' : '';
  const [receber, recebidas, cfg, ini] = await Promise.all([sqlReceber(), sqlRecebidas(), lerConfiguracao('METAS'), lerInicio()]);
  const janela = Math.max(1, Math.round(num(cfg['Dias para atribuir o recebimento ao operador']) || 30));
  const hoje = dataSemHora(new Date());
  const inicio = ini.inicio.getTime() > hoje.getTime() ? hoje : ini.inicio;
  const { granularidade, periodos } = montarPeriodos(inicio, hoje);
  const primeiro = periodos[0].de;
  const antes90 = addDias(inicio, -90);
  const desde = primeiro.getTime() < antes90.getTime() ? primeiro : antes90;
  const amanha = addDias(hoje, 1);

  // ---------- vencido e +90 em aberto em cada corte (fim de período, início do uso e hoje) ----------
  // corte = primeiro dia depois do período; no período atual, hoje (o que vence hoje ainda não está vencido)
  const cortes = [...periodos.map((p) => (p.ate.getTime() >= amanha.getTime() ? hoje : p.ate)), inicio, hoje];
  const prmC: Record<string, unknown> = { emp };
  const valores = cortes.map((c, i) => { prmC[`c${i}`] = c; return `(${i}, @c${i})`; }).join(', ');
  const emAberto = await consultar<{ K: number; Vencido: number; Mais90: number }>(`
    SELECT C.K,
      ISNULL((SELECT SUM(R.ValPre) FROM ${receber} AS R WHERE R.DataVen < C.Corte ${filtroR}), 0)
    + ISNULL((SELECT SUM(R.ValPre) FROM ${recebidas} AS R WHERE R.DataVen < C.Corte AND R.DataPag >= C.Corte ${filtroR}), 0) AS Vencido,
      ISNULL((SELECT SUM(R.ValPre) FROM ${receber} AS R WHERE R.DataVen < DATEADD(day, -90, C.Corte) ${filtroR}), 0)
    + ISNULL((SELECT SUM(R.ValPre) FROM ${recebidas} AS R WHERE R.DataVen < DATEADD(day, -90, C.Corte) AND R.DataPag >= C.Corte ${filtroR}), 0) AS Mais90
    FROM (VALUES ${valores}) AS C(K, Corte)`, prmC);
  const aberto = (k: number) => emAberto.find((x) => num(x.K) === k);

  // ---------- recebido de títulos vencidos e recuperado pela cobrança, por dia ----------
  const valorR = EXPR_RECEBIDO.replace(/\[/g, 'R.[');
  const [pagos, regs, acs, vencHoje] = await Promise.all([
    consultar<{ D: Date; Rec: number; Recup: number }>(`
      SELECT CAST(X.DataPag AS DATE) AS D, SUM(X.V) AS Rec, SUM(CASE WHEN X.Cobrado = 1 THEN X.V ELSE 0 END) AS Recup
      FROM (
        SELECT R.[DataPag], ${valorR} AS V,
               CASE WHEN EXISTS (
                 SELECT 1 FROM dbo.Cob_Historico H
                 WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                   AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))) THEN 1 ELSE 0 END AS Cobrado
        FROM ${recebidas} AS R
        WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim ${SO_EM_ATRASO('R')} ${filtroR}
      ) X
      GROUP BY CAST(X.DataPag AS DATE)`, { ini: desde, fim: amanha, janela, emp }),
    // atividade da equipe (o histórico não guarda a empresa: vale para todas)
    consultar<{ D: Date; CodCliente: string; N: number }>(`
      SELECT CAST(DataHora AS DATE) AS D, CodCliente, COUNT(*) AS N FROM dbo.Cob_Historico
      WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND DataHora < @fim AND ISNULL(CodCliente, '') <> ''
      GROUP BY CAST(DataHora AS DATE), CodCliente`, { ini: primeiro, fim: amanha }).catch(() => []),
    consultar<{ D: Date; N: number; V: number }>(`
      SELECT CAST(DataHora AS DATE) AS D, COUNT(*) AS N, SUM(TotalPagar) AS V FROM dbo.Cob_Acordos
      WHERE DataHora >= @ini AND DataHora < @fim GROUP BY CAST(DataHora AS DATE)`, { ini: primeiro, fim: amanha }).catch(() => []),
    consultar<{ Codigo: string }>(`SELECT DISTINCT R.Codigo FROM ${receber} AS R WHERE R.DataVen < @hoje ${filtroR}`, { hoje, emp }),
  ]);

  const noPeriodo = (d: Date) => periodos.findIndex((p) => d.getTime() >= p.de.getTime() && d.getTime() < p.ate.getTime());
  const linhas: PeriodoEvolucao[] = periodos.map((p, i) => ({
    rotulo: p.rotulo, de: fmtData(p.de), ate: fmtData(addDias(p.ate, -1)), fase: p.fase,
    vencido: round2(num(aberto(i)?.Vencido)), mais90: round2(num(aberto(i)?.Mais90)),
    recebidoVencido: 0, recuperado: 0, registros: 0, clientesContatados: 0, acordos: 0, valorAcordos: 0,
  }));
  let recAntes = 0, recDepois = 0, recupDepois = 0;
  for (const x of pagos) {
    const d = dataSemHora(new Date(x.D));
    const i = noPeriodo(d);
    if (i >= 0) { linhas[i].recebidoVencido += num(x.Rec); linhas[i].recuperado += num(x.Recup); }
    if (d.getTime() >= antes90.getTime() && d.getTime() < inicio.getTime()) recAntes += num(x.Rec);
    if (d.getTime() >= inicio.getTime()) { recDepois += num(x.Rec); recupDepois += num(x.Recup); }
  }
  const cliPorPeriodo = linhas.map(() => new Set<string>());
  const cliDepois = new Set<string>();
  let regsDepois = 0;
  for (const x of regs) {
    const d = dataSemHora(new Date(x.D));
    const cod = codPadrao(x.CodCliente);
    const i = noPeriodo(d);
    if (i >= 0) { linhas[i].registros += num(x.N); cliPorPeriodo[i].add(cod); }
    if (d.getTime() >= inicio.getTime()) { regsDepois += num(x.N); cliDepois.add(cod); }
  }
  cliPorPeriodo.forEach((s, i) => { linhas[i].clientesContatados = s.size; });
  let acDepois = 0, vAcDepois = 0;
  for (const x of acs) {
    const d = dataSemHora(new Date(x.D));
    const i = noPeriodo(d);
    if (i >= 0) { linhas[i].acordos += num(x.N); linhas[i].valorAcordos += num(x.V); }
    if (d.getTime() >= inicio.getTime()) { acDepois += num(x.N); vAcDepois += num(x.V); }
  }
  for (const l of linhas) { l.recebidoVencido = round2(l.recebidoVencido); l.recuperado = round2(l.recuperado); l.valorAcordos = round2(l.valorAcordos); }

  const dias = Math.round((hoje.getTime() - inicio.getTime()) / 86400000);
  const cliVencidos = new Set(vencHoje.map((x) => codPadrao(x.Codigo)));
  const semContato = [...cliVencidos].filter((c) => !cliDepois.has(c)).length;
  const kInicio = cortes.length - 2, kHoje = cortes.length - 1;
  return {
    inicio: fmtData(inicio), inicioDefinido: ini.definido, diasDeUso: dias, granularidade,
    empresa: emp, empresas: bases.map((b) => b.nome), janelaDias: janela,
    periodos: linhas,
    resumo: {
      vencidoInicio: round2(num(aberto(kInicio)?.Vencido)), vencidoHoje: round2(num(aberto(kHoje)?.Vencido)),
      mais90Inicio: round2(num(aberto(kInicio)?.Mais90)), mais90Hoje: round2(num(aberto(kHoje)?.Mais90)),
      recebidoMesAntes: round2(recAntes / 3),
      // desde o início, a cada 30 dias (com menos de 30 dias de uso, é o total do período)
      recebidoMesDepois: round2(dias >= 30 ? (recDepois * 30) / (dias + 1) : recDepois),
      recuperadoTotal: round2(recupDepois),
      registrosTotal: regsDepois, clientesContatadosTotal: cliDepois.size,
      acordosTotal: acDepois, valorAcordosTotal: round2(vAcDepois),
      clientesVencidosHoje: cliVencidos.size, clientesVencidosSemContato: semContato,
    },
  };
}
