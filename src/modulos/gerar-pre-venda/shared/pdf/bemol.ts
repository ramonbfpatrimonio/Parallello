// Leitor do "Pedido de Compras" da Bemol (SAP). Exemplo: pedido 4509158951 da
// BEMOL S/A (CD FARMA TARUMA) para a PREMIER COMÉRCIO ATACADISTA.
//
// Um pedido por PDF, para o endereço de emissão da DANFE (CNPJ da Bemol que recebe).
// Os itens podem continuar na página seguinte; o total fica em "Total deste pedido".
//
// Colunas da linha do item (da esquerda para a direita):
//   Itm | Material | Descrição | EAN | Material fornecedor | Qtde | UM | Num Vol |
//   Custo unitário | Custo total | Peso unit. | Peso total | Cubagem unitária | Cubagem total
// Qtde em unidades (UM = PEÇ, UN…), Custo unitário = preço da unidade; Num Vol = caixas.

import type { ItemPdf, PedidoPdf, ResultadoPdf } from '../tipos'
import { arred, numeroBR, soDigitos } from '../numeros'
import { agruparLinhas, type Celula, type PaginaPdf } from './bluesoft'

type Linha = { y: number; celulas: Celula[] }

const RE_NUM = /^-?[\d.]*,\d+$|^-?\d+$/
const txt = (l: Linha) => l.celulas.map((c) => c.texto.trim()).join(' ')

/** O PDF é deste layout? */
export function ehPedidoBemol(paginas: PaginaPdf[]): boolean {
  const primeira = paginas[0]?.celulas.map((c) => c.texto).join(' ') ?? ''
  return /Pedido de Compras/.test(primeira) && /N[º°o]\s*Pedido:/i.test(primeira) && /\bEAN\b/.test(primeira) && /Num\s*Vol|Cubagem/i.test(primeira)
}

/** x de cada coluna, do cabeçalho da tabela (linha com "Itm", "Material", "EAN"…). */
interface Colunas {
  descricao: number
  ean: number
  matForn: number
  qtde: number
  vol: number
  custoUnit: number
  custoTotal: number
}

function colunas(l: Linha): Colunas | null {
  const cel = l.celulas.map((c) => ({ x: c.x, t: c.texto.trim() }))
  if (!cel.some((c) => /^Itm$/i.test(c.t)) || !cel.some((c) => /^EAN$/i.test(c.t))) return null
  const x = (re: RegExp, n = 0) => cel.filter((c) => re.test(c.t))[n]?.x
  const r = {
    descricao: x(/^Descri/i),
    ean: x(/^EAN$/i),
    matForn: x(/^Material$/i, 1),
    qtde: x(/^Qtde$/i),
    vol: x(/^Num$/i),
    custoUnit: x(/^Custo$/i, 0),
    custoTotal: x(/^Custo$/i, 1)
  }
  return Object.values(r).every((v) => v !== undefined) ? (r as Colunas) : null
}

type Campo = 'matForn' | 'qtde' | 'vol' | 'custoUnit' | 'custoTotal'

function lerItem(cel: Celula[], col: Colunas, pagina: number, codFornecedor: string): ItemPdf | null {
  const itm = cel[0]?.texto.trim() ?? ''
  if (!/^\d{1,5}$/.test(itm) || cel[0].x > col.descricao) return null
  const iEan = cel.findIndex((c) => Math.abs(c.x - col.ean) < 30 && /^\d{8,14}$/.test(c.texto.trim()))
  if (iEan < 0) return null
  const material = cel[1] && /^\d+$/.test(cel[1].texto.trim()) ? cel[1].texto.trim() : ''
  const descricao = cel.slice(material ? 2 : 1, iEan).map((c) => c.texto.trim()).join(' ').trim()
  const um = cel.slice(iEan + 1).find((c) => /^[A-ZÇÃÕÉÊ]{1,4}\.?$/i.test(c.texto.trim()) && !RE_NUM.test(c.texto.trim()))?.texto.trim() ?? 'UN'

  // cada número vai para a coluna mais próxima (os números ficam alinhados à direita do cabeçalho)
  const v: Partial<Record<Campo, string>> = {}
  for (const c of cel.slice(iEan + 1)) {
    const t = c.texto.trim()
    if (!RE_NUM.test(t)) continue
    let melhor: Campo | null = null
    let dist = 30
    for (const k of ['matForn', 'qtde', 'vol', 'custoUnit', 'custoTotal'] as Campo[]) {
      const d = Math.abs(c.x - col[k])
      if (d < dist) {
        dist = d
        melhor = k
      }
    }
    if (melhor && v[melhor] === undefined) v[melhor] = t
  }
  if (v.qtde === undefined || v.custoUnit === undefined || v.custoTotal === undefined) return null

  const quantidade = numeroBR(v.qtde) // unidades
  const volumes = numeroBR(v.vol ?? '0')
  // caixa = unidades ÷ volumes, quando a divisão é exata (ex.: 6 PEÇ em 1 volume = caixa com 6)
  const fator = volumes > 0 && Number.isInteger(quantidade / volumes) ? quantidade / volumes : 0
  const precoUnidade = numeroBR(v.custoUnit)
  // "Material fornecedor": o código do produto no fornecedor (às vezes a Bemol repete o código do fornecedor)
  const ref = v.matForn && v.matForn !== codFornecedor ? v.matForn : ''
  return {
    linha: 0,
    pagina,
    codigoInterno: material,
    gtin: cel[iEan].texto.trim(),
    descricao,
    ref,
    embalagem: `${um}${fator ? ` · caixa ${fator}` : ''}`,
    fatorEmbalagem: fator,
    quantidade,
    custoBase: arred(precoUnidade * (fator || 1), 4),
    descontoPerc: 0,
    icmsStPerc: 0,
    icmsSt: 0,
    icmsPerc: '',
    valorUnitario: precoUnidade,
    total: numeroBR(v.custoTotal)
  }
}

export function lerPedidosBemol(paginas: PaginaPdf[], arquivo = ''): ResultadoPdf {
  const pedidos = new Map<string, PedidoPdf>()
  const avisos: string[] = []
  let p: PedidoPdf | null = null
  let codFornecedor = ''

  for (const pg of paginas) {
    const linhas = agruparLinhas(pg.celulas) as Linha[]
    const todo = linhas.map(txt).join('\n')
    const numero = todo.match(/N[º°o]\s*Pedido:\s*(\d+)/i)?.[1]
    if (numero) {
      p = pedidos.get(numero) ?? null
      if (!p) {
        const cnpjs = [...todo.matchAll(/CNPJ\s*:?\s*([\d./-]{14,20})(?:\s*\(\s*([^)]+)\))?/gi)]
        // o CNPJ do fornecedor fica na linha do "Cód.Forn."; o da Bemol no "Endereço para emissão da DANFE"
        const linhaForn = linhas.find((l) => /C[óo]d\.?\s*Forn/i.test(txt(l)))
        const cnpjForn = soDigitos(txt(linhaForn ?? { y: 0, celulas: [] }).match(/CNPJ:?\s*([\d./-]+)/i)?.[1] ?? '')
        codFornecedor = txt(linhaForn ?? { y: 0, celulas: [] }).match(/C[óo]d\.?\s*Forn\.?:?\s*(\d+)/i)?.[1] ?? ''
        const loja = cnpjs.find((m) => soDigitos(m[1]) !== cnpjForn)
        const comprador = linhas.map(txt).find((t, i, a) => /emiss[ãa]o da DANFE/i.test(a[i - 1] ?? '') && t.trim())?.trim() ?? 'BEMOL S/A'
        p = {
          numero,
          numeroLimpo: numero,
          comprador,
          loja: [comprador, loja?.[2]?.trim()].filter(Boolean).join(' - '),
          cnpjLoja: soDigitos(loja?.[1] ?? '').slice(0, 14),
          cnpjFornecedor: cnpjForn.slice(0, 14),
          fornecedor: todo.match(/Fornecedor:\s*([^\n]+)/i)?.[1]?.trim() ?? '',
          emitidoEm: (todo.match(/Data\s+Emiss[ãa]o:\s*(\d{2})[./](\d{2})[./](\d{4})/i) ?? []).slice(1).join('/'),
          entregaPrevista: '',
          paginas: [],
          itens: [],
          totalPdf: null,
          mercadoriasPdf: null,
          avisos: []
        }
        pedidos.set(numero, p)
      }
    }
    if (!p) continue
    if (!p.paginas.includes(pg.numero)) p.paginas.push(pg.numero)

    let col: Colunas | null = null
    for (const l of linhas) {
      if (!col) {
        col = colunas(l)
        continue
      }
      const t = txt(l)
      if (/Total deste pedido/i.test(t)) {
        // mesma coluna do "Custo total"
        const tot = l.celulas.filter((c) => RE_NUM.test(c.texto.trim())).sort((a, b) => Math.abs(a.x - col!.custoTotal) - Math.abs(b.x - col!.custoTotal))[0]
        if (tot) p.totalPdf = p.mercadoriasPdf = numeroBR(tot.texto)
        col = null
        continue
      }
      const item = lerItem(l.celulas, col, pg.numero, codFornecedor)
      if (item) p.itens.push(item)
      else if (/^\d{1,5}$/.test(l.celulas[0]?.texto.trim() ?? '') && l.celulas[0].x < col.descricao && l.celulas.length > 4) {
        p.avisos.push(`Página ${pg.numero}: item não reconhecido — "${t.slice(0, 80)}"`)
      }
    }
  }

  const lista = [...pedidos.values()]
  for (const ped of lista) {
    ped.itens.forEach((it, i) => (it.linha = i + 1))
    if (!ped.cnpjLoja) ped.avisos.push('CNPJ da Bemol (endereço de emissão da DANFE) não encontrado no PDF.')
    if (ped.itens.length === 0) ped.avisos.push('Nenhum item encontrado neste pedido.')
    if (ped.totalPdf !== null) {
      const soma = arred(ped.itens.reduce((s, it) => s + it.total, 0))
      if (Math.abs(soma - ped.totalPdf) > 0.05) {
        ped.avisos.push(`A soma dos itens lidos (R$ ${soma.toFixed(2)}) não bate com o "Total deste pedido" do PDF (R$ ${ped.totalPdf.toFixed(2)}).`)
      }
    }
  }
  if (!lista.length) avisos.push('Nenhum pedido encontrado no layout "Pedido de Compras" da Bemol.')
  return { arquivo, pedidos: lista, avisos }
}
