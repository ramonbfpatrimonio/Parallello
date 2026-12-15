import React, { useEffect, useState } from 'react'
import { CATALOGO, porCategoria } from '../../modulos/catalogo.js'
import { ICONES } from './icones.js'
import { mensagem } from './util.js'

const api = () => window.parallello

/**
 * Liberar módulos: cada pessoa escolhe, entre os sistemas LIBERADOS para ela, quais quer na tela inicial.
 * O que foi liberado vem do contrato da empresa e, para operadores, da Configuração > Usuários.
 * Os sistemas aparecem agrupados por categoria (Cadastro, Financeiro, KPI, Relatórios, Pré-vendas, Produção).
 */
export function LiberarModulos({ sessao, avisar, aoSalvar }) {
  const permitidos = CATALOGO.filter((m) => sessao.permitidos.includes(m.id))
  const [marcados, setMarcados] = useState(() => new Set(sessao.modulos))
  const [salvando, setSalvando] = useState(false)
  useEffect(() => setMarcados(new Set(sessao.modulos)), [sessao.modulos.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  const alterado = [...marcados].sort().join(',') !== [...sessao.modulos].sort().join(',')
  const todos = permitidos.length > 0 && permitidos.every((m) => marcados.has(m.id))
  function alternar(m) {
    setMarcados((atual) => {
      const s = new Set(atual)
      s.has(m.id) ? s.delete(m.id) : s.add(m.id)
      return s
    })
  }

  async function salvar() {
    setSalvando(true)
    try {
      await api().definirMeusModulos([...marcados])
      avisar('Alteração salva.')
      aoSalvar?.()
    } catch (e) {
      avisar(mensagem(e), 'erro')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <main className="pagina">
      <header className="pagina-cabeca">
        <div>
          <h1>Liberar módulos</h1>
          <p>
            {permitidos.length
              ? <>Marque, entre os sistemas liberados para você, os que quer na tela inicial e clique em <b>Salvar</b>.</>
              : 'Nenhum sistema foi liberado para você ainda. Fale com o administrador.'}
          </p>
        </div>
        {permitidos.length > 0 && (
          <div className="pagina-acoes">
            <button className="botao" onClick={() => setMarcados(todos ? new Set() : new Set(permitidos.map((m) => m.id)))}>
              {todos ? 'Desmarcar todos' : 'Marcar todos'}
            </button>
            <button className="botao primario" onClick={salvar} disabled={salvando || !alterado}>
              {salvando ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        )}
      </header>

      {porCategoria(permitidos).map((g) => (
        <section key={g.id} className="categoria">
          <h2 className="categoria-titulo">{g.nome}</h2>
          <ul className="liberar">
            {g.modulos.map((m) => {
              const marcado = marcados.has(m.id)
              return (
                <li key={m.id}>
                  <label className={'liberar-item' + (marcado ? ' marcado' : '')} style={{ '--cor': m.cor }}>
                    <input type="checkbox" checked={marcado} onChange={() => alternar(m)} />
                    <img src={ICONES[m.id]} alt="" />
                    <span className="liberar-textos">
                      <b>{m.nome}</b>
                      <small>{m.descricao}</small>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </main>
  )
}
