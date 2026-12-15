// Leitor do "Pedido de Compras" do Consinco (relatório RelPedSuprim), usado pelo
// Assaí Atacadista (SENDAS DISTRIBUIDORA S/A). Exemplo: pedido 25467506/L para a HAGE.
//
// Um PDF traz o mesmo número de pedido para várias lojas (LJ122, LJ146, …): cada loja
// vira um pedido aqui. Os itens de uma loja podem continuar na página seguinte e o
// rodapé (totais, datas) também; a página seguinte repete o cabeçalho da loja.
//
// Colunas da linha do item (da esquerda para a direita):
//   Cod Forn | Seq | Produtos a Receber | Emb. | Qtde | Valor Unitário | Valor Item |
//   Valor IPI | Valor ICMS ST | Valor Desp. | Desconto Suframa | Bonificações… | % Desc. Fin.
// Qtde em embalagens (caixas), Valor Unitário = preço da caixa, ICMS ST = valor do item.
// O PDF não traz código de barras: o "Cod Forn" (código do produto no fornecedor) é
// usado para buscar no ERP; quando vem vazio, o código é digitado na tela do pedido.

import type { ItemPdf, PedidoPdf, ResultadoPdf } from '../tipos'
import { arred, numeroBR, soDigitos } from '../numeros'
import { agruparLinhas, type Celula, type PaginaPdf } from './bluesoft'

type Linha = { y: number; celulas: Celula[] }

const RE_NUM = /^-?[\d.]*,\d+$|^-?\d+$/
const RE_EMB = /^([A-Z]{1,4})\s*(\d+(?:[.,]\d+)?)$/
const txt = (l: Linha) => l.celulas.map((c) => c.texto.trim()).join(' ')

/** O PDF é deste layout? */
export function ehPedidoConsinco(paginas: PaginaPdf[]): boolean {
  const primeira = paginas[0]?.celulas.map((c) => c.texto).join(' ') ?? ''
  return /PEDIDO DE COMPRAS/.test(primeira) && /DADOS PARA FATURAMENTO/.test(primeira) && /Produtos a Receber/i.test(primeira)
}

/** Lado direito do cabeçalho (dados da loja): a partir do x de "DADOS PARA FATURAMENTO". */
function cabecalho(linhas: Linha[]) {
  const corte = linhas.flatMap((l) => l.celulas).find((c) => /DADOS PARA FATURAMENTO/.test(c.texto))?.x ?? 400
  const lado = (l: Linha, direito: boolean) => l.celulas.filter((c) => (direito ? c.x >= corte - 5 : c.x < corte - 5))
  const valor = (cels: Celula[], rotulo: RegExp) => {
    const i = cels.findIndex((c) => rotulo.test(c.texto.trim()))
    return i < 0 ? '' : cels.slice(i + 1).map((c) => c.texto.trim()).join(' ').trim()
  }
  const cnpjDe = (cels: Celula[]) => {
    const i = cels.findIndex((c) => /^CNPJ$/i.test(c.texto.trim()))
    if (i < 0) return ''
    const d = soDigitos(cels.slice(i + 1, i + 3).map((c) => c.texto).join(''))
    return d.length >= 14 ? d.slice(0, 14) : ''
  }
  const r = { numero: '', loja: '', codLoja: '', cnpjLoja: '', fornecedor: '', cnpjFornecedor: '' }
  for (const l of linhas) {
    const t = txt(l)
    if (!r.numero && /PEDIDO DE COMPRAS/.test(t)) r.numero = t.replace(/.*PEDIDO DE COMPRAS/, '').replace(/\s+/g, '').trim()
    const esq = lado(l, false)
    const dir = lado(l, true)
    if (/^R\. Social$/.test(esq[0]?.texto.trim() ?? '')) {
      if (!r.fornecedor) r.fornecedor = valor(esq, /^R\. Social$/)
      const loja = valor(dir, /^R\. Social$/)
      if (loja && !r.loja) {
        r.loja = loja
        r.codLoja = loja.match(/\bLJ\s*(\d+)/i)?.[1] ?? ''
      }
    }
    if (/^Cidade$/.test(esq[0]?.texto.trim() ?? '')) {
      if (!r.cnpjFornecedor) r.cnpjFornecedor = cnpjDe(esq)
      if (!r.cnpjLoja) r.cnpjLoja = cnpjDe(dir)
    }
  }
  return r
}

interface Colunas {
  codForn: number // x do cabeçalho "Cod Forn"
  descricao: number // x onde começa a descrição ("Seq Produtos a Receber")
  emb: number // x do cabeçalho "Emb."
}

function colunas(l: Linha): Colunas | null {
  const x = (re: RegExp) => l.celulas.find((c) => re.test(c.texto.trim()))?.x
  const codForn = x(/^Cod\.? ?Forn/i)
  const descricao = x(/Produtos a Receber/i)
  const emb = x(/^Emb\.?$/i)
  return codForn === undefined || descricao === undefined || emb === undefined ? null : { codForn, descricao, emb }
}

/** Lê a linha do item (ou null se a linha não é de item). */
function lerItem(cel: Celula[], col: Colunas, pagina: number): ItemPdf | null {
  // Cod Forn (opcional, logo abaixo do cabeçalho "Cod Forn") e Seq (código do produto no cliente,
  // às vezes grudado na descrição: "1222277SEMENTE DE CHIA…")
  const limiteCodForn = col.codForn + (col.descricao - col.codForn) * 0.55
  const antes = cel.filter((c) => c.x < col.descricao + 25 && /^\d/.test(c.texto.trim()))
  let codForn = ''
  let seq = ''
  let resto = ''
  for (const c of antes) {
    const m = c.texto.trim().match(/^(\d+)\s*(.*)$/) as RegExpMatchArray
    if (!codForn && !seq && c.x < limiteCodForn && antes.length > 1) {
      codForn = m[1]
      continue
    }
    if (!seq) {
      seq = m[1]
      resto = m[2]
    }
  }
  if (!seq) return null
  const iEmb = cel.findIndex((c) => Math.abs(c.x - col.emb) < 20 && RE_EMB.test(c.texto.trim()))
  if (iEmb < 0) return null
  const descricao = [resto, ...cel.slice(0, iEmb).filter((c) => !antes.includes(c)).map((c) => c.texto.trim())].filter(Boolean).join(' ').trim()
  const [, un, fatorTxt] = cel[iEmb].texto.trim().match(RE_EMB) as RegExpMatchArray
  const fator = numeroBR(fatorTxt) || 1
  const nums = cel.slice(iEmb + 1).map((c) => c.texto.trim()).filter((t) => RE_NUM.test(t))
  if (nums.length < 5) return null
  const [qtdeTxt, unitTxt, itemTxt, , stTxt] = nums
  const quantidade = numeroBR(qtdeTxt) // caixas
  const precoCaixa = numeroBR(unitTxt)
  const valorItem = numeroBR(itemTxt)
  const st = numeroBR(stTxt)
  const unidades = quantidade * fator
  return {
    linha: 0,
    pagina,
    codigoInterno: seq,
    gtin: codForn, // sem código de barras no PDF: o código do fornecedor (quando vem) busca no ERP
    descricao,
    ref: codForn,
    embalagem: `${un} ${fator}`,
    fatorEmbalagem: fator,
    quantidade,
    custoBase: precoCaixa,
    descontoPerc: 0,
    icmsStPerc: valorItem ? arred((st / valorItem) * 100, 2) : 0,
    icmsSt: st,
    icmsPerc: '',
    valorUnitario: unidades ? arred((valorItem + st) / unidades, 4) : 0,
    total: arred(valorItem + st)
  }
}

const dataBR = (t: string) => t.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] ?? ''

export function lerPedidosConsinco(paginas: PaginaPdf[], arquivo = ''): ResultadoPdf {
  const pedidos = new Map<string, PedidoPdf & { _mercadorias?: number }>()
  const avisos: string[] = []

  for (const pg of paginas) {
    const linhas = agruparLinhas(pg.celulas) as Linha[]
    const cab = cabecalho(linhas)
    if (!cab.numero) continue
    const numeroCompra = cab.numero.replace(/\/.*$/, '') // "25467506/L" -> "25467506"
    const chave = `${cab.numero} · ${cab.codLoja ? `LJ${cab.codLoja}` : cab.cnpjLoja}`
    let p = pedidos.get(chave)
    if (!p) {
      p = {
        numero: chave,
        numeroLimpo: numeroCompra,
        pedidoCompra: numeroCompra,
        comprador: cab.loja.replace(/\s+LJ\s*\d+.*$/i, '').trim(),
        loja: cab.loja.replace(/^.*?LJ\s*\d+\s*/i, '').trim() || cab.loja, // "122 MANAUS"
        cnpjLoja: cab.cnpjLoja,
        cnpjFornecedor: cab.cnpjFornecedor,
        fornecedor: cab.fornecedor,
        emitidoEm: '',
        entregaPrevista: '',
        paginas: [],
        itens: [],
        totalPdf: null,
        mercadoriasPdf: null,
        avisos: []
      }
      pedidos.set(chave, p)
    }
    if (!p.paginas.includes(pg.numero)) p.paginas.push(pg.numero)

    let col: Colunas | null = null
    for (const l of linhas) {
      const t = txt(l)
      if (!col) {
        col = colunas(l)
        if (!col) {
          // rodapé que continuou nesta página (sem tabela)
          if (/^Valor total do pedido/i.test(t)) p.totalPdf = numeroBR(l.celulas[1]?.texto ?? '')
          if (/^Data da emiss/i.test(t)) p.emitidoEm = dataBR(t)
          if (/^Previs[ãa]o de entrega/i.test(t)) p.entregaPrevista = dataBR(t)
        }
        continue
      }
      if (/^TOTAIS\b/.test(t)) {
        const n = l.celulas.map((c) => c.texto.trim()).filter((x) => RE_NUM.test(x))
        if (n[1]) p.mercadoriasPdf = numeroBR(n[1])
        continue
      }
      if (/^Valor total do pedido/i.test(t)) { p.totalPdf = numeroBR(l.celulas[1]?.texto ?? ''); continue }
      if (/^Data da emiss/i.test(t)) { p.emitidoEm = dataBR(t); continue }
      if (/^Previs[ãa]o de entrega/i.test(t)) { p.entregaPrevista = dataBR(t); continue }
      if (/^Valor IBS/i.test(t) || /^Unit[áa]rio\b/i.test(t)) continue
      const item = lerItem(l.celulas, col, pg.numero)
      if (item) p.itens.push(item)
      else if (/^\d{4,}/.test(l.celulas[0]?.texto.trim() ?? '') && l.celulas[0].x < col.descricao + 25) {
        p.avisos.push(`Página ${pg.numero}: item não reconhecido — "${t.slice(0, 80)}"`)
      }
    }
  }

  const lista = [...pedidos.values()]
  for (const p of lista) {
    p.itens.forEach((it, i) => (it.linha = i + 1))
    if (!p.cnpjLoja) p.avisos.push('CNPJ da loja não encontrado no PDF.')
    if (p.itens.length === 0) p.avisos.push('Nenhum item encontrado neste pedido.')
    if (p.itens.length && p.itens.every((it) => !it.gtin)) {
      p.avisos.push('O PDF não traz código de barras nem o código do fornecedor: informe o código de cada item na tela.')
    }
    if (p.mercadoriasPdf !== null) {
      const soma = arred(p.itens.reduce((s, it) => s + (it.total - it.icmsSt), 0))
      if (Math.abs(soma - p.mercadoriasPdf) > 0.05) {
        p.avisos.push(`A soma dos itens lidos (R$ ${soma.toFixed(2)}) não bate com o "TOTAIS" do PDF (R$ ${p.mercadoriasPdf.toFixed(2)}).`)
      }
    }
    if (p.totalPdf !== null) {
      const soma = arred(p.itens.reduce((s, it) => s + it.total, 0))
      if (Math.abs(soma - p.totalPdf) > 0.05) {
        p.avisos.push(`A soma dos itens com ST (R$ ${soma.toFixed(2)}) não bate com o "Valor total do pedido" (R$ ${p.totalPdf.toFixed(2)}).`)
      }
    }
  }
  if (!lista.length) avisos.push('Nenhum pedido encontrado no layout "Pedido de Compras" do Consinco.')
  return { arquivo, pedidos: lista, avisos }
}
