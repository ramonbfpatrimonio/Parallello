// Catálogo dos modelos de pedido em PDF que o programa sabe ler.
// Cada PDF novo estudado vira um leitor (src/shared/pdf/<leitor>.ts) e uma
// entrada aqui, que aparece na aba "Modelos de Pedido".
// Os exemplos são ilustrativos (mostram a disposição das colunas).

export interface ColunaModelo {
  nome: string // como aparece no PDF
  uso?: string // para que o programa usa (vazio = coluna ignorada)
}

export interface ModeloPedido {
  id: string
  nome: string
  emitidoPor: string // sistema/relatório que gera o PDF
  reconhece: string // como o programa identifica este modelo
  descricao: string
  unidade: string // em que unidade vêm quantidade e preço
  conversao: string // conversão que normalmente se usa
  cabecalho: { campo: string; onde: string }[] // dados do pedido
  colunas: ColunaModelo[] // colunas da tabela de itens, na ordem do PDF
  exemplo: string[][] // linhas de exemplo (mesma ordem das colunas)
  observacoes: string[]
  adicionadoEm: string
}

export const MODELOS: ModeloPedido[] = [
  {
    id: 'bluesoft',
    nome: 'Modelo Supermercado DB',
    emitidoPor: 'Bluesoft ERP · Pedido de compra',
    reconhece: 'Texto "Pedido:" seguido do número e da loja entre parênteses, e tabela com a coluna "GTIN".',
    descricao: 'Pedido de compra da rede Supermercados DB. Um PDF traz um pedido por loja, cada um com uma ou mais páginas.',
    unidade: 'Quantidade em embalagens (caixas) e valor unitário por unidade, já com ST.',
    conversao: 'Normalmente "Pedido em caixa": o valor da unidade é multiplicado pela quantidade da caixa do ERP.',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"Pedido: 153331- 017"' },
      { campo: 'Cliente (CNPJ da loja)', onde: 'Linha da loja: "17 - HIPER BOA VISTA … 22.991.939/0017-65"' },
      { campo: 'Fornecedor e CNPJ', onde: '"Fornecedor:" e "CNPJ:"' },
      { campo: 'Datas', onde: '"Emitido em" e "Entrega Prevista"' },
      { campo: 'Total para conferência', onde: 'Quadro "Totais" (Valor de Mercadorias e Total)' }
    ],
    colunas: [
      { nome: 'Código', uso: 'código do cliente' },
      { nome: 'GTIN', uso: 'código de barras (busca no ERP)' },
      { nome: 'Descrição', uso: 'descrição (conferência)' },
      { nome: 'Ref.' },
      { nome: 'Embalagem', uso: 'embalagem do fornecedor' },
      { nome: 'Quant.', uso: 'quantidade' },
      { nome: 'Custo Base' },
      { nome: 'Desc. %' },
      { nome: 'Frete' },
      { nome: 'ICMS-ST %' },
      { nome: 'ICMS-ST' },
      { nome: 'IPI %' },
      { nome: 'IPI' },
      { nome: 'ICMS %' },
      { nome: 'Valor Unit.', uso: 'valor unitário' },
      { nome: 'Total', uso: 'total (conferência)' }
    ],
    exemplo: [
      ['70123', '7898717040944', 'ACUCAR DEMERARA VIVA VITTA 450G', '', 'CX 15.0', '1', '118,65', '0,00', '0,00', '0,00', '0,00', '0,00', '0,00', '20,00%', '7,91', '7,91'],
      ['70130', '7898717042351', 'BOLACHA FAZENDEIRO MOTOR 300G PT', '', 'CX 20.0', '10', '57,40', '0,00', '0,00', '20,00%', '0,68', '0,00', '0,00', '20,00% - Red. 65,00%', '2,87', '28,70']
    ],
    observacoes: [
      'Confere a soma dos itens com o "Valor de Mercadorias" do PDF e avisa se faltar item.',
      'Avisa se o fornecedor do PDF não for o da conexão escolhida e sugere a conexão certa.'
    ],
    adicionadoEm: 'outubro de 2026'
  },
  {
    id: 'pedido210',
    nome: 'Modelo Baratão da Carne',
    emitidoPor: 'Rotina 210 · Emitir Pedido de Compra',
    reconhece: 'Título "210 - Emitir Pedido de Compra" e "Número do Pedido:" no topo de cada página.',
    descricao: 'Pedido de compra emitido pela rede (Rufino Comércio e Ind. de Alimentos). Um PDF traz um pedido por filial; os itens podem continuar na página seguinte.',
    unidade: 'Pedido "emitido na unidade de venda": quantidade em unidades e preço por unidade.',
    conversao: 'Se o ERP vende o produto em caixa, use "Pedido em unidade" (ex.: 48 UN de caixa com 12 viram 4 caixas).',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"Número do Pedido: 655662"' },
      { campo: 'Filial', onde: '"Filial: 10" e o endereço da Empresa' },
      { campo: 'Cliente (CNPJ da filial)', onde: '"Empresa: … CNPJ/CPF: 06710613001090"' },
      { campo: 'Fornecedor e CNPJ', onde: '"Fornecedor: … CNPJ/CPF: 50.416.307/0001-46"' },
      { campo: 'Datas', onde: '"Data" e a linha Faturamento / Embarque / Entrega' },
      { campo: 'Total para conferência', onde: 'Rodapé: "16 Itens", "Tot P.Compra" e "Total Ped"' }
    ],
    colunas: [
      { nome: 'Código', uso: 'código do cliente' },
      { nome: 'Descrição', uso: 'descrição (conferência)' },
      { nome: 'QT.CX', uso: 'unidades na caixa' },
      { nome: 'Cód Fab' },
      { nome: 'Emb', uso: 'embalagem' },
      { nome: 'Un.' },
      { nome: 'Codigo barras', uso: 'código de barras (busca no ERP)' },
      { nome: 'Qt.Pedida', uso: 'quantidade (unidades)' },
      { nome: 'Qt. Entreg.' },
      { nome: 'P.Compra', uso: 'preço da unidade' },
      { nome: '% Desc.' },
      { nome: '% Suf' },
      { nome: 'Total Produto', uso: 'total (conferência)' },
      { nome: 'Preço unidade', uso: 'valor unitário' },
      { nome: '% Icms', uso: 'alíquota (informativo)' },
      { nome: 'Frete Conhec' },
      { nome: 'Ncm' },
      { nome: 'Guia' },
      { nome: 'Reg.Esp.' },
      { nome: 'CEST' }
    ],
    exemplo: [
      ['113772', 'BISC.INF.LARANJA CENOURA PAPAPA', '12', '811', '1X60G', 'UN', '7898969895378', '48,00', '0,00', '9,990000', '0,00', '0,00', '479,52', '9,990000', '0,00', '0,00', '19059090', '0,00', '0,0%', '1706201'],
      ['123940', 'VINAGRE FRUTA MACA ORGANICO', '12', '971', '1X250ML', 'UN', '630941499559', '24,00', '0,00', '23,650000', '0,00', '0,00', '567,60', '23,650000', '20,00', '0,00', '22090000', '0,00', '0,0%', '0']
    ],
    observacoes: [
      'Confere a quantidade de itens com o "N Itens" do rodapé e a soma com o "Tot P.Compra".',
      'Junta o item que começa no fim de uma página e termina na seguinte.',
      'As páginas de "Previsão Pagamento" são ignoradas.'
    ],
    adicionadoEm: 'outubro de 2026'
  },
  {
    id: 'ciss',
    nome: 'Modelo Supermercado Juma',
    emitidoPor: 'CISSPoder · Ordem de Compra',
    reconhece: 'Título "Ordem de Compra Nº" no topo de cada página e tabela com "Quantidade Solicitada" e "Valor Embalag".',
    descricao: 'Ordem de compra dos Supermercados Juma (sistema CISSPoder). Um pedido por PDF, para uma loja; os itens continuam na página seguinte e os totais ficam na última.',
    unidade: 'Quantidade em embalagens (Qtd. Fornecedor) e preço por unidade (Valor Unit. Líquido), como no Supermercado DB.',
    conversao: 'Normalmente "Pedido em caixa": o valor da unidade é multiplicado pela quantidade da caixa do ERP.',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"Ordem de Compra Nº 57045"' },
      { campo: 'Loja', onde: '"Empresa: MERCADO JUMA EXPRESS"' },
      { campo: 'Cliente (CNPJ da loja)', onde: '"CNPJ: 08.067.289/0008-44" (linha da Inscrição)' },
      { campo: 'Fornecedor', onde: '"Fornecedor: 1043077 - HAGE INDUSTRIA…" (o PDF não traz o CNPJ do fornecedor)' },
      { campo: 'Datas', onde: '"Emitido em" e "Dias p/ Entrega"' },
      { campo: 'Total para conferência', onde: 'Última página: "Valor Liquído" e "Valor Total"' }
    ],
    colunas: [
      { nome: 'Código Barras', uso: 'código de barras (busca no ERP)' },
      { nome: 'Código Int. Fornecedor', uso: 'referência do fornecedor' },
      { nome: 'Qtd. Fornecedor', uso: 'quantidade (embalagens)' },
      { nome: 'Emb. Fornecedor', uso: 'embalagem' },
      { nome: 'Código Produto', uso: 'código do cliente' },
      { nome: 'Quantidade Solicitada', uso: 'unidades (calcula a caixa)' },
      { nome: 'Descrição do Produto', uso: 'descrição (conferência)' },
      { nome: 'Valor Unitário' },
      { nome: 'Valor Embalag' },
      { nome: 'Valor Unit. Líquido', uso: 'valor unitário' },
      { nome: 'Valor Total Líquido', uso: 'total (conferência)' }
    ],
    exemplo: [
      ['7898969595025', '000221', '1,00', 'CX', '52664', '15,00', 'ACUCAR COCO VIVA VITTA 250G', '15,100', '205,55', '13,703', '205,55'],
      ['7898717042337', '', '20,00', 'CX', '54641', '400,00', 'BISC FAZENDEIRO ROSCA 300G CHOCOLATE', '2,990', '59,80', '2,990', '1.196,00']
    ],
    observacoes: [
      'Confere a soma dos itens com o "Valor Liquído" do PDF e avisa se faltar item.',
      'A caixa de cada item é Quantidade Solicitada ÷ Qtd. Fornecedor (ex.: 400 ÷ 20 = 20).',
      'Como o PDF não traz o CNPJ do fornecedor, não há o aviso de fornecedor diferente da conexão: confira o banco escolhido.'
    ],
    adicionadoEm: 'dezembro de 2026'
  },
  {
    id: 'cissVitoria',
    nome: 'Modelo Supermercado Vitória',
    emitidoPor: 'CISSPoder · Ordem de Compra (SM Vitória)',
    reconhece: 'Título "Ordem de Compra … Nº" e tabela com as colunas "Pedido Definido" e "Valor Negoc.".',
    descricao: 'Ordem de compra do Supermercado Vitória (Medeiros Comércio de Alimentos, sistema CISSPoder). Um pedido por PDF, para uma loja. É outro layout do mesmo sistema do Supermercado Juma.',
    unidade: 'Quantidade em caixas (Quantidade Solic. EMB) e preço por unidade (Valor Negoc.), como no Supermercado DB.',
    conversao: 'Normalmente "Pedido em caixa": o valor da unidade é multiplicado pela quantidade da caixa do ERP.',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"Ordem de Compra - SM Vitória III Nº 241275"' },
      { campo: 'Loja', onde: '"Empresa: Supermercado Vitória - Torquato"' },
      { campo: 'Cliente (CNPJ da loja)', onde: '"CNPJ: 03.483.863/0001-55" (linha da Inscrição)' },
      { campo: 'Fornecedor', onde: '"Fornecedor: 1009472 - HAGE INDUSTRIA…" (o PDF não traz o CNPJ do fornecedor)' },
      { campo: 'Datas', onde: '"Emitido em" e "Dias p/ Entrega"' },
      { campo: 'Total para conferência', onde: 'Rodapé: "Valor Liquído" e "Valor Total"' }
    ],
    colunas: [
      { nome: 'Código Produto', uso: 'código do cliente' },
      { nome: 'Código EAN', uso: 'código de barras (busca no ERP)' },
      { nome: 'Descrição do Produto', uso: 'descrição (conferência)' },
      { nome: 'Pedido Definido', uso: 'unidades (calcula a caixa)' },
      { nome: 'Grama Prod' },
      { nome: 'Quantidade Solic. EMB', uso: 'quantidade (caixas)' },
      { nome: 'Valor Negoc.', uso: 'valor unitário' },
      { nome: 'Vlr Total Pedido', uso: 'total (conferência)' }
    ],
    exemplo: [
      ['52518', '7898717042351', 'BOLACHA MOTOR FAZENDEIRO 300G', '100,000', '20,000', '5,000', '3,49', '349,00'],
      ['41940', '7898717041408', 'COMPOSTO LACTEO MANALAC 400G', '2.500,000', '25,000', '100,000', '7,46', '18.650,00']
    ],
    observacoes: [
      'Confere a soma dos itens com o "Valor Liquído" do PDF e avisa se faltar item.',
      'A caixa de cada item é Pedido Definido ÷ Quantidade Solic. EMB (ex.: 100 ÷ 5 = 20).',
      'O "Código Forn" (linha de baixo do item) fica como referência do fornecedor.',
      'Como o PDF não traz o CNPJ do fornecedor, não há o aviso de fornecedor diferente da conexão: confira o banco escolhido.'
    ],
    adicionadoEm: 'dezembro de 2026'
  },
  {
    id: 'consinco',
    nome: 'Modelo Assaí Atacadista (Sendas)',
    emitidoPor: 'Consinco · Pedido de Compras (RelPedSuprim)',
    reconhece: 'Título "PEDIDO DE COMPRAS", quadro "DADOS PARA FATURAMENTO" e tabela com a coluna "Produtos a Receber".',
    descricao: 'Pedido de compras da SENDAS DISTRIBUIDORA S/A (Assaí Atacadista). Um PDF traz o mesmo número de pedido para várias lojas (LJ122, LJ146…): cada loja vira um pedido, com o CNPJ dela.',
    unidade: 'Quantidade em caixas (Qtde) e Valor Unitário = preço da caixa; o ICMS ST vem em valor por item.',
    conversao: 'Normalmente "Pedido em caixa": o valor da unidade (caixa + ST ÷ unidades) é multiplicado pela quantidade da caixa do ERP.',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"PEDIDO DE COMPRAS 25467506/L" (vai para a pré-venda só o número: 25467506)' },
      { campo: 'Loja e CNPJ', onde: '"DADOS PARA FATURAMENTO": "SENDAS DISTRIBUIDORA S/A LJ122 …" e "CNPJ"' },
      { campo: 'Fornecedor e CNPJ', onde: '"FORNECEDOR": R. Social e CNPJ' },
      { campo: 'Datas', onde: '"Data da emissão" e "Previsão de entrega"' },
      { campo: 'Total para conferência', onde: 'Linha "TOTAIS" (valor dos itens) e "Valor total do pedido" (com ST)' }
    ],
    colunas: [
      { nome: 'Cod Forn', uso: 'código do produto no fornecedor (busca no ERP, quando vem)' },
      { nome: 'Seq', uso: 'código do cliente' },
      { nome: 'Produtos a Receber', uso: 'descrição (conferência)' },
      { nome: 'Emb.', uso: 'embalagem (CX 15 = caixa com 15)' },
      { nome: 'Qtde', uso: 'quantidade (caixas)' },
      { nome: 'Valor Unitário', uso: 'preço da caixa' },
      { nome: 'Valor Item', uso: 'total sem ST' },
      { nome: 'Valor IPI' },
      { nome: 'Valor ICMS ST', uso: 'ST do item (entra no valor unitário)' },
      { nome: 'Valor Desp.' },
      { nome: 'Desconto Suframa' },
      { nome: 'Bonificações e acréscimos' }
    ],
    exemplo: [
      ['', '1222277', 'SEMENTE DE CHIA VIVA VITTA 150G', 'CX 15', '5,00', '131,1000', '655,50', '0,00', '0,00', '0,00', '0,00', '0,00'],
      ['', '1439051', 'BISC ROSQUINHA FAZENDEIRO 300G COCO', 'CX 20', '20,00', '59,8000', '1.196,00', '0,00', '82,88', '0,00', '0,00', '0,00']
    ],
    observacoes: [
      'O PDF não traz código de barras. Se o comprador preencher o "Cod Forn" (código do produto no fornecedor), ele é usado para buscar no ERP; senão, informe o código de cada item na tela do pedido.',
      'Valor da unidade = (Valor Item + ICMS ST) ÷ (Qtde × caixa). Ex.: (1.196,00 + 82,88) ÷ (20 × 20) = 3,1972.',
      'Confere a soma dos itens com a linha "TOTAIS" e com o "Valor total do pedido" de cada loja.'
    ],
    adicionadoEm: 'dezembro de 2026'
  },
  {
    id: 'bemol',
    nome: 'Modelo Bemol',
    emitidoPor: 'SAP · Pedido de Compras (Bemol S/A)',
    reconhece: 'Título "Pedido de Compras", "Nº Pedido:" e tabela com as colunas "EAN", "Num Vol" e "Cubagem".',
    descricao: 'Pedido de compras da BEMOL S/A. Um pedido por PDF; o cliente é o CNPJ do "Endereço para emissão da DANFE" (ex.: CD FARMA TARUMA).',
    unidade: 'Quantidade em unidades (Qtde, UM = PEÇ) e Custo unitário = preço da unidade; Num Vol = caixas.',
    conversao: 'Normalmente "Pedido em unidade": a quantidade já vem em unidades e o preço é o da unidade.',
    cabecalho: [
      { campo: 'Nº do pedido de compra', onde: '"Nº Pedido: 4509158951"' },
      { campo: 'Cliente (CNPJ)', onde: '"Endereço para emissão da DANFE": BEMOL S/A, "CNPJ: 04.565.289/0107-03 ( CD FARMA TARUMA )"' },
      { campo: 'Fornecedor e CNPJ', onde: '"Fornecedor:" e a linha do "Cód.Forn." com o CNPJ' },
      { campo: 'Data', onde: '"Data Emissão: 30.11.2026"' },
      { campo: 'Total para conferência', onde: '"Total deste pedido" (Custo total)' }
    ],
    colunas: [
      { nome: 'Itm' },
      { nome: 'Material', uso: 'código do cliente' },
      { nome: 'Descrição', uso: 'descrição (conferência)' },
      { nome: 'EAN', uso: 'código de barras (busca no ERP)' },
      { nome: 'Material fornecedor', uso: 'referência do fornecedor (quando não é o código do fornecedor)' },
      { nome: 'Qtde', uso: 'quantidade (unidades)' },
      { nome: 'UM' },
      { nome: 'Num Vol', uso: 'caixas (Qtde ÷ Num Vol = unidades por caixa)' },
      { nome: 'Custo unitário', uso: 'valor unitário' },
      { nome: 'Custo total', uso: 'total (conferência)' },
      { nome: 'Peso unit.' },
      { nome: 'Peso total' },
      { nome: 'Cubagem unitária' },
      { nome: 'Cubagem total' }
    ],
    exemplo: [
      ['010', '6035166', 'SH KIDS HIDRATEI 200ML', '7898749570471', '11070', '6', 'PEÇ', '1', '45,23', '271,38', '280,00', '1.680,00', '463,10', '2.778,60'],
      ['020', '6035135', 'CR TRAT HIDRATEI NOITE 250ML', '7898970092049', '11070', '6', 'PEÇ', '1', '63,01', '378,06', '310,00', '1.860,00', '193,36', '1.160,16']
    ],
    observacoes: [
      'Confere a soma dos itens com o "Total deste pedido" e avisa se faltar item.',
      'A caixa de cada item é Qtde ÷ Num Vol, quando a divisão é exata (ex.: 6 PEÇ em 1 volume = caixa com 6).',
      'O PDF não traz data de entrega nem ICMS ST.'
    ],
    adicionadoEm: 'dezembro de 2026'
  }
]

export const nomeDoModelo = (id?: string) => MODELOS.find((m) => m.id === id)?.nome ?? ''
