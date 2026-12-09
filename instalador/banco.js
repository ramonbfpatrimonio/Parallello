// Tabelas que o Parallello usa no banco do cliente e que não vêm com o ERP.
// O instalador cria as que faltam; se já existem, só confere a estrutura (nunca apaga nem altera).

export const TABELAS = [
  {
    nome: 'RupturasReferencias',
    usadaPor: 'Pré-Venda de Ruptura',
    colunas: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'],
    chave: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'],
    criar: `CREATE TABLE dbo.RupturasReferencias (
    Ano char(4) NOT NULL,
    Numero char(6) NOT NULL,
    AnoRef char(4) NOT NULL,
    NumeroRef char(6) NOT NULL,
    Produto char(6) NOT NULL,
    CONSTRAINT PK_RupturasReferencias PRIMARY KEY CLUSTERED (Ano ASC, Numero ASC, AnoRef ASC, NumeroRef ASC, Produto ASC)
)`,
  },
]

const lit = (s) => `N'${String(s).replace(/'/g, "''")}'`

/**
 * consultar(sql) => linhas. Devolve { banco, tabelas: [{ nome, usadaPor, situacao: 'criada'|'conferida'|'diferente', avisos }] }.
 */
export async function prepararBanco(consultar) {
  const [info] = await consultar(`SELECT DB_NAME() AS banco,
    CASE WHEN OBJECT_ID('dbo.Prevendas', 'U') IS NOT NULL AND OBJECT_ID('dbo.Produtos', 'U') IS NOT NULL THEN 1 ELSE 0 END AS erp`)
  if (!info?.erp) {
    throw new Error(`O banco "${info?.banco}" não tem as tabelas do ERP (Prevendas, Produtos). Confira se é o banco do cliente.`)
  }
  const tabelas = []
  for (const t of TABELAS) {
    const [existe] = await consultar(`SELECT CASE WHEN OBJECT_ID(${lit('dbo.' + t.nome)}, 'U') IS NULL THEN 0 ELSE 1 END AS ok`)
    if (!existe?.ok) {
      await consultar(t.criar)
      tabelas.push({ nome: t.nome, usadaPor: t.usadaPor, situacao: 'criada', avisos: [] })
      continue
    }
    // já existe: confere colunas e chave, sem mexer
    const cols = (await consultar(`SELECT c.name FROM sys.columns c WHERE c.object_id = OBJECT_ID(${lit('dbo.' + t.nome)})`)).map((r) => r.name.toLowerCase())
    const chave = (
      await consultar(`SELECT c.name FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        WHERE i.object_id = OBJECT_ID(${lit('dbo.' + t.nome)}) AND i.is_primary_key = 1`)
    ).map((r) => r.name.toLowerCase())
    const avisos = []
    const faltam = t.colunas.filter((c) => !cols.includes(c.toLowerCase()))
    if (faltam.length) avisos.push(`faltam as colunas ${faltam.join(', ')}`)
    const foraDaChave = t.chave.filter((c) => !chave.includes(c.toLowerCase()))
    if (!faltam.length && chave.length && foraDaChave.length) avisos.push(`a chave primária não inclui ${foraDaChave.join(', ')}`)
    tabelas.push({ nome: t.nome, usadaPor: t.usadaPor, situacao: avisos.length ? 'diferente' : 'conferida', avisos })
  }
  return { banco: info.banco, tabelas }
}
