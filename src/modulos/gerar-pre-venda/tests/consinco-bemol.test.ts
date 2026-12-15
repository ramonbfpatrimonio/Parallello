import { describe, it, expect } from 'vitest'
import { resolve } from 'path'
import { lerPdf } from '../main/pdf'
import { MODELOS } from '../shared/pdf/modelos'

const fixture = (n: string) => resolve(__dirname, 'fixtures', n)

describe('Modelo Assaí Atacadista (Sendas) · Consinco · PDF real', () => {
  it('cada loja vira um pedido, com o mesmo nº de pedido de compra', async () => {
    const r = await lerPdf(fixture('ASSAI_SENDAS.pdf'))
    expect(r.modelo).toBe('consinco')
    expect(r.pedidos.map((p) => p.numero)).toEqual(['25467506/L · LJ122', '25467506/L · LJ146', '25467506/L · LJ210', '25467506/L · LJ220'])
    expect(new Set(r.pedidos.map((p) => p.pedidoCompra))).toEqual(new Set(['25467506']))
    expect(r.pedidos.map((p) => p.cnpjLoja)).toEqual(['06057223030089', '06057223036362', '06057223043571', '06057223044209'])
    expect(r.pedidos.map((p) => p.itens.length)).toEqual([8, 10, 11, 10])
    expect(r.pedidos.map((p) => p.paginas)).toEqual([[1, 2], [3, 4], [5, 6], [7, 8]])
  })

  it('cabeçalho, totais e conferência sem diferença', async () => {
    const [lj122, lj146] = (await lerPdf(fixture('ASSAI_SENDAS.pdf'))).pedidos
    expect(lj122).toMatchObject({ comprador: 'SENDAS DISTRIBUIDORA S/A', loja: '122 MANAUS', cnpjFornecedor: '39648061000103', emitidoEm: '10/12/2026', entregaPrevista: '15/12/2026', mercadoriasPdf: 7750.5, totalPdf: 8242.17 })
    // o rodapé da LJ146 continua na página 4
    expect(lj146).toMatchObject({ totalPdf: 9560.57, mercadoriasPdf: 9068.9, emitidoEm: '10/12/2026' })
    for (const p of [lj122, lj146]) expect(p.avisos.filter((a) => /não bate/.test(a))).toEqual([])
  })

  it('item: caixas, preço da caixa, ST e valor da unidade com ST', async () => {
    const [lj122] = (await lerPdf(fixture('ASSAI_SENDAS.pdf'))).pedidos
    const [chia, coco] = lj122.itens
    expect(chia).toMatchObject({ codigoInterno: '1222277', gtin: '', descricao: 'SEMENTE DE CHIA VIVA VITTA 150G', embalagem: 'CX 15', fatorEmbalagem: 15, quantidade: 5, custoBase: 131.1, icmsSt: 0, valorUnitario: 8.74, total: 655.5 })
    expect(coco).toMatchObject({ codigoInterno: '1439051', fatorEmbalagem: 20, quantidade: 20, custoBase: 59.8, icmsSt: 82.88, valorUnitario: 3.1972, total: 1278.88 })
    expect(lj122.avisos.some((a) => /não traz código de barras/.test(a))).toBe(true)
  })
})

describe('Modelo Bemol · SAP · PDF real', () => {
  it('lê o pedido, o CNPJ da Bemol que recebe e confere o total', async () => {
    const r = await lerPdf(fixture('BEMOL.pdf'))
    expect(r.modelo).toBe('bemol')
    expect(r.pedidos).toHaveLength(1)
    const p = r.pedidos[0]
    expect(p).toMatchObject({ numero: '4509158951', comprador: 'BEMOL S/A', loja: 'BEMOL S/A - CD FARMA TARUMA', cnpjLoja: '04565289010703', cnpjFornecedor: '14353914000140', emitidoEm: '30/11/2026', totalPdf: 1228.56, avisos: [] })
    expect(p.itens).toHaveLength(4)
  })

  it('item: EAN, unidades, caixa (Qtde ÷ Num Vol) e preço da unidade', async () => {
    const [sh] = (await lerPdf(fixture('BEMOL.pdf'))).pedidos[0].itens
    expect(sh).toMatchObject({ codigoInterno: '6035166', gtin: '7898749570471', descricao: 'SH KIDS HIDRATEI 200ML', ref: '', quantidade: 6, fatorEmbalagem: 6, valorUnitario: 45.23, total: 271.38 })
  })
})

describe('catálogo', () => {
  it('os dois modelos aparecem na aba "Modelos de Pedido"', () => {
    expect(MODELOS.map((m) => m.id)).toEqual(expect.arrayContaining(['consinco', 'bemol']))
    for (const m of MODELOS) for (const ex of m.exemplo) expect(ex).toHaveLength(m.colunas.length)
  })
})
