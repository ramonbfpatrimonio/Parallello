import { describe, it, expect } from 'vitest'
import { lerPaginas } from '../main/pdf'
import { ehPedidoCiss } from '../shared/pdf/ciss'
import { ehPedidoCissVitoria } from '../shared/pdf/cissVitoria'
import type { Celula, PaginaPdf } from '../shared/pdf/bluesoft'

// Página no layout "Ordem de Compra" do CISSPoder do Supermercado Vitória, célula a célula.
const linha = (y: number, ...cels: [number, string][]): Celula[] => cels.map(([x, texto]) => ({ x, y, texto }))
const cabecalho = (): Celula[] => [
  ...linha(20, [20, 'Ordem de Compra - SM Vitória III Nº 241275']),
  ...linha(32, [20, 'Emitido em: 27/11/2026']),
  ...linha(44, [20, 'Empresa Emitente: 6'], [200, 'Empresa: 3']),
  ...linha(56, [20, 'Empresa:'], [80, 'Supermercado Vitória - Torquato']),
  ...linha(68, [20, 'Inscrição: 0456'], [200, 'CNPJ: 03.483.863/0001-55']),
  ...linha(80, [20, 'Fornecedor:'], [90, '1009472 - HAGE INDUSTRIA LTDA']),
  ...linha(92, [20, 'Dias p/ Entrega: 3'], [200, 'Previsão: 02/12/2026']),
  ...linha(110, [20, 'Código'], [70, 'Código EAN'], [380, 'Pedido'], [440, 'Grama'], [500, 'Quantidade'], [570, 'Valor'], [630, 'Vlr Total']),
  ...linha(120, [20, 'Produto'], [140, 'Descrição do Produto'], [380, 'Definido'], [440, 'Prod'], [500, 'Solic. EMB'], [570, 'Negoc.'], [630, 'Pedido'])
]
const item = (y: number, cod: string, ean: string, desc: string, ...nums: string[]) =>
  linha(y, [20, cod], [70, ean], [140, desc], ...nums.map((n, i) => [385 + i * 60, n] as [number, string]))

const pag: PaginaPdf = {
  numero: 1,
  celulas: [
    ...cabecalho(),
    ...item(140, '52518', '7898717042351', 'BOLACHA MOTOR FAZENDEIRO 300G', '100,000', '20,000', '5,000', '3,49', '349,00'),
    ...linha(150, [20, '000873']),
    ...item(165, '41940', '7898717041408', 'COMPOSTO LACTEO MANALAC 400G', '2.500,000', '25,000', '100,000', '7,46', '18.650,00'),
    ...linha(200, [20, 'Sr. fornecedor, favor informar o número do pedido na nota.']),
    ...linha(215, [400, 'Valor Liquído:'], [520, '18.999,00']),
    ...linha(227, [400, 'Valor Total:'], [520, '18.999,00'])
  ]
}

describe('Modelo Supermercado Vitória (CISSPoder · Ordem de Compra)', () => {
  it('reconhece o layout e não confunde com o do Juma', () => {
    expect(ehPedidoCissVitoria([pag])).toBe(true)
    expect(ehPedidoCiss([pag])).toBe(false)
    expect(lerPaginas([pag], 'vitoria.pdf').modelo).toBe('cissVitoria')
  })

  it('lê o cabeçalho, os itens e confere o total', () => {
    const r = lerPaginas([pag], 'vitoria.pdf')
    expect(r.pedidos).toHaveLength(1)
    const p = r.pedidos[0]
    expect(p).toMatchObject({ numero: '241275', loja: 'Supermercado Vitória - Torquato', cnpjLoja: '03483863000155', fornecedor: 'HAGE INDUSTRIA LTDA', emitidoEm: '27/11/2026', entregaPrevista: '02/12/2026', totalPdf: 18999 })
    expect(p.avisos).toEqual([])
    const [bolacha, lacteo] = p.itens
    expect(bolacha).toMatchObject({ codigoInterno: '52518', gtin: '7898717042351', ref: '000873', quantidade: 5, fatorEmbalagem: 20, embalagem: 'CX 20', valorUnitario: 3.49, total: 349 })
    expect(lacteo).toMatchObject({ codigoInterno: '41940', quantidade: 100, fatorEmbalagem: 25, valorUnitario: 7.46, total: 18650 })
  })

  it('avisa quando falta item (soma diferente do Valor Líquido)', () => {
    const falta = { ...pag, celulas: pag.celulas.filter((c) => c.y !== 165) }
    expect(lerPaginas([falta], 'vitoria.pdf').pedidos[0].avisos.some((a) => /não bate/.test(a))).toBe(true)
  })
})
