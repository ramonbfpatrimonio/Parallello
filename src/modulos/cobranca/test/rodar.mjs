// Testes das regras da Cobrança (os mesmos do projeto original: app/tests).
// Compila o processo do servidor (app/src/main, arquivo por arquivo, como o tsc) para app/dist/main,
// que é onde os testes procuram, e roda.
import { build } from 'esbuild'
import { spawnSync } from 'child_process'
import { readdirSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'app')
const main = resolve(app, 'src/main')
await build({
  entryPoints: readdirSync(main, { recursive: true }).filter((f) => String(f).endsWith('.ts')).map((f) => resolve(main, String(f))),
  outdir: resolve(app, 'dist/main'), outbase: main,
  platform: 'node', format: 'cjs', target: 'node20', bundle: false, logLevel: 'warning'
})
const testes = readdirSync(resolve(app, 'tests')).filter((f) => f.endsWith('.test.js')).map((f) => resolve(app, 'tests', f))
const r = spawnSync(process.execPath, ['--test', ...testes], { stdio: 'inherit' })
process.exit(r.status ?? 1)
