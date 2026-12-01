import { describe, it, expect } from 'vitest'
import { lerPaginas } from '../main/pdf'
import { ehPedidoCiss } from '../shared/pdf/ciss'
import type { Celula, PaginaPdf } from '../shared/pdf/bluesoft'

// Monta uma página no layout "Ordem de Compra" do CISSPoder (Supermercado Juma), célula a célula.
const linha = (y: number, ...cels: [number, string][]): Celula[] => cels.map(([x, texto]) => ({ x, y, texto }))
function cabecalho(): Celula[] {
  return [
    ...linha(20, [20, 'Ordem de Compra Nº 57045']),
    ...linha(35, [20, 'Emitido em: 28/11/2026']),
    ...linha(50, [20, 'Empresa:'], [80, 'MERCADO JUMA EXPRESS']),
    ...linha(62, [20, 'Inscrição: 0123456'], [200, 'CNPJ: 08.067.289/0008-44']),
    ...linha(74, [20, 'Fornecedor:'], [90, '1043077 - HAGE INDUSTRIA LTDA']),
    ...linha(86, [20, 'Dias p/ Entrega: 5'], [200, 'Previsão: 03/12/2026']),
    ...linha(100, [110, 'Código Int.'], [170, 'Qtd.'], [215, 'Emb.'], [245, 'Código'], [290, 'Quantidade'], [560, 'Valor'], [620, 'Valor'], [680, 'Valor'], [740, 'Valor']),
    ...linha(110, [20, 'Código Barras'], [110, 'Fornecedor'], [170, 'Fornecedor'], [215, 'Fornecedor'], [245, 'Produto'], [290, 'Solicitada'], [345, 'Descrição do Produto'], [560, 'Unitário'], [620, 'Embalag'], [680, 'Unit. Líquido'], [740, 'Total Líquido']),
    ...linha(120, [110, 'Fornecedor'])
  ]
}
const pag1: PaginaPdf = {
  numero: 1,
  celulas: [
    ...cabecalho(),
    ...linha(140, [20, '7898717042337'], [175, '20,00'], [215, 'CX'], [248, '54641'], [292, '400,00'], [345, 'BISC FAZENDEIRO ROSCA 300G CHOCOLATE'], [565, '2,990'], [625, '59,80'], [685, '2,990'], [745, '1.196,00'])
  ]
}
const pag2: PaginaPdf = {
  numero: 2,
  celulas: [
    ...cabecalho(),
    ...linha(140, [20, '7898969595025'], [112, '000221'], [175, '1,00'], [215, 'CX'], [248, '52664'], [292, '15,00'], [345, 'ACUCAR COCO VIVA VITTA 250G'], [565, '15,100'], [625, '205,55'], [685, '13,703'], [745, '205,55']),
    ...linha(170, [20, 'Valor Liquído: 1.401,55']),
    ...linha(182, [20, 'Valor Total: 1.401,55'])
  ]
}

describe('Modelo Supermercado Juma (CISSPoder · Ordem de Compra)', () => {
  it('reconhece o layout e lê o pedido das duas páginas', () => {
    expect(ehPedidoCiss([pag1, pag2])).toBe(true)
    const r = lerPaginas([pag1, pag2], 'juma.pdf')
    expect(r.modelo).toBe('ciss')
    expect(r.pedidos).toHaveLength(1)
    const p = r.pedidos[0]
    expect(p.numero).toBe('57045')
    expect(p.loja).toBe('MERCADO JUMA EXPRESS')
    expect(p.cnpjLoja).toBe('08067289000844')
    expect(p.fornecedor).toBe('HAGE INDUSTRIA LTDA')
    expect(p.emitidoEm).toBe('28/11/2026')
    expect(p.entregaPrevista).toBe('03/12/2026')
    expect(p.paginas).toEqual([1, 2])
    expect(p.itens).toHaveLength(2)
    expect(p.totalPdf).toBe(1401.55)
    expect(p.avisos).toEqual([])
  })

  it('caixa = Quantidade Solicitada ÷ Qtd. Fornecedor; valor por unidade líquido', () => {
    const [bisc, acucar] = lerPaginas([pag1, pag2], 'juma.pdf').pedidos[0].itens
    expect(bisc).toMatchObject({ gtin: '7898717042337', codigoInterno: '54641', quantidade: 20, fatorEmbalagem: 20, embalagem: 'CX 20', valorUnitario: 2.99, total: 1196, pagina: 1 })
    expect(acucar).toMatchObject({ gtin: '7898969595025', ref: '000221', quantidade: 1, fatorEmbalagem: 15, valorUnitario: 13.703, total: 205.55, pagina: 2 })
    expect(acucar.descontoPerc).toBeGreaterThan(0)
  })

  it('avisa quando a soma dos itens não bate com o Valor Líquido', () => {
    const sem2 = { ...pag2, celulas: pag2.celulas.filter((c) => c.y !== 140) }
    const p = lerPaginas([pag1, sem2], 'juma.pdf').pedidos[0]
    expect(p.avisos.some((a) => /não bate/.test(a))).toBe(true)
  })

  it('não confunde com os outros modelos', () => {
    expect(ehPedidoCiss([{ numero: 1, celulas: linha(10, [10, 'Pedido: 153331- 017'], [100, 'GTIN']) }])).toBe(false)
  })
})
