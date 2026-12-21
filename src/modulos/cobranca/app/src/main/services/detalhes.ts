// ============================================================
// DETALHE DOS CARDS DA CARTEIRA (supervisão): os títulos e clientes por trás de cada número
// ============================================================
import { consultar, docHist, SO_EM_ATRASO, COBRANCA_VALIDA } from '../db';
import type { DetalheCarteira, LinhaDetalhe, Titulo, TipoDetalhe } from '../../shared/types';
import { montarPainel } from '../core/painel';
import { codPadrao, fmtData } from '../core/regras';
import { EXPR_RECEBIDO, origemTipoRecebimento, sqlDocsAbertos, sqlRecebidas, sqlRecebidasComCliente } from '../erp';
import { lerEntrada } from './painel';
import { exigirSupervisor } from './usuarios';

const TITULOS: Record<TipoDetalhe, string> = {
  TOTAL: 'Total a receber', VENCIDO: 'Total vencido', AVENCER: 'A vencer', MAIS90: 'Perda estimada (+90 dias)', MAIOR: 'Maior devedor',
  ACORDO: 'Em acordo', NEGOCIACAO: 'Em negociação', VENCEHOJE: 'Vence hoje', PROX7: 'Próximos 7 dias',
  REC_HOJE: 'Recebido hoje', REC_MES: 'Recebido no mês', REC_COBRANCA: 'Recebido após cobrança (mês)',
};
const isoBR = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export async function detalheCarteira(tipo: TipoDetalhe, empresa: string): Promise<DetalheCarteira> {
  exigirSupervisor();
  if (!(tipo in TITULOS)) throw new Error('Indicador desconhecido.');
  const emp = txt(empresa);
  const titulo = TITULOS[tipo] + (emp ? ` · ${emp}` : '');
  if (tipo.startsWith('REC_')) return { titulo, recebidos: true, empresa: emp, ...(await recebidos(tipo, emp)) };

  const entrada = await lerEntrada();
  if (emp) entrada.titulos = entrada.titulos.filter((t) => (t.base ?? '') === emp);
  const filtro = tipo === 'ACORDO' ? 'ACORDO' : tipo === 'NEGOCIACAO' ? 'NEGOCIACAO' : 'TODOS';
  const r = montarPainel(entrada, filtro, new Date(), false);
  const passa: (t: Titulo) => boolean = {
    TOTAL: () => true,
    VENCIDO: (t: Titulo) => t.faixa.startsWith('VENCIDO'),
    AVENCER: (t: Titulo) => t.faixa === 'A VENCER' || t.faixa === 'PRÓXIMOS 7' || t.faixa === 'VENCE HOJE',
    MAIS90: (t: Titulo) => t.faixa === 'VENCIDO +90',
    MAIOR: () => true,
    ACORDO: () => true, NEGOCIACAO: () => true,
    VENCEHOJE: (t: Titulo) => t.faixa === 'VENCE HOJE',
    PROX7: (t: Titulo) => t.faixa === 'PRÓXIMOS 7',
  }[tipo as Exclude<TipoDetalhe, 'REC_HOJE' | 'REC_MES' | 'REC_COBRANCA'>];
  let clientes = r.clientes;
  if (tipo === 'MAIOR' && clientes.length) {
    const maior = clientes.reduce((a, b) => (b.totalAtual > a.totalAtual ? b : a));
    clientes = [maior];
  }
  const linhas: LinhaDetalhe[] = [];
  for (const c of clientes) {
    for (const t of c.titulos) {
      if (!passa(t)) continue;
      linhas.push({
        codigo: c.codigo, cliente: c.nome, empresa: t.base ?? '', documento: t.documento, vencimento: isoBR(t.vencimento), dias: t.dias,
        valor: t.valor, juros: t.juros, multa: t.multa, valorAtual: t.valorAtual,
        situacao: t.situacao && t.situacao !== '-' ? t.situacao : '', operador: t.ultUsuario && t.ultUsuario !== '-' ? t.ultUsuario : '', dataPagamento: '',
      });
    }
  }
  return { titulo, recebidos: false, empresa: emp, linhas };
}

async function recebidos(tipo: TipoDetalhe, emp: string): Promise<{ linhas: LinhaDetalhe[]; aviso?: string }> {
  const hoje = new Date();
  const ini = tipo === 'REC_HOJE' ? new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()) : new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fim = tipo === 'REC_HOJE' ? new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 1) : new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const abertos = await sqlDocsAbertos();
  const soCobrados = tipo === 'REC_COBRANCA' ? `
        AND R.[Doc] IN (SELECT DISTINCT ${docHist('H')} FROM dbo.Cob_Historico H
                        WHERE ISNULL(H.Documento,'') <> '' AND H.Tipo = 'REGISTRO')
        AND NOT EXISTS (SELECT 1 FROM ${abertos} AS C WHERE C.[Doc] = R.[Doc])` : '';
  const montar = (fonte: string, comCliente: boolean) => `
      SELECT R.[Base], R.[Doc], R.[DataPag], R.[DataVen], ${EXPR_RECEBIDO} AS V, R.[TipoRec],
             ${comCliente ? 'R.[Codigo], R.[Nome_Fanta],' : ''}
             U.Usuario, U.CodCliente, U.Cliente
      FROM ${fonte} AS R
      OUTER APPLY (SELECT TOP 1 LTRIM(RTRIM(H.Usuario)) AS Usuario, H.CodCliente, H.Cliente FROM dbo.Cob_Historico H
                   WHERE H.Tipo = 'REGISTRO' AND ${docHist('H')} = R.[Doc] ${SO_EM_ATRASO('R')} ${COBRANCA_VALIDA('H', 'R')}
                   ORDER BY H.DataHora DESC, H.Id DESC) U
      WHERE R.[DataPag] >= @ini AND R.[DataPag] < @fim ${emp ? 'AND R.[Base] = @emp' : ''} ${soCobrados}
      ORDER BY R.[DataPag] DESC`;
  type L = { TipoRec?: string | null; Base: string; Doc: string; DataPag: Date; DataVen: Date | null; V: number; Codigo?: string; Nome_Fanta?: string; Usuario: string | null; CodCliente: string | null; Cliente: string | null };
  let rows: L[];
  let aviso: string | undefined;
  try {
    rows = await consultar<L>(montar(await sqlRecebidasComCliente(), true), { ini, fim, emp });
  } catch {
    // base sem a coluna Codigo em Contas Recebidas: mostra o cliente pelo histórico de cobrança
    rows = await consultar<L>(montar(await sqlRecebidas(), false), { ini, fim, emp });
    aviso = 'Os títulos sem cobrança registrada aparecem sem o nome do cliente (a tabela de recebidas do ERP não informou o cliente).';
  }
  if (rows.length && rows.every((x) => !txt(x.TipoRec))) {
    aviso = [aviso, `Tipo de recebimento: não achei a coluna na tabela Contas Recebidas (${await origemTipoRecebimento()}).`].filter(Boolean).join(' ');
  }
  return {
    aviso,
    linhas: rows.map((x) => ({
      codigo: x.Codigo ? txt(x.Codigo) : x.CodCliente ? codPadrao(x.CodCliente) : '',
      cliente: txt(x.Nome_Fanta) || txt(x.Cliente) || '-',
      empresa: txt(x.Base), documento: txt(x.Doc), vencimento: x.DataVen ? fmtData(new Date(x.DataVen)) : '',
      dias: x.DataVen ? Math.round((new Date(x.DataPag).setHours(0, 0, 0, 0) - new Date(x.DataVen).setHours(0, 0, 0, 0)) / 86400000) : 0,
      valor: Number(x.V) || 0, juros: 0, multa: 0, valorAtual: Number(x.V) || 0,
      situacao: '', operador: txt(x.Usuario), dataPagamento: fmtData(new Date(x.DataPag)), tipoRecebimento: txt(x.TipoRec),
    })),
  };
}
