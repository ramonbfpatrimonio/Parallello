// Leitor da "Ordem de Compra" do CISSPoder no layout do Supermercado Vitória
// (ex.: "Ordem de Compra - SM Vitória III", loja Torquato). É outro layout do
// mesmo sistema do Supermercado Juma (ciss.ts), com outras colunas.
//
// Colunas da linha do item (da esquerda para a direita):
//   Código Produto | Código EAN | Descrição do Produto | Pedido Definido (unidades) |
//   Grama Prod (unidades na caixa) | Quantidade Solic. EMB (caixas) |
//   Valor Negoc. (preço da unidade) | Vlr Total Pedido
// O "Código Forn" (código do produto no fornecedor) vem na linha de baixo.
// Quantidade e preço como no Supermercado DB: caixas e preço da unidade.

import type { ItemPdf, PedidoPdf, ResultadoPdf } from '../tipos'
import { arred, numeroBR, soDigitos } from '../numeros'
import { agruparLinhas, type Celula, type PaginaPdf } from './bluesoft'

type Linha = { y: number; celulas: Celula[] }

const RE_NUM = /^-?[\d.]*,\d+$|^-?\d+$/
const txt = (l: Linha) => l.celulas.map((c) => c.texto.trim()).join(' ')

/** O PDF é deste layout? */
export function ehPedidoCissVitoria(paginas: PaginaPdf[]): boolean {
  const primeira = paginas[0]?.celulas.map((c) => c.texto).join(' ') ?? ''
  return /Ordem de Compra/i.test(primeira) && /Definido/i.test(primeira) && /Negoc/i.test(primeira)
}

/** Lê a linha do item: Código Produto, EAN, descrição e os 5 números. */
function lerItem(cel: Celula[], xDescricao: number, pagina: number): ItemPdf | null {
  const codigo = cel[0]?.texto.trim() ?? ''
  const gtin = cel[1]?.texto.trim() ?? ''
  if (!/^\d+$/.test(codigo) || !/^\d{8,14}$/.test(gtin) || cel[0].x > xDescricao) return null

  const resto = cel.slice(2)
  const iNum = resto.findIndex((c) => c.x > xDescricao + 20 && RE_NUM.test(c.texto.trim()))
  if (iNum < 0) return null
  let descricao = resto.slice(0, iNum).map((c) => c.texto.trim()).join(' ')
  const nums = resto.slice(iNum).map((c) => c.texto.trim()).filter((t) => RE_NUM.test(t))
  // se o PDF grudar o primeiro número no fim da descrição, separa
  const grudado = /^(.*\D)\s*(\d[\d.]*,\d{3})$/.exec(descricao)
  if (grudado && nums.length === 4) {
    descricao = grudado[1].trim()
    nums.unshift(grudado[2])
  }
  if (nums.length < 4) return null

  // Pedido Definido | Grama Prod | Qtd. Solic. EMB | Valor Negoc. | Vlr Total
  const definido = numeroBR(nums[0])
  const total = numeroBR(nums[nums.length - 1])
  const preco = numeroBR(nums[nums.length - 2])
  const caixas = numeroBR(nums[nums.length - 3])
  const grama = nums.length >= 5 ? numeroBR(nums[1]) : 0
  const fator = caixas > 0 && definido > 0 ? arred(definido / caixas, 4) : grama
  if (!(caixas > 0) || !(total > 0)) return null

  return {
    linha: 0,
    pagina,
    codigoInterno: codigo,
    gtin,
    descricao,
    ref: '',
    embalagem: `CX${fator ? ` ${fator}` : ''}`,
    fatorEmbalagem: fator,
    quantidade: caixas, // em embalagens (caixas)
    custoBase: arred(preco * (fator || 1), 2), // valor da caixa
    descontoPerc: 0,
    icmsStPerc: 0,
    icmsSt: 0,
    icmsPerc: '',
    valorUnitario: preco, // por unidade
    total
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

/** Valor que fica à direita de um rótulo do rodapé (às vezes numa linha um pouco acima/abaixo). */
function valorDoRotulo(celulas: Celula[], re: RegExp): number | null {
  const r = celulas.find((c) => re.test(c.texto.trim()))
  if (!r) return null
  const v = celulas
    .filter((c) => c.x > r.x && Math.abs(c.y - r.y) < 8 && /^[\d.]*,\d{2}$/.test(c.texto.trim()))
    .sort((a, b) => Math.abs(a.y - r.y) - Math.abs(b.y - r.y))[0]
  return v ? numeroBR(v.texto) : null
}

export function lerPedidosCissVitoria(paginas: PaginaPdf[], arquivo = ''): ResultadoPdf {
  const pedidos = new Map<string, PedidoPdf>()
  const avisos: string[] = []

  for (const pg of paginas) {
    const linhas = agruparLinhas(pg.celulas)
    let pedido: PedidoPdf | null = null
    let xDescricao = -1
    let ultimo: ItemPdf | null = null

    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i]
      const t = txt(l)

      const mPed = /Ordem de Compra\b.*?N[º°o]\.?\s*(\d+)/i.exec(t)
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
      // "Empresa: Supermercado Vitória - Torquato" (não a linha "Empresa Emitente: 6  Empresa: 3")
      if (/^Empresa:/i.test(t) && !/Emitente/i.test(t)) {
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
      // cabeçalho dos itens (duas linhas); a coluna da descrição está na segunda
      if (/C[óo]digo EAN/i.test(t) && /Valor/i.test(t)) {
        const seg = linhas.slice(i, i + 2).flatMap((x) => x.celulas)
        xDescricao = seg.find((c) => /^Descri/i.test(c.texto.trim()))?.x ?? 100
        i += 1
        continue
      }
      if (/^Sr\.? fornecedor/i.test(t) || /Valor L[íi]qu[íi]do/i.test(t)) {
        xDescricao = -1
        continue
      }
      if (xDescricao < 0) continue

      const item = lerItem(l.celulas, xDescricao, pg.numero)
      if (item) {
        pedido.itens.push(item)
        ultimo = item
      } else if (ultimo && l.celulas.length === 1 && /^\d{3,}$/.test(l.celulas[0].texto.trim()) && l.celulas[0].x < xDescricao) {
        // linha de baixo do item: Código Forn
        ultimo.ref = l.celulas[0].texto.trim()
        ultimo = null
      } else if (/^\d+$/.test(l.celulas[0]?.texto.trim() ?? '') && /^\d{8,14}$/.test(l.celulas[1]?.texto.trim() ?? '')) {
        pedido.avisos.push(`Página ${pg.numero}: item não reconhecido — "${t.slice(0, 80)}"`)
      }
    }

    if (pedido) {
      const liq = valorDoRotulo(pg.celulas, /^Valor L[íi]qu[íi]do\s*:?$/i)
      if (liq !== null) pedido.mercadoriasPdf = liq
      const tot = valorDoRotulo(pg.celulas, /^Valor Total\s*:?$/i)
      if (tot !== null) pedido.totalPdf = tot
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
  if (!lista.length) avisos.push('Nenhum pedido encontrado no layout "Ordem de Compra" (Supermercado Vitória).')
  return { arquivo, pedidos: lista, avisos }
}
