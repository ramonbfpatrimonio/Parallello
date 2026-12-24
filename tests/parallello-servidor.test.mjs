// Parallello Servidor ("versão pai"): o servidor guarda as senhas cifradas e entrega para os
// computadores da empresa, conferindo o login numa nuvem falsa. Sem rede de verdade (só 127.0.0.1).
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parallello-servidor-'))
const PORTA = 47900 + Math.floor(Math.random() * 50) * 2
const PORTA_NUVEM = PORTA + 200

fs.writeFileSync(path.join(tmp, 'electron.cjs'), "module.exports = { app: { getAppPath: () => '' } }")
await build({ entryPoints: [path.join(raiz, 'src/servidor/parallello-servidor.js')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(tmp, 'servidor.cjs'), logLevel: 'silent' })
await build({ entryPoints: [path.join(raiz, 'src/main/servidorPai.js')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(tmp, 'cliente.cjs'), alias: { electron: path.join(tmp, 'electron.cjs') }, logLevel: 'silent' })
const { criarServidorPai } = createRequire(import.meta.url)(path.join(tmp, 'cliente.cjs'))

// nuvem falsa: token "adm" = administrador, "op" = operador; só a conexão c1 é da empresa deles
const nuvem = http.createServer((req, res) => {
  const t = (req.headers.authorization || '').replace('Bearer ', '')
  const u = { adm: { id: 'u1', email: 'adm@x' }, op: { id: 'u2', email: 'op@x' } }[t]
  res.setHeader('Content-Type', 'application/json')
  if (!u) { res.statusCode = 401; return res.end('{}') }
  if (req.url.startsWith('/auth/v1/user')) return res.end(JSON.stringify(u))
  if (req.url.startsWith('/rest/v1/perfis')) return res.end(JSON.stringify([{ papel: t === 'adm' ? 'admin' : 'operador', ativo: true, empresa_id: 'e1' }]))
  if (req.url.startsWith('/rest/v1/conexoes_empresa')) return res.end(JSON.stringify(req.url.includes('eq.c1') ? [{ id: 'c1', empresa_id: 'e1', dados: { nome: 'ERP' } }] : []))
  res.statusCode = 404; res.end('[]')
})
await new Promise((ok) => nuvem.listen(PORTA_NUVEM, '127.0.0.1', ok))
const pasta = path.join(tmp, 'dados')
const srv = spawn(process.execPath, [path.join(tmp, 'servidor.cjs')], {
  env: { ...process.env, PARALLELLO_SERVIDOR_PASTA: pasta, PARALLELLO_SERVIDOR_PORTA: String(PORTA), PARALLELLO_SERVIDOR_HOST: '127.0.0.1', PARALLELLO_SERVIDOR_NUVEM_TESTE: `http://127.0.0.1:${PORTA_NUVEM}` },
  stdio: 'ignore',
})
test.after(() => { srv.kill(); nuvem.close(); try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* Windows */ } })
for (let i = 0; i < 50; i++) {
  try { await fetch(`http://127.0.0.1:${PORTA}/info`); break } catch { await new Promise((r) => setTimeout(r, 100)) }
}

function cliente(token, senhas, temSenha, cfgInicial = {}) {
  let cfg = { servidorPai: { endereco: `127.0.0.1:${PORTA}`, ...cfgInicial } }
  return criarServidorPai({
    lerConfig: () => cfg, gravarConfig: (c) => { cfg = c }, token: async () => token,
    conexoes: {
      listar: async () => [{ id: 'c1', nome: 'ERP', temSenha: !!temSenha.c1, autenticacao: 'sql' }, { id: 'c2', nome: 'Outra', temSenha: !!temSenha.c2, autenticacao: 'sql' }],
      senha: async (id) => senhas[id],
      salvarSenha: async (id, s) => { senhas[id] = s; temSenha[id] = true },
    },
  })
}

test('acha o servidor pelo endereço', async () => {
  const e = await cliente('adm', {}, {}).estado()
  assert.equal(e.servidor.ok, true)
  assert.equal(e.servidor.nome, 'Parallello Servidor')
})

test('operador não envia senha; administrador envia só a da empresa dele (cifrada no servidor)', async () => {
  const r0 = await cliente('op', { c1: 'x' }, { c1: true }).enviarSenhas()
  assert.equal(r0.enviadas, 0)
  assert.match(r0.erros[0], /administrador/)
  const r1 = await cliente('adm', { c1: 'S3nh@!', c2: 'y' }, { c1: true, c2: true }).enviarSenhas()
  assert.equal(r1.enviadas, 1)
  assert.match(r1.erros[0], /não é da sua empresa/)
  assert.ok(!fs.readFileSync(path.join(pasta, 'senhas.json'), 'utf8').includes('S3nh@!'))
})

test('computador novo recebe a senha que falta', async () => {
  const senhas = {}
  const r = await cliente('op', senhas, { c2: true }).completarSenhas()
  assert.equal(r.recebidas, 1)
  assert.equal(senhas.c1, 'S3nh@!')
})

test('login inválido é recusado', async () => {
  const r = await cliente('vencido', {}, { c2: true }).completarSenhas()
  assert.equal(r.recebidas, 0)
  assert.match(r.erros[0], /vencido/)
})

test('recusa servidor que trocou de chave (outro computador se passando pelo servidor)', async () => {
  const r = await cliente('op', {}, { c2: true }, { chaves: { [`127.0.0.1:${PORTA}`]: 'outra' } }).completarSenhas()
  assert.match(r.erros[0], /mudou de chave/)
})
