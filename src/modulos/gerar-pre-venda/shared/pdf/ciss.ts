// Leitor da "Ordem de Compra" do sistema CISSPoder (usado pelos Supermercados
// Juma). Exemplo: pedido para a HAGE (MERCADO JUMA EXPRESS, Presidente Figueiredo).
//
// Cada página repete o cabeçalho (Ordem de Compra Nº, Empresa, Fornecedor) e
// os itens continuam na página seguinte; os totais ficam na última página.
// Quantidade e preço vêm como no Supermercado DB: Qtd. Fornecedor em
// embalagens (caixas) e Valor Unit. Líquido por unidade.
//
// Colunas da linha do item (da esquerda para a direita):
//   Código Barras | Código Int. Fornecedor | Qtd. Fornecedor | Emb. Fornecedor |
//   Código Produto | Quantidade Solicitada | Descrição do Produto |
//   Valor Unitário | Valor Embalag | Valor Unit. Líquido | Valor Total Líquido

import type { ItemPdf, PedidoPdf, ResultadoPdf } from '../tipos'
import { arred, numeroBR, soDigitos } from '../numeros'
import { agruparLinhas, type Celula, type PaginaPdf } from './bluesoft'

type Linha = { y: number; celulas: Celula[] }

const RE_NUM = /^-?[\d.]*,\d+$|^-?\d+$/
const txt = (l: Linha) => l.celulas.map((c) => c.texto.trim()).join(' ')

/** O PDF é deste layout? */
export function ehPedidoCiss(paginas: PaginaPdf[]): boolean {
  const primeira = paginas[0]?.celulas.map((c) => c.texto).join(' ') ?? ''
  return /Ordem de Compra N[º°o]/i.test(primeira) && /Solicitada/i.test(primeira) && /Embalag/i.test(primeira)
}

/** Posição (x) do início de cada coluna, tirada do cabeçalho da página. */
interface Colunas {
  codForn: number
  qtd: number
  emb: number
  codProd: number
  qtdSolic: number
  descricao: number
  vUnit: number
  vEmb: number
  vLiq: number
  vTotal: number
}

function colunas(cab: Linha[]): Colunas | null {
  const cel = cab.flatMap((l) => l.celulas)
  const x = (re: RegExp) => cel.find((c) => re.test(c.texto.trim()))?.x
  const valores = cel.filter((c) => /^Valor\b/i.test(c.texto.trim())).map((c) => c.x).sort((a, b) => a - b)
  const r = {
    codForn: x(/^C[óo]digo Int/i),
    qtd: x(/^Qtd\.?$/i),
    emb: x(/^Emb\.?$/i),
    codProd: x(/^C[óo]digo$/i),
    qtdSolic: x(/^Quantidade$/i),
    descricao: x(/^Descri/i),
    vUnit: valores[0],
    vEmb: valores[1],
    vLiq: valores[2],
    vTotal: valores[3]
  }
  return Object.values(r).every((v) => v !== undefined) ? (r as Colunas) : null
}

/** Lê a linha do item (começa com o código de barras). */
function lerItem(cel: Celula[], col: Colunas, pagina: number): ItemPdf | null {
  const gtin = cel[0]?.texto.trim() ?? ''
  if (!/^\d{8,14}$/.test(gtin) || cel[0].x > col.codForn - 5) return null

  const em = (de: number, ate: number) => cel.filter((c, i) => i > 0 && c.x >= de && c.x < ate)
  const codForn = em(col.codForn - 10, col.qtd - 25).map((c) => c.texto.trim()).join('')
  const qtd = numeroBR(em(col.qtd - 25, col.emb - 3).find((c) => RE_NUM.test(c.texto.trim()))?.texto ?? '')
  const emb = em(col.emb - 6, col.codProd - 5).map((c) => c.texto.trim()).join(' ')
  const codProd = em(col.codProd - 5, col.qtdSolic - 5).find((c) => /^\d+$/.test(c.texto.trim()))?.texto.trim() ?? ''
  const qtdSolic = numeroBR(em(col.qtdSolic - 5, col.descricao - 3).find((c) => RE_NUM.test(c.texto.trim()))?.texto ?? '')

  // descrição; se o PDF grudar o primeiro valor no fim dela, separa
  const partes = em(col.descricao - 3, col.vUnit - 15).map((c) => c.texto.trim())
  let descricao = partes.join(' ')
  let vUnitGrudado = ''
  const grudado = /^(.*\D)(\d[\d.]*,\d{2,4})$/.exec(descricao)
  if (grudado && !em(col.vUnit - 15, (col.vUnit + col.vEmb) / 2).length) {
    descricao = grudado[1].trim()
    vUnitGrudado = grudado[2]
  }

  // valores: alinhados à direita; cada um vai para a coluna mais próxima
  const corte = [(col.vUnit + col.vEmb) / 2, (col.vEmb + col.vLiq) / 2, (col.vLiq + col.vTotal) / 2]
  const v: string[] = [vUnitGrudado, '', '', '']
  for (const c of cel) {
    const t = c.texto.trim()
    if (c.x < col.vUnit - 15 || !RE_NUM.test(t)) continue
    const k = c.x < corte[0] ? 0 : c.x < corte[1] ? 1 : c.x < corte[2] ? 2 : 3
    if (!v[k]) v[k] = t
  }
  if (!(qtd > 0) || !v[2] || !v[3]) return null

  const vUnit = numeroBR(v[0] || v[2])
  const vLiq = numeroBR(v[2])
  const fator = qtdSolic > 0 && qtd > 0 ? arred(qtdSolic / qtd, 4) : 0
  return {
    linha: 0,
    pagina,
    codigoInterno: codProd,
    gtin,
    descricao,
    ref: codForn,
    embalagem: `${emb || 'CX'}${fator ? ` ${fator}` : ''}`,
    fatorEmbalagem: fator,
    quantidade: qtd, // em embalagens (caixas)
    custoBase: numeroBR(v[1]) || arred(vLiq * (fator || 1), 2), // valor da embalagem
    descontoPerc: vUnit > 0 && vLiq < vUnit ? arred((1 - vLiq / vUnit) * 100, 2) : 0,
    icmsStPerc: 0,
    icmsSt: 0,
    icmsPerc: '',
    valorUnitario: vLiq, // por unidade, líquido
    total: numeroBR(v[3])
  }
}

function novo(numero: string): PedidoPdf {
  return {
    numero,
    numeroLimpo: numero,
    comprador: '',
    loja: '',
    cnpjLoja: '',
    cnpjFornecedor: '',
    fornecedor: '',
    emitidoEm: '',
    entregaPrevista: '',
    paginas: [],
    itens: [],
    totalPdf: null,
    mercadoriasPdf: null,
    avisos: []
  }
}

export function lerPedidosCiss(paginas: PaginaPdf[], arquivo = ''): ResultadoPdf {
  const pedidos = new Map<string, PedidoPdf>()
  const avisos: string[] = []

  for (const pg of paginas) {
    const linhas = agruparLinhas(pg.celulas)
    let pedido: PedidoPdf | null = null
    let col: Colunas | null = null

    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i]
      const t = txt(l)

      const mPed = /Ordem de Compra N[º°o]\.?\s*(\d+)/i.exec(t)
      if (mPed) {
        pedido = pedidos.get(mPed[1]) ?? novo(mPed[1])
        pedidos.set(mPed[1], pedido)
        if (!pedido.paginas.includes(pg.numero)) pedido.paginas.push(pg.numero)
        continue
      }
      if (!pedido) continue
      const valorDe = (re: RegExp) => {
        const k = l.celulas.findIndex((c) => re.test(c.texto.trim()))
        return k >= 0 ? (l.celulas[k + 1]?.texto.trim() ?? '') : ''
      }

      if (/Emitido em:/i.test(t)) {
        pedido.emitidoEm ||= /\d{2}\/\d{2}\/\d{4}/.exec(t)?.[0] ?? ''
        continue
      }
      if (/^Empresa:/i.test(t)) {
        pedido.loja ||= valorDe(/^Empresa:$/i)
        continue
      }
      if (/^Raz[ãa]o:/i.test(t)) {
        pedido.comprador ||= valorDe(/^Raz[ãa]o:$/i)
        continue
      }
      if (/^Inscri/i.test(t) && /CNPJ:/i.test(t)) {
        const cnpj = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\b\d{14}\b/.exec(t)?.[0]
        if (cnpj && !pedido.cnpjLoja) pedido.cnpjLoja = soDigitos(cnpj)
        continue
      }
      if (/^Fornecedor:/i.test(t)) {
        if (!pedido.fornecedor) {
          // "1043077 - HAGE INDUSTRIA ..." (código do fornecedor no cliente - nome)
          pedido.fornecedor = valorDe(/^Fornecedor:$/i).replace(/^\d+\s*-\s*/, '')
          const cnpj = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/.exec(t)?.[0]
          if (cnpj) pedido.cnpjFornecedor = soDigitos(cnpj)
        }
        continue
      }
      if (/Dias p\/ Entrega/i.test(t)) {
        const datas = t.match(/\d{2}\/\d{2}\/\d{4}/g)
        if (datas && !pedido.entregaPrevista) pedido.entregaPrevista = datas[datas.length - 1]
        continue
      }
      // cabeçalho dos itens: três linhas ("Código Int." ... / "Código Barras" ... / "Fornecedor" ...)
      if (/Quantidade/i.test(t) && /Valor/i.test(t) && /Qtd/i.test(t)) {
        col = colunas(linhas.slice(i, i + 3))
        i += 2
        continue
      }
      const mLiq = /Valor L[íi]qu[íi]do\s*:\s*([\d.]*,\d{2})/i.exec(t)
      if (mLiq) {
        pedido.mercadoriasPdf = numeroBR(mLiq[1])
        col = null
        continue
      }
      const mTot = /^Valor Total\s*:\s*([\d.]*,\d{2})/i.exec(t)
      if (mTot) {
        pedido.totalPdf = numeroBR(mTot[1])
        continue
      }
      if (!col) continue

      const item = lerItem(l.celulas, col, pg.numero)
      if (item) pedido.itens.push(item)
      else if (/^\d{8,14}$/.test(l.celulas[0]?.texto.trim() ?? '') && l.celulas[0].x < col.codForn - 5) {
        pedido.avisos.push(`Página ${pg.numero}: item não reconhecido — "${t.slice(0, 80)}"`)
      }
    }
  }

  const lista = [...pedidos.values()]
  for (const p of lista) {
    p.itens.forEach((it, i) => (it.linha = i + 1))
    if (!p.cnpjLoja) p.avisos.push('CNPJ do cliente (Empresa) não encontrado no PDF.')
    if (p.itens.length === 0) p.avisos.push('Nenhum item encontrado neste pedido.')
    const conferir = p.mercadoriasPdf ?? p.totalPdf
    if (conferir !== null) {
      const soma = arred(p.itens.reduce((s, it) => s + it.total, 0))
      if (Math.abs(soma - conferir) > 0.05) {
        p.avisos.push(`A soma dos itens lidos (R$ ${soma.toFixed(2)}) não bate com o "Valor Líquido" do PDF (R$ ${conferir.toFixed(2)}). Confira o pedido.`)
      }
    }
    if (p.totalPdf === null) p.totalPdf = p.mercadoriasPdf
  }
  if (!lista.length) avisos.push('Nenhum pedido encontrado no layout "Ordem de Compra" (CISSPoder).')
  return { arquivo, pedidos: lista, avisos }
}
