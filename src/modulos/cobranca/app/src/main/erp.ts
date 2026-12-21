// ============================================================
// BASES DO ERP (várias empresas no mesmo SQL Server)
// O sistema lê as tabelas do ERP de todas as bases cadastradas como
// se fossem uma só, montando a união na própria consulta:
//   - clientes com o mesmo CPF/CNPJ (Clientes.NroInsc) viram um só;
//     vale o código da 1ª base (principal); cliente que só existe em
//     outra base recebe a sigla dela na frente (ex.: E2-00300);
//   - documentos de outras bases recebem a sigla na frente (E2:006646-A/B)
//     para não se confundir com o mesmo número em outra empresa;
//   - cada título traz o nome reduzido da empresa, definido na configuração
//     do próprio sistema (Servidor do banco), na coluna Base.
// As tabelas do sistema (Cob_*) ficam só na base principal.
// ============================================================
import { consultar, executar } from './db';
import { lerConfigBanco, lerBasesExtras, lerNomePrincipal, lerIntegracaoErp, modoErp, principalNaCarteira } from './config';

export interface BaseErp {
  ordem: number;        // 1 = principal
  banco: string;        // nome do banco no SQL Server
  prefixo: string;      // '' na principal; ex.: E2 nas demais
  nome: string;         // nome reduzido definido na configuração do sistema (ou o nome do banco)
  ativa: boolean;       // false = títulos fora da carteira (os clientes continuam valendo para a junção por CPF/CNPJ)
}

let cache: BaseErp[] | null = null;

export const id = (nome: string) => `[${nome.replace(/]/g, ']]')}]`;
const lit = (s: string) => `N'${s.replace(/'/g, "''")}'`;
/** CPF/CNPJ só com números. */
const insc = (col: string) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(ISNULL(CAST(${col} AS NVARCHAR(40)), ''))), '.', ''), '-', ''), '/', ''), ' ', ''), ',', '')`;
const cod = (col: string) => `LTRIM(RTRIM(CAST(${col} AS NVARCHAR(30))))`;
const docKey = (col: string) => `UPPER(LTRIM(RTRIM(CAST(${col} AS NVARCHAR(60)))))`;
/** Textos de bancos diferentes podem ter collation diferente: padroniza na da base principal. */
const col8 = (expr: string) => `(${expr}) COLLATE DATABASE_DEFAULT`;

/** Lista das bases (a principal primeiro). Guardada em memória; recarregue ao mudar a configuração. */
export async function basesErp(): Promise<BaseErp[]> {
  if (cache) return cache;
  const principal = lerConfigBanco();
  if (!principal) return [];
  // as bases retiradas da carteira continuam na lista (só os clientes delas são usados), para que
  // a chave dos clientes não mude quando uma base sai e volta
  const extras = lerBasesExtras(true).filter((b) => b.banco.toUpperCase() !== principal.banco.toUpperCase());
  const lista: BaseErp[] = [{ ordem: 1, banco: principal.banco, prefixo: '', nome: lerNomePrincipal() || principal.banco, ativa: principalNaCarteira() }];
  extras.forEach((b, i) => lista.push({ ordem: i + 2, banco: b.banco, prefixo: b.prefixo, nome: (b.nome ?? '').trim() || b.banco, ativa: b.ativo !== false }));
  if (!lista.some((b) => b.ativa)) lista[0].ativa = true;   // a carteira nunca fica vazia
  cache = lista;
  return lista;
}

export function limparCacheBases(): void {
  cache = null;
  estadoChaves = null;   // bases mudaram: o cache das chaves é conferido de novo
}

export function temVariasBases(): boolean {
  return (cache?.filter((b) => b.ativa).length ?? 1) > 1;
}

/** Confere se um banco tem as tabelas do ERP que o sistema usa. */
export async function testarBase(banco: string): Promise<void> {
  const nome = String(banco ?? '').trim();
  if (!nome) throw new Error('Informe o nome do banco.');
  if (usandoTabelasPadrao()) return;   // com as tabelas padrão, a base pode estar em qualquer banco (configurada na Integração com o ERP)
  // instalação nova cujo banco principal é só do sistema (sem as tabelas do ERP): o ERP vem pela
  // Integração com o ERP, então a base é só o nome da empresa e o banco pode estar em qualquer lugar
  const principal = lerConfigBanco();
  if (principal) {
    const r = await consultar<{ ok: number }>(`SELECT CASE WHEN OBJECT_ID(@t) IS NULL THEN 0 ELSE 1 END AS ok`, { t: `${id(principal.banco)}.dbo.[Contas a Receber]` }).catch(() => [{ ok: 1 }]);
    if (!r[0]?.ok) return;
  }
  for (const t of ['Contas a Receber', 'Clientes', 'Contas Recebidas']) {
    try {
      await consultar(`SELECT TOP 1 1 AS ok FROM ${id(nome)}.dbo.${id(t)}`);
    } catch (e) {
      const msg = (e as Error).message;
      if (/Database .* does not exist|Cannot open database|não existe/i.test(msg)) throw new Error(`O banco "${nome}" não existe neste servidor ou o usuário não tem acesso a ele.`);
      throw new Error(`O banco "${nome}" não tem a tabela ${t} (ou o usuário não tem acesso).`);
    }
  }
}

// ---------- de onde vêm as tabelas do ERP ----------
// DIRETO: lê as tabelas do ERP no próprio SQL Server (como sempre foi).
// PADRAO: lê as tabelas padrão do sistema (Cob_Erp*), alimentadas pela carga a partir de qualquer banco.
// Nos dois casos as colunas saem com os nomes de sempre (DocPag, ValPre...), então o resto do sistema não muda.
export type TabelaErp = 'Clientes' | 'Contas a Receber' | 'Contas Recebidas' | 'Tipos de Documentos a Receber';
export const usandoTabelasPadrao = () => modoErp() === 'PADRAO';

export function fonteErp(banco: string, t: TabelaErp): string {
  if (!usandoTabelasPadrao()) return `${id(banco)}.dbo.${id(t)}`;
  const b = lit(banco);
  switch (t) {
    case 'Clientes':
      return `(SELECT Codigo AS [Codigo], Nome AS [Nome_Fanta], Documento AS [NroInsc], Telefone AS [Tel], Email AS [email] FROM dbo.Cob_ErpClientes WHERE Base = ${b})`;
    case 'Tipos de Documentos a Receber':
      return `(SELECT Codigo AS [Codigo], Sigla AS [Abrev_Doc], Descricao AS [Descricao] FROM dbo.Cob_ErpTiposDoc WHERE Base = ${b})`;
    case 'Contas a Receber':
      return `(SELECT R.Documento AS [DocPag], R.Cliente AS [Codigo], R.TipoDoc AS [TipoDoc], R.NotaFiscal AS [NroNF], R.Parcela AS [NroParc],
          R.Vendedor AS [Vendedor], R.Emissao AS [DataEmi], R.Vencimento AS [DataVen],
          CAST(CASE WHEN ISNULL(R.Protestado, 0) = 1 OR P.Documento IS NOT NULL THEN 1 ELSE 0 END AS BIT) AS [Protestado],
          R.Valor AS [ValPre], R.JurosDia AS [Juros_Dia], R.Multa AS [ValorMulta]
        FROM dbo.Cob_ErpReceber AS R LEFT JOIN dbo.Cob_ErpProtestos AS P ON P.Base = R.Base AND P.Documento = R.Documento
        WHERE R.Base = ${b})`;
    case 'Contas Recebidas':
      return `(SELECT Documento AS [DocPag], Cliente AS [Codigo], TipoDoc AS [TipoDoc], FormaPagamento AS [FormaPag], Vencimento AS [DataVen],
          Pagamento AS [DataPag], Valor AS [ValPre], Multa AS [ValorMulta], Juros AS [Juros], Acrescimos AS [OutrosAcre],
          TaxaCobranca AS [TaxCob], Desconto AS [Desconto]
        FROM dbo.Cob_ErpRecebidas WHERE Base = ${b})`;
  }
}

// ---------- fontes de dados (tabelas derivadas para usar no FROM) ----------

/**
 * Clientes de todas as bases com a chave unificada.
 * Colunas: Ordem, Prefixo, CodigoErp, Chave, NomeChave, Nome_Fanta, NroInsc, Tel, email.
 */
export async function sqlClientes(): Promise<string> {
  const bases = await basesErp();
  // chaves já calculadas (Cob_CacheChaves): sem a unificação pesada (FIRST_VALUE sobre todos os clientes).
  // Cliente novo que ainda não está no cache fica com a chave própria até a próxima atualização (minutos).
  if (await chavesProntas(bases)) {
    const partes = bases.map((b) => `
      SELECT ${b.ordem} AS Ordem, ${lit(b.prefixo)} AS Prefixo, ${col8(cod('CL.[Codigo]'))} AS CodigoErp,
             ${col8(b.prefixo ? `${lit(b.prefixo + '-')} + ${cod('CL.[Codigo]')}` : cod('CL.[Codigo]'))} AS Propria,
             ${col8('CAST(CL.[Nome_Fanta] AS NVARCHAR(200))')} AS Nome_Fanta, ${col8('CAST(CL.[NroInsc] AS NVARCHAR(40))')} AS NroInsc,
             ${col8('CAST(CL.[Tel] AS NVARCHAR(60))')} AS Tel, ${col8('CAST(CL.[email] AS NVARCHAR(300))')} AS email
      FROM ${fonteErp(b.banco, 'Clientes')} AS CL`);
    return `(
    SELECT U.Ordem, U.Prefixo, U.CodigoErp, U.Nome_Fanta, U.NroInsc, U.Tel, U.email,
           ISNULL(CK.Chave, U.Propria) AS Chave, ISNULL(CK.NomeChave, U.Nome_Fanta) AS NomeChave
    FROM (${partes.join('\n      UNION ALL')}
    ) AS U
    LEFT JOIN dbo.Cob_CacheChaves AS CK ON CK.Ordem = U.Ordem AND CK.CodigoErp = U.CodigoErp
  )`;
  }
  return sqlClientesCompleto(bases);
}

/** A unificação completa dos clientes (consulta pesada): usada para montar o cache e enquanto ele não existe. */
function sqlClientesCompleto(bases: BaseErp[]): string {
  const partes = bases.map((b) => `
      SELECT ${b.ordem} AS Ordem, ${lit(b.prefixo)} AS Prefixo, ${col8(cod('CL.[Codigo]'))} AS CodigoErp,
             ${col8(b.prefixo ? `${lit(b.prefixo + '-')} + ${cod('CL.[Codigo]')}` : cod('CL.[Codigo]'))} AS Propria,
             ${col8('CAST(CL.[Nome_Fanta] AS NVARCHAR(200))')} AS Nome_Fanta, ${col8('CAST(CL.[NroInsc] AS NVARCHAR(40))')} AS NroInsc,
             ${col8('CAST(CL.[Tel] AS NVARCHAR(60))')} AS Tel, ${col8('CAST(CL.[email] AS NVARCHAR(300))')} AS email, ${col8(insc('CL.[NroInsc]'))} AS Insc
      FROM ${fonteErp(b.banco, 'Clientes')} AS CL`);
  return `(
    SELECT U.Ordem, U.Prefixo, U.CodigoErp, U.Nome_Fanta, U.NroInsc, U.Tel, U.email,
           CASE WHEN U.Ordem = 1 OR LEN(U.Insc) < 11 THEN U.Propria
                ELSE FIRST_VALUE(U.Propria) OVER (PARTITION BY CASE WHEN LEN(U.Insc) < 11 THEN U.Propria ELSE U.Insc END ORDER BY U.Ordem, U.CodigoErp) END AS Chave,
           CASE WHEN U.Ordem = 1 OR LEN(U.Insc) < 11 THEN U.Nome_Fanta
                ELSE FIRST_VALUE(U.Nome_Fanta) OVER (PARTITION BY CASE WHEN LEN(U.Insc) < 11 THEN U.Propria ELSE U.Insc END ORDER BY U.Ordem, U.CodigoErp) END AS NomeChave
    FROM (${partes.join('\n      UNION ALL')}
    ) AS U
  )`;
}

/**
 * Títulos em aberto (Contas a Receber) de todas as bases.
 * Colunas: Ordem, Base, Prefixo, Doc (chave), DocErp, Codigo (chave do cliente), CodigoErp,
 *          Nome_Fanta (nome unificado), NroInsc, Tel, email, Abrev_Doc, NroNF, NroParc, Vendedor (código),
 *          DataEmi, DataVen, Protestado, ValPre, Juros_Dia, ValorMulta.
 */
export async function sqlReceber(): Promise<string> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  const clientes = await sqlClientes();
  const partes = bases.map((b) => `
      SELECT ${b.ordem} AS Ordem, ${lit(b.nome)} AS Base, ${lit(b.prefixo)} AS Prefixo,
             ${col8(b.prefixo ? `${lit(b.prefixo + ':')} + ${docKey('CR.[DocPag]')}` : docKey('CR.[DocPag]'))} AS Doc,
             ${col8('CAST(CR.[DocPag] AS NVARCHAR(60))')} AS DocErp, ${col8(cod('CR.[Codigo]'))} AS CodigoErp,
             ${col8('CAST(T.[Abrev_Doc] AS NVARCHAR(30))')} AS Abrev_Doc,
             ${col8('CAST(CR.[NroNF] AS NVARCHAR(30))')} AS NroNF, ${col8('CAST(CR.[NroParc] AS NVARCHAR(10))')} AS NroParc,
             ${col8('LTRIM(RTRIM(CAST(CR.[Vendedor] AS NVARCHAR(30))))')} AS Vendedor,   -- código do vendedor (o nome vem do cadastro de vendedores do sistema)
             CR.[DataEmi], CR.[DataVen], CR.[Protestado], CR.[ValPre], CR.[Juros_Dia], CR.[ValorMulta]
      FROM ${fonteErp(b.banco, 'Contas a Receber')} AS CR
      LEFT JOIN ${fonteErp(b.banco, 'Tipos de Documentos a Receber')} AS T ON CR.[TipoDoc] = T.[Codigo]`);
  return `(
    SELECT R.Ordem, R.Base, R.Prefixo, R.Doc, R.DocErp, K.Chave AS Codigo, R.CodigoErp,
           K.NomeChave AS Nome_Fanta, K.NroInsc, K.Tel, K.email,
           R.Abrev_Doc, R.NroNF, R.NroParc, R.Vendedor, R.DataEmi, R.DataVen, R.Protestado, R.ValPre, R.Juros_Dia, R.ValorMulta
    FROM (${partes.join('\n      UNION ALL')}
    ) AS R
    INNER JOIN ${clientes} AS K ON K.Ordem = R.Ordem AND K.CodigoErp = R.CodigoErp
  )`;
}

/** Só as chaves dos documentos em aberto (mais leve, para EXISTS / NOT EXISTS). Coluna: Doc. */
export async function sqlDocsAbertos(): Promise<string> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  return `(${bases.map((b) => `
      SELECT ${col8(b.prefixo ? `${lit(b.prefixo + ':')} + ${docKey('C.[DocPag]')}` : docKey('C.[DocPag]'))} AS Doc
      FROM ${fonteErp(b.banco, 'Contas a Receber')} AS C`).join('\n      UNION ALL')}
  )`;
}

/**
 * Títulos já recebidos (Contas Recebidas) de todas as bases.
 * Colunas: Ordem, Base, Doc, DataPag, DataVen, ValPre, ValorMulta, Juros, OutrosAcre, TaxCob, Desconto.
 */
// ---------------------------------------------------------------- tipo de recebimento (forma de pagamento da baixa)
// Cada ERP pode chamar a coluna de um jeito; procura, na tabela Contas Recebidas de cada base,
// a primeira que existir desta lista. TipoDoc é ligada à tabela de tipos para mostrar a abreviação.
const CANDIDATAS_TIPO_REC = ['FormaPag', 'FormaPagto', 'FormaPagamento', 'FormaRec', 'FormaReceb', 'TipoRec', 'TipoReceb', 'TipoRecebimento', 'TipoPag', 'TipoPagto', 'Especie', 'TipoDoc'];
const cacheTipoRec = new Map<string, { quando: number; coluna: string | null; temTabelaTipos: boolean }>();

export async function colunaTipoRec(banco: string, direto = false): Promise<{ coluna: string | null; temTabelaTipos: boolean }> {
  // tabelas padrão: a forma de pagamento já vem pronta (texto) na coluna FormaPag
  if (!direto && usandoTabelasPadrao()) return { coluna: 'FormaPag', temTabelaTipos: false };
  const c = cacheTipoRec.get(banco);
  if (c && Date.now() - c.quando < 10 * 60000) return c;
  let coluna: string | null = null, temTabelaTipos = false;
  try {
    const r = await consultar<{ name: string }>(`SELECT name FROM ${id(banco)}.sys.columns WHERE object_id = OBJECT_ID(@t)`, { t: `${id(banco)}.dbo.[Contas Recebidas]` });
    const nomes = new Map(r.map((x) => [String(x.name).toUpperCase(), String(x.name)]));
    coluna = CANDIDATAS_TIPO_REC.map((n) => nomes.get(n.toUpperCase())).find(Boolean) ?? null;
    if (coluna && coluna.toUpperCase() === 'TIPODOC') {
      const t = await consultar<{ ok: number }>(`SELECT CASE WHEN OBJECT_ID(@t) IS NULL THEN 0 ELSE 1 END AS ok`, { t: `${id(banco)}.dbo.[Tipos de Documentos a Receber]` });
      temTabelaTipos = !!t[0]?.ok;
    }
  } catch { /* sem permissão para ler o catálogo: fica sem o tipo */ }
  const v = { quando: Date.now(), coluna, temTabelaTipos };
  cacheTipoRec.set(banco, v);
  return v;
}

/** Expressão (e junção) do tipo de recebimento para a base: coluna TipoRec. */
async function partesTipoRec(banco: string): Promise<{ expr: string; join: string }> {
  const t = await colunaTipoRec(banco);
  if (!t.coluna) return { expr: "CAST('' AS NVARCHAR(40))", join: '' };
  if (t.temTabelaTipos) {
    return {
      expr: `CAST(COALESCE(NULLIF(LTRIM(RTRIM(TR.[Abrev_Doc])), ''), CAST(RC.${id(t.coluna)} AS NVARCHAR(40))) AS NVARCHAR(40))`,
      join: `LEFT JOIN ${fonteErp(banco, 'Tipos de Documentos a Receber')} AS TR ON RC.${id(t.coluna)} = TR.[Codigo]`,
    };
  }
  return { expr: `CAST(RC.${id(t.coluna)} AS NVARCHAR(40))`, join: '' };
}

export async function sqlRecebidas(): Promise<string> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  const tipos = await Promise.all(bases.map((b) => partesTipoRec(b.banco)));
  return `(${bases.map((b, i) => `
      SELECT ${b.ordem} AS Ordem, ${lit(b.nome)} AS Base,
             ${col8(b.prefixo ? `${lit(b.prefixo + ':')} + ${docKey('RC.[DocPag]')}` : docKey('RC.[DocPag]'))} AS Doc,
             RC.[DataPag], RC.[DataVen], RC.[ValPre], RC.[ValorMulta], RC.[Juros], RC.[OutrosAcre], RC.[TaxCob], RC.[Desconto],
             ${col8(tipos[i].expr)} AS TipoRec
      FROM ${fonteErp(b.banco, 'Contas Recebidas')} AS RC ${tipos[i].join}`).join('\n      UNION ALL')}
  )`;
}

/**
 * Recebidas com o cliente (só para as listas de detalhe da supervisão).
 * Colunas: as de sqlRecebidas + Codigo (chave unificada) e Nome_Fanta.
 */
export async function sqlRecebidasComCliente(): Promise<string> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  const clientes = await sqlClientes();
  const tipos = await Promise.all(bases.map((b) => partesTipoRec(b.banco)));
  return `(
    SELECT R.*, K.Chave AS Codigo, K.NomeChave AS Nome_Fanta
    FROM (${bases.map((b, i) => `
      SELECT ${b.ordem} AS Ordem, ${lit(b.nome)} AS Base,
             ${col8(b.prefixo ? `${lit(b.prefixo + ':')} + ${docKey('RC.[DocPag]')}` : docKey('RC.[DocPag]'))} AS Doc,
             ${col8(cod('RC.[Codigo]'))} AS CodigoErp,
             RC.[DataPag], RC.[DataVen], RC.[ValPre], RC.[ValorMulta], RC.[Juros], RC.[OutrosAcre], RC.[TaxCob], RC.[Desconto],
             ${col8(tipos[i].expr)} AS TipoRec
      FROM ${fonteErp(b.banco, 'Contas Recebidas')} AS RC ${tipos[i].join}`).join('\n      UNION ALL')}
    ) AS R
    LEFT JOIN ${clientes} AS K ON K.Ordem = R.Ordem AND K.CodigoErp = R.CodigoErp
  )`;
}

/** Procura o cliente pelo telefone (compara os últimos 8 dígitos, ignorando pontuação). */
export async function clientePorTelefone(telefone: string): Promise<{ codigo: string; nome: string } | null> {
  const dig = telefone.replace(/\D/g, '');
  if (dig.length < 8) return null;
  const fim = dig.slice(-8);
  const clientes = await sqlClientes();
  const limpo = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(K.Tel, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')";
  const r = await consultar<{ Chave: string; NomeChave: string }>(
    `SELECT TOP 1 K.Chave, K.NomeChave FROM ${clientes} AS K WHERE ${limpo} LIKE @fim ORDER BY K.Ordem`, { fim: `%${fim}%` });
  return r[0] ? { codigo: String(r[0].Chave), nome: String(r[0].NomeChave ?? '') } : null;
}

/** Separa a chave do documento em base + número original (para gravar no ERP certo). */
export async function localizarDocumento(chave: string): Promise<{ base: BaseErp; docErp: string }> {
  const bases = await basesErp();
  const k = String(chave ?? '').trim();
  const m = /^([A-Z0-9]{1,6}):(.+)$/.exec(k.toUpperCase());
  if (m) {
    const b = bases.find((x) => x.prefixo && x.prefixo.toUpperCase() === m[1]);
    if (b) return { base: b, docErp: k.slice(m[1].length + 1).trim() };
  }
  return { base: bases[0], docErp: k };
}

/** Marca o título como protestado no Contas a Receber da base certa. */
export async function marcarProtestado(chave: string): Promise<number> {
  const { base, docErp } = await localizarDocumento(chave);
  if (usandoTabelasPadrao()) {
    // a marca fica no sistema (a carga não apaga); no SQL Server deste servidor, grava também no ERP como antes
    const n = await executar(`IF NOT EXISTS (SELECT 1 FROM dbo.Cob_ErpProtestos WHERE Base = @b AND Documento = UPPER(LTRIM(RTRIM(@doc))))
      INSERT INTO dbo.Cob_ErpProtestos (Base, Documento) VALUES (@b, UPPER(LTRIM(RTRIM(@doc))))`, { b: base.banco, doc: docErp });
    const o = lerIntegracaoErp().origens.find((x) => x.base.toUpperCase() === base.banco.toUpperCase());
    if (!o || o.tipo === 'SQLSERVER_MESMO') {
      await executar(`UPDATE ${id(base.banco)}.dbo.[Contas a Receber] SET [Protestado] = 1 WHERE ${docKey('[DocPag]')} = UPPER(@doc)`, { doc: docErp }).catch(() => 0);
    }
    return Math.max(n, 1);
  }
  return executar(`UPDATE ${id(base.banco)}.dbo.[Contas a Receber] SET [Protestado] = 1 WHERE ${docKey('[DocPag]')} = UPPER(@doc)`, { doc: docErp });
}

/** Valor efetivamente recebido numa linha de Contas Recebidas. */
export const EXPR_RECEBIDO = '(ISNULL([ValPre],0) + ISNULL([ValorMulta],0) + ISNULL([Juros],0) + ISNULL([OutrosAcre],0) + ISNULL([TaxCob],0) - ISNULL([Desconto],0))';

/** Qual coluna está sendo usada como tipo de recebimento em cada base (para mostrar na tela). */
export async function origemTipoRecebimento(): Promise<string> {
  const bases = (await basesErp()).filter((b) => b.ativa);
  const r = await Promise.all(bases.map(async (b) => { const t = await colunaTipoRec(b.banco); return `${b.nome}: ${t.coluna ?? 'não encontrada'}`; }));
  return r.join(' · ');
}

// ---------------------------------------------------------------- sigla do tipo de documento
// A sigla (Abrev_Doc da tabela Tipos de Documentos a Receber) aparece ao lado do número do documento
// em todas as telas. O mapa documento -> sigla vem dos títulos em aberto e dos recebidos nos últimos
// 3 anos (quando a tabela Contas Recebidas tiver a coluna TipoDoc).
let cacheSiglas: { quando: number; mapa: Record<string, string[]> } | null = null;
const cacheColunas = new Map<string, boolean>();

export async function temColuna(banco: string, tabela: string, coluna: string, direto = false): Promise<boolean> {
  if (!direto && usandoTabelasPadrao()) return true;   // as tabelas padrão têm todas as colunas
  const k = `${banco}|${tabela}|${coluna}`.toUpperCase();
  if (cacheColunas.has(k)) return cacheColunas.get(k)!;
  let ok = false;
  try {
    const r = await consultar<{ ok: number }>(`SELECT CASE WHEN COL_LENGTH(@t, @c) IS NULL THEN 0 ELSE 1 END AS ok`, { t: `${id(banco)}.dbo.${id(tabela)}`, c: coluna });
    ok = !!r[0]?.ok;
  } catch { /* sem acesso ao catálogo */ }
  cacheColunas.set(k, ok);
  return ok;
}

/** Siglas dos tipos de documento: { sigla: [documentos] } (documento com o prefixo da base, em maiúsculas). */
export async function siglasDocumentos(forcar = false): Promise<Record<string, string[]>> {
  if (!forcar && cacheSiglas && Date.now() - cacheSiglas.quando < 10 * 60000) return cacheSiglas.mapa;
  const bases = await basesErp();
  const partes: string[] = [];
  for (const b of bases) {
    const chave = (alias: string) => col8(b.prefixo ? `${lit(b.prefixo + ':')} + ${docKey(`${alias}.[DocPag]`)}` : docKey(`${alias}.[DocPag]`));
    const sig = col8("LTRIM(RTRIM(CAST(T.[Abrev_Doc] AS NVARCHAR(30))))");
    partes.push(`SELECT ${chave('CR')} AS Doc, ${sig} AS Sigla FROM ${fonteErp(b.banco, 'Contas a Receber')} AS CR
      INNER JOIN ${fonteErp(b.banco, 'Tipos de Documentos a Receber')} AS T ON CR.[TipoDoc] = T.[Codigo]`);
    if (await temColuna(b.banco, 'Contas Recebidas', 'TipoDoc')) {
      partes.push(`SELECT ${chave('RC')} AS Doc, ${sig} AS Sigla FROM ${fonteErp(b.banco, 'Contas Recebidas')} AS RC
        INNER JOIN ${fonteErp(b.banco, 'Tipos de Documentos a Receber')} AS T ON RC.[TipoDoc] = T.[Codigo]
        WHERE RC.[DataPag] >= DATEADD(YEAR, -3, GETDATE())`);
    }
  }
  const mapa: Record<string, string[]> = {};
  if (partes.length) {
    const r = await consultar<{ Doc: string; Sigla: string }>(`SELECT DISTINCT X.Doc, X.Sigla FROM (${partes.join('\n UNION ALL ')}) AS X WHERE ISNULL(X.Sigla, '') <> ''`);
    for (const x of r) (mapa[String(x.Sigla).toUpperCase()] ??= []).push(String(x.Doc));
  }
  cacheSiglas = { quando: Date.now(), mapa };
  return mapa;
}

/** Coluna com o nome do tipo na tabela Tipos de Documentos a Receber (cada ERP chama de um jeito). */
export async function colunaNomeTipo(banco: string, direto = false): Promise<string | null> {
  if (!direto && usandoTabelasPadrao()) return 'Descricao';
  try {
    const r = await consultar<{ name: string; tipo: string }>(`SELECT c.name, t.name AS tipo FROM ${id(banco)}.sys.columns c
      JOIN ${id(banco)}.sys.types t ON t.user_type_id = c.user_type_id WHERE c.object_id = OBJECT_ID(@t) ORDER BY c.column_id`,
      { t: `${id(banco)}.dbo.[Tipos de Documentos a Receber]` });
    const texto = r.filter((x) => /char|text/i.test(String(x.tipo)) && !/^(abrev_doc|codigo)$/i.test(String(x.name)));
    const pref = texto.find((x) => /desc|nome/i.test(String(x.name))) ?? texto.find((x) => /doc|tipo/i.test(String(x.name))) ?? texto[0];
    return pref ? String(pref.name) : null;
  } catch { return null; }
}

/** Todos os tipos cadastrados na tabela Tipos de Documentos a Receber (sigla e nome), sem repetir entre as bases. */
export async function tiposDocumento(): Promise<{ sigla: string; descricao: string; codigo: string }[]> {
  const bases = await basesErp();
  const vistos = new Map<string, { descricao: string; codigo: string }>();
  for (const b of bases) {
    const colNome = await colunaNomeTipo(b.banco);
    try {
      const r = await consultar<{ Sigla: string; Descricao: string; Codigo: string }>(`SELECT LTRIM(RTRIM(CAST([Abrev_Doc] AS NVARCHAR(30)))) AS Sigla,
        ${colNome ? `LTRIM(RTRIM(CAST(${id(colNome)} AS NVARCHAR(100))))` : "CAST('' AS NVARCHAR(100))"} AS Descricao,
        LTRIM(RTRIM(CAST([Codigo] AS NVARCHAR(20)))) AS Codigo
        FROM ${fonteErp(b.banco, 'Tipos de Documentos a Receber')} AS T ORDER BY [Codigo]`);
      for (const x of r) {
        const sg = String(x.Sigla ?? '').toUpperCase();
        if (sg && !vistos.has(sg)) vistos.set(sg, { descricao: String(x.Descricao ?? ''), codigo: String(x.Codigo ?? '') });
      }
    } catch { /* base sem a tabela */ }
  }
  const num = (c: string) => (/^\d+$/.test(c) ? Number(c) : Number.MAX_SAFE_INTEGER);
  return [...vistos].map(([sigla, v]) => ({ sigla, ...v })).sort((a, b) => num(a.codigo) - num(b.codigo) || a.sigla.localeCompare(b.sigla));
}


// ============================================================
// CACHE DAS CHAVES DOS CLIENTES (dbo.Cob_CacheChaves)
// A unificação dos clientes entre as bases (mesmo CPF/CNPJ = um cliente só) era refeita em TODA consulta
// da carteira. Agora é calculada a cada poucos minutos e guardada; as consultas só juntam com ela.
// Vale só se foi atualizada há pouco e com as mesmas bases; senão as consultas usam a forma completa.
// ============================================================
const CHAVE_CACHE = 'Chaves dos clientes: atualizado em';
const VALIDADE_CHAVES_MIN = 20;
let estadoChaves: { em: number; pronto: boolean } | null = null;
let atualizandoChaves: Promise<void> | null = null;

const assinaturaBases = (bases: BaseErp[]) => bases.map((b) => `${b.ordem}:${b.banco}:${b.prefixo}`).join(';');

async function chavesProntas(bases: BaseErp[]): Promise<boolean> {
  if (estadoChaves && Date.now() - estadoChaves.em < 60_000) return estadoChaves.pronto;
  let pronto = false;
  try {
    const r = await consultar<{ Valor: string }>("SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @k", { k: CHAVE_CACHE });
    const [quando, assinatura] = String(r[0]?.Valor ?? '').split('|');
    const t = Date.parse(quando ?? '');
    pronto = !!t && Date.now() - t < VALIDADE_CHAVES_MIN * 60_000 && assinatura === assinaturaBases(bases);
  } catch { pronto = false; }
  estadoChaves = { em: Date.now(), pronto };
  if (!pronto) void atualizarChavesClientes();   // monta em segundo plano; enquanto isso, a forma completa
  return pronto;
}

/** Recalcula o cache (um computador por vez: trava no banco). */
export function atualizarChavesClientes(): Promise<void> {
  if (atualizandoChaves) return atualizandoChaves;
  atualizandoChaves = (async () => {
    const bases = await basesErp();
    if (!bases.length) return;
    const completo = sqlClientesCompleto(bases);
    const valor = `${new Date().toISOString()}|${assinaturaBases(bases)}`;
    const t0 = Date.now();
    await consultar(`
      SET XACT_ABORT ON;
      BEGIN TRAN;
      DECLARE @r INT;
      EXEC @r = sp_getapplock @Resource = 'Cob_CacheChaves', @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 0;
      IF @r >= 0
      BEGIN
        DELETE FROM dbo.Cob_CacheChaves;
        INSERT INTO dbo.Cob_CacheChaves (Ordem, CodigoErp, Chave, NomeChave)
          SELECT X.Ordem, X.CodigoErp, MAX(X.Chave), MAX(X.NomeChave) FROM ${completo} AS X
          WHERE X.CodigoErp IS NOT NULL GROUP BY X.Ordem, X.CodigoErp;
        UPDATE dbo.Cob_Config SET Valor = @v, AlteradoEm = GETDATE() WHERE Grupo = 'SISTEMA' AND Chave = @k;
        IF @@ROWCOUNT = 0 INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, AlteradoEm, AlteradoPor) VALUES ('SISTEMA', @k, @v, GETDATE(), 'SISTEMA');
      END
      COMMIT;`, { k: CHAVE_CACHE, v: valor });
    console.log(`[tempo] chaves dos clientes recalculadas em ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    estadoChaves = null;
  })().catch((e) => { console.error('[chaves dos clientes]', (e as Error).message); }).finally(() => { atualizandoChaves = null; });
  return atualizandoChaves;
}
