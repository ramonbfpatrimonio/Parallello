// ============================================================
// RETORNO DO BANCO (CNAB 240 e CNAB 400)
// Lê o arquivo de retorno de cobrança que o banco disponibiliza, pega os boletos liquidados,
// acha o título pelo "seu número" (número do documento) e:
//   - marca o título como pago (sai da régua, da fila e do link do cliente),
//   - grava no histórico do cliente,
//   - entra na lista "Pagos no banco, falta baixar no ERP".
// A baixa no contas a receber do ERP continua sendo feita no ERP.
// ============================================================
import { consultar, executar } from '../db';
import type { LinhaRetorno, ResultadoRetorno } from '../../shared/types';
import { fmtData, fmtDataHora, moeda } from '../core/regras';
import { sqlDocsAbertos, sqlReceber } from '../erp';
import { exigirSessao, exigirSupervisor } from './usuarios';
import { auditar } from './auditoria';

export interface RegistroCnab {
  ocorrencia: string; seuNumero: string; nossoNumero: string; vencimento: Date | null; dataPagamento: Date | null; dataCredito: Date | null;
  valorTitulo: number; valorPago: number; juros: number;
}
export interface ArquivoCnab { layout: '240' | '400'; banco: string; registros: RegistroCnab[]; linhasIgnoradas: number }

/** Ocorrências de liquidação (pagamento) mais comuns: 06 liquidação, 07/08 liquidação por saldo/cartório, 15 em cartório, 17 após baixa. */
export const OCORRENCIAS_PAGAMENTO = new Set(['06', '07', '08', '15', '17']);

const corte = (l: string, ini: number, fim: number) => l.substring(ini - 1, fim);   // posições do manual (1 = primeira)
const valor = (t: string) => { const n = parseInt(t.replace(/\D/g, '') || '0', 10); return n / 100; };
const limpo = (t: string) => t.trim().replace(/^0+(?=\w)/, '');
function data8(t: string): Date | null {   // DDMMAAAA
  if (!/^\d{8}$/.test(t) || /^0+$/.test(t)) return null;
  const d = new Date(Number(t.slice(4)), Number(t.slice(2, 4)) - 1, Number(t.slice(0, 2)));
  return Number.isNaN(d.getTime()) ? null : d;
}
function data6(t: string): Date | null {   // DDMMAA
  if (!/^\d{6}$/.test(t) || /^0+$/.test(t)) return null;
  const a = Number(t.slice(4));
  return new Date(a < 70 ? 2000 + a : 1900 + a, Number(t.slice(2, 4)) - 1, Number(t.slice(0, 2)));
}

/** Lê o conteúdo do arquivo (texto, uma linha por registro). */
export function lerCnab(texto: string): ArquivoCnab {
  const linhas = texto.split(/\r?\n/).map((l) => l.replace(/\s+$/, (m) => m)).filter((l) => l.trim().length > 0);
  if (!linhas.length) throw new Error('O arquivo está vazio.');
  const tam = Math.max(...linhas.slice(0, 3).map((l) => l.length));
  if (tam >= 230 && tam <= 250) return lerCnab240(linhas);
  if (tam >= 390 && tam <= 410) return lerCnab400(linhas);
  throw new Error(`Não reconheci o layout (linhas com ${tam} caracteres). O arquivo de retorno de cobrança tem linhas de 240 ou 400 caracteres.`);
}

function lerCnab240(linhas: string[]): ArquivoCnab {
  const banco = corte(linhas[0], 1, 3);
  const registros: RegistroCnab[] = [];
  let ignoradas = 0;
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    if (corte(l, 8, 8) !== '3' || corte(l, 14, 14).toUpperCase() !== 'T') { if (corte(l, 8, 8) === '3' && corte(l, 14, 14).toUpperCase() !== 'U') ignoradas++; continue; }
    const u = linhas[i + 1] && corte(linhas[i + 1], 14, 14).toUpperCase() === 'U' ? linhas[i + 1] : '';
    registros.push({
      ocorrencia: corte(l, 16, 17),
      nossoNumero: limpo(corte(l, 38, 57)),
      seuNumero: corte(l, 59, 73).trim(),
      vencimento: data8(corte(l, 74, 81)),
      valorTitulo: valor(corte(l, 82, 96)),
      juros: u ? valor(corte(u, 18, 32)) : 0,
      valorPago: u ? valor(corte(u, 78, 92)) : 0,
      dataPagamento: u ? data8(corte(u, 138, 145)) : null,
      dataCredito: u ? data8(corte(u, 146, 153)) : null,
    });
  }
  return { layout: '240', banco, registros, linhasIgnoradas: ignoradas };
}

function lerCnab400(linhas: string[]): ArquivoCnab {
  const banco = corte(linhas[0], 77, 79);
  const registros: RegistroCnab[] = [];
  let ignoradas = 0;
  // posição do nosso número varia por banco
  const posNosso: Record<string, [number, number]> = { '237': [71, 82], '341': [63, 70], '001': [64, 80], '033': [63, 70], '104': [57, 73], '756': [63, 74], '748': [48, 62] };
  const [nn1, nn2] = posNosso[banco] ?? [63, 82];
  for (const l of linhas.slice(1)) {
    if (l[0] !== '1') { if (l[0] !== '9') ignoradas++; continue; }
    registros.push({
      ocorrencia: corte(l, 109, 110),
      dataPagamento: data6(corte(l, 111, 116)),
      seuNumero: corte(l, 117, 126).trim(),
      nossoNumero: limpo(corte(l, nn1, nn2)),
      vencimento: data6(corte(l, 147, 152)),
      valorTitulo: valor(corte(l, 153, 165)),
      valorPago: valor(corte(l, 254, 266)),
      juros: valor(corte(l, 267, 279)),
      dataCredito: data6(corte(l, 296, 301)),
    });
  }
  return { layout: '400', banco, registros, linhasIgnoradas: ignoradas };
}

/** Chave para comparar números de documento: só letras e números, sem zeros à esquerda. */
export const chaveNumero = (t: string) => String(t ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+(?=.)/, '');

/** Títulos em aberto indexados pelo número do documento do ERP (sem pontuação). */
async function indiceAbertos(): Promise<Map<string, { doc: string; codigo: string; nome: string; venc: Date | null; valor: number }[]>> {
  const r = await consultar<{ Doc: string; DocErp: string; Codigo: string; Nome_Fanta: string; DataVen: Date | null; ValPre: number; NroNF: string; NroParc: string }>(
    `SELECT R.Doc, R.DocErp, R.Codigo, R.Nome_Fanta, R.DataVen, R.ValPre, R.NroNF, R.NroParc FROM ${await sqlReceber()} AS R`);
  const m = new Map<string, { doc: string; codigo: string; nome: string; venc: Date | null; valor: number }[]>();
  const add = (k: string, v: { doc: string; codigo: string; nome: string; venc: Date | null; valor: number }) => { if (!k) return; const l = m.get(k) ?? []; if (!l.some((x) => x.doc === v.doc)) l.push(v); m.set(k, l); };
  for (const x of r) {
    const v = { doc: String(x.Doc), codigo: String(x.Codigo ?? ''), nome: String(x.Nome_Fanta ?? ''), venc: x.DataVen ? new Date(x.DataVen) : null, valor: Number(x.ValPre) || 0 };
    add(chaveNumero(x.DocErp), v);
    if (x.NroNF && x.NroParc) add(chaveNumero(`${x.NroNF}${x.NroParc}`), v);
  }
  return m;
}

const mesmoDia = (a: Date | null, b: Date | null) => !!a && !!b && a.toDateString() === b.toDateString();

/** Escolhe o título certo quando o número bate com mais de um (usa vencimento e valor). */
function escolher(cands: { doc: string; codigo: string; nome: string; venc: Date | null; valor: number }[], r: RegistroCnab) {
  if (cands.length <= 1) return cands[0];
  return cands.find((c) => mesmoDia(c.venc, r.vencimento) && Math.abs(c.valor - r.valorTitulo) < 0.01)
    ?? cands.find((c) => mesmoDia(c.venc, r.vencimento))
    ?? cands.find((c) => Math.abs(c.valor - r.valorTitulo) < 0.01);
}

export async function importarRetorno(nomeArquivo: string, conteudo: string): Promise<ResultadoRetorno> {
  const s = exigirSupervisor();
  const arq = lerCnab(String(conteudo ?? ''));
  const pagos = arq.registros.filter((r) => OCORRENCIAS_PAGAMENTO.has(r.ocorrencia) && r.valorPago > 0);
  const indice = pagos.length ? await indiceAbertos() : new Map();
  let novos = 0, repetidos = 0, achados = 0;
  const naoEncontrados: string[] = [];
  for (const r of pagos) {
    const dup = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Retorno
      WHERE ISNULL(SeuNumero,'') = @s AND ISNULL(NossoNumero,'') = @n AND DataPagamento = @d AND ValorPago = @v`,
      { s: r.seuNumero, n: r.nossoNumero, d: r.dataPagamento, v: r.valorPago });
    if ((dup[0]?.N ?? 0) > 0) { repetidos++; continue; }
    let c = escolher(indice.get(chaveNumero(r.seuNumero)) ?? [], r);
    if (!c && chaveNumero(r.seuNumero).length >= 5) {
      // o banco às vezes corta o número (10 posições): procura os que começam igual e confere vencimento e valor
      const k = chaveNumero(r.seuNumero);
      const parecidos = [...indice.entries()].filter(([x]) => x.startsWith(k)).flatMap(([, v]) => v)
        .filter((x) => mesmoDia(x.venc, r.vencimento) && Math.abs(x.valor - r.valorTitulo) < 0.01);
      if (parecidos.length === 1) c = parecidos[0];
    }
    await executar(`INSERT INTO dbo.Cob_Retorno (Arquivo, Banco, Layout, Usuario, Ocorrencia, SeuNumero, NossoNumero, Documento, CodCliente, Cliente, Vencimento, DataPagamento, DataCredito, ValorTitulo, ValorPago, Juros)
      VALUES (@a, @b, @l, @u, @o, @s, @n, @doc, @c, @cli, @venc, @d, @dc, @vt, @v, @j)`, {
      a: String(nomeArquivo || 'retorno').slice(0, 200), b: arq.banco, l: arq.layout, u: s.nome, o: r.ocorrencia, s: r.seuNumero, n: r.nossoNumero,
      doc: c?.doc ?? null, c: c?.codigo ?? null, cli: c?.nome ?? null, venc: r.vencimento, d: r.dataPagamento, dc: r.dataCredito, vt: r.valorTitulo, v: r.valorPago, j: r.juros,
    });
    novos++;
    if (c) {
      achados++;
      await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
        VALUES (GETDATE(), @c, @n, @d, @v, @o, 'PAGO NO BANCO', @u, 'RETORNO')`, {
        c: c.codigo, n: c.nome, d: c.doc, v: moeda(r.valorPago),
        o: `BOLETO PAGO ${moeda(r.valorPago)} EM ${r.dataPagamento ? fmtData(r.dataPagamento) : '?'} (RETORNO DO BANCO ${arq.banco}). AGUARDANDO BAIXA NO ERP.`, u: s.nome,
      });
    } else naoEncontrados.push(`${r.seuNumero || '(sem número)'} · ${moeda(r.valorPago)}`);
  }
  return {
    layout: arq.layout, banco: arq.banco, registros: arq.registros.length, pagos: pagos.length, novos, repetidos, encontrados: achados, naoEncontrados,
    outrasOcorrencias: arq.registros.length - pagos.length,
  };
}

const NOMES_BANCO: Record<string, string> = {
  '001': 'Banco do Brasil', '003': 'Banco da Amazônia', '004': 'Banco do Nordeste', '033': 'Santander', '041': 'Banrisul', '070': 'BRB',
  '077': 'Inter', '085': 'Ailos', '104': 'Caixa', '136': 'Unicred', '208': 'BTG', '237': 'Bradesco', '260': 'Nubank', '290': 'PagBank',
  '336': 'C6', '341': 'Itaú', '389': 'Mercantil', '422': 'Safra', '655': 'Votorantim', '745': 'Citibank', '748': 'Sicredi', '756': 'Sicoob',
};
export const nomeBanco = (cod: string | null | undefined): string => {
  const k = String(cod ?? '').replace(/\D/g, '').padStart(3, '0');
  return NOMES_BANCO[k] ?? (k !== '000' ? `banco ${k}` : 'banco');
};

/** Documentos pagos no banco nos últimos 30 dias (para parar de cobrar).
 *  O texto começa com "Liquidação <banco>:" — a tela usa essa parte como etiqueta do título. */
export async function docsPagosNoBanco(): Promise<Map<string, string>> {
  const r = await consultar<{ Documento: string; DataPagamento: Date; ValorPago: number; Banco: string | null }>(
    'SELECT Documento, DataPagamento, ValorPago, Banco FROM dbo.Cob_Retorno WHERE Documento IS NOT NULL AND ImportadoEm >= DATEADD(day, -30, GETDATE())').catch(() => []);
  const m = new Map<string, string>();
  for (const x of r) m.set(String(x.Documento).toUpperCase(), `Liquidação ${nomeBanco(x.Banco)}: boleto de ${moeda(Number(x.ValorPago))} pago em ${x.DataPagamento ? fmtData(new Date(x.DataPagamento)) : '?'} (retorno do banco)`);
  return m;
}

export async function listarRetorno(dias: number): Promise<LinhaRetorno[]> {
  exigirSessao();
  const r = await consultar<Record<string, any>>('SELECT TOP 3000 * FROM dbo.Cob_Retorno WHERE ImportadoEm >= DATEADD(day, -@d, GETDATE()) ORDER BY Id DESC', { d: Math.max(1, dias || 30) });
  const docs = [...new Set(r.map((x) => String(x.Documento ?? '').toUpperCase()).filter(Boolean))];
  const abertos = new Set<string>();
  if (docs.length) {
    const sub = await sqlDocsAbertos();
    for (let i = 0; i < docs.length; i += 900) {
      const p: Record<string, unknown> = {};
      const nomes = docs.slice(i, i + 900).map((d, j) => { p[`d${j}`] = d; return `@d${j}`; });
      (await consultar<{ Doc: string }>(`SELECT DISTINCT C.[Doc] FROM ${sub} AS C WHERE C.[Doc] IN (${nomes.join(',')})`, p)).forEach((x) => abertos.add(String(x.Doc).toUpperCase()));
    }
  }
  const d = (v: unknown) => (v ? fmtData(new Date(v as string)) : '');
  return r.map((x) => ({
    id: x.Id, importadoEm: fmtDataHora(new Date(x.ImportadoEm)), arquivo: String(x.Arquivo ?? ''), banco: String(x.Banco ?? ''), seuNumero: String(x.SeuNumero ?? ''), nossoNumero: String(x.NossoNumero ?? ''),
    documento: String(x.Documento ?? ''), codigo: String(x.CodCliente ?? ''), cliente: String(x.Cliente ?? ''), vencimento: d(x.Vencimento), dataPagamento: d(x.DataPagamento), dataCredito: d(x.DataCredito),
    valorTitulo: Number(x.ValorTitulo) || 0, valorPago: Number(x.ValorPago) || 0, juros: Number(x.Juros) || 0,
    situacao: !x.Documento ? 'NAO_ENCONTRADO' : abertos.has(String(x.Documento).toUpperCase()) ? 'FALTA_BAIXAR' : 'BAIXADO',
  }));
}

/** Boletos do retorno do banco ainda não baixados no ERP (aviso da Visão do dia). Esses NÃO passam pela
 *  confirmação nem pela tela "Baixar contas a receber": são baixados no ERP com o próprio arquivo de retorno
 *  e somem daqui sozinhos quando o ERP baixa. */
export async function retornoPendente(): Promise<{ titulos: number; valor: number; arquivos: string[] }> {
  const l = (await listarRetorno(60)).filter((x) => x.situacao === 'FALTA_BAIXAR');
  return { titulos: l.length, valor: Math.round(l.reduce((a, x) => a + x.valorPago, 0) * 100) / 100, arquivos: [...new Set(l.map((x) => x.arquivo).filter(Boolean))] };
}

/** Liga manualmente um pagamento não encontrado a um título em aberto. */
export async function vincularRetorno(id: number, documento: string): Promise<string> {
  const s = exigirSupervisor();
  const k = chaveNumero(documento);
  const r = await consultar<{ Doc: string; Codigo: string; Nome_Fanta: string; DocErp: string }>(`SELECT R.Doc, R.Codigo, R.Nome_Fanta, R.DocErp FROM ${await sqlReceber()} AS R`);
  const achado = r.find((x) => chaveNumero(x.Doc) === k || chaveNumero(x.DocErp) === k);
  if (!achado) throw new Error(`Nenhum título em aberto com o documento ${documento}.`);
  const reg = (await consultar<{ ValorPago: number; DataPagamento: Date | null }>('SELECT ValorPago, DataPagamento FROM dbo.Cob_Retorno WHERE Id = @id', { id }))[0];
  if (!reg) throw new Error('Pagamento não encontrado.');
  await executar('UPDATE dbo.Cob_Retorno SET Documento = @d, CodCliente = @c, Cliente = @n WHERE Id = @id', { d: achado.Doc, c: achado.Codigo, n: achado.Nome_Fanta, id });
  await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
    VALUES (GETDATE(), @c, @n, @d, @v, @o, 'PAGO NO BANCO', @u, 'RETORNO')`, {
    c: achado.Codigo, n: achado.Nome_Fanta, d: achado.Doc, v: moeda(Number(reg.ValorPago)),
    o: `BOLETO PAGO ${moeda(Number(reg.ValorPago))} EM ${reg.DataPagamento ? fmtData(new Date(reg.DataPagamento)) : '?'} (RETORNO DO BANCO, LIGADO MANUALMENTE). AGUARDANDO BAIXA NO ERP.`, u: s.nome,
  });
  return `Pagamento ligado ao título ${achado.Doc} de ${achado.Nome_Fanta}.`;
}

/** Exclui pagamentos importados (um, vários ou um arquivo inteiro): o título volta a ser cobrado e o arquivo
 *  pode ser importado de novo. Fica uma linha no histórico do cliente e na auditoria. */
export async function excluirRetorno(ids: number[], arquivo: string): Promise<string> {
  const s = exigirSupervisor();
  const lista = (ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 5000);
  let alvo: { Id: number; Arquivo: string; Documento: string | null; CodCliente: string | null; Cliente: string | null; ValorPago: number; DataPagamento: Date | null }[] = [];
  const cols = 'Id, Arquivo, Documento, CodCliente, Cliente, ValorPago, DataPagamento';
  if (arquivo) alvo = await consultar(`SELECT ${cols} FROM dbo.Cob_Retorno WHERE Arquivo = @a`, { a: String(arquivo).slice(0, 200) });
  else if (lista.length) {
    for (let i = 0; i < lista.length; i += 900) {
      const p: Record<string, unknown> = {};
      const nomes = lista.slice(i, i + 900).map((d, j) => { p[`i${j}`] = d; return `@i${j}`; });
      alvo.push(...await consultar<typeof alvo[number]>(`SELECT ${cols} FROM dbo.Cob_Retorno WHERE Id IN (${nomes.join(',')})`, p));
    }
  }
  if (!alvo.length) throw new Error('Nenhum pagamento encontrado para excluir (pode já ter sido excluído). Feche e abra a tela de novo.');
  for (let i = 0; i < alvo.length; i += 900) {
    const p: Record<string, unknown> = {};
    const nomes = alvo.slice(i, i + 900).map((d, j) => { p[`i${j}`] = d.Id; return `@i${j}`; });
    await executar(`DELETE FROM dbo.Cob_Retorno WHERE Id IN (${nomes.join(',')})`, p);
  }
  for (const x of alvo) {
    if (!x.Documento || !x.CodCliente) continue;
    await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
      VALUES (GETDATE(), @c, @n, @d, @v, @o, 'RETORNO EXCLUIDO', @u, 'RETORNO')`, {
      c: x.CodCliente, n: x.Cliente ?? '', d: x.Documento, v: moeda(Number(x.ValorPago)),
      o: `PAGAMENTO DE ${moeda(Number(x.ValorPago))} EM ${x.DataPagamento ? fmtData(new Date(x.DataPagamento)) : '?'} (RETORNO ${x.Arquivo}) EXCLUÍDO PELA SUPERVISÃO. O TÍTULO VOLTA A SER COBRADO.`, u: s.nome,
    });
  }
  const arqs = [...new Set(alvo.map((x) => x.Arquivo))];
  void auditar('RETORNO_EXCLUIDO', `${alvo.length} pagamento(s) · ${moeda(alvo.reduce((a, x) => a + Number(x.ValorPago), 0))} · arquivo(s) ${arqs.join(', ')}`, true, '', s.nome);
  return `${alvo.length} pagamento(s) excluído(s) (${moeda(alvo.reduce((a, x) => a + Number(x.ValorPago), 0))}). Os títulos voltam a ser cobrados${arquivo ? ` e o arquivo ${arquivo} pode ser importado de novo` : ''}.`;
}
