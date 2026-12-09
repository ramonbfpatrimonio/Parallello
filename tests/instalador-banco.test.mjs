// Instalador do Parallello: preparo do banco do cliente (tabelas que não são do ERP).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepararBanco } from '../instalador/banco.js'

/** SQL Server falso: guarda as tabelas existentes e responde às consultas do instalador. */
function servidor({ erp = true, tabela = null } = {}) {
  const executados = []
  const consultar = async (sql) => {
    executados.push(sql)
    if (/DB_NAME\(\)/.test(sql)) return [{ banco: 'HAGE', erp: erp ? 1 : 0 }]
    if (/OBJECT_ID\(N'dbo\.RupturasReferencias', 'U'\) IS NULL/.test(sql)) return [{ ok: tabela ? 1 : 0 }]
    if (/^CREATE TABLE dbo\.RupturasReferencias/.test(sql)) { tabela = { colunas: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'], chave: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'] }; return [] }
    if (/is_primary_key = 1/.test(sql)) return tabela.chave.map((name) => ({ name }))
    if (/FROM sys\.columns c WHERE/.test(sql)) return tabela.colunas.map((name) => ({ name }))
    throw new Error('consulta inesperada: ' + sql)
  }
  return { consultar, executados }
}

test('cria a RupturasReferencias quando não existe (com a chave incluindo o Produto)', async () => {
  const s = servidor()
  const r = await prepararBanco(s.consultar)
  assert.equal(r.banco, 'HAGE')
  assert.deepEqual(r.tabelas.map((t) => [t.nome, t.situacao]), [['RupturasReferencias', 'criada']])
  const criar = s.executados.find((x) => x.startsWith('CREATE TABLE'))
  assert.match(criar, /PRIMARY KEY CLUSTERED \(Ano ASC, Numero ASC, AnoRef ASC, NumeroRef ASC, Produto ASC\)/)
  assert.ok(!s.executados.some((x) => /DROP/i.test(x)), 'nunca apaga tabela')
})

test('já existe com a estrutura certa: só confere e segue', async () => {
  const s = servidor({ tabela: { colunas: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'], chave: ['Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'] } })
  const r = await prepararBanco(s.consultar)
  assert.equal(r.tabelas[0].situacao, 'conferida')
  assert.ok(!s.executados.some((x) => /CREATE|DROP|ALTER/i.test(x)))
})

test('já existe diferente (chave antiga sem Produto): avisa, não mexe', async () => {
  const s = servidor({ tabela: { colunas: ['Id', 'Ano', 'Numero', 'AnoRef', 'NumeroRef', 'Produto'], chave: ['Id'] } })
  const r = await prepararBanco(s.consultar)
  assert.equal(r.tabelas[0].situacao, 'diferente')
  assert.match(r.tabelas[0].avisos[0], /chave primária não inclui Ano, Numero, AnoRef, NumeroRef, Produto/)
  assert.ok(!s.executados.some((x) => /CREATE|DROP|ALTER/i.test(x)))
})

test('banco sem as tabelas do ERP: recusa (provavelmente o banco errado)', async () => {
  await assert.rejects(prepararBanco(servidor({ erp: false }).consultar), /não tem as tabelas do ERP/)
})
