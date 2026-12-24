import React, { useEffect, useState } from 'react'
import marca from './assets/marca.svg'
import { ICONES } from './icones.js'

/**
 * Posters do carrossel da tela de login. Cada um: título, texto e o visual: uma imagem própria
 * (enviada na Configuração > Tela de login) ou os ícones de sistemas do Parallello.
 */
export const POSTERS_PADRAO = [
  {
    titulo: 'Todos os seus sistemas em um só lugar',
    texto: 'Pré-vendas, financeiro, indicadores e relatórios lado a lado, com um único acesso e a mesma conexão com o ERP.',
    icones: ['gerar-pre-venda', 'cobranca', 'painel-supervisor', 'baixa-contas-receber', 'analise-credito', 'indicador-logistico'],
  },
  {
    titulo: 'Cobrança organizada, do operador à supervisão',
    texto: 'Carteira distribuída, ligações, acordos, PIX e WhatsApp, com a supervisão acompanhando cada etapa.',
    icones: ['cobranca'],
  },
  {
    titulo: 'A equipe comercial em tempo real',
    texto: 'Ritmo do dia, projeção, metas, carteira e margem lidos direto do ERP no Painel de Supervisão.',
    icones: ['painel-supervisor'],
  },
  {
    titulo: 'Do pedido em PDF à pré-venda em minutos',
    texto: 'O Gerar Pré-Venda lê o pedido do cliente, confere os produtos e monta a pré-venda no ERP.',
    icones: ['gerar-pre-venda'],
  },
]
const TEMPO_SLIDE = 6500

/** Visual de um poster: a imagem dele, ou os ícones dos sistemas escolhidos. */
export function VisualPoster({ poster }) {
  if (poster.imagem) {
    return (
      <div className="vitrine-visual imagem" aria-hidden="true">
        <img src={poster.imagem} alt="" />
      </div>
    )
  }
  const icones = (poster.icones ?? []).filter((id) => ICONES[id])
  if (!icones.length) return <div className="vitrine-visual" aria-hidden="true" />
  return (
    <div className={'vitrine-visual' + (icones.length > 1 ? ' grade' : ' unico')} aria-hidden="true">
      {icones.map((id, k) => <img key={id} src={ICONES[id]} alt="" style={{ '--k': k }} />)}
    </div>
  )
}

export function Vitrine({ posters = POSTERS_PADRAO, automatico = true }) {
  const lista = posters.length ? posters : POSTERS_PADRAO
  const [atual, setAtual] = useState(0)
  const [pausado, setPausado] = useState(false)
  useEffect(() => {
    if (atual >= lista.length) setAtual(0)
  }, [lista.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pausado || !automatico || lista.length < 2) return
    const t = setTimeout(() => setAtual((a) => (a + 1) % lista.length), TEMPO_SLIDE)
    return () => clearTimeout(t)
  }, [atual, pausado, automatico, lista.length])

  return (
    <section className="vitrine" aria-roledescription="carrossel" aria-label="Sobre o Parallello" onMouseEnter={() => setPausado(true)} onMouseLeave={() => setPausado(false)}>
      <div className="vitrine-marca">
        <img src={marca} alt="" />
        <span>Parallello</span>
      </div>
      <div className="vitrine-trilho">
        {lista.map((p, i) => (
          <article key={i} className={'vitrine-slide' + (i === atual ? ' ativo' : '') + (!p.titulo && !p.texto ? ' so-imagem' : '')} aria-hidden={i !== atual} aria-roledescription="slide" aria-label={`${i + 1} de ${lista.length}`}>
            {(p.titulo || p.texto) && (
              <div className="vitrine-textos">
                {p.titulo && <h2>{p.titulo}</h2>}
                {p.texto && <p>{p.texto}</p>}
              </div>
            )}
            <VisualPoster poster={p} />
          </article>
        ))}
      </div>
      {lista.length > 1 && (
        <div className="vitrine-pontos" role="tablist" aria-label="Escolher poster">
          {lista.map((p, i) => (
            <button key={i} role="tab" aria-selected={i === atual} aria-label={p.titulo || `Poster ${i + 1}`} className={i === atual ? 'ativo' : ''} onClick={() => setAtual(i)} />
          ))}
        </div>
      )}
    </section>
  )
}
