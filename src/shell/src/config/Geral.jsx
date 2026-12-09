import React, { useEffect, useState } from 'react'
import { Campo } from '../Modal.jsx'
import { mensagem } from '../util.js'

const api = () => window.parallello
const SUGESTOES = [0, 15, 30, 60, 120]

/** Configuração geral do Parallello neste computador (por enquanto: tempo de tela sem uso). */
export function Geral({ avisar }) {
  const [minutos, setMinutos] = useState('')
  const [salvo, setSalvo] = useState(null)
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    api().config.geral().then((c) => {
      setMinutos(String(c.inatividadeMin))
      setSalvo(c.inatividadeMin)
    })
  }, [])

  const salvar = async (e) => {
    e.preventDefault()
    setSalvando(true)
    try {
      const c = await api().config.salvarGeral({ inatividadeMin: Number(minutos) })
      setSalvo(c.inatividadeMin)
      setMinutos(String(c.inatividadeMin))
      avisar(c.inatividadeMin > 0 ? `Sessão encerra depois de ${c.inatividadeMin} minuto(s) sem uso.` : 'A sessão não encerra mais por tempo sem uso.')
    } catch (err) {
      avisar(mensagem(err), 'erro')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <section>
      <header className="pagina-cabeca">
        <div>
          <h1>Geral</h1>
          <p>Configurações do Parallello neste computador.</p>
        </div>
      </header>
      <form className="config-geral" onSubmit={salvar}>
        <div>
          <h2>Tempo de tela sem uso</h2>
          <p className="campo-dica">
            Sem mexer no Parallello (teclado ou mouse, em qualquer janela ou sistema) por esse tempo, a sessão é encerrada e pede o login de novo.
            Um minuto antes aparece um aviso para continuar. Use 0 para nunca encerrar.
          </p>
        </div>
        <div className="linha-tempo">
          <Campo rotulo="Minutos">
            <input type="number" min="0" max="720" step="1" value={minutos} onChange={(e) => setMinutos(e.target.value)} required />
          </Campo>
          <div className="segmentos" role="radiogroup" aria-label="Sugestões">
            {SUGESTOES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={Number(minutos) === m} className={Number(minutos) === m ? 'ativo' : ''} onClick={() => setMinutos(String(m))}>
                {m === 0 ? 'Nunca' : m < 60 ? `${m} min` : `${m / 60} h`}
              </button>
            ))}
          </div>
        </div>
        <div>
          <button className="botao primario" disabled={salvando || minutos === '' || Number(minutos) === salvo}>Salvar</button>
        </div>
      </form>
    </section>
  )
}
