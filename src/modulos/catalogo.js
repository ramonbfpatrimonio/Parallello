// Lista dos sistemas que fazem parte do Parallello.
// Usada pelo processo principal (pastas, preload, página) e pela tela inicial (cards).
// Para incluir um sistema novo: crie a pasta em src/modulos/<id>, acrescente aqui,
// registre a função do processo principal em src/main/modulos.js e o ícone em src/shell/src/icones.js.
// Cada sistema fica numa categoria (CATEGORIAS): é assim que aparecem agrupados na tela inicial.

/** Categorias, na ordem em que aparecem. Categoria sem sistema liberado não aparece. */
export const CATEGORIAS = [
  { id: 'cadastro', nome: 'Cadastro' },
  { id: 'financeiro', nome: 'Financeiro' },
  { id: 'kpi', nome: 'KPI' },
  { id: 'relatorios', nome: 'Relatórios' },
  { id: 'pre-vendas', nome: 'Pré-vendas' },
  { id: 'producao', nome: 'Produção' },
];

/** Agrupa uma lista de sistemas do catálogo por categoria (na ordem de CATEGORIAS), sem as vazias. */
export function porCategoria(lista) {
  const grupos = CATEGORIAS.map((c) => ({ ...c, modulos: lista.filter((m) => m.categoria === c.id) }));
  const outros = lista.filter((m) => !CATEGORIAS.some((c) => c.id === m.categoria));
  if (outros.length) grupos.push({ id: 'outros', nome: 'Outros', modulos: outros });
  return grupos.filter((g) => g.modulos.length);
}

export const CATALOGO = [
  {
    id: 'gerar-pre-venda',
    categoria: 'pre-vendas',
    nome: 'Gerar Pré-Venda',
    descricao: 'Lê o pedido de compra em PDF, confere os produtos no ERP e grava a pré-venda.',
    cor: '#2563eb',
    fundo: '#070c1a',
    pagina: 'modulos/gerar-pre-venda/renderer/index.html',
  },
  {
    id: 'prevenda-ruptura',
    categoria: 'pre-vendas',
    nome: 'Pré-Venda de Ruptura',
    descricao: 'Encontra o que faltou nas pré-vendas e gera a pré-venda de ruptura no ERP.',
    cor: '#d9473b',
    fundo: '#f4f5f2',
    pagina: 'modulos/prevenda-ruptura/renderer/index.html',
  },
  {
    id: 'acompanhamento',
    categoria: 'kpi',
    nome: 'Acompanhamento de Vendas',
    descricao: 'Vendas por fabricante, ranking de clientes, setor com e sem compra e ruptura.',
    cor: '#3fae6a',
    fundo: '#f4f6fa',
    pagina: 'modulos/acompanhamento/renderer/index.html',
  },
  {
    id: 'pesquisa-relatorios',
    categoria: 'relatorios',
    nome: 'Pesquisa de Relatórios',
    descricao: 'Mostra quais relatórios do Ativo.ERP têm as colunas que você procura.',
    cor: '#1d6fd8',
    fundo: '#eef1f2',
    pagina: 'modulos/pesquisa-relatorios/renderer/index.html',
    estatico: true, // página sem build (HTML/JS puro), copiada para out/ pelo scripts/build.mjs
  },
  {
    id: 'indicador-logistico',
    categoria: 'kpi',
    nome: 'Indicador Logístico',
    descricao: 'Cumprimento de entregas, prazo médio, custo por entrega e devoluções, com metas.',
    cor: '#13998a',
    fundo: '#eef3f4',
    pagina: 'modulos/indicador-logistico/renderer/index.html',
  },
  {
    id: 'comissao-contas-recebidas',
    categoria: 'financeiro',
    nome: 'Comissão por Contas Recebidas (Cidade/Comissão)',
    descricao: 'Comissão dos vendedores pelas parcelas recebidas, com resumo por fabricante e fechamentos.',
    cor: '#7a4fe0',
    fundo: '#f3f5f9',
    pagina: 'modulos/comissao-contas-recebidas/renderer/index.html',
  },
  {
    id: 'analise-credito',
    categoria: 'financeiro',
    nome: 'Análise de Crédito de Cliente',
    descricao: 'Score, limite e prazo sugeridos por cliente, com histórico de decisões.',
    cor: '#f59e0b',
    fundo: '#f4f6fa',
    pagina: 'modulos/analise-credito/renderer/index.html',
  },
  {
    id: 'custo-producao',
    categoria: 'producao',
    nome: 'Custo Produto/Produção',
    descricao: 'Custo das ordens de produção a partir dos insumos, com custo por kg e histórico.',
    cor: '#d99a1e',
    fundo: '#f3f5f4',
    pagina: 'modulos/custo-producao/renderer/index.html',
  },
  {
    id: 'baixa-contas-receber',
    categoria: 'financeiro',
    nome: 'Baixar Contas a Receber por Tipo de Documento',
    descricao: 'Baixa no ERP os títulos em aberto por empresa, tipo de documento e vencimento, com multa, juros e retenções.',
    cor: '#059669',
    fundo: '#f1f4f9',
    pagina: 'modulos/baixa-contas-receber/renderer/index.html',
  },
  {
    id: 'cobranca',
    categoria: 'financeiro',
    nome: 'Cobrança',
    descricao: 'Carteira de cobrança dos operadores e supervisão: ligações, acordos, negativação, PIX e WhatsApp.',
    cor: '#1d4ed8',
    fundo: '#f4f6f9',
    // sistema web com servidor próprio: a aba carrega o endereço dele (endereco() em src/modulos/cobranca/main/modulo.js)
    servidor: true,
  },
  {
    id: 'painel-supervisor',
    categoria: 'kpi',
    nome: 'Painel de Supervisão',
    descricao: 'Ritmo da equipe, projeção, metas, carteira, margem e alertas do dia, lendo o ERP.',
    cor: '#14a3ad',
    fundo: '#e9edf0',
    // sistema web com servidor próprio: a aba carrega o endereço dele (endereco() em src/modulos/painel-supervisor/main/modulo.js)
    servidor: true,
  },
];
