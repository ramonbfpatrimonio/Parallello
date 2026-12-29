// Troca a senha master do Parallello.
//   node scripts/trocar-senha-master.mjs
// Pede o NOVO prefixo (a parte antes da data DDMMAAAA) duas vezes, sem mostrar na tela, e grava
// só o resumo em src/compartilhado/senha-master.json. Mostra o texto para colar no segredo
// PARALLELLO_MASTER_HASH da Edge Function login-master (Supabase > Edge Functions > Secrets).
// A senha em si não é gravada em lugar nenhum: guarde-a num gerenciador de senhas.
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, pbkdf2Sync } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arquivo = path.join(raiz, 'src', 'compartilhado', 'senha-master.json')

function perguntarOculto(texto) {
  return new Promise((ok) => {
    process.stdout.write(texto)
    const entrada = process.stdin
    let valor = ''
    entrada.setRawMode?.(true)
    entrada.resume()
    entrada.setEncoding('utf8')
    const tecla = (c) => {
      for (const ch of c) {
        if (ch === '\r' || ch === '\n') { entrada.setRawMode?.(false); entrada.pause(); entrada.off('data', tecla); process.stdout.write('\n'); return ok(valor) }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(1) }
        if (ch === '\u007f' || ch === '\b') { if (valor) { valor = valor.slice(0, -1); process.stdout.write('\b \b') } continue }
        valor += ch; process.stdout.write('*')
      }
    }
    entrada.on('data', tecla)
  })
}

let sugestao = ''
while (!(/[a-z]/.test(sugestao) && /[A-Z]/.test(sugestao) && /\d/.test(sugestao))) sugestao = randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 14)
console.log('\nTROCAR A SENHA MASTER DO PARALLELLO')
console.log('Senha master = PREFIXO + data do dia (DDMMAAAA). Aqui você escolhe só o PREFIXO.')
console.log('Use 12 caracteres ou mais, com letras maiúsculas, minúsculas e números (nada de nome do sistema).')
console.log(`Sugestão aleatória: ${sugestao}\n`)
const p1 = await perguntarOculto('Novo prefixo: ')
const fraca = p1.length < 12 || !/[a-z]/.test(p1) || !/[A-Z]/.test(p1) || !/\d/.test(p1) || /parall?ell?o|p@r@|senha|admin|123456/i.test(p1)
if (fraca) { console.error('\nPrefixo fraco: use 12+ caracteres com maiúsculas, minúsculas e números, sem o nome do sistema.'); process.exit(1) }
const p2 = await perguntarOculto('Repita o prefixo: ')
if (p1 !== p2) { console.error('\nOs dois não conferem. Nada foi alterado.'); process.exit(1) }

const iteracoes = 310000
const sal = randomBytes(16)
const resumo = pbkdf2Sync('PARALLELLO-master|' + p1, sal, iteracoes, 32, 'sha256')
const hash = `pbkdf2-sha256$${iteracoes}$${sal.toString('base64')}$${resumo.toString('base64')}`
fs.writeFileSync(arquivo, JSON.stringify({ LEIA: 'Gerado por: node scripts/trocar-senha-master.mjs  (nunca escreva a senha master em nenhum arquivo)', hash }, null, 2) + '\n')

console.log('\nPronto. Gravado em src/compartilhado/senha-master.json (só o resumo, não a senha).')
console.log('\nAgora, no Supabase: Edge Functions > Secrets > Add new secret')
console.log('  Nome:  PARALLELLO_MASTER_HASH')
console.log(`  Valor: ${hash}\n`)
console.log('Depois publique o Parallello (publicar.cmd). A senha master antiga para de funcionar.')
