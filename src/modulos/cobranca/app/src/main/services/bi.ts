// ============================================================
// BI DA COBRANÇA (supervisão): carteira, inadimplência no tempo, recebido x recuperado,
// previsão de recebimento e quem concentra o risco. Só dados da cobrança (não é BI financeiro).
// ============================================================
import { consultar, docHist, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import { EXPR_RECEBIDO, basesErp, sqlReceber, sqlRecebidas } from '../erp';
import { codPadrao, dataSemHora } from '../core/regras';
import { lerConfiguracao } from './configuracoes';
import { exigirSupervisor } from './usuarios';
import { mapaVendedores } from './cadVendedores';
import { acompanharAcordos } from './acordos';
import { classificadorAgenda } from './desempenho';
import type { DadosBI } from '../../shared/types';

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const r2 = (v: number) => Math.round(v * 100) / 100;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotMes = (d: Date) => `${MESES[d.getMonth()]}/${String(d.getFullYear()).slice(2)}`;
const ddmm = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

export async function dadosBI(empresa: string): Promise<DadosBI> {
  exigirSupervisor();
  const bases = (await basesErp()).filter((b) => b.ativa);
  const emp = bases.some((b) => b.nome === empresa) ? empresa : '';
  const filtroR = emp ? 'AND R.[Base] = @emp' : '';
  const [receber, recebidas, cfg] = await Promise.all([sqlReceber(), sqlRecebidas(), lerConfiguracao('METAS')]);
  const janela = Math.max(1, Math.round(num(cfg['Dias para atribuir o recebimento ao operador']) || 30));
  const hoje = dataSemHora(new Date());
  const ini12 = new Date(hoje.getFullYear(), hoje.getMonth() - 11, 1);
  const fimMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const iniMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const valorR = EXPR_RECEBIDO.replace(/\[/g, 'R.[');

  // ---------- carteira por faixa ----------
  const [faixas, porEmpresa, topCli, topVend, mensal, inad, prazo, aVencer, hist] = await Promise.all([
    consultar<{ Faixa: string; Valor: number; Clientes: number; Titulos: number }>(`
      SELECT X.Faixa, SUM(X.ValPre) AS Valor, COUNT(DISTINCT X.Codigo) AS Clientes, COUNT(*) AS Titulos FROM (
        SELECT R.ValPre, R.Codigo, CASE
          WHEN DATEDIFF(day, R.DataVen, @hoje) <= 0 THEN 'A VENCER'
          WHEN DATEDIFF(day, R.DataVen, @hoje) <= 30 THEN '1-30'
          WHEN DATEDIFF(day, R.DataVen, @hoje) <= 60 THEN '31-60'
          WHEN DATEDIFF(day, R.DataVen, @hoje) <= 90 THEN '61-90'
          ELSE '+90' END AS Faixa
        FROM ${receber} AS R WHERE 1 = 1 ${filtroR}) X
      GROUP BY X.Faixa`, { hoje, emp }),
    consultar<{ Base: string; Vencido: number; Total: number }>(`
      SELECT R.Base, SUM(CASE WHEN R.DataVen < @hoje THEN R.ValPre ELSE 0 END) AS Vencido, SUM(R.ValPre) AS Total
      FROM ${receber} AS R GROUP BY R.Base`, { hoje }),
    consultar<{ Codigo: string; Nome: string; Vencido: number; MaiorAtraso: number; Titulos: number }>(`
      SELECT TOP 10 R.Codigo, MAX(R.Nome_Fanta) AS Nome, SUM(R.ValPre) AS Vencido, MAX(DATEDIFF(day, R.DataVen, @hoje)) AS MaiorAtraso, COUNT(*) AS Titulos
      FROM ${receber} AS R WHERE R.DataVen < @hoje ${filtroR}
      GROUP BY R.Codigo ORDER BY SUM(R.ValPre) DESC`, { hoje, emp }),
    consultar<{ Base: string; Vendedor: string; Vencido: number; Clientes: number }>(`
      SELECT R.Base, R.Vendedor, SUM(R.ValPre) AS Vencido, COUNT(DISTINCT R.Codigo) AS Clientes
      FROM ${receber} AS R WHERE R.DataVen < @hoje ${filtroR}
      GROUP BY R.Base, R.Vendedor`, { hoje, emp }),
    // recebido por mês e quanto disso veio depois de cobrança (mesma regra do card "Recuperado")
    consultar<{ Ano: number; Mes: number; Recebido: number; Recuperado: number }>(`
      SELECT YEAR(X.DataPag) AS Ano, MONTH(X.DataPag) AS Mes, SUM(X.V) AS Recebido,
             SUM(CASE WHEN X.Cobrado = 1 THEN X.V ELSE 0 END) AS Recuperado
      FROM (
        SELECT R.[DataPag], ${valorR} AS V,
               CASE WHEN EXISTS (
                 SELECT 1 FROM dbo.Cob_Historico H
                 WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   AND H.DataHora < DATEADD(day, 1, CAST(R.[DataPag] AS DATE))
                   AND H.DataHora >= DATEADD(day, -@janela, CAST(R.[DataPag] AS DATE))) THEN 1 ELSE 0 END AS Cobrado
        FROM ${recebidas} AS R
        WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim ${filtroR}
      ) X
      GROUP BY YEAR(X.DataPag), MONTH(X.DataPag)`, { ini: ini12, fim: fimMes, janela, emp }),
    // vencido em aberto no fim de cada mês: o que ainda está aberto + o que foi pago depois daquele dia
    consultar<{ Ano: number; Mes: number; Vencido: number }>(`
      WITH M AS (
        SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5
        UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11),
      F AS (SELECT CASE WHEN n = 0 THEN @hoje ELSE DATEADD(month, 1 - n, @iniMes) END AS Corte, DATEADD(month, -n, @iniMes) AS Ref FROM M)
      SELECT YEAR(F.Ref) AS Ano, MONTH(F.Ref) AS Mes,
             ISNULL((SELECT SUM(R.ValPre) FROM ${receber} AS R WHERE R.DataVen < F.Corte ${filtroR}), 0)
           + ISNULL((SELECT SUM(R.ValPre) FROM ${recebidas} AS R WHERE R.DataVen < F.Corte AND R.DataPag >= F.Corte ${filtroR}), 0) AS Vencido
      FROM F`, { hoje, iniMes, emp }),
    // prazo médio: dias entre o vencimento e o pagamento dos títulos pagos no mês
    consultar<{ Dias: number | null; Qtd: number }>(`
      SELECT AVG(CAST(DATEDIFF(day, R.DataVen, R.DataPag) AS FLOAT)) AS Dias, COUNT(*) AS Qtd
      FROM ${recebidas} AS R WHERE R.DataPag >= @ini AND R.DataPag < @fim ${filtroR}`, { ini: iniMes, fim: fimMes, emp }),
    consultar<{ DataVen: Date; Valor: number }>(`
      SELECT CAST(R.DataVen AS DATE) AS DataVen, SUM(R.ValPre) AS Valor FROM ${receber} AS R
      WHERE R.DataVen >= @hoje AND R.DataVen < @ate ${filtroR} GROUP BY CAST(R.DataVen AS DATE)`, { hoje, ate: new Date(hoje.getTime() + 35 * 86400000), emp }),
    // promessas em aberto: último registro do título marcando uma data à frente
    consultar<{ DataPrevista: Date; Valor: number; ResultadoContato: string; Situacao: string }>(`
      SELECT CAST(H.DataPrevista AS DATE) AS DataPrevista, R.ValPre AS Valor, H.ResultadoContato, H.Situacao
      FROM dbo.Cob_Historico H
      INNER JOIN ${receber} AS R ON R.Doc = ${docHist('H')}
      WHERE H.Tipo IN ('REGISTRO', 'AGENDA') AND H.DataPrevista >= @hoje AND H.DataPrevista < @ate ${filtroR}
        AND H.Id = (SELECT MAX(H2.Id) FROM dbo.Cob_Historico H2 WHERE H2.Tipo IN ('REGISTRO', 'AGENDA') AND ${docHist('H2')} = ${docHist('H')})`,
    { hoje, ate: new Date(hoje.getTime() + 35 * 86400000), emp }),
  ]);

  // ---------- montagem ----------
  const ORDEM = ['A VENCER', '1-30', '31-60', '61-90', '+90'];
  const carteira = ORDEM.map((f) => { const l = faixas.find((x) => x.Faixa === f); return { faixa: f, valor: r2(num(l?.Valor)), clientes: num(l?.Clientes), titulos: num(l?.Titulos) }; });
  const total = carteira.reduce((s, x) => s + x.valor, 0);
  const vencido = carteira.filter((x) => x.faixa !== 'A VENCER').reduce((s, x) => s + x.valor, 0);

  const meses: DadosBI['meses'] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
    const m = mensal.find((x) => num(x.Ano) === d.getFullYear() && num(x.Mes) === d.getMonth() + 1);
    const v = inad.find((x) => num(x.Ano) === d.getFullYear() && num(x.Mes) === d.getMonth() + 1);
    meses.push({ mes: rotMes(d), recebido: r2(num(m?.Recebido)), recuperado: r2(num(m?.Recuperado)), vencido: r2(num(v?.Vencido)) });
  }
  const atual = meses[meses.length - 1];

  // previsão: 5 semanas a partir de hoje
  const semanas = [0, 1, 2, 3, 4].map((i) => {
    const de = new Date(hoje.getTime() + i * 7 * 86400000);
    const ate = new Date(de.getTime() + 6 * 86400000);
    return { de, ate, rotulo: `${ddmm(de)} a ${ddmm(ate)}`, aVencer: 0, promessas: 0, acordos: 0 };
  });
  const naSemana = (d: Date) => semanas.find((s) => d.getTime() >= s.de.getTime() && d.getTime() <= s.ate.getTime() + 86399999);
  for (const l of aVencer) { const s = naSemana(dataSemHora(new Date(l.DataVen))); if (s) s.aVencer += num(l.Valor); }
  const tipo = await classificadorAgenda();
  for (const l of hist) {
    if (tipo(l.ResultadoContato, l.Situacao) !== 'PROMESSA') continue;
    const s = naSemana(dataSemHora(new Date(l.DataPrevista))); if (s) s.promessas += num(l.Valor);
  }
  const acs = await acompanharAcordos().catch(() => []);
  for (const a of acs) {
    if (emp && a.empresa && a.empresa !== emp) continue;
    for (const p of a.parcelas) {
      if (p.status === 'PAGA') continue;
      const [dd, mm, aa] = p.vencimento.split('/').map(Number);
      const s = naSemana(new Date(aa, mm - 1, dd)); if (s) s.acordos += Math.max(0, p.valor - p.pago);
    }
  }

  // vendedores: código do ERP -> nome do cadastro
  const vend = await mapaVendedores().catch(() => new Map<string, { nome: string }>());
  const porVend = new Map<string, { vencido: number; clientes: number }>();
  for (const l of topVend) {
    const nome = vend.get(`${txt(l.Base)}|${txt(l.Vendedor)}`)?.nome ?? (txt(l.Vendedor) ? `Vendedor ${txt(l.Vendedor)} (${txt(l.Base)})` : 'Sem vendedor');
    const o = porVend.get(nome) ?? { vencido: 0, clientes: 0 };
    o.vencido += num(l.Vencido); o.clientes += num(l.Clientes);
    porVend.set(nome, o);
  }

  return {
    empresa: emp, empresas: bases.map((b) => b.nome),
    kpis: {
      carteira: r2(total), vencido: r2(vencido), pctVencido: total > 0 ? (vencido / total) * 100 : 0,
      recebidoMes: atual.recebido, recuperadoMes: atual.recuperado, pctRecuperado: atual.recebido > 0 ? (atual.recuperado / atual.recebido) * 100 : 0,
      prazoMedio: prazo[0]?.Dias === null || prazo[0]?.Dias === undefined ? null : Math.round(num(prazo[0].Dias)), pagosMes: num(prazo[0]?.Qtd),
      clientesVencidos: carteira.filter((x) => x.faixa !== 'A VENCER').reduce((s, x) => s + x.clientes, 0),
    },
    carteira, meses,
    previsao: semanas.map((s) => ({ semana: s.rotulo, aVencer: r2(s.aVencer), promessas: r2(s.promessas), acordos: r2(s.acordos) })),
    porEmpresa: porEmpresa.map((l) => ({ empresa: txt(l.Base), vencido: r2(num(l.Vencido)), total: r2(num(l.Total)) })),
    topClientes: topCli.map((l) => ({ codigo: codPadrao(l.Codigo), cliente: txt(l.Nome), vencido: r2(num(l.Vencido)), maiorAtraso: num(l.MaiorAtraso), titulos: num(l.Titulos) })),
    topVendedores: [...porVend].map(([vendedor, o]) => ({ vendedor, vencido: r2(o.vencido), clientes: o.clientes })).sort((a, b) => b.vencido - a.vencido).slice(0, 10),
    janelaDias: janela,
  };
}
