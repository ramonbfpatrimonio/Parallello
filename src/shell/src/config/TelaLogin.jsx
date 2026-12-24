import React, { useEffect, useRef, useState } from 'react'
import { CATALOGO } from '../../../modulos/catalogo.js'
import { ICONES } from '../icones.js'
import { Campo } from '../Modal.jsx'
import { mensagem } from '../util.js'
import { POSTERS_PADRAO, Vitrine } from '../Vitrine.jsx'

const api = () => window.parallello
const MAX_ICONES = 6
const LADO_MAX = 1600 // a imagem é reduzida para no máximo 1600 px no lado maior antes de salvar

/** Lê a imagem escolhida e devolve um data URL reduzido (WebP, mantém a transparência). */
function prepararImagem(arquivo) {
  return new Promise((ok, falha) => {
    if (!/^image\//.test(arquivo.type)) return falha(new Error('Escolha um arquivo de imagem (PNG, JPG, WebP).'))
    const img = new Image()
    img.onload = () => {
      const escala = Math.min(1, LADO_MAX / Math.max(img.width, img.height))
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * escala)
      c.height = Math.round(img.height * escala)
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      const dados = c.toDataURL('image/webp', 0.85)
      if (dados.length > 2_900_000) return falha(new Error('Imagem grande demais mesmo reduzida. Use uma imagem mais simples.'))
      ok(dados)
    }
    img.onerror = () => falha(new Error('Não deu para ler esta imagem.'))
    // lida como data URL (a tela do Parallello não aceita endereços blob:)
    const leitor = new FileReader()
    leitor.onload = () => { img.src = String(leitor.result) }
    leitor.onerror = () => falha(new Error('Não deu para ler este arquivo.'))
    leitor.readAsDataURL(arquivo)
  })
}

const novoPoster = () => ({ titulo: 'Novo poster', texto: '', imagem: null, icones: [], ativo: true })

/**
 * Configuração > Tela de login: os posters do carrossel ao lado do login.
 * São os mesmos para todos os clientes (ficam na nuvem); só o administrador master altera.
 */
export function TelaLogin({ avisar }) {
  const [lista, setLista] = useState(null)
  const [sel, setSel] = useState(0)
  const [alterado, setAlterado] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [padrao, setPadrao] = useState(false) // ainda não há posters salvos: mostrando os padrão
  const arquivo = useRef(null)

  useEffect(() => {
    api().vitrineTodos()
      .then((l) => {
        if (l.length) setLista(l)
        else {
          setLista(POSTERS_PADRAO.map((p) => ({ ...p, imagem: null, ativo: true })))
          setPadrao(true)
        }
      })
      .catch((e) => {
        // sem nuvem: mostra os padrão (salvar só funciona com internet)
        avisar(mensagem(e), 'erro')
        setLista(POSTERS_PADRAO.map((p) => ({ ...p, imagem: null, ativo: true })))
        setPadrao(true)
      })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!lista) return <p className="campo-dica">Carregando os posters…</p>
  const atual = lista[sel]
  const mudar = (novo) => {
    setLista(novo)
    setAlterado(true)
  }
  const alterar = (campo, valor) => mudar(lista.map((p, i) => (i === sel ? { ...p, [campo]: valor } : p)))
  const mover = (de, passo) => {
    const para = de + passo
    if (para < 0 || para >= lista.length) return
    const l = lista.slice()
    ;[l[de], l[para]] = [l[para], l[de]]
    mudar(l)
    setSel(para)
  }
  const remover = (i) => {
    mudar(lista.filter((_, k) => k !== i))
    setSel(Math.max(0, Math.min(sel, lista.length - 2)))
  }
  const alternarIcone = (id) => {
    const tem = atual.icones?.includes(id)
    const icones = tem ? atual.icones.filter((x) => x !== id) : [...(atual.icones ?? []), id].slice(0, MAX_ICONES)
    alterar('icones', icones)
  }
  async function escolherImagem(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      alterar('imagem', await prepararImagem(f))
    } catch (err) {
      avisar(mensagem(err), 'erro')
    }
  }
  async function salvar() {
    setSalvando(true)
    try {
      await api().salvarVitrine(lista)
      setAlterado(false)
      setPadrao(false)
      avisar('Posters salvos. Aparecem na tela de login de todos os computadores na próxima vez que ela abrir.')
    } catch (err) {
      avisar(mensagem(err), 'erro')
    } finally {
      setSalvando(false)
    }
  }
  const ativos = lista.filter((p) => p.ativo !== false)

  return (
    <section>
      <header className="pagina-cabeca">
        <div>
          <h1>Tela de login</h1>
          <p>Os posters do carrossel ao lado do login. Valem para todos os clientes e computadores.</p>
        </div>
        <div className="pagina-acoes">
          <button className="botao" onClick={() => { mudar(POSTERS_PADRAO.map((p) => ({ ...p, imagem: null, ativo: true }))); setSel(0) }}>Restaurar os padrão</button>
          <button className="botao primario" onClick={salvar} disabled={salvando || (!alterado && !padrao)}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </header>
      {padrao && <p className="aviso-suave">Ainda não há posters salvos: estes são os padrão do Parallello. Altere e clique em Salvar.</p>}

      <div className="posters">
        <div className="posters-lista">
          {lista.map((p, i) => (
            <div key={i} className={'posters-item' + (i === sel ? ' sel' : '') + (p.ativo === false ? ' inativo' : '')}>
              <button className="posters-abrir" onClick={() => setSel(i)}>
                <span className="posters-miniatura">
                  {p.imagem ? <img src={p.imagem} alt="" /> : p.icones?.[0] && ICONES[p.icones[0]] ? <img src={ICONES[p.icones[0]]} alt="" /> : null}
                </span>
                <span className="posters-titulo">{p.titulo || 'Sem título'}{p.ativo === false && <small> · escondido</small>}</span>
              </button>
              <span className="posters-acoes">
                <button onClick={() => mover(i, -1)} disabled={i === 0} title="Subir" aria-label="Subir">↑</button>
                <button onClick={() => mover(i, 1)} disabled={i === lista.length - 1} title="Descer" aria-label="Descer">↓</button>
                <button onClick={() => remover(i)} title="Excluir" aria-label="Excluir">×</button>
              </span>
            </div>
          ))}
          <button className="botao" onClick={() => { mudar([...lista, novoPoster()]); setSel(lista.length) }}>+ Novo poster</button>
        </div>

        {atual ? (
          <div className="posters-editor">
            <Campo rotulo="Título">
              <input value={atual.titulo ?? ''} maxLength={160} onChange={(e) => alterar('titulo', e.target.value)} />
            </Campo>
            <Campo rotulo="Texto" dica="Deixe título e texto vazios para um poster só com a imagem, em tela cheia.">
              <textarea rows={3} value={atual.texto ?? ''} maxLength={600} onChange={(e) => alterar('texto', e.target.value)} />
            </Campo>
            <div className="campo">
              <span className="campo-rotulo">Imagem</span>
              <div className="posters-imagem">
                {atual.imagem ? <img src={atual.imagem} alt="" /> : <span className="campo-dica">Sem imagem: aparecem os ícones escolhidos abaixo.</span>}
                <span className="posters-imagem-botoes">
                  <button className="botao" onClick={() => arquivo.current?.click()}>{atual.imagem ? 'Trocar imagem' : 'Escolher imagem'}</button>
                  {atual.imagem && <button className="botao perigo" onClick={() => alterar('imagem', null)}>Tirar a imagem</button>}
                </span>
                <input ref={arquivo} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={escolherImagem} />
              </div>
              <span className="campo-dica">PNG, JPG ou WebP. É reduzida para até {LADO_MAX} px e fica guardada na nuvem.</span>
            </div>
            {!atual.imagem && (
              <div className="campo">
                <span className="campo-rotulo">Ícones dos sistemas (até {MAX_ICONES})</span>
                <div className="posters-icones">
                  {CATALOGO.map((m) => (
                    <label key={m.id} className={'posters-icone' + (atual.icones?.includes(m.id) ? ' marcado' : '')} title={m.nome}>
                      <input type="checkbox" checked={!!atual.icones?.includes(m.id)} onChange={() => alternarIcone(m.id)} />
                      <img src={ICONES[m.id]} alt="" />
                      <span>{m.nome}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <label className="posters-ativo">
              <input type="checkbox" checked={atual.ativo !== false} onChange={(e) => alterar('ativo', e.target.checked)} />
              Mostrar este poster na tela de login
            </label>
          </div>
        ) : (
          <p className="campo-dica">Nenhum poster. Sem posters, a tela de login mostra os padrão do Parallello.</p>
        )}
      </div>

      <h2 className="posters-previa-titulo">Prévia</h2>
      <div className="posters-previa">
        <Vitrine posters={ativos.length ? ativos : POSTERS_PADRAO} />
      </div>
    </section>
  )
}
