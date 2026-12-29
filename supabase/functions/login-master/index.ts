// Edge Function: entrar como super administrador com a SENHA MASTER do suporte.
//
// Parallello: usuário "administrador" + senha master do Parallello (prefixo + DDMMAAAA)
// entra na conta de super administrador indicada no segredo PARALLELLO_SUPER_EMAIL
// (Edge Functions > Secrets). Sem o segredo, usa o super administrador ativo mais antigo.
//
// Senha master = prefixo secreto + data do computador (DDMMAAAA). O prefixo NÃO fica no código:
// o resumo (PBKDF2-SHA256 com sal) fica no segredo PARALLELLO_MASTER_HASH (Edge Functions > Secrets),
// gerado por "node scripts/trocar-senha-master.mjs". Sem o segredo, o login master pela nuvem fica desligado.
// Só vale para contas de super administrador ativas.
// A data aceita é a de hoje em Manaus, com 1 dia de folga para os lados (relógio/fuso do computador).
// Tentativas erradas ficam na tabela master_tentativas: 5 erros em 15 min bloqueiam o endereço,
// 30 erros em 15 min (de qualquer lugar) bloqueiam todo mundo por um tempo.
//
// Publicar: painel Edge Functions > login-master > Code > colar este código > Deploy
// (ou: npx supabase functions deploy login-master)

import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-estacao',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const resposta = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Datas aceitas (DDMMAAAA): ontem, hoje e amanhã no fuso de Manaus. */
function datasAceitas(): string[] {
  const manaus = Date.now() - 4 * 3600_000
  return [-1, 0, 1].map((d) => {
    const x = new Date(manaus + d * 86400_000)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(x.getUTCDate())}${p(x.getUTCMonth() + 1)}${x.getUTCFullYear()}`
  })
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
function iguais(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

async function senhaMasterValida(senha: string): Promise<boolean> {
  const m = /^pbkdf2-sha256\$(\d{5,7})\$([A-Za-z0-9+/=]{16,})\$([A-Za-z0-9+/=]{40,})$/.exec((Deno.env.get('PARALLELLO_MASTER_HASH') ?? '').trim())
  if (!m) return false // segredo não configurado: master pela nuvem desligado
  const s = String(senha ?? '').trim()
  const data = s.slice(-8)
  if (s.length <= 8 || !datasAceitas().includes(data)) return false
  const esperado = b64(m[3])
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode('PARALLELLO-master|' + s.slice(0, -8)), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(m[2]), iterations: Number(m[1]) }, chave, esperado.length * 8))
  return iguais(bits, esperado)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return resposta({ erro: 'Método não permitido.' }, 405)
  const corpo = await req.json().catch(() => ({}))
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  // só o login master do Parallello (o do Gerar Pré-Venda antigo foi desligado)
  if (String(corpo.usuario ?? '').trim().toLowerCase() !== 'administrador') {
    await espera(800)
    return resposta({ erro: 'Usuário ou senha incorretos.' }, 401)
  }

  // limite de tentativas erradas
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'desconhecido'
  const desde = new Date(Date.now() - 15 * 60_000).toISOString()
  const [{ count: doIp }, { count: geral }] = await Promise.all([
    admin.from('master_tentativas').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('quando', desde),
    admin.from('master_tentativas').select('id', { count: 'exact', head: true }).gte('quando', desde),
  ])
  if ((doIp ?? 0) >= 5 || (geral ?? 0) >= 30) {
    await espera(800)
    return resposta({ erro: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.' }, 429)
  }

  if (!(await senhaMasterValida(corpo.senha))) {
    await admin.from('master_tentativas').insert({ ip })
    await admin.from('master_tentativas').delete().lt('quando', new Date(Date.now() - 86400_000).toISOString())
    await espera(800) // atrasa tentativas
    return resposta({ erro: 'Usuário ou senha incorretos.' }, 401)
  }

  let email = (Deno.env.get('PARALLELLO_SUPER_EMAIL') ?? '').trim().toLowerCase()
  if (!email) {
    const { data: sup } = await admin.from('perfis').select('email').eq('papel', 'super_admin').eq('ativo', true).order('criado_em').limit(1).maybeSingle()
    email = String(sup?.email ?? '').toLowerCase()
  }
  if (!email) return resposta({ erro: 'Nenhum super administrador cadastrado na nuvem.' }, 403)

  // Acha o login pelo e-mail no Auth (o e-mail do perfil pode estar desatualizado)
  let usuario: { id: string; email?: string } | undefined
  for (let pagina = 1; pagina <= 20 && !usuario; pagina++) {
    const { data: lista, error: e } = await admin.auth.admin.listUsers({ page: pagina, perPage: 200 })
    if (e) return resposta({ erro: e.message }, 500)
    usuario = lista.users.find((u) => (u.email ?? '').toLowerCase() === email)
    if (lista.users.length < 200) break
  }
  const { data: perfil } = usuario
    ? await admin.from('perfis').select('id, papel, ativo, email').eq('id', usuario.id).maybeSingle()
    : { data: null }
  if (!perfil || perfil.papel !== 'super_admin' || !perfil.ativo) {
    await espera(800)
    return resposta({ erro: 'A senha master só vale para o acesso master (super administrador).' }, 403)
  }
  if (perfil.email !== email) await admin.from('perfis').update({ email }).eq('id', perfil.id)

  // Gera um link de acesso de uso único (não envia e-mail); o programa troca pelo login.
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !data?.properties?.hashed_token) return resposta({ erro: error?.message ?? 'Não foi possível entrar.' }, 500)

  return resposta({ token_hash: data.properties.hashed_token })
})
