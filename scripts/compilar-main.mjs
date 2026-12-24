// Empacota o processo principal e os preloads com o esbuild.
// Tudo (mssql, exceljs, supabase...) vai dentro do arquivo; ficam de fora só o Electron,
// o electron-updater, o pdfjs-dist e o driver nativo opcional (msnodesqlv8),
// que o instalador leva em node_modules.
import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = (p) => resolve(raiz, 'src', p)
const out = (p) => resolve(raiz, 'out', p)

const comum = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  logLevel: 'warning',
  alias: { '@shared': src('modulos/gerar-pre-venda/shared') },
  loader: { '.node': 'empty' }
}

export async function compilarMain({ dev = false } = {}) {
  rmSync(out('main'), { recursive: true, force: true })
  rmSync(out('preload'), { recursive: true, force: true })
  await build({
    ...comum,
    entryPoints: [src('main/index.js')],
    outfile: out('main/index.js'),
    external: ['electron', 'electron-updater', 'pdfjs-dist', 'msnodesqlv8'],
    define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') }
  })
  // SQLite do Comissão por Contas Recebidas (sql.js): o .wasm vai ao lado do processo principal
  copyFileSync(resolve(raiz, 'node_modules/sql.js/dist/sql-wasm.wasm'), out('main/sql-wasm.wasm'))
  // Manual do usuário da Análise de Crédito (o electron-builder deixa fora do .asar: asarUnpack)
  mkdirSync(out('main/manual'), { recursive: true })
  copyFileSync(resolve(raiz, 'src/modulos/analise-credito/manual/Manual do Usuario - Analise de Credito.pdf'), out('main/manual/Manual do Usuario - Analise de Credito.pdf'))
  await compilarCobranca()
  await compilarPainelSupervisor()
  // Parallello Servidor: um arquivo só, roda com o próprio Parallello.exe (ELECTRON_RUN_AS_NODE)
  await build({ ...comum, alias: {}, entryPoints: [src('servidor/parallello-servidor.js')], outfile: out('servidor/parallello-servidor.js'), external: ['electron'] })
  // preloads: um por tela. Só podem usar o módulo 'electron' (telas em sandbox).
  const preloads = {
    shell: src('preload/shell.js'),
    'gerar-pre-venda': src('modulos/gerar-pre-venda/preload/index.ts'),
    'prevenda-ruptura': src('modulos/prevenda-ruptura/main/preload.js'),
    acompanhamento: src('modulos/acompanhamento/main/preload.cjs'),
    'pesquisa-relatorios': src('modulos/pesquisa-relatorios/preload.js'),
    'indicador-logistico': src('modulos/indicador-logistico/main/preload.js'),
    'comissao-contas-recebidas': src('modulos/comissao-contas-recebidas/main/preload.js'),
    'baixa-contas-receber': src('modulos/baixa-contas-receber/main/preload.js'),
    'analise-credito': src('modulos/analise-credito/main/preload.cjs'),
    'custo-producao': src('modulos/custo-producao/main/preload.js'),
    cobranca: src('modulos/cobranca/main/preload.js'),
    'painel-supervisor': src('modulos/painel-supervisor/main/preload.js')
  }
  await Promise.all(
    Object.entries(preloads).map(([nome, entrada]) =>
      build({ ...comum, platform: 'browser', entryPoints: [entrada], outfile: out(`preload/${nome}.js`), external: ['electron'] })
    )
  )
}

/**
 * Cobrança (cobranca-web): sistema web com servidor próprio. Compila no mesmo formato do projeto original
 * (dist/main + dist/renderer + package.json), em out/cobranca. O Parallello liga o servidor num processo
 * separado (src/modulos/cobranca/main/modulo.js). Fica fora do .asar (asarUnpack no electron-builder.yml).
 */
export async function compilarCobranca() {
  const app = src('modulos/cobranca/app')
  const destino = out('cobranca')
  rmSync(destino, { recursive: true, force: true })
  // servidor: um arquivo só, com mssql, nodemailer, qrcode e xlsx dentro.
  // Os drivers de outros bancos do ERP (Oracle, PostgreSQL, MySQL, Firebird) são opcionais e ficam de fora.
  await build({
    ...comum,
    alias: {},
    entryPoints: [resolve(app, 'src/main/servidor.ts')],
    outfile: resolve(destino, 'dist/main/servidor.js'),
    external: ['electron', 'oracledb', 'pg', 'pg-native', 'mysql2', 'mysql2/promise', 'node-firebird', 'msnodesqlv8']
  })
  // telas: app.js (módulo) e manual.js
  await build({ ...comum, alias: {}, platform: 'browser', target: 'es2022', format: 'esm', entryPoints: [resolve(app, 'src/renderer/app.ts')], outfile: resolve(destino, 'dist/renderer/app.js') })
  await build({ ...comum, alias: {}, platform: 'browser', target: 'es2022', format: 'iife', entryPoints: [resolve(app, 'src/renderer/manual.ts')], outfile: resolve(destino, 'dist/renderer/manual.js') })
  const telas = resolve(app, 'src/renderer')
  for (const f of readdirSync(telas)) {
    if (/\.(html|css|png|ico|svg|json)$/i.test(f)) copyFileSync(resolve(telas, f), resolve(destino, 'dist/renderer', f))
  }
  const { versao } = JSON.parse(readFileSync(resolve(app, 'versao.json'), 'utf8'))
  writeFileSync(resolve(destino, 'package.json'), JSON.stringify({ name: 'cobranca', version: versao, private: true }, null, 2))
}

/**
 * Painel de Supervisão (painel-supervisor): servidor próprio, como a Cobrança. Vai para out/painel-supervisor:
 * servidor.js (um arquivo só, com mssql e nodemailer), public/ (telas) e vendor/leaflet (mapa).
 */
export async function compilarPainelSupervisor() {
  const app = src('modulos/painel-supervisor/app')
  const destino = out('painel-supervisor')
  rmSync(destino, { recursive: true, force: true })
  await build({
    ...comum,
    alias: {},
    // o servidor.js do painel só liga sozinho quando é o programa principal: aqui quem liga é esta entrada
    stdin: {
      contents: "require('./servidor.js').iniciar().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1) })",
      resolveDir: app,
      sourcefile: 'entrada-parallello.js',
      loader: 'js'
    },
    outfile: resolve(destino, 'servidor.js'),
    external: ['electron', 'msnodesqlv8']
  })
  cpSync(resolve(app, 'public'), resolve(destino, 'public'), { recursive: true })
  cpSync(resolve(raiz, 'node_modules/leaflet/dist'), resolve(destino, 'vendor/leaflet'), { recursive: true })
  // fontes do Parallello (tema do painel: Bricolage Grotesque nos títulos, IBM Plex Sans nos textos)
  const fontes = resolve(destino, 'public/fonts')
  mkdirSync(fontes, { recursive: true })
  for (const [pacote, pesos] of [['bricolage-grotesque', [500, 700]], ['ibm-plex-sans', [400, 500, 600, 700]]]) {
    for (const p of pesos) copyFileSync(resolve(raiz, `node_modules/@fontsource/${pacote}/files/${pacote}-latin-${p}-normal.woff2`), resolve(fontes, `${pacote}-latin-${p}-normal.woff2`))
  }
}

// Arquivos que não passam pelo Vite: a tela do Pesquisa de Relatórios (HTML/JS puro),
// os dados iniciais dela e o ícone da janela.
export function copiarEstaticos() {
  const pq = src('modulos/pesquisa-relatorios')
  const destino = out('renderer/modulos/pesquisa-relatorios')
  rmSync(destino, { recursive: true, force: true })
  mkdirSync(resolve(destino, 'src'), { recursive: true })
  cpSync(resolve(pq, 'renderer'), resolve(destino, 'renderer'), { recursive: true })
  cpSync(resolve(pq, 'data'), resolve(destino, 'data'), { recursive: true })
  for (const f of ['busca.js', 'csv.js']) copyFileSync(resolve(pq, 'src', f), resolve(destino, 'src', f))
  copyFileSync(resolve(raiz, 'build/icon.png'), out('icone.png'))
}
