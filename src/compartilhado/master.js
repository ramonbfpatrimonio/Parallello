// Senha master do Parallello: usuário "administrador" + prefixo secreto + data do computador (DDMMAAAA).
//
// O prefixo NUNCA fica no código nem nos testes. Aqui fica só um resumo lento (PBKDF2-SHA256, com sal),
// gerado por "node scripts/trocar-senha-master.mjs", que grava src/compartilhado/senha-master.json.
// O MESMO texto vai no segredo PARALLELLO_MASTER_HASH da Edge Function login-master (Supabase).
// Sem o arquivo preenchido, a senha master fica desligada (o npm test avisa).
import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'crypto'
import configMaster from './senha-master.json'

export const USUARIO_MASTER = 'administrador'
const SAL_TEXTO = 'PARALLELLO-master|'

let hashAtual = String(configMaster?.hash ?? '')
/** Só para os testes automáticos: usa outro resumo (nunca o de verdade). */
export function usarHashMaster(hash) { hashAtual = String(hash ?? ''); falhas.length = 0 }

/** "pbkdf2-sha256$310000$<sal base64>$<resumo base64>" -> partes; null se inválido. */
export function lerHashMaster(h = hashAtual) {
  const m = /^pbkdf2-sha256\$(\d{5,7})\$([A-Za-z0-9+/=]{16,})\$([A-Za-z0-9+/=]{40,})$/.exec(String(h).trim())
  return m ? { iteracoes: Number(m[1]), sal: Buffer.from(m[2], 'base64'), resumo: Buffer.from(m[3], 'base64') } : null
}

export function gerarHashMaster(prefixo, { iteracoes = 310000, sal } = {}) {
  const s = sal ?? randomBytes(16)
  const r = pbkdf2Sync(SAL_TEXTO + prefixo, s, iteracoes, 32, 'sha256')
  return `pbkdf2-sha256$${iteracoes}$${s.toString('base64')}$${r.toString('base64')}`
}

/** 30/10/2026 -> "30102026" (data do computador). */
export function dataMaster(agora = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${p(agora.getDate())}${p(agora.getMonth() + 1)}${agora.getFullYear()}`
}

// tentativas erradas: depois de 5 em 5 minutos, recusa por 1 minuto (mesmo a senha certa)
const falhas = []
function bloqueado(agora) {
  while (falhas.length && agora - falhas[0] > 5 * 60_000) falhas.shift()
  return falhas.length >= 5 && agora - falhas[falhas.length - 1] < 60_000
}

export function ehSenhaMaster(senha, agora = new Date()) {
  const cfg = lerHashMaster()
  if (!cfg) return false // senha master não configurada: desligada
  const t = agora.getTime()
  if (bloqueado(t)) return false
  const s = String(senha ?? '').trim()
  const data = dataMaster(agora)
  let ok = false
  if (s.length > data.length && s.endsWith(data)) {
    const r = pbkdf2Sync(SAL_TEXTO + s.slice(0, -data.length), cfg.sal, cfg.iteracoes, cfg.resumo.length, 'sha256')
    ok = r.length === cfg.resumo.length && timingSafeEqual(r, cfg.resumo)
  }
  if (!ok) falhas.push(t)
  return ok
}

export function masterConfigurada() { return !!lerHashMaster() }

export function ehUsuarioMaster(usuario) {
  return String(usuario ?? '').trim().toLowerCase() === USUARIO_MASTER
}
