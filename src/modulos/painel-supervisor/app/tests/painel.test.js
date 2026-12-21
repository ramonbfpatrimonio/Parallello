// Testes sem banco: cálculos com dados montados à mão, a demonstração e o servidor.
// Rode: npm test
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.PAINEL_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-'));
const config = require('../src/config');
const calc = require('../src/calculos');
const consultas = require('../src/consultas');
const demo = require('../src/demo');

const COD = { ...config.PADRAO.codigos, situacoesBloqueio: { B: 'Crédito', L: 'Liberado, aguardando faturamento' }, feriados: ['2026-12-25'], categorias: { MER: 'Mercearia', HIG: 'Higiene' } };
const perto = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('dias úteis: dezembro de 2026 tem 26 (seg a sáb, menos o Natal)', () => {
  assert.strictEqual(calc.diasUteis('2026-12-01', '2026-12-31', COD).length, 26);
  assert.strictEqual(calc.diasUteis('2026-12-01', '2026-12-31', { ...COD, sabadoUtil: false }).length, 22);
  const p = calc.periodo('2026-12-11', COD);
  assert.strictEqual(p.nPassados, 10);
  assert.strictEqual(p.antIni, '2026-11-01');
});

test('curva ABC', () => {
  const c = calc.curvaABC(new Map([['a', 70], ['b', 15], ['c', 10], ['d', 5]]));
  assert.deepStrictEqual([...c.values()], ['A', 'A', 'B', 'C']);   // b cruza os 80%: ainda é A
});

/** Base mínima: 2 vendedores, 4 clientes, 2 produtos, 3 pedidos no mês. */
function baseMini() {
  const item = (n, d, v, c, p, q, val, des, custo, op = 1, extra = {}) => ({ n, dp: d, d, v, c, p, q, val, des, custo, vi: val / q, pmin: 0, com: val * 0.02, op, tele: 0, ...extra });
  return {
    vendas: [
      item('1', '2026-12-02', 'V1', 'C1', 'P1', 10, 900, 100, 600),          // 10% de desconto (máx. 7%)
      item('1', '2026-12-02', 'V1', 'C1', 'P2', 5, 100, 0, 60),
      item('2', '2026-12-03', 'V1', 'C2', 'P1', 2, 200, 0, 190),             // margem 5% (abaixo de 18%)
      item('3', '2026-12-04', 'V2', 'C3', 'P2', 4, 400, 0, 240, 2),
      item('9', '2026-11-03', 'V1', 'C1', 'P1', 10, 3000, 0, 2000),          // mês anterior / 3 meses
      item('8', '2026-10-05', 'V1', 'C4', 'P1', 10, 9000, 0, 6000),          // C4 comprava 3.000/mês e parou
    ],
    clientesCompras: [
      { c: 'C1', pri: '2025-01-10', ult: '2026-12-02', ultAntes: '2026-11-03' },
      { c: 'C2', pri: '2026-12-03', ult: '2026-12-03', ultAntes: null },          // novo
      { c: 'C3', pri: '2025-03-01', ult: '2026-12-04', ultAntes: '2026-07-01' },  // reativado (> 90 dias)
      { c: 'C4', pri: '2024-01-01', ult: '2026-10-05', ultAntes: '2026-10-05' },
    ],
    historico: [{ a: 2026, m: 11, v: 'V1', val: 3000 }, { a: 2025, m: 12, v: 'V1', val: 1000 }],
    abertos: [{ n: '20', d: '2026-12-11', s: 'B', v: 'V2', c: 'C4', op: 1, val: 500, des: 0 }],
    abertosItens: [{ p: 'P1', q: 50, n: 1, val: 500 }],
    clientes: [
      { cod: 'C1', fan: 'Um', ven: 'V1', eq: '1', prz: 28, seqHoje: '1' }, { cod: 'C2', fan: 'Dois', ven: 'V1', eq: '1', prz: 28, seqHoje: null },
      { cod: 'C3', fan: 'Três', ven: 'V2', eq: '1', prz: 28, seqHoje: null }, { cod: 'C4', fan: 'Quatro', ven: 'V2', eq: '1', prz: 28, seqHoje: '2' },
    ],
    vendedores: [{ cod: 'V1', nome: 'Vendedor Um', guerra: 'Um', sit: 'A', cargo: 'V', cpf: '11111111111' }, { cod: 'V2', nome: 'Vendedor Dois', guerra: 'Dois', sit: 'A', cargo: 'V', cpf: '22222222222' }, { cod: 'V9', nome: 'Inativo', sit: 'I', cargo: 'V', cpf: '99999999999' }],
    produtos: [{ cod: 'P1', des: 'Produto 1', cat: 'MER', disp: 10, dd: 5 }, { cod: 'P2', des: 'Produto 2', cat: 'HIG', disp: 0, dd: 2 }],
    receber: [{ c: 'C1', v: 'V1', de: '2026-10-01', dv: '2026-11-01', val: 300, prot: false }, { c: 'C2', v: 'V1', de: '2026-12-01', dv: '2026-12-29', val: 700, prot: false }],
    devolucoes: [{ v: 'V1', c: 'C1', mot: 1, val: 50 }],
    operacoes: [{ cod: 1, nome: 'BOLETO 28', tipo: 'V', dmax: 7, p1: 28 }, { cod: 2, nome: 'BOLETO 28/35/42', tipo: 'V', dmax: 7, p1: 28, p2: 35, p3: 42 }],
  };
}
const METAS = { vendedores: { V1: { fat: 3000, posit: 75, mix: 2, novos: 1, margem: 25 }, V2: { fat: 2000 } }, categorias: { MER: 2000 } };

test('painel: números da equipe e dos vendedores', () => {
  const p = calc.painel(baseMini(), { hoje: '2026-12-11', codigos: COD, metas: METAS });
  const eq = p.equipe;
  perto(eq.realizado, 1600);
  assert.strictEqual(eq.pedidos, 3);
  assert.strictEqual(eq.positivados, 3);
  assert.strictEqual(eq.carteira, 4);
  perto(eq.positivacao, 0.75);
  perto(eq.ticket, 1600 / 3);
  perto(eq.mix, (2 + 1 + 1) / 3);
  perto(eq.margem, (1600 - 1090) / 1600);
  perto(eq.desconto, 100 / 1700);
  assert.strictEqual(eq.meta, 5000);
  perto(eq.projecaoSimples, 1600 / 10 * 26);   // média simples (a projeção oficial usa o peso do dia da semana quando há histórico)
  perto(eq.ritmo, eq.projecao / 5000);
  perto(eq.vsAnterior, 1600 / 3000 - 1);           // mesmo período de novembro
  // vendedores (o inativo fica de fora)
  assert.deepStrictEqual(p.vendedores.map((v) => v.cod).sort(), ['V1', 'V2']);
  const v1 = p.vendedores.find((v) => v.cod === 'V1');
  perto(v1.realizado, 1200);
  assert.strictEqual(v1.novos, 1);
  assert.strictEqual(v1.pedidosAcimaPolitica, 1);
  perto(v1.descontoAlemPolitica, 100 - 1100 * 0.07);
  assert.strictEqual(v1.roteiroHoje, 1);
  const v2 = p.vendedores.find((v) => v.cod === 'V2');
  assert.strictEqual(v2.reativados, 1);
  assert.strictEqual(v2.roteiroHojeComPedido, 1);    // C4 tem pedido aberto hoje
  perto(p.vendedores.reduce((a, v) => a + v.realizado, 0), eq.realizado);
});

test('painel: alertas, carteira, preço, financeiro e produtos', () => {
  const p = calc.painel(baseMini(), { hoje: '2026-12-11', codigos: COD, metas: METAS });
  assert.ok(p.alertas.some((a) => a.nivel === 'urgente' && /crédito/.test(a.titulo)));
  assert.ok(p.alertas.some((a) => /desconto acima da política/.test(a.titulo)));
  assert.strictEqual(p.bloqueados.length, 1);
  assert.strictEqual(p.aFaturar.valor, 500);
  assert.strictEqual(p.preco.pedidosAbaixoMargem, 1);
  assert.strictEqual(p.preco.pedidosForaPrazo, 1);    // pedido 3: 35 dias > 28 do cliente
  assert.strictEqual(p.faltaEstoque.length, 1);
  assert.strictEqual(p.financeiro.vencido, 300);
  perto(p.financeiro.inadimplencia, 0.3);
  assert.strictEqual(p.financeiro.vencido30, 300);
  assert.strictEqual(p.carteira.semCompra.find((f) => f.faixa === '61 a 90').clientes, 1);   // C4
  assert.ok(p.produtos.ruptura.some((x) => x.cod === 'P2'));
  const mer = p.categorias.find((c) => c.cod === 'MER');
  perto(mer.pctEsperado, 1100 / (2000 * 10 / 26));
  assert.ok(p.clientesQueda.some((c) => c.cod === 'C4' || c.cod === 'C1'));
  assert.strictEqual(p.historico.length, 12);
});

test('detalhe do vendedor e do cliente', () => {
  const b = baseMini();
  const op = { hoje: '2026-12-11', codigos: COD, metas: METAS };
  const v = calc.vendedor(b, op, 'V2');
  assert.strictEqual(v.semCompraTotal, 1);
  assert.strictEqual(v.semCompra[0].cod, 'C4');
  perto(v.semCompra[0].media3, 3000);
  assert.ok(v.pedidos.some((x) => x.situacao === 'Aberto · Crédito'));
  assert.strictEqual(calc.vendedor(b, op, 'XX'), null);
  const det = { cadastro: [{ cod: 'C1', fan: 'Um', lim: 1000, prz: 28, v1: 'V1' }], historico: [{ a: 2026, m: 11, val: 3000 }],
    itens: b.vendas.filter((x) => x.c === 'C1'), receber: [{ doc: 'D1', de: '2026-10-01', dv: '2026-11-01', val: 300 }] };
  const c = calc.cliente(det, b, op, 'C1');
  perto(c.media3, 1000);
  perto(c.noMes, 1000);
  assert.strictEqual(c.vencido, 300);
  perto(c.pctCredito, 0.3);
  assert.strictEqual(c.doze.length, 12);
  assert.strictEqual(calc.cliente({ cadastro: [] }, b, op, 'X'), null);
});

test('demonstração: coerente e com vendedores no e fora do ritmo', () => {
  const hoje = '2026-12-11';
  const b = demo.base(hoje);
  const p = calc.painel(b, { hoje, codigos: demo.CODIGOS_DEMO, metas: demo.metas(hoje) });
  assert.strictEqual(p.vendedores.length, 8);
  perto(p.vendedores.reduce((a, v) => a + v.realizado, 0), p.equipe.realizado, 0.01);
  assert.ok(p.vendedores.some((v) => v.status === 'No ritmo') && p.vendedores.some((v) => v.status === 'Crítico'));
  assert.ok(p.equipe.ritmo > 0.7 && p.equipe.ritmo < 1.1, 'ritmo da equipe plausível');
  assert.ok(p.equipe.ticket > 500 && p.equipe.ticket < 5000, 'ticket plausível');
  assert.ok(p.financeiro.inadimplencia < 0.2);
  assert.ok(p.alertas.length >= 4);
  const v = calc.vendedor(b, { hoje, codigos: demo.CODIGOS_DEMO, metas: demo.metas(hoje) }, '108');
  assert.ok(v.semCompra.length > 0);
});

test('consultas: nomes de tabela entre colchetes e recusa de nome perigoso', () => {
  const T = consultas.textos({ pedido: 'dbo.PEDIDOS', item: 'PED_ITENS', produto: 'PRODUTOS', cliente: 'CLIENTES', vendedor: 'VENDEDORES', estoque: 'ESTOQUE', receber: 'RECEBER', operacao: 'OPERACOES' });
  assert.match(T.vendas, /FROM \[dbo\]\.\[PEDIDOS\] p/);
  assert.match(T.clientes, /c\.SeqVis57/);
  const T2 = consultas.textos(config.PADRAO.tabelas);
  assert.match(T2.vendas, /\[dbo\]\.\[Itens de Pedido\]/);
  assert.match(T2.vendas, /\[dbo\]\.\[Operações\]/);
  assert.ok(!/SeqVis58|SeqVis61/.test(T.clientes));
  assert.throws(() => consultas.textos({ pedido: 'X; DROP TABLE Y', item: 'a', produto: 'a', cliente: 'a', vendedor: 'a', estoque: 'a', receber: 'a', operacao: 'a' }), /inválido/);
  assert.strictEqual(consultas.diaRoteiro('2026-12-13', 'domingo'), 1);   // domingo
  assert.strictEqual(consultas.diaRoteiro('2026-12-14', 'segunda'), 1);   // segunda
  assert.strictEqual(consultas.diaRoteiro('2026-12-13', 'segunda'), 7);
});

test('configuração: valida tabelas e converte feriados', () => {
  assert.throws(() => config.salvar({ tabelas: { pedido: 'PEDIDOS; DELETE' } }), /inválido/);
  config.salvar({ tabelas: { pedido: 'dbo.PEDIDOS' }, codigos: { feriados: '25/12/2026\n01/01/2027', situacoesBloqueio: 'B=Crédito\nE=Estoque', tipoOpVenda: 'V, X' } });
  const c = config.ler();
  assert.strictEqual(c.tabelas.pedido, 'dbo.PEDIDOS');
  assert.deepStrictEqual(c.codigos.feriados, ['2026-12-25', '2027-01-01']);
  assert.deepStrictEqual(c.codigos.situacoesBloqueio, { B: 'Crédito', E: 'Estoque' });
  assert.deepStrictEqual(c.codigos.tipoOpVenda, ['V', 'X']);
  assert.strictEqual(config.erpConfigurado(), false);
  config.salvar({ banco: { servidor: 'S', banco: 'B', usuario: 'U', senha: 'segredo' } });
  assert.ok(!fs.readFileSync(path.join(config.PASTA_DADOS, 'config.json'), 'utf8').includes('segredo'));
  assert.strictEqual(config.decifrar(config.ler().banco.senhaCifrada), 'segredo');
  // volta ao estado sem banco para o teste do servidor rodar na demonstração
  // nomes com espaço e acento, como no ATIVO
  config.salvar({ tabelas: { item: 'itens de pedido', operacao: 'operações', receber: 'dbo.contas a receber' } });
  assert.strictEqual(config.ler().tabelas.operacao, 'operações');
  assert.throws(() => config.salvar({ tabelas: { item: 'itens]; DROP TABLE x' } }), /inválido/);
  assert.throws(() => config.salvar({ tabelas: { item: "itens' OR 1=1" } }), /inválido/);
  const z = config.ler(); z.banco = null; z.tabelas = { ...config.PADRAO.tabelas }; config.gravar(z);
});

test('servidor em demonstração: telas e metas', async () => {
  const { criarServidor } = require('../servidor');
  const srv = criarServidor(); await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${srv.address().port}/api/`;
  const get = async (r) => { const x = await fetch(base + r); return { s: x.status, j: await x.json() }; };
  try {
    const e = await get('estado');
    assert.strictEqual(e.j.modo, 'demo');
    const p = await get('painel?data=2026-12-11');
    assert.strictEqual(p.s, 200);
    assert.strictEqual(p.j.vendedores.length, 8);
    const v = await get(`vendedor/${p.j.vendedores[0].cod}?data=2026-12-11`);
    assert.strictEqual(v.s, 200);
    const c = await get(`cliente/${p.j.clientesQueda[0].cod}?data=2026-12-11`);
    assert.strictEqual(c.s, 200);
    assert.strictEqual((await get('cliente/NAOEXISTE?data=2026-12-11')).s, 404);
    assert.strictEqual((await get('painel?data=11-12-2026')).s, 400);
    const r = await fetch(base + 'metas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mes: '2026-12', vendedores: { 101: { fat: '500.000', posit: '75' } }, categorias: { MER: '1000' } }) });
    assert.strictEqual(r.status, 200);
    const m = await get('metas?mes=2026-12');
    assert.strictEqual(m.j.metas.vendedores['101'].fat, 500000);
    assert.strictEqual(m.j.salvas, true);
    const cfg = await fetch(base + 'config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tabelas: { pedido: 'a]b' } }) });
    assert.strictEqual(cfg.status, 400);
    const pag = await fetch(base.replace('/api/', '/'));
    assert.match(await pag.text(), /Painel de Supervisão/);
  } finally { srv.close(); }
});

test('descoberta de tabelas pelas colunas', () => {
  const col = (s, t, cols, total) => cols.map((c) => ({ s, t, col: c, total: total || cols.length }));
  const A = consultas.ASSINATURAS;
  const colunas = [
    ...col('dbo', 'PEDIDO', A.pedido, 60), ...col('dbo', 'PEDIDO_BKP', A.pedido, 60),
    ...col('dbo', 'ITEM', A.item.map((c) => c.toUpperCase())),          // maiúsculas também valem
    ...col('dbo', 'PRODUTO', A.produto), ...col('dbo', 'CLIENTE', A.cliente), ...col('dbo', 'VENDEDOR', A.vendedor),
    ...col('dbo', 'ESTOQUE', A.estoque), ...col('dbo', 'OPERACAO', A.operacao),
    ...col('dbo', 'RECEBER', A.receber.slice(0, 3)),                    // falta coluna: não serve
    ...col('dbo', 'contas a receber', A.receber),                        // nome com espaço vale
  ];
  const linhas = new Map([['dbo.pedido', 900000], ['dbo.pedido_bkp', 1200]]);
  const r = consultas.escolherTabelas(colunas, linhas);
  assert.strictEqual(r.pedido.escolhida, 'dbo.PEDIDO');
  assert.deepStrictEqual(r.pedido.opcoes.map((o) => o.nome), ['dbo.PEDIDO', 'dbo.PEDIDO_BKP']);
  assert.strictEqual(r.item.escolhida, 'dbo.ITEM');
  assert.strictEqual(r.receber.escolhida, 'dbo.contas a receber');
  assert.strictEqual(r.operacao.escolhida, 'dbo.OPERACAO');
});

test('operações classificadas pelo nome', () => {
  const r = consultas.classificarOperacoes([
    { cod: ' 1', nome: 'VENDA A VISTA' }, { cod: '2', nome: 'VENDA BOLETO 28 DIAS' }, { cod: '05', nome: 'PEDIDO TELEVENDAS faturado' },
    { cod: '10', nome: 'BONIFICAÇÃO' }, { cod: '11', nome: 'TROCA' }, { cod: '12', nome: 'TRANSFERENCIA ENTRE FILIAIS' },
    { cod: '20', nome: 'DEVOLUÇÃO DE VENDA' }, { cod: 'XX', nome: 'SEM CÓDIGO NUMÉRICO' },
    // casos reais do ATIVO
    { cod: '13', nome: 'Boleto 28 dias venda de produção do estabelecimento' }, { cod: '17', nome: 'Pix venda de produção do estabeleciment' },
    { cod: '40', nome: '' }, { cod: '24', nome: 'não usar VENDA DE MERCADORIA' }, { cod: '87', nome: 'Cesta Básica Cesta Básica RH/DP' },
    { cod: '95', nome: 'Cautela' }, { cod: '96', nome: 'Outras Saídas Outras Saídas' }, { cod: '92', nome: 'Saida de producao Outras saidas' },
    { cod: '28', nome: 'Funcionario Venda de Mercadorias' }, { cod: '19', nome: 'Kit Degustação Saída de Amostra' },
    { cod: '98', nome: 'Devolução de Venda Devolução de Venda' }, { cod: '99', nome: 'Retorno de Venda Retorno de Venda' },
  ]);
  assert.deepStrictEqual(r.venda, [1, 2, 5, 13, 17]);
  assert.deepStrictEqual(r.fora.sort((a, b) => a - b), [11, 12, 19, 24, 28, 40, 87, 92, 95, 96, 99]);
  assert.deepStrictEqual(r.bonificacao, [10]);
  assert.deepStrictEqual(r.devolucao, [20, 98]);
});

test('painel sem nenhum dado não quebra', () => {
  const vazio = { vendas: [], clientesCompras: [], historico: [], abertos: [], abertosItens: [], clientes: [], vendedores: [], produtos: [], receber: [], devolucoes: [], operacoes: [] };
  const p = calc.painel(vazio, { hoje: '2026-12-11', codigos: COD, metas: null });
  assert.strictEqual(p.equipe.realizado, 0);
  assert.strictEqual(p.vendedores.length, 0);
});

test('ligação pedido→operação e nome do bairro conforme o banco', () => {
  const t = config.PADRAO.tabelas;
  const a = consultas.textos(t, { joinOp: 'codop', bairros: 'Bairros' });
  assert.match(a.vendas, /o\.CodOp = p\.CodOp/);
  assert.match(a.clientes, /FROM \[Bairros\] b WHERE b\.Estado = c\.EstEndEnt/);
  const b = consultas.textos(t, {});
  assert.match(b.vendas, /TRY_CAST\(o\.Codigo AS int\) = p\.CodOp/);
  assert.match(b.clientes, /RTRIM\(c\.BaiEndEnt\) AS bai/);
});

test('fabricantes: equipe, vendedor × fabricante e produtos do vendedor', () => {
  const b = baseMini();
  b.produtos[0].fab = 'F1'; b.produtos[1].fab = 'F2';
  const op = { hoje: '2026-12-11', codigos: { ...COD, fabricantes: { F1: 'Fab Um' } }, metas: METAS };
  const p = calc.painel(b, op);
  const f1 = p.fabricantes.find((f) => f.cod === 'F1');
  assert.strictEqual(f1.nome, 'Fab Um');
  perto(f1.realizado, 1100);
  perto(f1.participacao, 1100 / 1600);
  assert.strictEqual(f1.clientes, 2);
  assert.strictEqual(p.fabricantes.find((f) => f.cod === 'F2').nome, 'F2');
  const v2 = p.matrizFab.linhas.find((l) => l.cod === 'V2');
  const iF2 = p.matrizFab.fabricantes.findIndex((f) => f.cod === 'F2');
  perto(v2.celulas[iF2].valor, 400);
  perto(v2.celulas[iF2].participacao, 1);
  perto(p.matrizFab.linhas.reduce((a, l) => a + l.total, 0), 1600);
  const v = calc.vendedor(b, op, 'V2');
  const vf1 = v.fabricantes.find((f) => f.cod === 'F1');
  assert.strictEqual(vf1.realizado, 0);
  perto(vf1.equipe, 1100 / 1600);
  assert.strictEqual(v.produtosTop[0].cod, 'P2');
  assert.strictEqual(v.produtosTop[0].fabricante, 'F2');
});

test('códigos de vendedor e fabricante com zeros à esquerda batem entre tabelas', () => {
  assert.strictEqual(config.normCod(' 012 '), '12');
  assert.strictEqual(config.normCod('A01'), 'A01');
  assert.strictEqual(config.normCod('001'), '1');
  assert.strictEqual(config.normCod(''), '');
});

test('detalhe do fabricante: produtos, vendedores e filtro por vendedor', () => {
  const b = baseMini();
  b.produtos[0].fab = 'F1'; b.produtos[1].fab = 'F2';
  const op = { hoje: '2026-12-11', codigos: { ...COD, fabricantes: { F1: 'Fab Um' } }, metas: METAS };
  const f = calc.fabricante(b, op, 'F1');
  assert.strictEqual(f.nome, 'Fab Um');
  perto(f.resumo.vendido, 1100);
  assert.strictEqual(f.produtos[0].cod, 'P1');
  perto(f.produtos[0].quantidade, 12);
  assert.strictEqual(f.vendedores.length, 1);
  assert.strictEqual(f.clientes.length, 2);
  const f2 = calc.fabricante(b, op, 'F2', 'V2');
  perto(f2.resumo.vendido, 400);
  assert.strictEqual(f2.vendedor.cod, 'V2');
  assert.strictEqual(calc.fabricante(b, op, 'NAO'), null);
});

test('cadastro de produto: descrição continua texto e o código mantém os 6 caracteres', () => {
  const r = consultas.normalizar({
    produtos: [{ cod: '000629', des: 'LEITE EM PO 200G  ', cat: '001', fab: '002', disp: 10, dd: 2 }],
    vendas: [{ p: '000629', des: '12.50', val: '399', v: '012' }],
  });
  assert.strictEqual(r.produtos[0].des, 'LEITE EM PO 200G');
  assert.strictEqual(r.produtos[0].cod, '000629');
  assert.strictEqual(r.vendas[0].p, '000629');
  assert.strictEqual(r.vendas[0].des, 12.5);
  assert.strictEqual(r.vendas[0].v, '12');
  assert.strictEqual(r.produtos[0].fab, '2');
});

test('período escolhido: dias úteis, meta do ciclo fixa e período anterior', () => {
  // mês em andamento (De = dia 1º)
  const m = calc.periodo('2026-12-11', COD);
  assert.strictEqual(m.personalizado, false);
  assert.strictEqual(m.ini, '2026-12-01');
  // período escolhido: 16/11 a 11/12
  const p = calc.periodo('2026-12-11', COD, '2026-11-16');
  assert.strictEqual(p.personalizado, true);
  assert.strictEqual(p.pct, 1);
  assert.strictEqual(p.nPassados, calc.diasUteis('2026-11-16', '2026-12-11', COD).length);
  assert.strictEqual(p.antAte, '2026-11-15');
  assert.strictEqual(p.ini3, '2026-08-16');
  // meta: é a do CICLO (mês do "Até") inteira, não muda com o "De" (pedido do supervisor: "meta é meta")
  const metasTodas = { '2026-11': { vendedores: { V1: { fat: 1000 } } }, '2026-12': { vendedores: { V1: { fat: 2600 } } } };
  const b = baseMini();
  const r = calc.painel(b, { hoje: '2026-12-11', ini: '2026-11-16', codigos: COD, metas: metasTodas['2026-12'], metasTodas });
  perto(r.equipe.meta, 2600, 1e-6);
  const r2 = calc.painel(b, { hoje: '2026-12-11', ini: '2026-12-05', codigos: COD, metas: metasTodas['2026-12'], metasTodas });
  perto(r2.equipe.meta, 2600, 1e-6);   // outro "De": mesma meta
  // ritmo compara com quanto do ciclo já passou
  const du = (a, z) => calc.diasUteis(a, z, COD).length;
  perto(p.pctCiclo, du('2026-12-01', '2026-12-11') / du('2026-12-01', '2026-12-31'), 1e-9);
  perto(r.equipe.projecao, r.equipe.realizado);          // período fechado: projeção = realizado
  // período longo (> 3 meses) não compara com o anterior
  const longo = calc.periodo('2026-12-11', COD, '2026-01-01');
  assert.strictEqual(longo.antIni, null);
});

test('cada alerta traz a lista de quem é (para abrir ao clicar)', () => {
  const p = calc.painel(baseMini(), { hoje: '2026-12-11', codigos: COD, metas: METAS });
  const cred = p.alertas.find((a) => /crédito/.test(a.titulo));
  assert.strictEqual(cred.lista.linhas.length, 1);
  assert.strictEqual(cred.lista.linhas[0][2].h, '#cliente-C4');
  const venc = p.alertas.find((a) => a.nivel === 'financeiro');
  assert.strictEqual(venc.lista.linhas[0][0].h, '#cliente-C1');
  const desc = p.alertas.find((a) => /desconto acima/.test(a.titulo));
  assert.strictEqual(desc.lista.linhas[0][0], '1');
  assert.ok(p.vendedores.every((v) => v._acima === undefined));
});

test('metas por fabricante (equipe e vendedor) e por produto', () => {
  const b = baseMini();
  b.produtos[0].fab = 'F1'; b.produtos[1].fab = 'F2';
  const metas = { ...METAS, fabricantes: { F1: { total: 2860, vendedores: { V1: 1430 } }, F2: { vendedores: { V2: 500, V1: 500 } } },
    produtos: { P1: { qtd: 24, clientes: 4 } } };
  const p = calc.painel(b, { hoje: '2026-12-11', codigos: COD, metas });
  const f1 = p.fabricantes.find((f) => f.cod === 'F1'), f2 = p.fabricantes.find((f) => f.cod === 'F2');
  perto(f1.meta, 2860); perto(f1.pctMeta, 1100 / 2860);
  perto(f1.ritmoMeta, (1100 / 2860) / (10 / 26));
  perto(f2.meta, 1000);                                   // sem total: soma dos vendedores
  const v1 = p.matrizFab.linhas.find((l) => l.cod === 'V1');
  const i1 = p.matrizFab.fabricantes.findIndex((f) => f.cod === 'F1');
  perto(v1.celulas[i1].meta, 1430);
  const mp = p.metasProduto.find((x) => x.cod === 'P1');
  perto(mp.qtd, 12); perto(mp.pctQtd, 0.5); assert.strictEqual(mp.clientes, 2); perto(mp.pctClientes, 0.5);
  const v = calc.vendedor(b, { hoje: '2026-12-11', codigos: COD, metas }, 'V2');
  perto(v.fabricantes.find((f) => f.cod === 'F2').meta, 500);
});

test('metas salvas: fabricantes e produtos', () => {
  const metas = require('../src/metas');
  metas.salvarMes('2026-11', { vendedores: { '012': { fat: '1.000' } }, fabricantes: { '002': { total: '300.000', vendedores: { '012': '40000', 'X': '' } } }, produtos: { '000629': { qtd: '500', val: '', clientes: '40' } } });
  const m = metas.doMes('2026-11');
  assert.deepStrictEqual(m.fabricantes, { 2: { total: 300000, vendedores: { 12: 40000 } } });
  assert.deepStrictEqual(m.produtos, { '000629': { qtd: 500, clientes: 40 } });
  assert.strictEqual(metas.temMetas(m), true);
});

test('meta de produto por vendedor: equipe é a soma dos vendedores', () => {
  const metas = { vendedores: { V1: { fat: 3000 }, V2: { fat: 2000 } }, categorias: {},
    produtos: { P1: { vendedores: { V1: { qtd: 20, val: 1500 }, V2: { qtd: 4 } } } } };
  const b = baseMini();
  const p = calc.painel(b, { hoje: '2026-12-11', codigos: COD, metas });
  const mp = p.metasProduto.find((x) => x.cod === 'P1');
  assert.strictEqual(mp.metaQtd, 24);
  assert.strictEqual(mp.metaVal, 1500);
  const v1 = calc.vendedor(b, { hoje: '2026-12-11', codigos: COD, metas }, 'V1');
  const m1 = v1.metasProdutoDele.find((x) => x.cod === 'P1');
  assert.strictEqual(m1.metaQtd, 20); perto(m1.qtd, 12); perto(m1.pctQtd, 0.6);
  const metasMod = require('../src/metas');
  metasMod.salvarMes('2026-10', { vendedores: { 7: { fat: '100' } }, produtos: { P9: { vendedores: { '007': { qtd: '5', val: '' } } } } });
  assert.deepStrictEqual(metasMod.doMes('2026-10').produtos, { P9: { vendedores: { 7: { qtd: 5 } } } });
});

test('no painel só entra vendedor de verdade: cargo V, admitido (A) e com CPF', () => {
  const b = baseMini();
  assert.deepStrictEqual(calc.vendedoresDaEquipe(b, COD).map((v) => v.cod).sort(), ['V1', 'V2']);   // V9 não está A
  b.vendedores.find((v) => v.cod === 'V2').cpf = '';                       // sem CPF → sai
  b.vendedores.find((v) => v.cod === 'V1').cargo = 'A';                    // virou ajudante → sai
  b.vendedores.find((v) => v.cod === 'V9').sit = 'A';
  assert.deepStrictEqual(calc.vendedoresDaEquipe(b, COD, ['V7', 'V9']).map((v) => v.cod), ['V9']);   // V7 nem existe no cadastro
  assert.deepStrictEqual(calc.vendedoresDaEquipe(b, { ...COD, vendedoresOcultos: ['V9'] }, ['V9']).map((v) => v.cod), []);   // tirado pelo gerente
});

test('carteira completa do vendedor', () => {
  const b = baseMini();
  const v = calc.vendedor(b, { hoje: '2026-12-11', codigos: COD, metas: METAS }, 'V1');
  assert.deepStrictEqual(v.carteira.map((x) => x.cod).sort(), ['C1', 'C2']);
  const c1 = v.carteira.find((x) => x.cod === 'C1');
  perto(c1.noPeriodo, 1000); assert.strictEqual(c1.pedidos, 1); assert.strictEqual(c1.vencido, 300);
  assert.strictEqual(v.carteira.find((x) => x.cod === 'C2').novo, true);
  assert.strictEqual(v.carteiraLista, 2);
});

test('clientes da equipe: positivados, parados, inativos — geral e por vendedor', () => {
  const r = calc.clientesEquipe(baseMini(), { hoje: '2026-12-11', codigos: COD, metas: METAS });
  assert.strictEqual(r.geral.carteira, 4);
  assert.strictEqual(r.geral.positivados, 3);                 // C1, C2, C3 compraram no mês
  const c4 = r.linhas.find((x) => x.cod === 'C4');
  assert.strictEqual(c4.situacao, 'parado');                  // última compra 05/10 → 67 dias
  const v2 = r.porVendedor.find((v) => v.cod === 'V2');
  assert.strictEqual(v2.carteira, 2); assert.strictEqual(v2.positivados, 1); assert.strictEqual(v2.parados, 1);
});

test('corte, margem, visitas, comparativo e recuperados', () => {
  const b = baseMini();
  b.vendas[0].qc = 10; b.vendas[1].qc = 3; b.vendas[2].qc = 2; b.vendas[3].qc = 4;           // pedido 1 conferido: P2 cortou 2 de 5 (R$ 20 cada)
  b.vendas[2].pmin = 120;                              // vendido a 100, mínimo 120 → R$ 40 a menos
  b.anoAntVend = [{ v: 'V1', val: 800, ped: 2, cli: 2 }]; b.anoAntFab = [];
  b.visitas = [
    { c: 'C1', eq: '1', ven: 'V1', da: '2026-12-02', dv: '2026-12-02', mot: '', sit: 1 },   // dia do pedido → com pedido
    { c: 'C2', eq: '1', ven: 'V1', da: '2026-12-05', dv: '2026-12-05', mot: '01', sit: 1 },  // não comprou: motivo 01
    { c: 'C4', eq: '1', ven: 'V2', da: '2026-12-07', dv: null, mot: '', sit: 0 },            // não visitado
  ];
  b.temVisitas = true;
  const o = { hoje: '2026-12-11', codigos: { ...COD, motivosNaoCompra: { '01': 'Com estoque' } }, metas: METAS };
  const p = calc.painel(b, o);
  assert.ok(p.corte.confiavel);
  perto(p.corte.valor, 40); assert.strictEqual(p.corte.itens, 1);
  perto(p.comparativo.vendedores.find((v) => v.cod === 'V1').varAno, 1200 / 800 - 1);
  const r = calc.rentabilidade(b, o);
  assert.strictEqual(r.totalAbaixoMinimo, 1); perto(r.abaixoMinimo[0].perda, 40);
  perto(r.equipe.margem, (1600 - 1090) / 1600);
  const v = calc.visitas(b, o);
  assert.strictEqual(v.geral.comPedido, 1); assert.strictEqual(v.geral.comMotivo, 1); assert.strictEqual(v.geral.naoVisitadas, 1);
  assert.strictEqual(v.motivos[0].nome, 'Com estoque');
  const ce = calc.clientesEquipe(b, o);
  assert.ok(ce.linhas.find((x) => x.cod === 'C3').recuperado);   // estava parado desde julho
  const rd = calc.resumoDia(b, { ...o, ini: '2026-12-04', hoje: '2026-12-04' });
  assert.ok(rd.umDia); perto(rd.noPeriodo.valor, 400);
  const rp = calc.resumoDia(b, { ...o, ini: '2026-12-01', hoje: '2026-12-11' });
  assert.ok(!rp.umDia); perto(rp.noPeriodo.valor, rp.mes.realizado);
});

test('filtros: tipo de operação marcado manda; tipo de produto entra nas consultas', () => {
  const ops = [{ cod: '1', nome: 'VENDA BOLETO', tipo: 'V' }, { cod: '2', nome: 'BONIFICAÇÃO', tipo: 'B' }, { cod: '3', nome: 'DEVOLUÇÃO', tipo: 'D' }, { cod: '4', nome: 'XYZ', tipo: 'T' }];
  const auto = consultas.classificarOperacoes(ops);
  assert.deepStrictEqual(auto.venda, [1]);                         // pelo nome: bonificação fica fora
  assert.deepStrictEqual(auto.bonificacao, [2]); assert.deepStrictEqual(auto.devolucao, [3]);
  const g = consultas.gruposDosTipos(ops, ['V', 'B', 'D']);
  assert.deepStrictEqual(g, { venda: ['V'], bonificacao: ['B'], devolucao: ['D'] });
  const soV = consultas.classificarOperacoes(ops, ['V'], [], []);
  assert.deepStrictEqual(soV.bonificacao, []); assert.deepStrictEqual(soV.devolucao, []);   // não marcados: não entram
  const vb = consultas.classificarOperacoes(ops, g.venda, g.bonificacao, g.devolucao);
  assert.deepStrictEqual(vb.venda, [1]); assert.deepStrictEqual(vb.bonificacao, [2]); assert.deepStrictEqual(vb.devolucao, [3]); assert.deepStrictEqual(vb.fora, [4]);
  const t = consultas.textos(require('../src/config').PADRAO.tabelas, { tiposProduto: ['P', 'bad\''] });
  assert.match(t.vendas, /RTRIM\(ISNULL\(px\.Tipo, ''\)\) IN \('P'\)/);
  assert.doesNotMatch(t.vendas, /bad/);
  assert.match(t.produtos, /WHERE RTRIM\(ISNULL\(pr\.Tipo, ''\)\) IN \('P'\)/);
  assert.doesNotMatch(consultas.textos(require('../src/config').PADRAO.tabelas, {}).vendas, /px\.Tipo/);
});

test('GPS: no ponto do cliente, longe, sem GPS e fora da rota', () => {
  const b = baseMini();
  b.geoClientes = [{ c: 'C1', lat: -3.1, lon: -60.0 }, { c: 'C2', lat: -3.1, lon: -60.0 }];
  b.clientes[0].rotDias = '0001000';   // C1 no roteiro de quarta (domingo = 1)
  b.prevendas = [
    { c: 'C1', v: 'V1', d: '2026-12-02', dv: '2026-12-02', hora: '09:00', lat: -3.1005, lon: -60.0, ped: '1' },   // ~55 m, quarta → dentro
    { c: 'C2', v: 'V1', d: '2026-12-03', dv: '2026-12-03', hora: '10:00', lat: -3.12, lon: -60.0, ped: '2' },     // ~2,2 km, fora da rota
    { c: 'C3', v: 'V2', d: '2026-12-04', dv: '2026-12-04', hora: '11:00', lat: 0, lon: 0, ped: '3' },             // sem GPS
  ];
  b.visitas = [];
  const g = calc.gps(b, { hoje: '2026-12-11', codigos: { ...COD, raioGps: 300, diaSemana1: 'domingo' }, metas: METAS });
  assert.ok(g.disponivel);
  const [a, c2, c3] = ['C1', 'C2', 'C3'].map((c) => g.linhas.find((x) => x.c === c));
  assert.strictEqual(a.local, 'noPonto'); assert.strictEqual(a.rota, 'dentro'); assert.ok(a.dist > 40 && a.dist < 70);
  assert.strictEqual(c2.local, 'longe'); assert.strictEqual(c2.rota, 'fora');
  assert.strictEqual(c3.local, 'semGps');
  perto(calc.distancia({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }), 111195, 50);
});

test('volume só com embalagem fechada; ruptura = pré-venda menos pedido', () => {
  const b = baseMini();
  b.produtos = b.produtos.map((p) => ({ ...p, fat: 1, un: 'UN', fhl: 0.0667 }));   // Fator HL 1/15
  for (const x of b.vendas) { x.fp = 1; x.qu = 0; }
  b.vendas[0].q = 14; b.vendas[1].q = 15; b.vendas[2].q = 31; b.vendas[3].q = 0;   // 0 + 1 + 2 volumes
  b.ruptPv = [{ pv: 'A', n: '1', d: '2026-12-02', v: 'V1', c: 'C1', p: 'P1', q: 20, qu: 0, preco: 10 }];
  b.ruptPed = [{ n: '1', p: 'P1', q: 14, qu: 0, qc: 0 }];
  b.temRuptura = true;
  const r = calc.volumeRuptura(b, { hoje: '2026-12-11', codigos: COD, metas: METAS });
  assert.strictEqual(r.volume.equipe.volumes, 3);
  b.produtos = b.produtos.map((p) => ({ ...p, fhl: 1 }));
  assert.strictEqual(calc.volumeRuptura(b, { hoje: '2026-12-11', codigos: COD, metas: METAS }).volume.equipe.volumes, 14 + 15 + 31);
  assert.strictEqual(r.ruptura.itens, 1); perto(r.ruptura.linhas[0].ruptura, 6); perto(r.ruptura.valor, 60);
});

test('situação do pedido: aberto sem nota, faturado com nota, entregue com carga acertada', () => {
  const st = calc.statusPedidos({ statusPed: [{ n: '1', nf: '', ent: 0 }, { n: '2', nf: '123', ent: 0 }, { n: '3', nf: '124', ent: 1 }, { n: '4', nf: '', ent: 1 }] });
  assert.strictEqual(st('4').situacao, 'Aberto');   // carga acertada mas sem nota: continua aberto
  const st2 = calc.statusPedidos({ statusPed: [{ n: '5', nf: '9', carga: '12', sitCarga: 'A', dataAcerto: null }, { n: '6', nf: '9', carga: '13', sitCarga: 'A', dataAcerto: '2026-12-10' }, { n: '7', nf: '9', carga: '', sitCarga: null }] });
  assert.strictEqual(st2('5').situacao, 'Entregue'); assert.strictEqual(st2('6').situacao, 'Entregue'); assert.strictEqual(st2('7').situacao, 'Faturado');
  assert.strictEqual(st('1').situacao, 'Aberto'); assert.strictEqual(st('2').situacao, 'Faturado'); assert.strictEqual(st('2').nf, '123');
  assert.strictEqual(st('3').situacao, 'Entregue'); assert.strictEqual(st('9').situacao, 'Aberto');
});

test('maiores: ranking com participação, acumulado e curva', () => {
  const r = calc.maiores(baseMini(), { hoje: '2026-12-11', codigos: COD, metas: METAS });
  assert.ok(r.clientes.length > 0);
  assert.strictEqual(r.clientes[0].pos, 1);
  assert.ok(r.clientes[0].valor >= (r.clientes[1] || { valor: 0 }).valor);
  perto(r.clientes[r.clientes.length - 1].acumulado, 1);
  perto(r.total, r.clientes.reduce((a, x) => a + x.valor, 0));
});

test('recompra atrasada e sugestão de produtos', () => {
  const vendas = ['2026-10-01', '2026-10-11', '2026-10-21', '2026-10-31'].map((d, i) => ({ c: 'X', d, n: 'n' + i, p: 'P1', val: 100, v: 'V1' }));
  const r = calc.recompras(vendas, '2026-12-11').get('X');
  assert.strictEqual(r.intervalo, 10); assert.ok(r.atrasado);
});

test('acesso: perfis bloqueiam o que não é deles', () => {
  const acesso = require('../src/acesso');
  const q = new URLSearchParams('equipe=2');
  assert.strictEqual(acesso.aplicarPerfil({ perfil: 'supervisor', equipe: '1' }, 'painel', 'GET', q), null);
  assert.strictEqual(q.get('equipe'), '1');                                  // supervisor fica preso na equipe dele
  assert.ok(acesso.aplicarPerfil({ perfil: 'supervisor', equipe: '1' }, 'config', 'POST', q));
  assert.ok(acesso.aplicarPerfil({ perfil: 'vendedor', vendedor: '101' }, 'vendedor/102', 'GET', new URLSearchParams()));
  assert.strictEqual(acesso.aplicarPerfil({ perfil: 'vendedor', vendedor: '101' }, 'vendedor/101', 'GET', new URLSearchParams()), null);
  assert.ok(acesso.aplicarPerfil({ perfil: 'vendedor', vendedor: '101' }, 'maiores', 'GET', new URLSearchParams()));
});

test('campanha: soma só os fabricantes dela no período', () => {
  const b = baseMini();
  const r = calc.campanha(b, { hoje: '2026-12-11', codigos: COD }, { id: 'x', nome: 'T', ini: '2026-12-01', fim: '2026-12-31', fabricantes: [b.produtos[0].fab].filter(Boolean), produtos: b.produtos[0].fab ? [] : [b.produtos[0].cod], vendedores: [], metaValor: 1000 });
  assert.ok(r.resultado.valor > 0); assert.ok(r.pctTempo > 0 && r.pctTempo < 1);
  perto(r.pctValor, r.resultado.valor / 1000);
});

test('acesso: pedido que veio por túnel não conta como este computador', () => {
  const acesso = require('../src/acesso');
  assert.ok(acesso.ehLocal({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }));
  assert.ok(!acesso.ehLocal({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '200.1.2.3' } }));
  assert.ok(!acesso.ehLocal({ socket: { remoteAddress: '100.64.0.5' }, headers: {} }));
});

test('unificar: só cliente (NroInsc) e vendedor (CPF) se juntam; produto, fabricante e pedido ficam de cada base', () => {
  const { unificar } = require('../src/unificar');
  const vazia = { vendas: [], clientesCompras: [], historico: [], abertos: [], abertosItens: [], receber: [], devolucoes: [], operacoes: [] };
  const b1 = { ...vazia, vendedores: [{ cod: '12', nome: 'DANIEL', cpf: '12345678901' }], clientes: [{ cod: '1', fan: 'A', insc: '12345678000190', ven: '12', eq: '1' }],
    produtos: [{ cod: '10', des: 'LEITE 1L', fab: 'F1' }], vendas: [{ n: 500, c: '1', v: '12', p: '10', val: 100, op: 1 }], statusPed: [{ n: 500, nf: '900' }] };
  const b2 = { ...vazia, vendedores: [{ cod: '77', nome: 'DANIEL', cpf: '123.456.789-01' }, { cod: '12', nome: 'OUTRO', cpf: '99988877766' }],
    clientes: [{ cod: '900', fan: 'A', insc: '12.345.678/0001-90', ven: '77', eq: '1' }, { cod: '1', fan: 'B', insc: '', ven: '12', eq: '1' }],
    produtos: [{ cod: '10', des: 'LEITE 1L', fab: 'F1' }], statusPed: [{ n: 500, nf: '900' }],
    vendas: [{ n: 500, c: '900', v: '77', p: '10', val: 30, op: 1 }, { n: 501, c: '1', v: '12', p: '10', val: 5, op: 1 }] };
  const r = unificar([{ id: '1', nome: 'Matriz', base: b1, codigos: { fabricantes: { F1: 'NESTLE' } } }, { id: '2', nome: 'Filial', base: b2, codigos: { fabricantes: { F1: 'NESTLE' } } }]);
  const v = Object.fromEntries(r.vendas.map((x) => [x.n, x]));
  assert.ok(v['500 · Matriz'] && v['500 · Filial']);       // pedido de mesmo número não se mistura e diz a base
  assert.equal(v['500 · Filial'].c, '1');                  // mesmo CNPJ → mesmo cliente
  assert.equal(v['500 · Filial'].v, '12');                 // mesmo CPF → mesmo vendedor
  assert.equal(v['500 · Filial'].p, '10@2');               // produto da outra base nunca se junta, mesmo com código e nome iguais
  assert.equal(v['501 · Filial'].c, '2.1');                // cliente 1 da base 2 é outro (sem documento)
  assert.equal(v['501 · Filial'].v, '2.12');               // vendedor 12 da base 2 é outra pessoa
  assert.equal(r.vendedores.find((x) => x.cod === '12').codigo, '12 / 77');
  assert.equal(r.produtos.length, 2);
  assert.equal(r.codigosUnificados.fabricantes['F1@2'], 'NESTLE · Filial');
  assert.deepEqual(r.statusPed.map((x) => x.nf), ['900 · Matriz', '900 · Filial']);
});

test('margem de contribuição, inadimplência, estoque, canais, semanal e horário (demonstração)', () => {
  const h = '2026-12-12'; const b = demo.base(h);
  const o = { hoje: h, ini: null, codigos: { ...demo.CODIGOS_DEMO, taxaFinanceiraMes: 2, fretePercentual: 1 }, metas: demo.metas(h), metasTodas: {} };
  const r = calc.rentabilidade(b, o); const e = r.equipe;
  perto(e.contribuicaoR, e.valor - e.custo - e.impostos - e.comissao - e.financeiro - e.frete, 1e-3);
  perto(e.frete, e.valor * 0.01, 1e-3);
  assert.ok(e.contribuicao < e.margem);
  const i = calc.inadimplencia(b, o);
  perto(i.vencido, Object.values(i.faixas).reduce((a, x) => a + x, 0), 1e-3);
  assert.ok(i.porVendedor.length > 0);
  const es = calc.estoque(b, o);
  assert.ok(es.produtos.every((x) => ['falta', 'vaiFaltar', 'parado', 'excesso', 'ok', 'semEstoque'].includes(x.status)));
  const c = calc.canais(b, o);
  perto(c.tipoPdv.grupos.reduce((a, g) => a + g.valor, 0), e.valor, 1e-3);
  assert.strictEqual(c.tipoPdv.grupos.find((g) => g.cod === 'PD').nome, 'Padaria');
  const s = calc.semanal(b, o);
  assert.strictEqual(s.semanas.length, 12); assert.ok(s.semanas[11].atual);
  const ho = calc.horario(b, o);
  assert.ok(ho.disponivel && ho.vendedores.some((v) => v.dias > 0 && /^\d\d:\d\d$/.test(v.mediaPrimeiro)));
});
