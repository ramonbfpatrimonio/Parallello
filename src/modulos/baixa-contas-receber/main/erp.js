'use strict';
// ============================================================
// BAIXA DE CONTAS A RECEBER NO ERP — regras (as mesmas da tela "Baixar contas a receber" do sistema de cobrança)
//
// Para cada título, numa única transação (se um der erro, nada é gravado):
//   1. confere que o documento está uma única vez no Contas a Receber da empresa;
//   2. lança a entrada no caixa/banco (se o tipo de recebimento tem Conta), na data da baixa:
//      confere a conta (encerrada / fechada até a data / antes da abertura), Numero = próximo do dia (0001...),
//      Tipo = D, histórico " <cliente, até 35 letras> ref. doc. <documento>" (Hist1 = 50 primeiros, Hist2 = resto);
//   3. cria a baixa do ERP (tabela de Baixas): NroBaixa = próximo da sequência, TipoRec, DataPag = recebimento,
//      Valor, DataBaixa, NroLanc = número do lançamento do caixa, RowId = GUID;
//   4. copia a linha do Contas a Receber para o Contas Recebidas (colunas de mesmo nome) com NroBaixa, quem baixou,
//      DataPag = recebimento, ValPre = principal pago, multa, juros, desconto, OutrosAcre = 0, TaxCob = 0, tipo de recebimento,
//      nº do cheque e observação;
//   4b. retenções (valor que o cliente retém e não paga): uma linha por tipo na tabela de retenções dos recebidos e ValorRet
//       no Contas Recebidas; o total recebido (caixa e baixa) já sai sem a retenção;
//   5. integral: apaga do Contas a Receber; parcial: diminui o ValPre para o saldo.
// Recebimento anterior: um recebimento lançado para o título e ainda não baixado (linha na tabela de baixas com o
// Codigo + DocPag do título e NroBaixa vazio). Na baixa, como o ERP: uma linha TipoRec 99 (Rec. Anterior) com esse
// valor, sem caixa (já entrou), e o restante no tipo escolhido, com o caixa. O título tem que ser baixado inteiro e
// o restante informado tem que fechar: recebimento anterior + restante = total recebido.
// Crédito do cliente (adiantamento): saldo D − C da conta 1.<cliente> nos MovimentosFinanceiros. Na baixa pode usar
// todo ou parte: linha do tipo "Credito" (06) na tabela de baixas, sem caixa, e um C nos MovimentosFinanceiros
// (Origem R, "Valor cfe. doc. <documento>", DocPag) — igual ao ERP. Excluir a baixa no ERP apaga o C e o crédito volta.
// As tabelas do caixa/banco e de baixas são achadas pelas colunas (o nome muda de ERP para ERP).
// `db` = { consultar(sql, prm) => linhas, transacao(async tx => ...) } com tx.consultar / tx.executar.
// ============================================================

const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (v) => Math.round(v * 100) / 100;
const id = (nome) => `[${String(nome).replace(/]/g, ']]')}]`;
const doisDig = (n) => String(n).padStart(2, '0');
const fmtData = (d) => (d ? `${doisDig(d.getDate())}/${doisDig(d.getMonth() + 1)}/${d.getFullYear()}` : '');
const data = (v) => (v ? fmtData(new Date(v)) : '');
const semHora = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
function lerData(t) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(txt(t));
  if (!m) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}
const moeda = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Juros e multa do título pago numa data, igual ao ERP: multa = ValorMulta quando pago depois do vencimento;
 *  juros = (valor + multa) × (Juros_Dia / 100) × dias de atraso. */
function encargos(valor, taxaJurosDia, multa, vencimento, dataRecebimento) {
  const venc = semHora(vencimento), pago = semHora(dataRecebimento);
  const dias = Math.round((pago.getTime() - venc.getTime()) / 86400000);
  if (dias <= 0) return { dias: 0, juros: 0, multa: 0 };
  const m = r2(num(multa));
  return { dias, juros: r2((valor + m) * (num(taxaJurosDia) / 100) * dias), multa: m };
}

const ASSINATURAS = {
  tipos: ['Codigo', 'TipoReceb', 'Conta', 'HistPad', 'GrupoCxBco'],
  contas: ['Codigo', 'Descricao', 'DataAbert', 'DataEncer', 'DataFecha', 'FluxoCaixa'],
  movimento: ['Data', 'Numero', 'Grupo', 'Conta', 'Tipo', 'Hist1', 'Hist2', 'Hist3', 'Valor'],
  baixas: ['NroBaixa', 'TipoRec', 'DataPag', 'Valor', 'DataBaixa', 'NroLanc', 'RowId'],
  eventos: ['Data', 'Hora', 'Tipo', 'Usuario', 'Estacao', 'Descricao'],   // Eventos do Sistema do ERP
};
/** coluna do Contas Recebidas que guarda o tipo de recebimento (TipoDoc fica de fora: é o tipo do documento) */
const COLUNAS_FORMA = ['TipoRec', 'TipoReceb', 'TipoRecebimento', 'FormaPag', 'FormaPagto', 'FormaPagamento', 'FormaRec', 'FormaReceb', 'CodRec', 'CodTipoRec'];

function criarErp(db) {
  const cacheCaixa = new Map();

  async function acharTabela(banco, colunas) {
    const prm = { n: colunas.length };
    colunas.forEach((c, i) => { prm[`c${i}`] = c; });
    const r = await db.consultar(`
      SELECT t.name FROM ${id(banco)}.sys.tables t INNER JOIN ${id(banco)}.sys.columns c ON c.object_id = t.object_id
      WHERE c.name IN (${colunas.map((_, i) => `@c${i}`).join(', ')})
      GROUP BY t.name HAVING COUNT(DISTINCT c.name) = @n`, prm);
    return r.map((x) => String(x.name));
  }

  /** Colunas graváveis de uma tabela (sem as automáticas, calculadas e rowversion). */
  async function colunasGravaveis(banco, tabela) {
    const r = await db.consultar(`
      SELECT c.name, ty.name AS tipo, c.max_length, c.is_nullable, c.is_identity, c.is_computed, c.default_object_id
      FROM ${id(banco)}.sys.columns c INNER JOIN ${id(banco)}.sys.types ty ON ty.user_type_id = c.user_type_id
      WHERE c.object_id = OBJECT_ID(@t) ORDER BY c.column_id`, { t: `${id(banco)}.dbo.${id(tabela)}` });
    if (!r.length) throw new Error(`Não achei a tabela "${tabela}" no banco ${banco} (ou o usuário do SQL não pode ler a estrutura dela).`);
    const m = new Map();
    for (const c of r) {
      if (c.is_identity || c.is_computed || /^(timestamp|rowversion)$/i.test(c.tipo)) continue;
      m.set(String(c.name).toUpperCase(), { nome: c.name, tipo: String(c.tipo).toLowerCase(), tamanho: num(c.max_length), vazio: !!c.is_nullable, padrao: !!c.default_object_id });
    }
    return m;
  }
  const ehTexto = (c) => /char|text/.test(c.tipo);
  const largura = (c, padrao) => (c.tamanho > 0 ? c.tamanho / (/^n/.test(c.tipo) ? 2 : 1) : padrao);
  const achar = (m, nomes, texto = false) => nomes.map((n) => m.get(n.toUpperCase())).find((c) => c && (!texto || ehTexto(c)));

  /** Tabela com "Reten" no nome e com todas estas colunas (tipos de retenção e retenções do título). */
  async function acharTabelaReten(banco, colunas) {
    const prm = { n: colunas.length };
    colunas.forEach((c, i) => { prm[`c${i}`] = c; });
    const r = await db.consultar(`
      SELECT t.name FROM ${id(banco)}.sys.tables t
      WHERE t.name LIKE '%Reten%'
        AND (SELECT COUNT(DISTINCT c.name) FROM ${id(banco)}.sys.columns c WHERE c.object_id = t.object_id
             AND c.name IN (${colunas.map((_, i) => `@c${i}`).join(', ')})) = @n`, prm);
    return r.map((x) => String(x.name));
  }

  /**
   * Tabela "Eventos do Sistema" do ERP. Pode estar no banco da empresa ou num banco central do ERP
   * (ex.: empresa "Hage.0001.Log" e eventos em "Hage"): procura primeiro no banco da empresa, depois nos bancos
   * cujo nome começa a do banco da empresa e, por fim, se só um banco do servidor tiver a tabela.
   */
  async function acharEventos(banco) {
    const nomeOk = (l) => (l.length === 1 ? l[0] : l.find((n) => /^eventos ?sistema$/i.test(n)) || null);
    const local = nomeOk(await acharTabela(banco, ASSINATURAS.eventos).catch(() => []));
    if (local) return { tabela: `${id(banco)}.dbo.${id(local)}`, aviso: '' };
    const dbs = await db.consultar('SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0 AND HAS_DBACCESS(name) = 1').catch(() => []);
    const achados = [];
    for (const { name } of dbs) {
      if (String(name) === banco) continue;
      const t = nomeOk(await acharTabela(String(name), ASSINATURAS.eventos).catch(() => []));
      if (t) achados.push({ banco: String(name), tabela: t });
    }
    const prefixo = achados.filter((a) => banco.toUpperCase().startsWith(a.banco.toUpperCase())).sort((a, b) => b.banco.length - a.banco.length)[0];
    const escolhido = prefixo || (achados.length === 1 ? achados[0] : null);
    if (escolhido) return { tabela: `${id(escolhido.banco)}.dbo.${id(escolhido.tabela)}`, aviso: '' };
    return { tabela: null, aviso: achados.length ? `tabela de eventos em mais de um banco (${achados.map((a) => a.banco).join(', ')})` : 'tabela de Eventos do Sistema não achada no servidor' };
  }

  /**
   * Período aberto do ERP: tabela de parâmetros com DataFecha (fechado até) e DataAberta (aberto até).
   * Só pode baixar com data do recebimento e data da baixa ENTRE as duas (incluindo os dois dias).
   * Procura no banco da empresa e, se não achar, num banco central do ERP (como os Eventos do Sistema).
   * Devolve { de, ate, tabela } ou { aviso } se não achar.
   */
  async function periodoAberto(banco) {
    const cols = ['DataFecha', 'DataAberta', 'DataOpera'];
    let alvo = null;
    const local = await acharTabela(banco, cols).catch(() => []);
    if (local.length === 1) alvo = `${id(banco)}.dbo.${id(local[0])}`;
    else if (!local.length) {
      const dbs = await db.consultar('SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0 AND HAS_DBACCESS(name) = 1').catch(() => []);
      const achados = [];
      for (const { name } of dbs) {
        if (String(name) === banco) continue;
        const t = await acharTabela(String(name), cols).catch(() => []);
        if (t.length === 1) achados.push({ banco: String(name), tabela: t[0] });
      }
      const prefixo = achados.filter((a) => banco.toUpperCase().startsWith(a.banco.toUpperCase())).sort((a, b) => b.banco.length - a.banco.length)[0];
      const esc = prefixo || (achados.length === 1 ? achados[0] : null);
      if (esc) alvo = `${id(esc.banco)}.dbo.${id(esc.tabela)}`;
    }
    if (!alvo) return { aviso: local.length > 1 ? `mais de uma tabela com DataFecha/DataAberta (${local.join(', ')})` : 'tabela de parâmetros (DataFecha/DataAberta) não achada' };
    const l = await db.consultar(`SELECT TOP 1 [DataFecha], [DataAberta] FROM ${alvo} ORDER BY CASE WHEN [DataFecha] IS NULL THEN 1 ELSE 0 END`);
    if (!l.length) return { aviso: 'tabela de parâmetros sem registro' };
    const de = l[0].DataFecha ? semHora(l[0].DataFecha) : null, ate = l[0].DataAberta ? semHora(l[0].DataAberta) : null;
    return { de, ate, tabela: alvo };
  }

  /** Confere se as datas da baixa estão no período aberto do ERP. Lança erro com a explicação se não estiverem. */
  function conferirPeriodo(per, doc, dataRec, dataPag) {
    if (!per || (!per.de && !per.ate)) return;
    const fora = (d) => (per.de && d < per.de) || (per.ate && d > per.ate);
    const faixa = `${per.de ? fmtData(per.de) : '...'} a ${per.ate ? fmtData(per.ate) : '...'}`;
    if (fora(dataRec)) throw new Error(`No título ${doc}, a data do recebimento (${fmtData(dataRec)}) está fora do período aberto no ERP (${faixa}). Só dá para baixar entre essas datas. Nada foi gravado.`);
    if (fora(dataPag)) throw new Error(`No título ${doc}, a data da baixa (${fmtData(dataPag)}) está fora do período aberto no ERP (${faixa}). Só dá para baixar entre essas datas. Nada foi gravado.`);
  }

  /** Acha (e guarda por 10 min) as tabelas do caixa/banco, de baixas e as colunas de ligação de uma empresa. */
  async function tabelasCaixa(banco) {
    const c = cacheCaixa.get(banco);
    if (c && Date.now() - c.quando < 10 * 60000) return c.v;
    const avisos = [];
    const nomes = {};
    const uma = async (nome, cols) => {
      const l = await acharTabela(banco, cols).catch(() => []);
      if (l.length === 1) { nomes[nome] = l[0]; return `${id(banco)}.dbo.${id(l[0])}`; }
      avisos.push(l.length ? `${nome}: mais de uma tabela com essas colunas (${l.join(', ')})` : `${nome}: tabela não achada`);
      return null;
    };
    const v = {
      tipos: await uma('Tipos de Recebimento', ASSINATURAS.tipos),
      contas: await uma('Contas do caixa/banco', ASSINATURAS.contas),
      movimento: await uma('Movimento do caixa/banco', ASSINATURAS.movimento),
      baixas: await uma('Baixas', ASSINATURAS.baixas),
      eventos: null, avisoEventos: '',
      colForma: null, colNroBaixa: null, aviso: '', baixasNome: null, tiposRetencao: null, retencoes: null, avisoRetencao: '',
    };
    v.baixasNome = nomes.Baixas || null;
    const e = await acharEventos(banco).catch((x) => ({ tabela: null, aviso: x.message }));
    v.eventos = e.tabela; v.avisoEventos = e.aviso;
    // retenções (valor que o cliente não paga e retém): cadastro dos tipos e as retenções de cada título recebido
    const tr = await acharTabelaReten(banco, ['Codigo', 'Descricao']).catch(() => []);
    const tiposRet = tr.filter((n) => !/receb/i.test(n));
    v.tiposRetencao = tiposRet.length === 1 ? tiposRet[0] : null;
    const rr = await acharTabelaReten(banco, ['DocPag', 'Retencao', 'Valor']).catch(() => []);
    v.retencoes = rr.length === 1 ? rr[0] : null;
    v.avisoRetencao = [
      v.tiposRetencao ? '' : (tiposRet.length ? `tipos de retenção: mais de uma tabela (${tiposRet.join(', ')})` : 'tabela de tipos de retenção não achada'),
      v.retencoes ? '' : (rr.length ? `retenções dos títulos: mais de uma tabela (${rr.join(', ')})` : 'tabela de retenções dos títulos recebidos não achada'),
    ].filter(Boolean).join(' · ');
    const rec = await colunasGravaveis(banco, 'Contas Recebidas').catch(() => new Map());
    v.colForma = COLUNAS_FORMA.map((n) => rec.get(n.toUpperCase())?.nome).find(Boolean) || null;
    v.colNroBaixa = ['NroBaixa', 'NumBaixa', 'NumeroBaixa'].map((n) => rec.get(n.toUpperCase())?.nome).find(Boolean) || null;
    v.aviso = avisos.join(' · ');
    cacheCaixa.set(banco, { quando: Date.now(), v });
    return v;
  }

  /** SQL dos recebimentos lançados e ainda não baixados (NroBaixa vazio) da tabela de baixas, por Codigo + DocPag.
   *  null se a tabela de baixas não tem Codigo e DocPag (aí não há como ligar o recebimento ao título). */
  async function sqlRecPendentes(banco) {
    const caixa = await tabelasCaixa(banco);
    if (!caixa.baixas || !caixa.baixasNome) return null;
    const bx = await colunasGravaveis(banco, caixa.baixasNome).catch(() => new Map());
    if (!bx.has('CODIGO') || !bx.has('DOCPAG') || !bx.has('NROBAIXA') || !bx.has('VALOR')) return null;
    return { tabela: caixa.baixas,
      onde: "(R.[NroBaixa] IS NULL OR LTRIM(RTRIM(CAST(R.[NroBaixa] AS NVARCHAR(30)))) = '')",
      cod: 'LTRIM(RTRIM(CAST(R.[Codigo] AS NVARCHAR(30))))', doc: 'UPPER(LTRIM(RTRIM(CAST(R.[DocPag] AS NVARCHAR(60)))))' };
  }

  /** MovimentosFinanceiros (crédito do cliente: conta 1.<código do cliente>, D = crédito entrando, C = crédito usado). */
  const contaCredito = (codigo) => `1.${txt(codigo)}`;
  async function estruturaCredito(banco) {
    const cols = await colunasGravaveis(banco, 'MovimentosFinanceiros').catch(() => null);
    if (!cols || !['CONTA', 'TIPO', 'VALOR'].every((k) => cols.has(k))) return null;
    const ident = await db.consultar(`SELECT COUNT(*) AS N FROM ${id(banco)}.sys.columns WHERE object_id = OBJECT_ID(@t) AND is_identity = 1`,
      { t: `${id(banco)}.dbo.[MovimentosFinanceiros]` }).catch(() => [{ N: 1 }]);
    return { tabela: `${id(banco)}.dbo.[MovimentosFinanceiros]`, cols, temIdentidade: num(ident[0] && ident[0].N) > 0,
      saldo: "SUM(CASE WHEN UPPER(LTRIM(RTRIM(M.[Tipo]))) = 'D' THEN M.[Valor] WHEN UPPER(LTRIM(RTRIM(M.[Tipo]))) = 'C' THEN -M.[Valor] ELSE 0 END)" };
  }
  /** Movimentos do crédito de um cliente (para o botão direito): [{ data, tipo, origem, valor, historico, documento }] e o saldo. */
  async function creditosDoCliente(banco, codigo) {
    const e = await estruturaCredito(banco);
    if (!e) throw new Error('Não achei a tabela MovimentosFinanceiros (com Conta, Tipo e Valor) nesta empresa.');
    const col = (k, alias) => (e.cols.has(k) ? `M.${id(e.cols.get(k).nome)} AS ${alias}` : `NULL AS ${alias}`);
    const r = await db.consultar(`SELECT ${col('DATA', 'Data')}, M.[Tipo], ${col('ORIGEM', 'Origem')}, M.[Valor], ${col('HISTORICO', 'Historico')}, ${col('DOCPAG', 'DocPag')}
      FROM ${e.tabela} AS M WHERE LTRIM(RTRIM(M.[Conta])) = @c ORDER BY 1`, { c: contaCredito(codigo) });
    const lista = r.map((x) => ({ data: data(x.Data), tipo: txt(x.Tipo).toUpperCase(), origem: txt(x.Origem), valor: r2(num(x.Valor)), historico: txt(x.Historico), documento: txt(x.DocPag) }));
    const saldo = r2(lista.reduce((a, x) => a + (x.tipo === 'D' ? x.valor : x.tipo === 'C' ? -x.valor : 0), 0));
    return { conta: contaCredito(codigo), lista, saldo };
  }

  /** Tipos de recebimento do ERP da empresa, em ordem crescente de código (1, 2, 3...). */
  async function tiposRecebimento(banco) {
    const t = await tabelasCaixa(banco);
    if (!t.tipos) return { lista: [], aviso: t.aviso || 'Tabela Tipos de Recebimento não achada.' };
    const r = await db.consultar(`SELECT [Codigo], [TipoReceb], [Conta], [GrupoCxBco], [HistPad] FROM ${t.tipos}`);
    const lista = r.map((x) => ({ codigo: txt(x.Codigo), nome: txt(x.TipoReceb), conta: txt(x.Conta), grupo: txt(x.GrupoCxBco), historico: txt(x.HistPad) }));
    lista.sort((a, b) => {
      const na = Number(a.codigo), nb = Number(b.codigo);
      if (a.codigo && b.codigo && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true });
    });
    return { lista, aviso: lista.length ? '' : 'Nenhum tipo de recebimento cadastrado no ERP desta empresa.' };
  }

  /** Tipos de retenção do ERP (Tipos de Retenções), em ordem de código; só os que têm descrição. */
  async function tiposRetencao(banco) {
    const t = await tabelasCaixa(banco);
    if (!t.tiposRetencao) return { lista: [], aviso: t.avisoRetencao || 'Tabela de tipos de retenção não achada.' };
    const r = await db.consultar(`SELECT * FROM ${id(banco)}.dbo.${id(t.tiposRetencao)}`);
    const lista = r.map((x) => ({ codigo: txt(x.Codigo), nome: txt(x.Descricao), conta: txt(x.Conta) })).filter((x) => x.codigo && x.nome);
    lista.sort((a, b) => { const na = Number(a.codigo), nb = Number(b.codigo); return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }); });
    return { lista, aviso: lista.length ? '' : 'Nenhum tipo de retenção com descrição no ERP desta empresa (cadastre em Tipos de Retenções).' };
  }

  /** Tipos de documento da empresa: o cadastro "Tipos de Documentos a Receber" (as colunas mudam de ERP para ERP:
   *  lê todas e usa a que existir) e, se não der, os tipos que aparecem no próprio Contas a Receber. */
  async function tiposDocumento(banco) {
    const chave = (x, nomes) => Object.keys(x).find((c) => nomes.some((n) => c.toUpperCase() === n.toUpperCase()));
    const campo = (x, nomes) => { const k = chave(x, nomes); return k ? txt(x[k]) : ''; };
    const NOMES_COD = ['Codigo', 'Cod'], NOMES_SIGLA = ['Abrev_Doc', 'AbrevDoc', 'Abrev', 'Sigla'];
    const NOMES_DESC = ['Descricao', 'Descrição', 'Tipo_Doc', 'TipoDoc', 'TipoDocumento', 'Tipo_Documento', 'Nome', 'Tipo', 'Documento'];
    let lista = [];
    try {
      const r = await db.consultar(`SELECT * FROM ${id(banco)}.dbo.[Tipos de Documentos a Receber]`);
      lista = r.map((x) => {
        let nome = campo(x, NOMES_DESC);
        if (!nome) {   // descrição com outro nome de coluna: primeiro texto que não é código, sigla nem Sim/Não
          const usadas = [chave(x, NOMES_COD), chave(x, NOMES_SIGLA)];
          const k = Object.keys(x).find((c) => !usadas.includes(c) && typeof x[c] === 'string' && /[A-Za-zÀ-ú]{3,}/.test(x[c]) && !/^(sim|n[aã]o|s|n)$/i.test(x[c].trim()));
          nome = k ? txt(x[k]) : '';
        }
        return { codigo: campo(x, NOMES_COD), sigla: campo(x, NOMES_SIGLA), nome };
      });
    } catch { lista = []; }
    // tipos que estão nos títulos em aberto (pega também tipo sem cadastro); cadastro vazio e sem uso fica de fora
    const emUso = await db.consultar(`SELECT DISTINCT LTRIM(RTRIM(CAST([TipoDoc] AS NVARCHAR(10)))) AS C FROM ${id(banco)}.dbo.[Contas a Receber]`).catch(() => []);
    const usados = new Set(emUso.map((u) => txt(u.C).toUpperCase()).filter(Boolean));
    lista = lista.filter((t) => t.codigo && (t.nome || t.sigla || usados.has(t.codigo.toUpperCase())));
    for (const c of usados) if (!lista.some((t) => t.codigo.toUpperCase() === c)) lista.push({ codigo: c, sigla: '', nome: '' });
    // ordem crescente do código (01, 02, 03...)
    return lista.sort((a, b) => {
      const na = Number(a.codigo), nb = Number(b.codigo);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true });
    });
  }

  /** Nome do cliente: fantasia; se estiver vazio, a razão social (cada ERP/cliente preenche um). */
  const exprNome = {};
  async function nomeCliente(banco) {
    if (exprNome[banco]) return exprNome[banco];
    const m = await colunasGravaveis(banco, 'Clientes').catch(() => new Map());
    const cols = ['Nome_Fanta', 'Razao', 'Razao_Social', 'RazaoSocial', 'Nome'].map((n) => m.get(n.toUpperCase())).filter(Boolean);
    const partes = cols.map((c) => `NULLIF(LTRIM(RTRIM(CAST(K.${id(c.nome)} AS NVARCHAR(120)))), '')`);
    exprNome[banco] = partes.length > 1 ? `COALESCE(${partes.join(', ')})` : partes[0] || 'CAST(NULL AS NVARCHAR(120))';
    return exprNome[banco];
  }

  /**
   * Carga dos títulos (rápido: duas consultas para a lista inteira, em vez de uma por título).
   * Pedido = número antes do traço no documento (006670-A/A → pedido 006670), do mesmo cliente do título.
   * Do pedido vem a carga; a carga é a de mesmo número com a data mais próxima do pedido (a partir dele).
   * Situação da carga: A = acertada, L = liberada.
   */
  const estruturaCarga = {};
  async function estruturaDaCarga(banco) {
    if (estruturaCarga[banco] !== undefined) return estruturaCarga[banco];
    const [pd, cg] = await Promise.all(['Pedidos', 'Cargas'].map((t) => colunasGravaveis(banco, t).catch(() => new Map())));
    const tem = (m, n) => m.get(n.toUpperCase());
    const num = tem(pd, 'Numero'), carga = tem(pd, 'Carga');
    if (!num || !carga || !tem(cg, 'Carga') || !tem(cg, 'Data') || !tem(cg, 'Situacao')) return (estruturaCarga[banco] = null);
    estruturaCarga[banco] = {
      tam: Math.max(1, Math.min(20, largura(num, 8))),
      cli: ['CodClFo', 'Cliente', 'CodCli'].map((x) => tem(pd, x)).find(Boolean) || null,
      data: tem(pd, 'Data') || null,
    };
    return estruturaCarga[banco];
  }
  const semZ = (v) => txt(v).replace(/^0+(?=.)/, '');
  async function cargasDosTitulos(banco, titulos) {
    const E = await estruturaDaCarga(banco);
    if (!E || !titulos.length) return new Map();
    const numeroPedido = (doc) => { const p = txt(doc).split('-')[0].trim(); return /^\d+$/.test(p) && p.length <= E.tam ? p.padStart(E.tam, '0') : ''; };
    const nums = [...new Set(titulos.map((t) => numeroPedido(t.documento)).filter(Boolean))];
    const pedidos = new Map();   // numero → [{cliente, carga, data}]
    for (let k = 0; k < nums.length; k += 800) {   // em blocos (limite de parâmetros do SQL Server)
      const bloco = nums.slice(k, k + 800), prm = {};
      bloco.forEach((n, i) => { prm['p' + i] = n; });
      const r = await db.consultar(`SELECT LTRIM(RTRIM(CAST(P.[Numero] AS NVARCHAR(30)))) AS N, LTRIM(RTRIM(CAST(P.[Carga] AS NVARCHAR(10)))) AS C
          ${E.cli ? `, LTRIM(RTRIM(CAST(P.${id(E.cli.nome)} AS NVARCHAR(30)))) AS K` : ''}${E.data ? `, P.${id(E.data.nome)} AS D` : ''}
        FROM ${id(banco)}.dbo.[Pedidos] AS P WHERE P.[Numero] IN (${bloco.map((_, i) => '@p' + i).join(', ')})`, prm);
      for (const x of r) { const l = pedidos.get(x.N) || []; l.push({ cliente: semZ(x.K), carga: txt(x.C), data: x.D ? new Date(x.D) : null }); pedidos.set(x.N, l); }
    }
    const numerosCarga = [...new Set([...pedidos.values()].flat().map((p) => p.carga).filter((c) => /[1-9A-Za-z]/.test(c)))];
    const cargas = new Map();   // carga → [{data, sit}]
    for (let k = 0; k < numerosCarga.length; k += 800) {
      const bloco = numerosCarga.slice(k, k + 800), prm = {};
      bloco.forEach((n, i) => { prm['c' + i] = n; });
      const r = await db.consultar(`SELECT LTRIM(RTRIM(CAST(C.[Carga] AS NVARCHAR(10)))) AS C, C.[Data] AS D, LTRIM(RTRIM(CAST(C.[Situacao] AS NVARCHAR(5)))) AS S
        FROM ${id(banco)}.dbo.[Cargas] AS C WHERE C.[Carga] IN (${bloco.map((_, i) => '@c' + i).join(', ')})`, prm);
      for (const x of r) { const l = cargas.get(x.C) || []; l.push({ data: x.D ? new Date(x.D) : null, sit: txt(x.S).toUpperCase() }); cargas.set(x.C, l); }
    }
    const res = new Map();
    for (const t of titulos) {
      const lista = pedidos.get(numeroPedido(t.documento)) || [];
      const p = E.cli ? lista.find((x) => x.cliente === semZ(t.codigo)) : lista[0];
      if (!p || !/[1-9A-Za-z]/.test(p.carga)) continue;
      const cs = cargas.get(p.carga) || [];
      const nota = (c) => (!p.data || !c.data ? [0, 0] : [c.data >= p.data ? 0 : 1, Math.abs(c.data - p.data)]);
      const c = cs.slice().sort((a, b) => { const x = nota(a), y = nota(b); return x[0] - y[0] || x[1] - y[1]; })[0];
      res.set(t.documento, { carga: p.carga, situacao: c ? c.sit : '' });
    }
    return res;
  }

  /** Contas a Receber em aberto da empresa, pelos filtros (vencimento de/até, tipo de documento, cliente/documento). */
  async function localizar(banco, f) {
    const de = lerData(f && f.de), ate = lerData(f && f.ate);
    if (!de || !ate) throw new Error('Informe o vencimento (de / até) no formato dd/mm/aaaa.');
    if (de > ate) throw new Error('No vencimento, a data inicial é depois da final.');
    const prm = { de, ate: new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() + 1) };
    let onde = 'CR.[DataVen] >= @de AND CR.[DataVen] < @ate';
    const NOME = await nomeCliente(banco);
    // tipo de documento: um ou vários (nenhum = todos)
    const tipos = [...new Set([].concat(f.tiposDoc || [], f.tipoDoc || []).map(txt).filter(Boolean))].slice(0, 200);
    if (tipos.length) { onde += ` AND LTRIM(RTRIM(CAST(CR.[TipoDoc] AS NVARCHAR(10)))) IN (${tipos.map((_, i) => '@td' + i).join(', ')})`; tipos.forEach((t, i) => { prm['td' + i] = t; }); }
    if (txt(f.busca)) {
      // valor: 290,16 / 1.127,21 / 290.16 / 290 → acha o título com esse valor
      const b = txt(f.busca).replace(/^R\$\s*/i, '');
      const m = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(b) ? b.replace(/\./g, '').replace(',', '.') : /^\d+\.\d{1,2}$/.test(b) ? b : '';
      const valor = m ? Number(m) : NaN;
      const porValor = Number.isFinite(valor) && valor > 0 ? ' OR ABS(CR.[ValPre] - @bv) < 0.005' : '';
      onde += ` AND (CAST(CR.[DocPag] AS NVARCHAR(60)) LIKE @b OR ${NOME} LIKE @b OR LTRIM(RTRIM(CAST(CR.[Codigo] AS NVARCHAR(30)))) = @bc${porValor})`;
      prm.b = `%${txt(f.busca)}%`; prm.bc = txt(f.busca);
      if (porValor) prm.bv = valor;
    }
    const r = await db.consultar(`
      SELECT TOP 3000 CR.[DocPag], CR.[Codigo], ${NOME} AS Nome, T.[Abrev_Doc], CR.[TipoDoc], CR.[DataEmi], CR.[DataVen],
             CR.[ValPre], CR.[Juros_Dia], CR.[ValorMulta], CR.[Observacao]
      FROM ${id(banco)}.dbo.[Contas a Receber] AS CR
      LEFT JOIN ${id(banco)}.dbo.[Clientes] AS K ON K.[Codigo] = CR.[Codigo]
      LEFT JOIN ${id(banco)}.dbo.[Tipos de Documentos a Receber] AS T ON T.[Codigo] = CR.[TipoDoc]
      WHERE ${onde}
      ORDER BY CR.[DataVen], 3, CR.[DocPag]`, prm);
    const lista = r.map((x) => ({
      documento: txt(x.DocPag), codigo: txt(x.Codigo), nome: txt(x.Nome) || txt(x.Codigo),
      tipo: txt(x.Abrev_Doc) || txt(x.TipoDoc), emissao: data(x.DataEmi), vencimento: data(x.DataVen),
      valor: r2(num(x.ValPre)), taxaJuros: num(x.Juros_Dia), multa: r2(num(x.ValorMulta)), observacao: txt(x.Observacao),
      carga: '', situacaoCarga: '', recAnterior: 0, qtdRecAnterior: 0, credito: 0,
    }));
    // recebimento anterior: lançado para o título e ainda não baixado
    const rp = lista.length ? await sqlRecPendentes(banco).catch(() => null) : null;
    if (rp) {
      const pend = await db.consultar(`SELECT ${rp.cod} AS C, ${rp.doc} AS D, SUM(R.[Valor]) AS RecPend, COUNT(*) AS Qtd
        FROM ${rp.tabela} AS R WHERE ${rp.onde} AND ISNULL(LTRIM(RTRIM(CAST(R.[DocPag] AS NVARCHAR(60)))), '') <> ''
        GROUP BY ${rp.cod}, ${rp.doc}`).catch(() => []);
      const m = new Map(pend.map((x) => [`${txt(x.C)}|${txt(x.D).toUpperCase()}`, x]));
      for (const t of lista) {
        const x = m.get(`${t.codigo}|${t.documento.toUpperCase()}`);
        if (x && r2(num(x.RecPend)) > 0) { t.recAnterior = r2(num(x.RecPend)); t.qtdRecAnterior = num(x.Qtd); }
      }
    }
    // crédito do cliente (adiantamento): saldo da conta 1.<cliente> nos MovimentosFinanceiros
    const ec = lista.length ? await estruturaCredito(banco).catch(() => null) : null;
    if (ec) {
      const sc = await db.consultar(`SELECT LTRIM(RTRIM(M.[Conta])) AS Conta, ${ec.saldo} AS SaldoCred FROM ${ec.tabela} AS M
        WHERE M.[Conta] LIKE '1.%' GROUP BY LTRIM(RTRIM(M.[Conta])) HAVING ${ec.saldo} > 0.005`).catch(() => []);
      const m = new Map(sc.map((x) => [txt(x.Conta), r2(num(x.SaldoCred))]));
      for (const t of lista) t.credito = m.get(contaCredito(t.codigo)) || 0;
    }
    if (f.verCarga) {   // só quando a flag "Exibir situação da carga" está marcada
      const cg = await cargasDosTitulos(banco, lista).catch(() => new Map());
      for (const t of lista) { const c = cg.get(t.documento); if (c) { t.carga = c.carga; t.situacaoCarga = c.situacao; } }
    }
    return lista;
  }

  /**
   * Baixa no ERP. itens: [{ documento, dataRecebimento, dataBaixa, principal, desconto, multa, juros, cheque, observacao }]
   * opcoes: { banco, empresa (nome), tipoRecebimento (código), usuario (quem baixou) }
   */
  async function baixar(opcoes, itens) {
    const banco = txt(opcoes && opcoes.banco), empresa = txt(opcoes && opcoes.empresa) || banco;
    const usuario = txt(opcoes && opcoes.usuario).toUpperCase();
    const lista = Array.isArray(itens) ? itens : [];
    if (!banco) throw new Error('Escolha a empresa.');
    if (!usuario) throw new Error('Informe o usuário que está baixando (Configurações).');
    if (!lista.length) throw new Error('Passe pelo menos um título para a grade de baixa.');
    const repetido = new Set();
    const hoje = semHora(new Date());
    const plano = lista.map((i) => {
      const doc = txt(i.documento);
      if (!doc) throw new Error('Título sem número de documento.');
      if (repetido.has(doc.toUpperCase())) throw new Error(`O título ${doc} está duas vezes na grade de baixa.`);
      repetido.add(doc.toUpperCase());
      const dataPag = lerData(i.dataBaixa);   // dia em que o dinheiro entrou na conta (DataBaixa e movimento do caixa)
      if (!dataPag) throw new Error(`Data da baixa inválida no título ${doc} (use dd/mm/aaaa).`);
      // a data da baixa pode ser futura: é o dia em que o dinheiro cai na conta (conciliação), D+1 / D+2 conforme o contrato
      const dataRec = txt(i.dataRecebimento) ? lerData(i.dataRecebimento) : dataPag;   // dia em que o cliente pagou (DataPag)
      if (!dataRec) throw new Error(`Data do recebimento inválida no título ${doc} (use dd/mm/aaaa).`);
      if (dataRec > hoje) throw new Error(`A data do recebimento do título ${doc} está no futuro (é o dia em que o cliente pagou).`);
      if (dataRec > dataPag) throw new Error(`Data da baixa inferior à data do pagamento no título ${doc} (baixa ${fmtData(dataPag)}, pagamento ${fmtData(dataRec)}). Nada foi gravado.`);
      const nn = (v) => Math.max(0, r2(num(v)));
      const principal = i.principal === null || i.principal === undefined || i.principal === '' ? null : nn(i.principal);
      if (principal !== null && principal <= 0) throw new Error(`O título ${doc} está sem valor para baixar.`);
      const retencoes = (Array.isArray(i.retencoes) ? i.retencoes : []).map((x) => ({ tipo: txt(x && x.tipo), valor: nn(x && x.valor) })).filter((x) => x.valor > 0);
      if (retencoes.some((x) => !x.tipo)) throw new Error(`Escolha o tipo de cada retenção do título ${doc}.`);
      return { doc, i, dataPag, dataRec, principal, desconto: nn(i.desconto), multa: nn(i.multa), juros: nn(i.juros), retencoes,
        retencao: r2(retencoes.reduce((a, x) => a + x.valor, 0)), total: 0, parcial: false,
        recInformado: i.recAnterior === null || i.recAnterior === undefined || i.recAnterior === '' ? null : r2(num(i.recAnterior)),
        restInformado: i.restante === null || i.restante === undefined || i.restante === '' ? null : r2(num(i.restante)),
        recAnterior: 0, restante: 0, credito: Math.max(0, r2(num(i.credito))), codigo: '',
        cliente: '', mov: null, nroBaixa: '', valorErp: 0 };
    });

    // período aberto do ERP (DataFecha a DataAberta): nada para trás nem para frente
    const per = await periodoAberto(banco);
    for (const p of plano) conferirPeriodo(per, p.doc, p.dataRec, p.dataPag);

    const caixa = await tabelasCaixa(banco);
    if (!caixa.tipos) throw new Error(`Não achei a tabela de Tipos de Recebimento da empresa ${empresa}: ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.movimento) throw new Error(`Não achei a tabela de movimento do caixa/banco da empresa ${empresa}: ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.baixas || !caixa.baixasNome) throw new Error(`Não achei a tabela de baixas do ERP da empresa ${empresa} (colunas NroBaixa, TipoRec, DataPag, Valor, DataBaixa, NroLanc, RowId): ${caixa.aviso}. Nada foi gravado.`);
    if (!caixa.colNroBaixa) throw new Error(`O Contas Recebidas da empresa ${empresa} não tem a coluna NroBaixa (que liga o título à baixa). Nada foi gravado.`);
    const { lista: formas } = await tiposRecebimento(banco);
    const cod = txt(opcoes.tipoRecebimento);
    if (!cod) throw new Error('Escolha o tipo de recebimento no quadro Pagamento. Nada foi gravado.');
    const f = formas.find((x) => x.codigo.toUpperCase() === cod.toUpperCase());
    if (!f) throw new Error(`O tipo de recebimento ${cod} não existe na empresa ${empresa}. Nada foi gravado.`);
    // o lançamento do caixa/banco precisa do Grupo (coluna obrigatória no ERP): vem do cadastro do tipo de recebimento
    if (f.conta && !f.grupo) throw new Error(`O tipo de recebimento ${f.codigo} - ${f.nome} tem a conta ${f.conta}, mas está sem o Grupo do caixa/banco no cadastro Tipos de Recebimento do ERP (campo GrupoCxBco). Preencha o grupo no ERP ou use outro tipo de recebimento. Nada foi gravado.`);
    const rec = await colunasGravaveis(banco, 'Contas Recebidas');
    const abe = await colunasGravaveis(banco, 'Contas a Receber');
    const bx = await colunasGravaveis(banco, caixa.baixasNome);
    // retenções: tipos válidos e a tabela onde ficam
    let ret = null;
    if (plano.some((p) => p.retencoes.length)) {
      if (!caixa.retencoes) throw new Error(`Não achei a tabela de retenções dos títulos recebidos da empresa ${empresa}: ${caixa.avisoRetencao}. Nada foi gravado.`);
      const { lista: tiposRet } = await tiposRetencao(banco);
      for (const p of plano) for (const x of p.retencoes) {
        const t = tiposRet.find((y) => y.codigo.toUpperCase() === x.tipo.toUpperCase());
        if (!t) throw new Error(`O tipo de retenção ${x.tipo} (título ${p.doc}) não existe na empresa ${empresa}. Nada foi gravado.`);
        x.tipo = t.codigo; x.nome = t.nome;
      }
      ret = { tabela: `${id(banco)}.dbo.${id(caixa.retencoes)}`, cols: await colunasGravaveis(banco, caixa.retencoes),
        temIdentidade: (await db.consultar(`SELECT COUNT(*) AS N FROM ${id(banco)}.sys.columns WHERE object_id = OBJECT_ID(@t) AND is_identity = 1`,
          { t: `${id(banco)}.dbo.${id(caixa.retencoes)}` }))[0].N > 0 };
    }
    // Eventos do Sistema: o mesmo registro que o ERP faz ao baixar ("Baixou Conta a Receber: Empresa=01;Codigo=...;DocPag=...;TipoDoc=..;NroRef=...").
    // O Tipo e o formato da Hora seguem o que o ERP já gravou nesses eventos.
    let ev = null;
    if (caixa.eventos) {
      const ex = (await db.consultar(`SELECT TOP 1 [Tipo], [Hora] FROM ${caixa.eventos} WHERE [Descricao] LIKE 'Baixou Conta a Receber:%' ORDER BY [Data] DESC, [Hora] DESC`).catch(() => []))[0]
        || (await db.consultar(`SELECT TOP 1 [Tipo], [Hora] FROM ${caixa.eventos} GROUP BY [Tipo], [Hora] ORDER BY COUNT(*) DESC`).catch(() => []))[0];
      const agora = new Date();
      const hhmmss = [agora.getHours(), agora.getMinutes(), agora.getSeconds()].map((n) => String(n).padStart(2, '0'));
      const horaEx = txt(ex && ex.Hora);
      ev = {
        data: semHora(agora),
        hora: /:/.test(horaEx) ? hhmmss.join(':').slice(0, Math.max(5, horaEx.length)) : hhmmss.join(''),
        tipo: txt(ex && ex.Tipo) || 'B',
        usuario: usuario.slice(0, 30),
        estacao: txt(opcoes.estacao).toUpperCase().slice(0, 20),
      };
    }
    const tipoEntrada = 'D';   // dinheiro entrando no caixa/banco: o ERP lança como D
    const RCV = `${id(banco)}.dbo.[Contas Recebidas]`, ABE = `${id(banco)}.dbo.[Contas a Receber]`, CLI = `${id(banco)}.dbo.[Clientes]`;
    const onde = 'UPPER(LTRIM(RTRIM(CAST(CR.[DocPag] AS NVARCHAR(60))))) = UPPER(@doc)';
    const numerosDoDia = new Map();
    let proxBaixa;

    const NOME = await nomeCliente(banco);
    const rp = await sqlRecPendentes(banco).catch(() => null);
    const colTr = bx.get('TIPOREC');
    const tipoRecAnterior = colTr && !/char|text/.test(colTr.tipo) ? 99 : '99';   // 99 = Rec. Anterior no ERP
    // crédito do cliente (adiantamento)
    let ec = null, tipoCredito = null;
    if (plano.some((p) => p.credito > 0)) {
      ec = await estruturaCredito(banco);
      if (!ec) throw new Error(`Não achei a tabela MovimentosFinanceiros (com Conta, Tipo e Valor) da empresa ${empresa}: não dá para usar o crédito do cliente. Nada foi gravado.`);
      const fc = formas.find((x) => /^cr[eé]dito/i.test(x.nome)) || formas.find((x) => Number(x.codigo) === 6);
      const cod06 = fc ? fc.codigo : '06';
      tipoCredito = colTr && !/char|text/.test(colTr.tipo) ? Number(cod06) : cod06;
    }
    const saldoCredito = new Map();   // cliente → crédito que ainda dá para usar nesta baixa
    await db.transacao(async (tx) => {
      for (const p of plano) {
        const n = (await tx.consultar(`SELECT COUNT(*) AS N, MAX(CR.[ValPre]) AS V, MAX(${NOME}) AS Nome, MAX(LTRIM(RTRIM(CAST(CR.[Codigo] AS NVARCHAR(30))))) AS Cod
          FROM ${ABE} AS CR WITH (UPDLOCK) LEFT JOIN ${CLI} AS K ON K.[Codigo] = CR.[Codigo] WHERE ${onde}`, { doc: p.doc }))[0];
        if (!n || !num(n.N)) throw new Error(`O título ${p.doc} não está mais no Contas a Receber do ERP (já foi baixado?). Nada foi gravado.`);
        if (num(n.N) > 1) throw new Error(`O documento ${p.doc} aparece ${n.N} vezes no Contas a Receber do ERP: baixe esse no ERP. Nada foi gravado.`);
        p.valorErp = r2(num(n.V));
        p.cliente = txt(n.Nome);
        p.codigo = txt(n.Cod);
        // integral: o principal é o valor que está hoje no ERP; parcial: o que foi informado (menor que o valor)
        if (p.principal === null || p.principal >= p.valorErp - 0.005) p.principal = p.valorErp;
        p.parcial = p.principal < p.valorErp - 0.005;
        if (p.desconto > p.principal + 0.001) throw new Error(`O desconto do título ${p.doc} é maior que o valor baixado. Nada foi gravado.`);
        // total recebido = principal − desconto + multa + juros − retenção (a retenção o cliente não paga: fica retida)
        const bruto = r2(p.principal - p.desconto + p.multa + p.juros);
        if (p.retencao > bruto + 0.001) throw new Error(`A retenção do título ${p.doc} (${moeda(p.retencao)}) é maior que o valor a receber (${moeda(bruto)}). Nada foi gravado.`);
        p.total = r2(bruto - p.retencao);
        if (p.total <= 0 && !p.retencao) throw new Error(`O total do título ${p.doc} ficou zerado. Nada foi gravado.`);

        // recebimento anterior (lançado e ainda não baixado): vira a linha 99 e só o restante entra no caixa
        if (rp) {
          const rr = (await tx.consultar(`SELECT SUM(R.[Valor]) AS RecPend, COUNT(*) AS Qtd FROM ${rp.tabela} AS R WITH (UPDLOCK)
            WHERE ${rp.onde} AND ${rp.cod} = (SELECT TOP 1 LTRIM(RTRIM(CAST(CR.[Codigo] AS NVARCHAR(30)))) FROM ${ABE} AS CR WHERE ${onde}) AND ${rp.doc} = UPPER(@doc)`, { doc: p.doc }))[0];
          p.recAnterior = r2(num(rr && rr.RecPend));
        }
        // crédito do cliente: não pode passar do saldo (somando os títulos do mesmo cliente nesta baixa)
        if (p.credito > 0) {
          const cc = contaCredito(p.codigo);
          if (!saldoCredito.has(cc)) {
            const sq = (await tx.consultar(`SELECT ${ec.saldo} AS SaldoCred FROM ${ec.tabela} AS M WITH (UPDLOCK, HOLDLOCK) WHERE LTRIM(RTRIM(M.[Conta])) = @c`, { c: cc }))[0];
            saldoCredito.set(cc, r2(num(sq && sq.SaldoCred)));
          }
          const disp = saldoCredito.get(cc);
          if (p.credito > disp + 0.005) throw new Error(`O crédito usado no título ${p.doc} (${moeda(p.credito)}) é maior que o crédito disponível do cliente ${p.codigo} (${moeda(disp)}). Nada foi gravado.`);
          saldoCredito.set(cc, r2(disp - p.credito));
        }
        if (p.recAnterior > 0 || p.credito > 0) {
          if (p.restInformado === null) throw new Error(`O título ${p.doc} usa ${p.recAnterior > 0 ? `recebimento anterior de ${moeda(p.recAnterior)}` : `crédito do cliente de ${moeda(p.credito)}`}: informe o restante. Nada foi gravado.`);
          p.restante = r2(p.total - p.recAnterior - p.credito);
          if (p.restante < -0.005) throw new Error(`No título ${p.doc}, recebimento anterior + crédito (${moeda(p.recAnterior + p.credito)}) passam do total a receber (${moeda(p.total)}). Nada foi gravado.`);
          if (Math.abs(p.restInformado - p.restante) > 0.005) throw new Error(`O título ${p.doc} não fecha com os recebimentos: ${p.recAnterior > 0 ? `anterior ${moeda(p.recAnterior)} + ` : ''}${p.credito > 0 ? `crédito ${moeda(p.credito)} + ` : ''}restante ${moeda(p.restInformado)} = ${moeda(p.recAnterior + p.credito + p.restInformado)}, mas o total recebido é ${moeda(p.total)}. Nada foi gravado.`);
          p.restante = Math.max(0, p.restante);
        }
        if (p.recAnterior > 0) {
          if (p.recInformado === null || p.restInformado === null) throw new Error(`O título ${p.doc} tem recebimento anterior de ${moeda(p.recAnterior)} lançado no ERP: clique nele na grade de baixa e informe o restante. Nada foi gravado.`);
          if (Math.abs(p.recInformado - p.recAnterior) > 0.005) throw new Error(`O recebimento anterior do título ${p.doc} mudou no ERP (agora ${moeda(p.recAnterior)}, na tela ${moeda(p.recInformado)}): localize de novo. Nada foi gravado.`);
          if (p.parcial) throw new Error(`O título ${p.doc} tem recebimento anterior de ${moeda(p.recAnterior)}: baixe o título inteiro (não dá baixa parcial). Nada foi gravado.`);
        } else {
          if (p.recInformado > 0) throw new Error(`O recebimento anterior do título ${p.doc} não está mais pendente no ERP: localize de novo. Nada foi gravado.`);
          if (!(p.credito > 0)) p.restante = p.total;
        }

        // 2. entrada no caixa/banco: conta e grupo vêm do tipo de recebimento
        if (f.conta && p.restante > 0) {
          if (caixa.contas) {
            const ct = (await tx.consultar(`SELECT [Descricao], [DataAbert], [DataEncer], [DataFecha] FROM ${caixa.contas} WHERE LTRIM(RTRIM([Codigo])) = @c`, { c: f.conta }))[0];
            if (!ct) throw new Error(`A conta ${f.conta} do tipo de recebimento "${f.nome}" não existe no cadastro de contas do caixa/banco. Nada foi gravado.`);
            const dia = (d) => (d ? semHora(d).getTime() : NaN);
            const dp = p.dataPag.getTime();
            if (!Number.isNaN(dia(ct.DataEncer)) && dp >= dia(ct.DataEncer)) throw new Error(`A conta ${f.conta} (${txt(ct.Descricao)}) está encerrada desde ${data(ct.DataEncer)}: não dá para lançar o título ${p.doc}. Nada foi gravado.`);
            if (!Number.isNaN(dia(ct.DataFecha)) && dp <= dia(ct.DataFecha)) throw new Error(`O caixa/banco ${f.conta} (${txt(ct.Descricao)}) está fechado até ${data(ct.DataFecha)}: o título ${p.doc} tem baixa em ${fmtData(p.dataPag)}. Reabra o caixa no ERP ou use outra data. Nada foi gravado.`);
            if (!Number.isNaN(dia(ct.DataAbert)) && dp < dia(ct.DataAbert)) throw new Error(`A conta ${f.conta} (${txt(ct.Descricao)}) só foi aberta em ${data(ct.DataAbert)}: o título ${p.doc} tem baixa em ${fmtData(p.dataPag)}. Nada foi gravado.`);
          }
          const chaveDia = fmtData(p.dataPag);
          let prox = numerosDoDia.get(chaveDia);
          if (prox === undefined) {
            const mx = (await tx.consultar(`SELECT MAX(CASE WHEN ISNUMERIC([Numero]) = 1 THEN CAST([Numero] AS INT) END) AS M
              FROM ${caixa.movimento} WITH (UPDLOCK, HOLDLOCK) WHERE [Data] = @d`, { d: p.dataPag }))[0];
            prox = num(mx && mx.M) + 1;
          }
          if (prox > 9999) throw new Error(`O movimento do caixa de ${fmtData(p.dataPag)} já chegou ao número 9999. Nada foi gravado.`);
          numerosDoDia.set(chaveDia, prox + 1);
          const numero = String(prox).padStart(4, '0');
          const hist = ` ${(p.cliente || p.doc).slice(0, 35).trim()} ref. doc. ${p.doc}`;
          await tx.executar(`
            INSERT INTO ${caixa.movimento} ([Data], [Numero], [Grupo], [Conta], [Tipo], [Hist1], [Hist2], [Hist3], [Valor])
            VALUES (@d, @n, @g, @c, @tp, @h1, @h2, @h3, @v)`, {
            d: p.dataPag, n: numero, g: f.grupo || null, c: f.conta, tp: tipoEntrada, h1: hist.slice(0, 50), h2: hist.slice(50, 100), h3: '', v: p.restante,
          });
          p.mov = { numero, conta: f.conta, grupo: f.grupo };
        }

        // 3. a baixa do ERP (uma por título): NroBaixa = próximo da sequência; NroLanc = lançamento do caixa
        const colNro = bx.get('NROBAIXA');
        const nroNumerico = !/char|text/.test(colNro.tipo);
        if (proxBaixa === undefined) {
          const mx = (await tx.consultar(`SELECT MAX(CASE WHEN ISNUMERIC([NroBaixa]) = 1 THEN CAST([NroBaixa] AS BIGINT) END) AS M
            FROM ${caixa.baixas} WITH (UPDLOCK, HOLDLOCK)`))[0];
          proxBaixa = num(mx && mx.M) + 1;
        }
        const pb = proxBaixa++;
        const nroBaixa = nroNumerico ? pb : String(pb).padStart(largura(colNro, 8), '0');
        const vb = new Map([
          ['NROBAIXA', '@nb'], ['TIPOREC', '@tr'], ['DATAPAG', '@drec'], ['VALOR', '@v'], ['DATABAIXA', '@dpag'], ['NROLANC', '@nl'],
          ['ROWID', /char|text/.test(bx.get('ROWID').tipo) ? 'CAST(NEWID() AS CHAR(36))' : 'NEWID()'],
        ]);
        for (const c of bx.values()) {   // as outras obrigatórias ficam como o ERP deixa (vazio / zero)
          if (vb.has(c.nome.toUpperCase()) || c.vazio || c.padrao) continue;
          if (/char|text/.test(c.tipo)) vb.set(c.nome.toUpperCase(), "''");
          else if (/int|numeric|decimal|money|float|real|bit/.test(c.tipo)) vb.set(c.nome.toUpperCase(), '0');
          else throw new Error(`A tabela de baixas do ERP tem a coluna obrigatória ${c.nome} (${c.tipo}) que o programa não sabe preencher. Nada foi gravado.`);
        }
        const colsBx = [...bx.values()].filter((c) => vb.has(c.nome.toUpperCase()));
        const insBx = `INSERT INTO ${caixa.baixas} (${colsBx.map((c) => id(c.nome)).join(', ')}) VALUES (${colsBx.map((c) => vb.get(c.nome.toUpperCase())).join(', ')})`;
        // o que entrou agora (tipo escolhido, com o lançamento do caixa); sem recebimento anterior é o total
        if (p.restante > 0 || (!p.recAnterior && !p.credito)) {
          await tx.executar(insBx, { nb: nroBaixa, tr: f.codigo, drec: p.dataRec, v: p.restante, dpag: p.dataPag, nl: p.mov ? p.mov.numero : '' });
        }
        // recebimento anterior: TipoRec 99, sem lançamento (o caixa já foi movimentado quando ele foi lançado)
        if (p.recAnterior > 0) {
          await tx.executar(insBx, { nb: nroBaixa, tr: tipoRecAnterior, drec: p.dataRec, v: p.recAnterior, dpag: p.dataPag, nl: '' });
        }
        // crédito do cliente: tipo Credito (06) na baixa, sem caixa, e o C que consome o crédito nos MovimentosFinanceiros
        if (p.credito > 0) {
          await tx.executar(insBx, { nb: nroBaixa, tr: tipoCredito, drec: p.dataRec, v: p.credito, dpag: p.dataPag, nl: '' });
          const vm = new Map();
          const doTit = (nome) => (abe.has(nome) ? `CR.${id(abe.get(nome).nome)}` : null);
          for (const c of ec.cols.values()) {
            const k = c.nome.toUpperCase();
            if (k === 'EMPRESA') vm.set(k, doTit('EMPRESA') || "''");
            else if (k === 'DATA') vm.set(k, '@md');
            else if (k === 'CONTA') vm.set(k, '@mc');
            else if (k === 'TIPO') vm.set(k, "'C'");
            else if (k === 'ORIGEM') vm.set(k, "'R'");
            else if (k === 'VALOR') vm.set(k, '@mv');
            else if (k === 'HISTORICO') vm.set(k, '@mh');
            else if (k === 'DOCPAG') vm.set(k, '@doc');
            else if (k === 'ID' && !ec.temIdentidade) vm.set(k, `(SELECT ISNULL(MAX([Id]), 0) + 1 FROM ${ec.tabela} WITH (UPDLOCK, HOLDLOCK))`);
            else if (!c.vazio && !c.padrao) {
              if (/char|text/.test(c.tipo)) vm.set(k, "''");
              else if (/int|numeric|decimal|money|float|real|bit/.test(c.tipo)) vm.set(k, '0');
              else if (/date|time/.test(c.tipo)) vm.set(k, '@md');
              else throw new Error(`A tabela MovimentosFinanceiros tem a coluna obrigatória ${c.nome} (${c.tipo}) que o programa não sabe preencher. Nada foi gravado.`);
            }
          }
          const cm = [...ec.cols.values()].filter((c) => vm.has(c.nome.toUpperCase()));
          const hc = ec.cols.get('HISTORICO');
          await tx.executar(`INSERT INTO ${ec.tabela} (${cm.map((c) => id(c.nome)).join(', ')})
            SELECT ${cm.map((c) => vm.get(c.nome.toUpperCase())).join(', ')} FROM ${ABE} AS CR WHERE ${onde}`,
          { doc: p.doc, md: p.dataPag, mc: contaCredito(p.codigo), mv: p.credito, mh: `Valor cfe. doc. ${p.doc}`.slice(0, hc ? largura(hc, 100) : 100) });
        }
        p.nroBaixa = String(nroBaixa);

        // 4. Contas Recebidas: tudo o que tem o mesmo nome no Contas a Receber + os campos do pagamento
        const prm = { doc: p.doc, dpag: p.dataPag, drec: p.dataRec, pri: p.principal, multa: p.multa, juros: p.juros, desc: p.desconto };
        const valores = new Map();
        const por = (nomes, expr, texto = false) => { const c = achar(rec, nomes, texto); if (c) valores.set(c.nome.toUpperCase(), expr); return c; };
        if (!por(['DataPag'], '@drec')) throw new Error('A tabela Contas Recebidas não tem a coluna DataPag. Nada foi gravado.');
        for (const nm of ['DataRec', 'DataReceb', 'DataRecebimento', 'DtReceb']) por([nm], '@drec');
        for (const nm of ['DataBaixa', 'DtBaixa']) por([nm], '@dpag');
        const cNro = rec.get(caixa.colNroBaixa.toUpperCase());
        valores.set(caixa.colNroBaixa.toUpperCase(), '@nrob'); prm.nrob = /char|text/.test(cNro.tipo) ? p.nroBaixa : Number(p.nroBaixa);
        const quem = por(['BaixadoPor', 'UsuarioBaixa', 'UsuBaixa', 'UserBaixa', 'OperBaixa', 'LoginBaixa', 'Baixador', 'Usuario'], '@quem', true);
        if (quem) prm.quem = usuario.slice(0, largura(quem, 30));
        por(['ValPre'], '@pri');
        por(['ValorMulta', 'Multa'], '@multa');
        por(['Juros'], '@juros');
        por(['Desconto'], '@desc');
        por(['OutrosAcre'], '0'); por(['TaxCob'], '0');
        prm.ret = p.retencao;
        por(['ValorRet', 'ValRet', 'ValorRetencao', 'ValRetencao', 'Retencoes'], '@ret');
        if (caixa.colForma) { valores.set(caixa.colForma.toUpperCase(), '@forma'); prm.forma = f.codigo; }
        const ch = txt(p.i.cheque);
        if (ch) { const c = por(['NroCheq', 'NroCheque', 'NumCheque', 'Cheque', 'NumeroCheque'], '@cheque', true); if (c) prm.cheque = ch.slice(0, largura(c, 30)); }
        const ob = txt(p.i.observacao);
        if (ob) { const c = por(['Observacao', 'Obs', 'Observação', 'Historico'], '@obs', true); if (c) prm.obs = ob.slice(0, largura(c, 300)); }
        const colunas = [...rec.values()].filter((c) => valores.has(c.nome.toUpperCase()) || abe.has(c.nome.toUpperCase()));
        const faltam = [...rec.values()].filter((c) => !colunas.includes(c) && !c.vazio && !c.padrao).map((c) => c.nome);
        if (faltam.length) throw new Error(`O Contas Recebidas tem colunas obrigatórias que não existem no Contas a Receber: ${faltam.join(', ')}. Nada foi gravado.`);
        await tx.executar(`
          INSERT INTO ${RCV} (${colunas.map((c) => id(c.nome)).join(', ')})
          SELECT ${colunas.map((c) => valores.get(c.nome.toUpperCase()) || `CR.${id(abe.get(c.nome.toUpperCase()).nome)}`).join(', ')}
          FROM ${ABE} AS CR WHERE ${onde}`, prm);

        // 4b. retenções do título (uma linha por tipo), com os dados do título no Contas a Receber
        if (p.retencoes.length && ret) {
          let proxId;
          if (!ret.temIdentidade && ret.cols.has('ID')) {
            proxId = num((await tx.consultar(`SELECT MAX([Id]) AS M FROM ${ret.tabela} WITH (UPDLOCK, HOLDLOCK)`))[0].M) + 1;
          }
          for (const x of p.retencoes) {
            const vr = new Map();
            const doTitulo = (nome) => (abe.has(nome.toUpperCase()) ? `CR.${id(abe.get(nome.toUpperCase()).nome)}` : null);
            for (const c of ret.cols.values()) {
              const k = c.nome.toUpperCase();
              if (k === 'RETENCAO') vr.set(k, '@rt');
              else if (k === 'VALOR') vr.set(k, '@rv');
              else if (k === 'ID') { if (proxId !== undefined) vr.set(k, String(proxId++)); }
              else if (doTitulo(c.nome)) vr.set(k, doTitulo(c.nome));   // Codigo, DocPag, Empresa, NroRef, TipoDoc...
              else if (!c.vazio && !c.padrao) {
                if (/char|text/.test(c.tipo)) vr.set(k, "''");
                else if (/int|numeric|decimal|money|float|real|bit/.test(c.tipo)) vr.set(k, '0');
                else throw new Error(`A tabela de retenções tem a coluna obrigatória ${c.nome} (${c.tipo}) que o programa não sabe preencher. Nada foi gravado.`);
              }
            }
            const cs = [...ret.cols.values()].filter((c) => vr.has(c.nome.toUpperCase()));
            await tx.executar(`INSERT INTO ${ret.tabela} (${cs.map((c) => id(c.nome)).join(', ')})
              SELECT ${cs.map((c) => vr.get(c.nome.toUpperCase())).join(', ')} FROM ${ABE} AS CR WHERE ${onde}`, { doc: p.doc, rt: x.tipo, rv: x.valor });
          }
        }

        // 4c. evento do sistema, no padrão do ERP, com os dados do título no Contas a Receber
        if (ev) {
          const campo = (nome) => (abe.has(nome.toUpperCase()) ? `ISNULL(LTRIM(RTRIM(CAST(CR.${id(abe.get(nome.toUpperCase()).nome)} AS NVARCHAR(30)))), '')` : "''");
          const desc = ["'Baixou Conta a Receber: Empresa='", campo('Empresa'), "';Codigo='", campo('Codigo'), "';DocPag='", campo('DocPag'),
            "';TipoDoc='", campo('TipoDoc'), "';NroRef='", campo('NroRef')].join(' + ');
          await tx.executar(`INSERT INTO ${caixa.eventos} ([Data], [Hora], [Tipo], [Usuario], [Estacao], [Descricao])
            SELECT @evd, @evh, @evt, @evu, @eve, LEFT(${desc}, 150) FROM ${ABE} AS CR WHERE ${onde}`,
          { doc: p.doc, evd: ev.data, evh: ev.hora, evt: ev.tipo, evu: ev.usuario, eve: ev.estacao });
        }

        // 5. integral: sai do Contas a Receber; parcial: fica o saldo
        const saldo = r2(p.valorErp - p.principal);
        if (p.parcial && saldo > 0.005) await tx.executar(`UPDATE CR SET [ValPre] = @saldo FROM ${ABE} AS CR WHERE ${onde}`, { doc: p.doc, saldo });
        else await tx.executar(`DELETE CR FROM ${ABE} AS CR WHERE ${onde}`, { doc: p.doc });
      }
    });

    const total = plano.reduce((a, p) => a + p.total, 0);
    const retTotal = plano.reduce((a, p) => a + p.retencao, 0);
    const parciais = plano.filter((p) => p.parcial).length;
    const recTot = r2(plano.reduce((a, p) => a + p.recAnterior, 0));
    const credTot = r2(plano.reduce((a, p) => a + p.credito, 0));
    const semCaixa = plano.filter((p) => !p.mov).length;
    return {
      mensagem: `Baixado(s) ${plano.length} título(s) da ${empresa} no ERP · total ${moeda(total)} · ${f.codigo} - ${f.nome}.`
        + `${retTotal > 0 ? ` Retenções: ${moeda(retTotal)}.` : ''}`
        + `${recTot > 0 ? ` Recebimento anterior (99 - Rec. Anterior, sem caixa): ${moeda(recTot)}.` : ''}`
        + `${credTot > 0 ? ` Crédito do cliente usado (sem caixa): ${moeda(credTot)}.` : ''}`
        + `${parciais ? ` ${parciais} parcial(is): o saldo continua no Contas a Receber.` : ''}`
        + ` ${plano.length - semCaixa} lançamento(s) no caixa/banco${semCaixa ? `; ${semCaixa} sem lançamento (o tipo de recebimento não tem conta)` : ''}.`
        + (ev ? '' : ` ATENÇÃO: o evento do sistema não foi gravado (${caixa.avisoEventos || 'tabela não achada'}).`),
      baixas: plano.map((p) => ({ documento: p.doc, cliente: p.cliente, recebimento: fmtData(p.dataRec), baixa: fmtData(p.dataPag), principal: p.principal,
        desconto: p.desconto, multa: p.multa, juros: p.juros, retencao: p.retencao, recAnterior: p.recAnterior, credito: p.credito, total: p.total, parcial: p.parcial, nroBaixa: p.nroBaixa, lancamento: p.mov ? p.mov.numero : '' })),
      tipoRecebimento: `${f.codigo} - ${f.nome}`,
    };
  }

  /** Recebimentos lançados para um título e ainda não baixados (como a lista de recebimentos do ERP):
   *  [{ pagamento, recebimento, tipo, nomeTipo, valor, lancamento }] */
  async function recebimentosDoTitulo(banco, codigo, documento) {
    const rp = await sqlRecPendentes(banco);
    if (!rp) throw new Error('A tabela de recebimentos do ERP desta empresa não tem Codigo e DocPag: não dá para ligar os recebimentos ao título.');
    const r = await db.consultar(`SELECT R.[DataPag], R.[DataBaixa], R.[TipoRec], R.[Valor], R.[NroLanc] FROM ${rp.tabela} AS R
      WHERE ${rp.onde} AND ${rp.cod} = @c AND ${rp.doc} = UPPER(@d) ORDER BY R.[DataPag], R.[NroLanc]`, { c: txt(codigo), d: txt(documento) });
    const { lista: tipos } = await tiposRecebimento(banco).catch(() => ({ lista: [] }));
    return r.map((x) => {
      const tp = txt(x.TipoRec), t = tipos.find((y) => y.codigo.toUpperCase() === tp.toUpperCase() || (Number(y.codigo) && Number(y.codigo) === Number(tp)));
      return { pagamento: data(x.DataPag), recebimento: data(x.DataBaixa), tipo: tp, nomeTipo: t ? t.nome : '', valor: r2(num(x.Valor)), lancamento: txt(x.NroLanc) };
    });
  }

  return { periodoAberto, tabelasCaixa, tiposRecebimento, tiposRetencao, tiposDocumento, localizar, baixar, recebimentosDoTitulo, creditosDoCliente,
    /** carga e situação de títulos já localizados: { documento: { carga, situacao } } */
    cargas: async (banco, titulos) => Object.fromEntries(await cargasDosTitulos(banco, titulos || [])),
    limparCache: () => { cacheCaixa.clear(); for (const o of [exprNome, estruturaCarga]) for (const k of Object.keys(o)) delete o[k]; } };
}

module.exports = { criarErp, encargos, lerData, fmtData };
