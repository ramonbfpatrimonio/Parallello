import React, { useEffect, useState } from 'react'
import { Vitrine, POSTERS_PADRAO } from './Vitrine.jsx'
import { Eye, EyeOff } from 'lucide-react'
import marca from './assets/marca.svg'
import { mensagem } from './util.js'

const api = () => window.parallello

export function Login({ ultimoUsuario, versao }) {
  const [usuario, setUsuario] = useState(ultimoUsuario || '')
  const [senha, setSenha] = useState('')
  const [verSenha, setVerSenha] = useState(false)
  const [erro, setErro] = useState('')
  const [entrando, setEntrando] = useState(false)
  // posters do carrossel: os da Configuração > Tela de login (nuvem, com cópia local); sem nenhum, os padrão
  const [posters, setPosters] = useState(null)
  useEffect(() => {
    let vivo = true
    api().vitrine?.().then((l) => { if (vivo && Array.isArray(l) && l.length) setPosters(l) }).catch(() => {})
    return () => { vivo = false }
  }, [])

  async function entrar(e) {
    e.preventDefault()
    setErro('')
    setEntrando(true)
    try {
      await api().entrar(usuario, senha)
    } catch (err) {
      setErro(mensagem(err))
      setSenha('')
      setVerSenha(false)
    } finally {
      setEntrando(false)
    }
  }

  return (
    <main className="login">
      <section className="login-lado">
        <form className="login-form" onSubmit={entrar}>
          <div className="login-nome">
            <img src={marca} alt="" />
            <span>Parallello</span>
          </div>
          <p className="login-texto">Entre com o seu usuário. O mesmo acesso vale para todos os sistemas liberados para você.</p>
          <label className="campo">
            <span className="campo-rotulo">Usuário</span>
            <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoFocus={!usuario} autoComplete="username" spellCheck={false} />
          </label>
          <div className="campo">
            <label className="campo-rotulo" htmlFor="login-senha">Senha</label>
            <div className="campo-senha">
              <input
                id="login-senha"
                type={verSenha ? 'text' : 'password'}
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                autoFocus={!!usuario}
                autoComplete="current-password"
                spellCheck={false}
              />
              <button
                type="button"
                className="ver-senha"
                // o foco fica na senha: depois de clicar no olho, o Enter continua entrando
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setVerSenha((v) => !v)}
                title={verSenha ? 'Esconder a senha' : 'Mostrar a senha'}
                aria-label={verSenha ? 'Esconder a senha' : 'Mostrar a senha'}
                aria-pressed={verSenha}
              >
                {verSenha ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>
          {erro && (
            <p className="erro" role="alert">
              {erro}
            </p>
          )}
          <button className="botao primario largo" disabled={entrando || !usuario.trim() || !senha}>
            {entrando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
        <p className="login-rodape">Parallello {versao}</p>
      </section>
      <Vitrine posters={posters ?? POSTERS_PADRAO} />
    </main>
  )
}
