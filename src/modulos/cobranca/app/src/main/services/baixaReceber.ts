// ============================================================
// BAIXAR CONTAS A RECEBER (supervisão)
// Tela parecida com a "Baixar Contas a Pagar por Tipo de Documento" do ERP, só que para receber.
// Lista os títulos dos pagamentos CONFIRMADOS pelo supervisor (botão "Confirmar pagamento" em
// "Pagos, aguardando baixa"; vale também para o que foi conciliado com o extrato OFX e depois confirmado) que ainda
// estão em aberto no Contas a Receber do ERP. O supervisor passa os títulos para a grade de baixa,
// confere ou redefine desconto, multa e juros e baixa tudo de uma vez, cada um na data do seu pagamento.
//
// Baixa (banco de teste): tira a linha do "Contas a Receber" e põe no "Contas Recebidas" do ERP,
// copiando as colunas de mesmo nome e preenchendo data do pagamento, multa, juros, desconto e a forma de
// pagamento. No pagamento parcial, grava só o que foi pago e diminui o valor do título que fica em aberto.
// Como o ERP, lança a entrada no caixa/banco: a forma de pagamento (Tipos de Recebimento) diz a Conta e o
// Grupo; o movimento leva Data + Número (sequência do dia), Tipo de entrada, três históricos e o valor.
// Tudo numa transação: se um título der erro, nada é gravado.
//
// As tabelas do caixa/banco são achadas pelas colunas (o nome muda de ERP para ERP):
//   Tipos de Recebimento: Codigo, TipoReceb, Conta, HistPad, GrupoCxBco
//   Contas (caixa/banco): Codigo, Descricao, DataAbert, DataEncer, DataFecha, FluxoCaixa
//   Movimento:            Data, Numero, Grupo, Conta, Tipo, Hist1, Hist2, Hist3, Valor
// ============================================================
import { consultar, transacao } from '../db';
import { basesErp, id, sqlReceber, usandoTabelasPadrao } from '../erp';
import { codPadrao, fmtData, moeda } from '../core/regras';
import { exigirSupervisor } from './usuarios';
import { MEIOS_PAGTO, atualizarSituacoes } from './comprovantes';
import { auditar } from './auditoria';
import type { FormaErp, ItemBaixa, ListaParaBaixa, TituloParaBaixa } from '../../shared/types';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (v: number) => Math.round(v * 100) / 100;
const data = (v: unknown) => (v ? fmtData(new Date(v as Date)) : '');
const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

// ---------- tabelas do caixa/banco (achadas pelas colunas) ----------
interface TabelasCaixa { tipos: string | null; contas: string | null; movimento: string | null; colForma: string | null; aviso: string;
  /** tabela de baixas do ERP (uma linha por baixa: NroBaixa, TipoRec, DataPag, Valor, DataBaixa, NroLanc...) e o nome cru dela */
  baixas: string | null; baixasNome: string | null;
  /** colunas do Contas Recebidas que ligam o título à baixa (NroBaixa) e dizem quem baixou (Usuario) */
  colNroBaixa: string | null; colUsuario: string | null }
const ASSINATURAS = {
  tipos: ['Codigo', 'TipoReceb', 'Conta', 'HistPad', 'GrupoCxBco'],
  contas: ['Codigo', 'Descricao', 'DataAbert', 'DataEncer', 'DataFecha', 'FluxoCaixa'],
  movimento: ['Data', 'Numero', 'Grupo', 'Conta', 'Tipo', 'Hist1', 'Hist2', 'Hist3', 'Valor'],
  // baixas: o ERP grava cada baixa aqui; o Contas Recebidas aponta pelo NroBaixa. A "Data da Baixa" e o
  // "Recebimento" da lista do ERP vêm desta tabela (sem ela, o ERP dá erro DataBaixa DBNull)
  baixas: ['NroBaixa', 'TipoRec', 'DataPag', 'Valor', 'DataBaixa', 'NroLanc', 'RowId'],
};
/** coluna do Contas Recebidas que guarda a forma de pagamento (TipoDoc fica de fora: é o tipo do documento) */
const COLUNAS_FORMA = ['TipoRec', 'TipoReceb', 'TipoRecebimento', 'FormaPag', 'FormaPagto', 'FormaPagamento', 'FormaRec', 'FormaReceb', 'CodRec', 'CodTipoRec'];
const cacheCaixa = new Map<string, { quando: number; v: TabelasCaixa }>();

async function acharTabela(banco: string, colunas: string[]): Promise<string[]> {
  const prm: Record<string, unknown> = { n: colunas.length };
  colunas.forEach((c, i) => { prm[`c${i}`] = c; });
  const r = await consultar<{ name: string }>(`
    SELECT t.name FROM ${id(banco)}.sys.tables t INNER JOIN ${id(banco)}.sys.columns c ON c.object_id = t.object_id
    WHERE c.name IN (${colunas.map((_, i) => `@c${i}`).join(', ')})
    GROUP BY t.name HAVING COUNT(DISTINCT c.name) = @n`, prm);
  return r.map((x) => String(x.name));
}

/** Acha (e guarda por 10 min) as tabelas do caixa/banco e a coluna da forma de pagamento de uma base. */
async function tabelasCaixa(banco: string): Promise<TabelasCaixa> {
  const c = cacheCaixa.get(banco);
  if (c && Date.now() - c.quando < 10 * 60000) return c.v;
  const avisos: string[] = [];
  const nomes: Record<string, string> = {};
  const uma = async (nome: string, cols: string[]) => {
    const l = await acharTabela(banco, cols).catch(() => [] as string[]);
    if (l.length === 1) { nomes[nome] = l[0]; return `${id(banco)}.dbo.${id(l[0])}`; }
    avisos.push(l.length ? `${nome}: mais de uma tabela com essas colunas (${l.join(', ')})` : `${nome}: tabela não achada`);
    return null;
  };
  const v: TabelasCaixa = {
    tipos: await uma('Tipos de Recebimento', ASSINATURAS.tipos),
    contas: await uma('Contas do caixa/banco', ASSINATURAS.contas),
    movimento: await uma('Movimento do caixa/banco', ASSINATURAS.movimento),
    baixas: await uma('Baixas', ASSINATURAS.baixas),
    colForma: null, aviso: '', baixasNome: null, colNroBaixa: null, colUsuario: null,
  };
  v.baixasNome = nomes.Baixas ?? null;
  const rec = await colunasGravaveis(banco, 'Contas Recebidas').catch(() => new Map<string, ColunaErp>());
  v.colForma = COLUNAS_FORMA.map((n) => rec.get(n.toUpperCase())?.nome).find(Boolean) ?? null;
  v.colNroBaixa = ['NroBaixa', 'NumBaixa', 'NumeroBaixa'].map((n) => rec.get(n.toUpperCase())?.nome).find(Boolean) ?? null;
  v.colUsuario = ['Usuario', 'BaixadoPor', 'UsuarioBaixa', 'UsuBaixa'].map((n) => rec.get(n.toUpperCase())?.nome).find(Boolean) ?? null;
  v.aviso = avisos.join(' · ');
  cacheCaixa.set(banco, { quando: Date.now(), v });
  return v;
}

/** Formas de pagamento do ERP (Tipos de Recebimento) de uma base. */
async function formasErp(banco: string): Promise<FormaErp[]> {
  const t = await tabelasCaixa(banco);
  if (!t.tipos) return [];
  const r = await consultar<Record<string, unknown>>(`SELECT [Codigo], [TipoReceb], [Conta], [GrupoCxBco], [HistPad] FROM ${t.tipos} ORDER BY [TipoReceb]`);
  return r.map((x) => ({ codigo: txt(x.Codigo), nome: txt(x.TipoReceb), conta: txt(x.Conta), grupo: txt(x.GrupoCxBco), historico: txt(x.HistPad) }));
}

/** Forma do ERP que combina com o meio informado no "Já pagou" (PIX, TED, DEPÓSITO, BOLETO). */
function sugerirForma(meio: string, formas: FormaErp[]): string {
  const chaves: Record<string, string[]> = { PIX: ['PIX'], TED: ['TED', 'TRANSF', 'DOC'], 'DEPOSITO': ['DEPOS'], BOLETO: ['BOLETO', 'COBRAN', 'BANCO'] };
  for (const k of chaves[norm(meio)] ?? []) {
    const f = formas.find((x) => norm(x.nome).includes(k));
    if (f) return f.codigo;
  }
  return '';
}

/** Títulos dos pagamentos confirmados que ainda faltam baixar no ERP. */
export async function listaParaBaixa(): Promise<ListaParaBaixa> {
  exigirSupervisor();
  const receber = await sqlReceber();
  const r = await consultar<Record<string, unknown>>(`
    SELECT C.Id, C.CodCliente, C.Cliente, C.DataPagamento, C.MeioPagto, C.Forma, C.ConfirmadoPor, C.ConciliadoEm, C.Obs, C.Identificacao,
           ISNULL(C.Parcial, 0) AS Parcial, C.DescontoQuitacao,
           D.Documento, D.Valor, D.ValorOriginal, D.Juros, D.Multa, D.PagoJuros, D.PagoMulta, D.PagoPrincipal, D.Saldo,
           V.Ordem, V.Base, V.DocErp, V.Abrev_Doc, V.DataEmi, V.DataVen, V.ValPre, V.Nome_Fanta
    FROM dbo.Cob_Comprovante C
    INNER JOIN dbo.Cob_ComprovanteDoc D ON D.IdComprovante = C.Id
    INNER JOIN ${receber} AS V ON UPPER(LTRIM(RTRIM(V.[Doc]))) = UPPER(LTRIM(RTRIM(D.Documento)))
    WHERE C.Status = 'AGUARDANDO' AND ISNULL(C.Aprovar, 0) = 0
      AND C.ConfirmadoEm IS NOT NULL   -- só o que alguém confirmou: a conciliação automática do extrato não basta
      -- boleto que veio no arquivo de retorno do banco é baixado no ERP com o próprio retorno: nunca entra aqui
      AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Retorno RT WHERE RT.Documento IS NOT NULL
                      AND UPPER(LTRIM(RTRIM(RT.Documento))) = UPPER(LTRIM(RTRIM(D.Documento))))
    ORDER BY C.DataPagamento, C.Id, D.Documento`);

  // desconto de quitação (pagou menos e quitou): fica no lançamento; reparte entre os títulos pelo valor de cada um
  const somaPorLanc = new Map<number, number>();
  for (const x of r) somaPorLanc.set(num(x.Id), (somaPorLanc.get(num(x.Id)) ?? 0) + num(x.Valor ?? x.ValorOriginal ?? x.ValPre));

  // formas de pagamento do ERP de cada base envolvida (a sugestão de cada título usa as da sua base)
  const basesLista = await basesErp();
  const formasPorOrdem = new Map<number, FormaErp[]>();
  for (const o of new Set([...r.map((x) => num(x.Ordem)), basesLista[0]?.ordem ?? 1])) {
    const b = basesLista.find((x) => x.ordem === o);
    formasPorOrdem.set(o, b ? await formasErp(b.banco).catch(() => []) : []);
  }
  const titulos: TituloParaBaixa[] = r.map((x) => {
    const id = num(x.Id);
    const parcial = !!num(x.Parcial);
    const valor = r2(x.ValorOriginal !== null && x.ValorOriginal !== undefined ? num(x.ValorOriginal) : num(x.ValPre));
    const juros = r2(parcial ? num(x.PagoJuros) : num(x.Juros));
    const multa = r2(parcial ? num(x.PagoMulta) : num(x.Multa));
    const base = somaPorLanc.get(id) ?? 0;
    const peso = base > 0 ? num(x.Valor ?? x.ValorOriginal ?? x.ValPre) / base : 0;
    const desconto = parcial ? 0 : r2(num(x.DescontoQuitacao) * peso);
    const principal = parcial ? r2(num(x.PagoPrincipal)) : valor;
    const total = r2(principal - desconto + multa + juros);
    const obs = [txt(x.Obs), txt(x.Identificacao) ? `Identificação: ${txt(x.Identificacao)}` : ''].filter(Boolean).join(' · ');
    return {
      chave: `${id}|${txt(x.Documento)}`, idComprovante: id, documento: txt(x.Documento), docErp: txt(x.DocErp),
      empresa: txt(x.Base), ordem: num(x.Ordem), tipoDoc: txt(x.Abrev_Doc),
      codigo: codPadrao(txt(x.CodCliente)), cliente: txt(x.Nome_Fanta) || txt(x.Cliente),
      emissao: data(x.DataEmi), vencimento: data(x.DataVen),
      valor, desconto, multa, juros, total, saldo: parcial ? r2(num(x.Saldo)) : 0, parcial,
      dataPagamento: data(x.DataPagamento), meio: txt(x.MeioPagto),
      origem: txt(x.Forma) === 'EXTRATO' ? 'EXTRATO' : 'COMPROVANTE',
      confirmadoPor: [txt(x.ConfirmadoPor), x.ConciliadoEm ? 'conciliado no extrato' : ''].filter(Boolean).join(' · '),
      observacao: obs,
      formaSugerida: sugerirForma(txt(x.MeioPagto), formasPorOrdem.get(num(x.Ordem)) ?? []),
    };
  });
  const unicos = (l: string[]) => [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  // padrão do sistema: com mais de uma empresa na carteira, a coluna Empresa aparece sempre (e o filtro lista todas)
  const ativas = (await basesErp()).filter((b) => b.ativa);
  // a lista da tela é a da base principal (as bases costumam usar os mesmos códigos; na baixa, cada uma é conferida)
  const principal = basesLista[0];
  const formas = formasPorOrdem.get(principal?.ordem ?? 1) ?? [];
  const avisoFormas = principal && !formas.length ? ((await tabelasCaixa(principal.banco).catch(() => null))?.aviso || 'Nenhuma forma de pagamento cadastrada no ERP.') : '';
  // baixa por empresa: cada base tem os seus tipos de recebimento (os códigos são diferentes em cada uma)
  const formasPorEmpresa: Record<string, FormaErp[]> = {};
  const avisosFormas: Record<string, string> = {};
  for (const b of basesLista.filter((x) => x.ativa || titulos.some((t) => t.ordem === x.ordem))) {
    const lista = formasPorOrdem.get(b.ordem) ?? await formasErp(b.banco).catch(() => [] as FormaErp[]);
    formasPorEmpresa[b.nome] = lista;
    if (!lista.length) avisosFormas[b.nome] = (await tabelasCaixa(b.banco).catch(() => null))?.aviso || 'Nenhum tipo de recebimento cadastrado no ERP desta empresa.';
  }
  return { titulos, empresas: unicos([...ativas.map((b) => b.nome), ...titulos.map((t) => t.empresa)]), tipos: unicos(titulos.map((t) => t.tipoDoc)), meios: MEIOS_PAGTO, variasEmpresas: ativas.length > 1, formas, avisoFormas, formasPorEmpresa, avisosFormas };
}

interface ColunaErp { nome: string; tipo: string; tamanho: number; vazio: boolean; padrao: boolean }

/** Colunas graváveis de uma tabela do ERP (sem as automáticas, calculadas e rowversion). */
async function colunasGravaveis(banco: string, tabela: string): Promise<Map<string, ColunaErp>> {
  const r = await consultar<{ name: string; tipo: string; max_length: number; is_nullable: boolean; is_identity: boolean; is_computed: boolean; default_object_id: number }>(`
    SELECT c.name, ty.name AS tipo, c.max_length, c.is_nullable, c.is_identity, c.is_computed, c.default_object_id
    FROM ${id(banco)}.sys.columns c INNER JOIN ${id(banco)}.sys.types ty ON ty.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(@t) ORDER BY c.column_id`, { t: `${id(banco)}.dbo.${id(tabela)}` });
  if (!r.length) throw new Error(`Não achei a tabela "${tabela}" no banco ${banco} (ou o usuário do sistema não pode ler a estrutura dela).`);
  const m = new Map<string, ColunaErp>();
  for (const c of r) {
    if (c.is_identity || c.is_computed || /^(timestamp|rowversion)$/i.test(c.tipo)) continue;
    m.set(c.name.toUpperCase(), { nome: c.name, tipo: c.tipo.toLowerCase(), tamanho: c.max_length, vazio: !!c.is_nullable, padrao: !!c.default_object_id });
  }
  return m;
}
const ehTexto = (c: ColunaErp) => /char|text/.test(c.tipo);
/** primeira coluna que existir, de uma lista de nomes possíveis */
const achar = (m: Map<string, ColunaErp>, nomes: string[], texto = false) => nomes.map((n) => m.get(n.toUpperCase())).find((c) => c && (!texto || ehTexto(c)));

/**
 * Baixa no ERP: para cada título, copia a linha do Contas a Receber para o Contas Recebidas (colunas de mesmo nome)
 * com data do pagamento, multa, juros e desconto; integral: apaga do Contas a Receber; parcial: diminui o valor em aberto.
 * Tudo numa transação: se um título der erro, nada é gravado.
 */
export async function baixarNoErp(itens: ItemBaixa[]): Promise<string> {
  const s = exigirSupervisor();
  const lista = Array.isArray(itens) ? itens : [];
  if (!lista.length) throw new Error('Passe pelo menos um título para a grade de baixa.');
  if (usandoTabelasPadrao()) throw new Error('A baixa direta só funciona com o ERP ligado direto no SQL Server. Com as tabelas padrão (carga), baixe no próprio ERP.');
  // os valores vêm do servidor (o que foi confirmado); da tela vêm só desconto, multa, juros, data e o que foi redefinido
  const atuais = new Map((await listaParaBaixa()).titulos.map((t) => [t.chave, t]));
  const bases = await basesErp();
  const repetido = new Set<string>();
  const plano = await Promise.all(lista.map(async (i) => {
    const t = atuais.get(txt(i.chave));
    if (!t) throw new Error(`O título ${txt(i.chave).split('|')[1] ?? ''} não está mais na lista para baixa (já baixado ou o pagamento mudou). Atualize a tela.`);
    if (repetido.has(t.documento.toUpperCase())) throw new Error(`O título ${t.documento} está duas vezes na grade de baixa (dois lançamentos parciais). Baixe um de cada vez.`);
    repetido.add(t.documento.toUpperCase());
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt(i.dataBaixa));
    // dataPag = data da BAIXA (dinheiro na conta: vai para a DataBaixa e para o movimento do caixa/banco)
    const dataPag = m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
    if (!dataPag || Number.isNaN(dataPag.getTime())) throw new Error(`Data da baixa inválida no título ${t.documento} (use dd/mm/aaaa).`);
    if (dataPag.getTime() > Date.now() + 86400000) throw new Error(`A data da baixa do título ${t.documento} está no futuro.`);
    // dataRec = data do RECEBIMENTO (dia em que o cliente pagou: vai para a DataPag). Sem ela, a mesma da baixa.
    const mr = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt(i.dataRecebimento));
    const dataRec = mr ? new Date(+mr[3], +mr[2] - 1, +mr[1]) : txt(i.dataRecebimento) ? null : dataPag;
    if (!dataRec || Number.isNaN(dataRec.getTime())) throw new Error(`Data do recebimento inválida no título ${t.documento} (use dd/mm/aaaa).`);
    if (dataRec.getTime() > dataPag.getTime()) throw new Error(`No título ${t.documento}, a data da baixa (${fmtData(dataPag)}) é antes da data do recebimento (${fmtData(dataRec)}).`);
    const nn = (v: unknown) => Math.max(0, r2(num(v)));
    const desconto = nn(i.desconto), multa = nn(i.multa), juros = nn(i.juros);
    // parcial: o principal pago é o que entrou menos multa e juros pagos
    const principal = t.parcial ? r2(t.total - t.multa - t.juros) : t.valor;
    if (principal <= 0) throw new Error(`O título ${t.documento} está sem valor de principal para baixar.`);
    if (desconto > principal + 0.001) throw new Error(`O desconto do título ${t.documento} é maior que o valor dele.`);
    // a base é a da linha do Contas a Receber onde o título foi achado (não depende só da sigla do documento)
    const base = bases.find((b) => b.ordem === t.ordem);
    if (!base) throw new Error(`Não achei a empresa (base do ERP) do título ${t.documento}. Atualize a tela.`);
    const docErp = t.docErp;
    if (!docErp) throw new Error(`O título ${t.documento} está sem o número do documento do ERP. Atualize a tela.`);
    return { t, i, base, docErp, dataPag, dataRec, desconto, multa, juros, principal, total: r2(principal - desconto + multa + juros), forma: null as FormaErp | null,
      mov: null as { data: Date; numero: string; conta: string; grupo: string } | null, nroBaixa: '' };
  }));

  // estrutura das tabelas de cada base envolvida, formas de pagamento e o tipo de lançamento de entrada no caixa
  const estrutura = new Map<string, { rec: Map<string, ColunaErp>; abe: Map<string, ColunaErp>; caixa: TabelasCaixa; formas: FormaErp[]; tipoEntrada: string;
    bx: Map<string, ColunaErp> }>();
  for (const b of new Set(plano.map((p) => p.base.banco))) {
    const caixa = await tabelasCaixa(b);
    const nomeBase = plano.find((p) => p.base.banco === b)!.base.nome;
    if (!caixa.tipos) throw new Error(`Não achei a tabela de formas de pagamento (Tipos de Recebimento) da empresa ${nomeBase}: ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.movimento) throw new Error(`Não achei a tabela de movimento do caixa/banco da empresa ${nomeBase}: ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.baixas || !caixa.baixasNome) throw new Error(`Não achei a tabela de baixas do ERP da empresa ${nomeBase} (colunas NroBaixa, TipoRec, DataPag, Valor, DataBaixa, NroLanc, RowId): ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.colNroBaixa) throw new Error(`O Contas Recebidas da empresa ${nomeBase} não tem a coluna NroBaixa (que liga o título à baixa). Nada foi gravado.`);
    // dinheiro entrando no caixa/banco: o ERP lança como D (débito na conta do caixa/banco), confirmado pelo Thiago
    const tipoEntrada = 'D';
    estrutura.set(b, { rec: await colunasGravaveis(b, 'Contas Recebidas'), abe: await colunasGravaveis(b, 'Contas a Receber'), caixa, formas: await formasErp(b), tipoEntrada,
      bx: await colunasGravaveis(b, caixa.baixasNome) });
  }
  // forma de pagamento de cada título: a escolhida na tela ou a sugerida pelo meio; tem que existir na base do título
  for (const p of plano) {
    const { formas } = estrutura.get(p.base.banco)!;
    const cod = txt(p.i.forma) || p.t.formaSugerida;
    if (!cod) throw new Error(`Escolha a forma de pagamento do título ${p.t.documento} (não deu para descobrir pelo meio "${p.t.meio || '-'}"). Nada foi gravado.`);
    const f = formas.find((x) => x.codigo.toUpperCase() === cod.toUpperCase());
    if (!f) throw new Error(`A forma de pagamento ${cod} não existe na empresa ${p.base.nome} (título ${p.t.documento}). Nada foi gravado.`);
    p.forma = f;
  }
  const numerosDoDia = new Map<string, number>();   // próximo Número do movimento por base + dia
  const proxBaixa = new Map<string, number>();       // próximo NroBaixa por base

  await transacao(async (tx) => {
    for (const p of plano) {
      const { rec, abe } = estrutura.get(p.base.banco)!;
      const RCV = `${id(p.base.banco)}.dbo.[Contas Recebidas]`, ABE = `${id(p.base.banco)}.dbo.[Contas a Receber]`;
      const onde = 'UPPER(LTRIM(RTRIM(CAST(CR.[DocPag] AS NVARCHAR(60))))) = UPPER(@doc)';
      const n = (await tx.consultar<{ N: number; V: number }>(`SELECT COUNT(*) AS N, MAX(CR.[ValPre]) AS V FROM ${ABE} AS CR WITH (UPDLOCK) WHERE ${onde}`, { doc: p.docErp }))[0];
      if (!n?.N) throw new Error(`O título ${p.t.documento} não está mais no Contas a Receber do ERP (já foi baixado?). Nada foi gravado.`);
      if (n.N > 1) throw new Error(`O documento ${p.t.documento} aparece ${n.N} vezes no Contas a Receber do ERP: baixe esse no ERP. Nada foi gravado.`);
      // integral: o principal é o valor que está hoje no ERP; parcial: o que foi pago do principal
      if (!p.t.parcial) { p.principal = r2(num(n.V)); p.total = r2(p.principal - p.desconto + p.multa + p.juros); }
      if (p.desconto > p.principal + 0.001) throw new Error(`O desconto do título ${p.t.documento} é maior que o valor dele no ERP. Nada foi gravado.`);
      const { caixa, tipoEntrada } = estrutura.get(p.base.banco)!;

      // entrada no caixa/banco, como o ERP faz: conta e grupo vêm da forma de pagamento
      const f = p.forma!;
      if (f.conta && caixa.movimento) {
        if (caixa.contas) {
          const ct = (await tx.consultar<{ Descricao: string; DataAbert: Date | null; DataEncer: Date | null; DataFecha: Date | null }>(
            `SELECT [Descricao], [DataAbert], [DataEncer], [DataFecha] FROM ${caixa.contas} WHERE LTRIM(RTRIM([Codigo])) = @c`, { c: f.conta }))[0];
          if (!ct) throw new Error(`A conta ${f.conta} da forma de pagamento "${f.nome}" não existe no cadastro de contas do caixa/banco (${p.base.nome}). Nada foi gravado.`);
          const dia = (d: Date | null) => (d ? new Date(d).setHours(0, 0, 0, 0) : NaN);
          const dp = new Date(p.dataPag).setHours(0, 0, 0, 0);
          if (!Number.isNaN(dia(ct.DataEncer)) && dp >= dia(ct.DataEncer)) throw new Error(`A conta ${f.conta} (${txt(ct.Descricao)}) está encerrada desde ${data(ct.DataEncer)}: não dá para lançar o título ${p.t.documento}. Nada foi gravado.`);
          if (!Number.isNaN(dia(ct.DataFecha)) && dp <= dia(ct.DataFecha)) throw new Error(`O caixa/banco ${f.conta} (${txt(ct.Descricao)}) está fechado até ${data(ct.DataFecha)}: o título ${p.t.documento} tem baixa em ${fmtData(p.dataPag)}. Reabra o caixa no ERP ou use outra data. Nada foi gravado.`);
          if (!Number.isNaN(dia(ct.DataAbert)) && dp < dia(ct.DataAbert)) throw new Error(`A conta ${f.conta} (${txt(ct.Descricao)}) só foi aberta em ${data(ct.DataAbert)}: o título ${p.t.documento} tem baixa em ${fmtData(p.dataPag)}. Nada foi gravado.`);
        }
        // Número: sequência do dia (chave Data + Número), com trava para ninguém pegar o mesmo
        const chaveDia = `${p.base.banco}|${fmtData(p.dataPag)}`;
        let prox = numerosDoDia.get(chaveDia);
        if (prox === undefined) {
          const mx = (await tx.consultar<{ M: number | null }>(`SELECT MAX(CASE WHEN ISNUMERIC([Numero]) = 1 THEN CAST([Numero] AS INT) END) AS M
            FROM ${caixa.movimento} WITH (UPDLOCK, HOLDLOCK) WHERE [Data] = @d`, { d: p.dataPag }))[0];
          prox = num(mx?.M) + 1;
        }
        if (prox > 9999) throw new Error(`O movimento do caixa de ${fmtData(p.dataPag)} já chegou ao número 9999. Nada foi gravado.`);
        numerosDoDia.set(chaveDia, prox + 1);
        const numero = String(prox).padStart(4, '0');
        // histórico no padrão do ERP: " <nome do cliente, até 35 letras> ref. doc. <documento>"
        // (ex.: " L SANTOS DE SOUSA COMERCIO DE PRODU ref. doc. 010792-A/C"); o que passar de 50 vai para o Hist2
        const hist = ` ${p.t.cliente.trim().slice(0, 35).trim()} ref. doc. ${p.docErp}`;
        await tx.executar(`
          INSERT INTO ${caixa.movimento} ([Data], [Numero], [Grupo], [Conta], [Tipo], [Hist1], [Hist2], [Hist3], [Valor])
          VALUES (@d, @n, @g, @c, @tp, @h1, @h2, @h3, @v)`, {
          d: p.dataPag, n: numero, g: f.grupo || null, c: f.conta, tp: tipoEntrada,
          h1: hist.slice(0, 50),
          h2: hist.slice(50, 100),
          h3: '',
          v: p.total,
        });
        p.mov = { data: p.dataPag, numero, conta: f.conta, grupo: f.grupo };
      }

      // a baixa do ERP (uma por título, como o ERP faz): NroBaixa = próximo da sequência; liga o lançamento do caixa (NroLanc)
      const { bx } = estrutura.get(p.base.banco)!;
      const colNro = bx.get('NROBAIXA')!;
      const nroNumerico = !/char|text/.test(colNro.tipo);
      let pb = proxBaixa.get(p.base.banco);
      if (pb === undefined) {
        const mx = (await tx.consultar<{ M: number | null }>(`SELECT MAX(CASE WHEN ISNUMERIC([NroBaixa]) = 1 THEN CAST([NroBaixa] AS BIGINT) END) AS M
          FROM ${caixa.baixas} WITH (UPDLOCK, HOLDLOCK)`))[0];
        pb = num(mx?.M) + 1;
      }
      proxBaixa.set(p.base.banco, pb + 1);
      const largura = nroNumerico ? 0 : (colNro.tamanho > 0 ? colNro.tamanho / (/^n/.test(colNro.tipo) ? 2 : 1) : 8);
      const nroBaixa: string | number = nroNumerico ? pb : String(pb).padStart(largura, '0');
      const vb = new Map<string, string>([
        ['NROBAIXA', '@nb'], ['TIPOREC', '@tr'], ['DATAPAG', '@drec'], ['VALOR', '@v'], ['DATABAIXA', '@dpag'], ['NROLANC', '@nl'],
        ['ROWID', /char|text/.test(bx.get('ROWID')!.tipo) ? 'CAST(NEWID() AS CHAR(36))' : 'NEWID()'],
      ]);
      // as outras colunas obrigatórias ficam como o ERP deixa (vazio / zero), ex.: Codigo, DocPag, Carteira
      for (const c of bx.values()) {
        if (vb.has(c.nome.toUpperCase()) || c.vazio || c.padrao) continue;
        if (/char|text/.test(c.tipo)) vb.set(c.nome.toUpperCase(), "''");
        else if (/int|numeric|decimal|money|float|real|bit/.test(c.tipo)) vb.set(c.nome.toUpperCase(), '0');
        else throw new Error(`A tabela de baixas do ERP (${p.base.nome}) tem a coluna obrigatória ${c.nome} (${c.tipo}) que o sistema não sabe preencher. Nada foi gravado.`);
      }
      const colsBx = [...bx.values()].filter((c) => vb.has(c.nome.toUpperCase()));
      await tx.executar(`INSERT INTO ${caixa.baixas} (${colsBx.map((c) => id(c.nome)).join(', ')}) VALUES (${colsBx.map((c) => vb.get(c.nome.toUpperCase())).join(', ')})`, {
        nb: nroBaixa, tr: p.forma!.codigo, drec: p.dataRec, v: p.total, dpag: p.dataPag, nl: p.mov?.numero ?? '',
      });
      p.nroBaixa = String(nroBaixa);

      // o que entra no Contas Recebidas: tudo o que tem o mesmo nome no Contas a Receber + os campos do pagamento
      const prm: Record<string, unknown> = { doc: p.docErp, dpag: p.dataPag, drec: p.dataRec, pri: p.principal, multa: p.multa, juros: p.juros, desc: p.desconto };
      const valores = new Map<string, string>();
      const por = (nomes: string[], expr: string, texto = false) => { const c = achar(rec, nomes, texto); if (c) valores.set(c.nome.toUpperCase(), expr); return c; };
      // DataPag = data do RECEBIMENTO (o dia em que o cliente pagou)
      if (!por(['DataPag'], '@drec')) throw new Error(`A tabela Contas Recebidas (${p.base.nome}) não tem a coluna DataPag.`);
      for (const n of ['DataRec', 'DataReceb', 'DataRecebimento', 'DtReceb']) por([n], '@drec');
      // Vazia, a DataBaixa faz o ERP dar erro ao abrir a conta recebida.
      // DataBaixa = data da BAIXA (o dia em que o dinheiro entrou na conta)
      for (const n of ['DataBaixa', 'DtBaixa']) por([n], '@dpag');
      // liga o título à baixa do ERP (é daí que o ERP tira a Data da Baixa / Recebimento)
      valores.set(caixa.colNroBaixa!.toUpperCase(), '@nrob'); prm.nrob = rec.get(caixa.colNroBaixa!.toUpperCase())!.tipo.match(/char|text/) ? p.nroBaixa : Number(p.nroBaixa);
      // "Baixado por": o usuário que baixou (no Contas Recebidas a coluna Usuario é quem baixou)
      const quem = por(['BaixadoPor', 'UsuarioBaixa', 'UsuBaixa', 'UserBaixa', 'OperBaixa', 'LoginBaixa', 'Baixador', 'Usuario'], '@quem', true);
      if (quem) prm.quem = s.nome.trim().toUpperCase().slice(0, quem.tamanho > 0 ? quem.tamanho / (/^n/.test(quem.tipo) ? 2 : 1) : 30);
      por(['ValPre'], '@pri');
      por(['ValorMulta', 'Multa'], '@multa');
      por(['Juros'], '@juros');
      por(['Desconto'], '@desc');
      por(['OutrosAcre'], '0'); por(['TaxCob'], '0');   // nada além do que foi pago (senão o recebido fica maior)
      if (caixa.colForma) { valores.set(caixa.colForma.toUpperCase(), '@forma'); prm.forma = p.forma!.codigo; }   // forma de pagamento do ERP
      const ch = txt(p.i.cheque);
      if (ch) { const c = por(['NroCheque', 'NumCheque', 'Cheque', 'NumeroCheque'], '@cheque', true); if (c) prm.cheque = ch.slice(0, c.tamanho > 0 ? c.tamanho / (/^n/.test(c.tipo) ? 2 : 1) : 30); }
      const ob = txt(p.i.observacao);
      if (ob) { const c = por(['Obs', 'Observacao', 'Observação', 'Historico'], '@obs', true); if (c) prm.obs = ob.slice(0, c.tamanho > 0 ? c.tamanho / (/^n/.test(c.tipo) ? 2 : 1) : 300); }
      const colunas = [...rec.values()].filter((c) => valores.has(c.nome.toUpperCase()) || abe.has(c.nome.toUpperCase()));
      const faltam = [...rec.values()].filter((c) => !colunas.includes(c) && !c.vazio && !c.padrao).map((c) => c.nome);
      if (faltam.length) throw new Error(`O Contas Recebidas (${p.base.nome}) tem colunas obrigatórias que não existem no Contas a Receber: ${faltam.join(', ')}. Me passe o que vai nelas. Nada foi gravado.`);
      await tx.executar(`
        INSERT INTO ${RCV} (${colunas.map((c) => id(c.nome)).join(', ')})
        SELECT ${colunas.map((c) => valores.get(c.nome.toUpperCase()) ?? `CR.${id(abe.get(c.nome.toUpperCase())!.nome)}`).join(', ')}
        FROM ${ABE} AS CR WHERE ${onde}`, prm);
      const saldoPrincipal = r2(num(n.V) - p.principal);
      if (p.t.parcial && saldoPrincipal > 0.005) {
        await tx.executar(`UPDATE CR SET [ValPre] = @saldo FROM ${ABE} AS CR WHERE ${onde}`, { doc: p.docErp, saldo: saldoPrincipal });
      } else {
        await tx.executar(`DELETE CR FROM ${ABE} AS CR WHERE ${onde}`, { doc: p.docErp });
      }

      await tx.executar(`
        INSERT INTO dbo.Cob_BaixaReceber (Usuario, IdComprovante, Base, Documento, DataPag, ValorTitulo, Principal, Desconto, Multa, Juros, Total, Parcial, Forma, Cheque, Obs,
          MovData, MovNumero, MovConta, MovGrupo)
        VALUES (@u, @idc, @base, @doc, @dpag, @vt, @pri, @desc, @multa, @juros, @tot, @parc, @forma, @cheque, @obs, @md, @mn, @mc, @mg)`, {
        md: p.mov?.data ?? null, mn: p.mov?.numero ?? null, mc: p.mov?.conta ?? null, mg: p.mov?.grupo || null,
        u: s.nome.trim(), idc: p.t.idComprovante, base: p.base.banco, doc: p.t.documento, dpag: p.dataPag, vt: num(n.V), pri: p.principal,
        desc: p.desconto, multa: p.multa, juros: p.juros, tot: p.total, parc: p.t.parcial && saldoPrincipal > 0.005 ? 1 : 0,
        forma: `${p.forma!.codigo} ${p.forma!.nome}`.slice(0, 30), cheque: ch.slice(0, 30) || null, obs: ob.slice(0, 300) || null,
      });
    }
  });
  void auditar('BAIXA_RECEBER', `${plano.length} título(s) · ${moeda(plano.reduce((a, p) => a + p.total, 0))} · ${plano.map((p) => p.t.documento).join(', ')}`, true, '', s.nome);
  await atualizarSituacoes(true).catch(() => undefined);   // os lançamentos viram "Baixado no ERP"
  const parciais = plano.filter((p) => p.t.parcial).length;
  const porBase = new Map<string, { n: number; v: number }>();
  for (const p of plano) { const o = porBase.get(p.base.nome) ?? { n: 0, v: 0 }; o.n++; o.v += p.total; porBase.set(p.base.nome, o); }
  const resumo = [...porBase.entries()].map(([b, o]) => `${b}: ${o.n} (${moeda(o.v)})`).join(' · ');
  const semCaixa = plano.filter((p) => !p.mov).length;
  return `Baixado${plano.length === 1 ? '' : 's'} ${plano.length} título(s) no ERP · total ${moeda(plano.reduce((a, p) => a + p.total, 0))} · ${resumo}.${parciais ? ` ${parciais} parcial(is): o saldo continua no Contas a Receber.` : ''}`
    + ` Lançado(s) ${plano.length - semCaixa} movimento(s) no caixa/banco.${semCaixa ? ` ${semCaixa} sem lançamento no caixa (a forma de pagamento não tem conta).` : ''}`;
}
