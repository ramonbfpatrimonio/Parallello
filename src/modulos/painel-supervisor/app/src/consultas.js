// ============================================================
// LEITURA DO ERP (SQL Server, só SELECT)
// Os nomes das tabelas vêm da configuração; os códigos entram como parâmetros.
// Tudo que o painel calcula sai de "carregarBase" (o mês e os 3 anteriores)
// e de "carregarCliente" (detalhe de um cliente).
// ============================================================
'use strict';
const config = require('./config');
// tipo de produto (Configurações) é um só para todas as bases: se esta base não tem marcação, usa a da base principal
function tiposProdutoDe(c) {
  const proprio = (c.codigos && c.codigos.filtroTipoProduto) || [];
  if (proprio.length || config.baseAtual() === '1') return proprio;
  return config.comBase('1', () => (config.ler().codigos || {}).filtroTipoProduto || []);
}

let sql = null;          // mssql só é carregado quando há banco configurado
const pools = new Map();   // uma conexão por base (chave = dados da conexão)

const br = (nome) => {
  if (!config.IDENT.test(nome)) throw new Error(`Nome de tabela inválido: ${nome}`);
  return nome.split('.').map((p) => `[${p.trim()}]`).join('.');
};

async function conectar(c = config.ler()) {
  const b = c.banco;
  if (!b || !b.servidor || !b.banco || !b.usuario) throw Object.assign(new Error('Preencha primeiro a conexão: servidor, banco, usuário e senha.'), { amigavel: true });
  const chave = JSON.stringify(b);
  const ja = pools.get(chave);
  if (ja && ja.connected) return ja;
  if (ja) { try { await ja.close(); } catch { /* ignora */ } pools.delete(chave); }
  sql = sql || require('mssql');
  const [server, instancia] = b.servidor.split('\\');
  const op = {
    // conexão do Parallello: a senha já vem pronta; a do painel avulso fica cifrada no config.json
    server, database: b.banco, user: b.usuario, password: b.parallello ? b.senha : config.decifrar(b.senhaCifrada),
    options: { encrypt: !!b.criptografar, trustServerCertificate: true, instanceName: instancia || undefined, readOnlyIntent: true },
    pool: { max: 6, min: 0, idleTimeoutMillis: 60000 }, requestTimeout: 180000, connectionTimeout: 15000,
  };
  if (b.porta) op.port = b.porta;
  const pool = await new sql.ConnectionPool(op).connect();
  pools.set(chave, pool);
  return pool;
}

/** Monta "IN (@x0, @x1)" e registra os parâmetros. Lista vazia vira um valor que nunca existe. */
function lista(req, nome, valores) {
  const v = valores && valores.length ? valores : ['\u0000'];
  return '(' + v.map((x, i) => { req.input(`${nome}${i}`, String(x)); return `@${nome}${i}`; }).join(', ') + ')';
}

/** Coluna SeqVis do roteiro de hoje para a equipe do cliente: SeqVis<equipe><dia>. */
function colunaRoteiro() {
  const porEquipe = [1, 2, 3, 4, 5].map((e) => `WHEN '${e}' THEN CASE @dia ${[1, 2, 3, 4, 5, 6, 7].map((d) => `WHEN ${d} THEN c.SeqVis${e}${d}`).join(' ')} END`).join(' ');
  return `CASE v.Equipe ${porEquipe} END`;
}

/** Dias do roteiro do cliente na equipe: 7 caracteres '1'/'0' (SeqVis<equipe>1 a SeqVis<equipe>7). */
function colunaDiasRoteiro() {
  const f = (e, d) => `CASE WHEN ISNULL(LTRIM(RTRIM(c.SeqVis${e}${d})), '') NOT IN ('', '0') THEN '1' ELSE '0' END`;
  return `CASE v.Equipe ${[1, 2, 3, 4, 5].map((e) => `WHEN '${e}' THEN ${[1, 2, 3, 4, 5, 6, 7].map((d) => f(e, d)).join(' + ')}`).join(' ')} END`;
}

/** Os textos SQL de cada consulta (exportados para os testes conferirem). */
function textos(t, extras = {}) {
  const P = br(t.pedido), I = br(t.item), PR = br(t.produto), C = br(t.cliente), V = br(t.vendedor), E = br(t.estoque), R = br(t.receber), O = br(t.operacao);
  // chave da operação: o pedido guarda CodOp (número); no cadastro pode bater com Codigo ou com CodOp (o Conectar descobre qual)
  const OK = extras.joinOp === 'codop' ? 'o.CodOp' : 'TRY_CAST(o.Codigo AS int)';
  const venda = `JOIN ${O} o ON ${OK} = p.CodOp AND ${OK} IN {TV}`;
  const BAI = extras.bairros ? br(extras.bairros) : null;   // tabela Bairros (nome do bairro pelo código)
  const CID = extras.cidades ? br(extras.cidades) : null;   // tabela Cidades (nome da cidade pelo código)
  const cidCol = (a) => CID ? `ISNULL((SELECT TOP 1 RTRIM(ci.Nome) FROM ${CID} ci WHERE ci.Estado = ${a}.EstEndEnt AND ci.Codigo = ${a}.CidEndEnt), RTRIM(${a}.CidEndEnt))` : `RTRIM(${a}.CidEndEnt)`;
  const baiCol = (a) => BAI ? `ISNULL((SELECT TOP 1 RTRIM(b.Nome) FROM ${BAI} b WHERE b.Estado = ${a}.EstEndEnt AND b.Cidade = ${a}.CidEndEnt AND b.Codigo = ${a}.BaiEndEnt), RTRIM(${a}.BaiEndEnt))` : `RTRIM(${a}.BaiEndEnt)`;
  // "campo preenchido", funcionando com coluna de texto ou de número (0 e vazio contam como não preenchido)
  const cheio = (x) => `ISNULL(NULLIF(NULLIF(LTRIM(RTRIM(CAST(${x} AS varchar(60)))), ''), '0'), '') <> ''`;
  const temNF = cheio('p.NroNF');
  // faturado = tem data de saída OU número de nota; a data da venda é a de saída (sem ela, a do pedido)
  const DS = 'ISNULL(p.DataSai, p.Data)';
  const faturado = `p.Situacao NOT IN {SC} AND (p.DataSai IS NOT NULL OR ${temNF})`;
  const equipe = `(@equipe IS NULL OR p.Equipe = @equipe)`;
  // filtro de tipo de produto (Configurações): só os tipos marcados entram nos números
  const tipos = (extras.tiposProduto || []).filter((x) => config.TIPO_OK.test(x));
  const inTipos = tipos.map((x) => `'${x}'`).join(', ');
  const FP = (col) => (tipos.length ? ` AND EXISTS (SELECT 1 FROM ${PR} px WHERE px.Codigo = ${col} AND RTRIM(ISNULL(px.Tipo, '')) IN (${inTipos}))` : '');
  const FPed = tipos.length ? ` AND EXISTS (SELECT 1 FROM ${I} ix JOIN ${PR} px ON px.Codigo = ix.Produto WHERE ix.Numero = p.Numero AND RTRIM(ISNULL(px.Tipo, '')) IN (${inTipos}))` : '';
  // estoque vem em unidades; a venda é na unidade do cadastro (ex.: caixa com 25) → divide pelo fator
  const FATOR = 'COALESCE(NULLIF(pr.Unidades, 0), NULLIF(pr.QutUndEmb, 0), 1)';
  return {
    vendas: `SELECT p.Numero AS n, p.Data AS dp, ${DS} AS d, RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, CAST(p.CodOp AS int) AS op,
        CASE WHEN ${cheio('p.TeleOpera')} THEN 1 ELSE 0 END AS tele,
        RTRIM(i.Produto) AS p, i.Quant AS q, i.ValorTotal AS val, i.DescontoTotal AS des, i.CustoComer * i.Quant AS custo,
        i.ValorItem AS vi, i.PrecoMin AS pmin, i.ValorTotal * i.PerComis / 100.0 AS com, i.QuantConf AS qc, i.QuantUnid AS qu, i.QutUndPro AS fp,
        ISNULL(i.ICMSNItem, 0) + ISNULL(i.ValorPIS, 0) + ISNULL(i.ValorCOFIN, 0) AS imp, ISNULL(i.ICMSFItem, 0) AS icmsf
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE ${faturado} AND ${DS} BETWEEN @iniCarga AND @hoje AND ${equipe}${FP('i.Produto')}`,
    clientesCompras: `SELECT RTRIM(p.CodClFo) AS c, MIN(${DS}) AS pri, MAX(${DS}) AS ult,
        MAX(CASE WHEN ${DS} < @ini THEN ${DS} END) AS ultAntes
      FROM ${P} p ${venda}
      WHERE ${faturado} AND ${DS} >= @ini24 AND ${equipe}${FPed}
      GROUP BY RTRIM(p.CodClFo)`,
    historico: `SELECT YEAR(${DS}) AS a, MONTH(${DS}) AS m, RTRIM(p.Vendedor) AS v, SUM(i.ValorTotal) AS val
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE ${faturado} AND ${DS} >= @ini24 AND ${equipe}${FP('i.Produto')}
      GROUP BY YEAR(${DS}), MONTH(${DS}), RTRIM(p.Vendedor)`,
    abertos: `SELECT p.Numero AS n, p.Data AS d, RTRIM(p.Situacao) AS s, RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, CAST(p.CodOp AS int) AS op,
        SUM(i.ValorTotal) AS val, SUM(i.DescontoTotal) AS des
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND p.DataSai IS NULL AND NOT (${temNF}) AND p.Data >= DATEADD(day, -60, @hoje) AND ${equipe}${FP('i.Produto')}
      GROUP BY p.Numero, p.Data, RTRIM(p.Situacao), RTRIM(p.Vendedor), RTRIM(p.CodClFo), CAST(p.CodOp AS int)`,
    abertosItens: `SELECT RTRIM(i.Produto) AS p, SUM(i.Quant) AS q, COUNT(DISTINCT p.Numero) AS n, SUM(i.ValorTotal) AS val
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND p.DataSai IS NULL AND NOT (${temNF}) AND p.Data >= DATEADD(day, -60, @hoje) AND ${equipe}${FP('i.Produto')}
      GROUP BY RTRIM(i.Produto)`,
    clientes: `SELECT RTRIM(c.Codigo) AS cod, c.Nome_Fanta AS fan, c.Razao AS raz, RTRIM(c.NroInsc) AS insc, ${cidCol('c')} AS cid, RTRIM(c.EstEndEnt) AS uf, ${CID ? `(SELECT TOP 1 RTRIM(ci.CodigoIBGE) FROM ${CID} ci WHERE ci.Estado = c.EstEndEnt AND ci.Codigo = c.CidEndEnt)` : 'NULL'} AS ibge, ${baiCol('c')} AS bai,
        RTRIM(c.Categoria) AS cat, RTRIM(c.TipoPDV) AS pdv, c.LimPerCred AS lim, c.PrazoMedio AS prz, c.DataCada AS dc,
        RTRIM(c.MotBloqVnd) AS blq, v.Equipe AS eq, RTRIM(v.Vendedor) AS ven, ${colunaRoteiro()} AS seqHoje, ${colunaDiasRoteiro()} AS rotDias
      FROM ${C} c
      CROSS APPLY (VALUES ('1', c.Vendedor1), ('2', c.Vendedor2), ('3', c.Vendedor3), ('4', c.Vendedor4), ('5', c.Vendedor5)) v(Equipe, Vendedor)
      WHERE ${cheio('v.Vendedor')} AND NOT (${cheio('c.Motivo_Des')}) AND (@equipe IS NULL OR v.Equipe = @equipe)`,
    vendedores: `SELECT RTRIM(Codigo) AS cod, Nome AS nome, Nome_Guer AS guerra, RTRIM(Situacao) AS sit, RTRIM(Cargo) AS cargo, RTRIM(CPF) AS cpf FROM ${V}`,
    produtos: `SELECT RTRIM(pr.Codigo) AS cod, pr.Descricao AS des, RTRIM(pr.Categoria) AS cat, RTRIM(pr.Familia) AS fam, RTRIM(pr.Fabricante) AS fab,
        e.QuantDisp / ${FATOR} AS disp, e.DemaDiaria / ${FATOR} AS dd, ${FATOR} AS fat, RTRIM(pr.Unid) AS un, e.QuantDisp AS dispUnid, pr.QutUndFor AS packFor, RTRIM(pr.UnidFor) AS unFor, pr.Fator_HL AS fhl
      FROM ${PR} pr LEFT JOIN ${E} e ON e.Produto = pr.Codigo${tipos.length ? ` WHERE RTRIM(ISNULL(pr.Tipo, '')) IN (${inTipos})` : ''}`,
    receber: `SELECT RTRIM(Codigo) AS c, RTRIM(Vendedor) AS v, DataEmi AS de, DataVen AS dv, ValPre AS val, Protestado AS prot FROM ${R}`,
    devolucoes: `SELECT RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, CAST(p.CodRet AS int) AS mot, SUM(i.ValorTotal) AS val
      FROM ${P} p JOIN ${O} o ON ${OK} = p.CodOp AND ${OK} IN {TD} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND p.Data BETWEEN @ini AND @hoje AND ${equipe}${FP('i.Produto')}
      GROUP BY RTRIM(p.Vendedor), RTRIM(p.CodClFo), CAST(p.CodRet AS int)`,
    bonificacoes: `SELECT p.Numero AS n, ${DS} AS d, RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, CAST(p.CodOp AS int) AS op, RTRIM(i.Produto) AS p, i.Quant AS q, i.ValorTotal AS val, i.CustoComer * i.Quant AS custo
      FROM ${P} p JOIN ${O} o ON ${OK} = p.CodOp AND ${OK} IN {TB} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND (p.DataSai IS NOT NULL OR ${temNF}) AND ${DS} BETWEEN @ini AND @hoje AND ${equipe}${FP('i.Produto')}`,
    devItens: `SELECT p.Data AS d, RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, RTRIM(i.Produto) AS p, SUM(i.ValorTotal) AS val
      FROM ${P} p JOIN ${O} o ON ${OK} = p.CodOp AND ${OK} IN {TD} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND p.Data BETWEEN @ini AND @hoje AND ${equipe}${FP('i.Produto')}
      GROUP BY p.Data, RTRIM(p.Vendedor), RTRIM(p.CodClFo), RTRIM(i.Produto)`,
    devolucoesPed: `SELECT p.Numero AS n, p.Data AS d, RTRIM(p.Vendedor) AS v, RTRIM(p.CodClFo) AS c, CAST(p.CodRet AS int) AS mot, SUM(i.ValorTotal) AS val, COUNT(*) AS itens
      FROM ${P} p JOIN ${O} o ON ${OK} = p.CodOp AND ${OK} IN {TD} JOIN ${I} i ON i.Numero = p.Numero
      WHERE p.Situacao NOT IN {SC} AND p.Data BETWEEN @ini AND @hoje AND ${equipe}${FP('i.Produto')}
      GROUP BY p.Numero, p.Data, RTRIM(p.Vendedor), RTRIM(p.CodClFo), CAST(p.CodRet AS int)`,
    operacoes: `SELECT ${extras.joinOp === 'codop' ? 'o.CodOp' : 'TRY_CAST(o.Codigo AS int)'} AS cod, Operacao AS nome, RTRIM(TipoOp) AS tipo, PerDescMax AS dmax,
        Prazo01 AS p1, Prazo02 AS p2, Prazo03 AS p3, Prazo04 AS p4, Prazo05 AS p5, Prazo06 AS p6,
        Prazo07 AS p7, Prazo08 AS p8, Prazo09 AS p9, Prazo10 AS p10, Prazo11 AS p11, Prazo12 AS p12
      FROM ${O} o`,
    // mesmo período do ano anterior (comparativo por vendedor e por fabricante)
    anoAntVend: `SELECT RTRIM(p.Vendedor) AS v, SUM(i.ValorTotal) AS val, COUNT(DISTINCT p.Numero) AS ped, COUNT(DISTINCT p.CodClFo) AS cli
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE ${faturado} AND ${DS} BETWEEN @aaIni AND @aaFim AND ${equipe}${FP('i.Produto')}
      GROUP BY RTRIM(p.Vendedor)`,
    anoAntFab: `SELECT RTRIM(pr.Fabricante) AS fab, SUM(i.ValorTotal) AS val, COUNT(DISTINCT p.CodClFo) AS cli
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero LEFT JOIN ${PR} pr ON pr.Codigo = i.Produto
      WHERE ${faturado} AND ${DS} BETWEEN @aaIni AND @aaFim AND ${equipe}${FP('i.Produto')}
      GROUP BY RTRIM(pr.Fabricante)`,
    // agenda de visitas do período (tabela ClientesVisitas, se existir)
    visitas: extras.visitas ? `SELECT RTRIM(cv.Cliente) AS c, RTRIM(cv.Equipe) AS eq, RTRIM(cv.Setor) AS setor, cv.DataAgenda AS da, cv.Situacao AS sit,
        RTRIM(cv.Motivo) AS mot, cv.DataVisita AS dv, CONVERT(varchar(19), cv.DataVisita, 120) AS dvh, cv.Latitude AS lat, cv.Longitude AS lon, RTRIM(cv.Rota) AS rota
      FROM ${br(extras.visitas)} cv
      WHERE cv.DataAgenda BETWEEN @ini AND @hoje AND (@equipe IS NULL OR cv.Equipe = @equipe)` : null,
    // pedidos feitos no celular (pré-venda) com o ponto GPS de onde o vendedor estava
    prevendas: extras.prevendas ? `SELECT RTRIM(pv.Codigo) AS c, RTRIM(pv.Vendedor) AS v, RTRIM(pv.Setor) AS setor, RTRIM(pv.Equipe) AS eq, pv.Data AS d, pv.DataVisita AS dv,
        RTRIM(pv.HoraVisita) AS hora, pv.Latitude AS lat, pv.Longitude AS lon, RTRIM(pv.Pedido) AS ped, RTRIM(pv.Ano) + '-' + RTRIM(pv.Numero) AS pv
      FROM ${br(extras.prevendas)} pv
      WHERE pv.Data BETWEEN @ini AND @hoje AND (@equipe IS NULL OR pv.Equipe = @equipe)` : null,
    // ruptura: o que o vendedor lançou na pré-venda × o que ficou no pedido
    ruptPv: extras.prevendas ? `SELECT RTRIM(pv.Ano) + '-' + RTRIM(pv.Numero) AS pv, RTRIM(pv.Pedido) AS n, pv.Data AS d, RTRIM(pv.Vendedor) AS v, RTRIM(pv.Setor) AS setor, RTRIM(pv.Equipe) AS eq,
        RTRIM(pv.Codigo) AS c, RTRIM(pi.Produto) AS p, SUM(pi.Quant) AS q, SUM(ISNULL(pi.QuantUnid, 0)) AS qu, MAX(pi.Preco) AS preco
      FROM ${br(extras.prevendas)} pv JOIN ${br(extras.prevendas + 'Itens')} pi ON pi.Ano = pv.Ano AND pi.Numero = pv.Numero
      WHERE pv.Data BETWEEN @ini AND @hoje AND (@equipe IS NULL OR pv.Equipe = @equipe)${FP('pi.Produto')}
      GROUP BY RTRIM(pv.Ano), RTRIM(pv.Numero), RTRIM(pv.Pedido), pv.Data, RTRIM(pv.Vendedor), RTRIM(pv.Setor), RTRIM(pv.Equipe), RTRIM(pv.Codigo), RTRIM(pi.Produto)` : null,
    ruptPed: extras.prevendas ? `SELECT RTRIM(i.Numero) AS n, RTRIM(i.Produto) AS p, SUM(i.Quant) AS q, SUM(ISNULL(i.QuantUnid, 0)) AS qu, SUM(ISNULL(i.QuantConf, 0)) AS qc
      FROM ${I} i JOIN ${P} p ON p.Numero = i.Numero
      WHERE p.Situacao NOT IN {SC} AND RTRIM(p.Numero) IN (SELECT RTRIM(pv.Pedido) FROM ${br(extras.prevendas)} pv WHERE pv.Data BETWEEN @ini AND @hoje AND ISNULL(pv.Pedido, '') <> '')
      GROUP BY RTRIM(i.Numero), RTRIM(i.Produto)` : null,
    // situação de cada pedido: nota (no pedido ou em NFsClientes) e carga acertada (Cargas.Situacao = 'A')
    statusPed: extras.nfClientes ? `SELECT RTRIM(p.Numero) AS n, RTRIM(p.Carga) AS carga,
        COALESCE(NULLIF(NULLIF(LTRIM(RTRIM(p.NroNF)), ''), '0'),
          (SELECT TOP 1 RTRIM(nf.NroNF) FROM ${br(extras.nfClientes)} nf WHERE RTRIM(nf.Pedido) = RTRIM(p.Numero) AND ISNULL(LTRIM(RTRIM(nf.NroNF)), '') NOT IN ('', '0'))) AS nf,
        ${extras.cargas ? `(SELECT TOP 1 RTRIM(cg.Situacao) FROM ${br(extras.cargas)} cg WHERE RTRIM(cg.Carga) = RTRIM(p.Carga) AND ISNULL(LTRIM(RTRIM(p.Carga)), '') <> '' ORDER BY ABS(DATEDIFF(day, cg.Data, ISNULL(p.DataSai, p.Data))), cg.Data DESC)` : 'NULL'} AS sitCarga,
        ${extras.cargas ? `(SELECT TOP 1 cg.Data FROM ${br(extras.cargas)} cg WHERE RTRIM(cg.Carga) = RTRIM(p.Carga) AND ISNULL(LTRIM(RTRIM(p.Carga)), '') <> '' ORDER BY ABS(DATEDIFF(day, cg.Data, ISNULL(p.DataSai, p.Data))), cg.Data DESC)` : 'NULL'} AS dataCarga,
        ${extras.cargas ? `(SELECT TOP 1 cg.DataAcerto FROM ${br(extras.cargas)} cg WHERE RTRIM(cg.Carga) = RTRIM(p.Carga) AND ISNULL(LTRIM(RTRIM(p.Carga)), '') <> '' ORDER BY ABS(DATEDIFF(day, cg.Data, ISNULL(p.DataSai, p.Data))), cg.Data DESC)` : 'NULL'} AS dataAcerto
      FROM ${P} p
      WHERE (${DS} BETWEEN @iniCarga AND @hoje OR p.Data >= DATEADD(day, -60, @hoje)) AND ${equipe}` : null,
    // ponto cadastrado de cada cliente
    geoClientes: extras.geoClientes ? `SELECT RTRIM(g.Cliente) AS c, g.Latitude AS lat, g.Longitude AS lon FROM ${br(extras.geoClientes)} g WHERE g.Latitude IS NOT NULL AND g.Latitude <> 0` : null,
    // detalhe de um cliente
    cliHistorico: `SELECT YEAR(${DS}) AS a, MONTH(${DS}) AS m, SUM(i.ValorTotal) AS val
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE ${faturado} AND RTRIM(p.CodClFo) = @cli AND ${DS} >= @ini12${FP('i.Produto')}
      GROUP BY YEAR(${DS}), MONTH(${DS})`,
    cliItens: `SELECT p.Numero AS n, ${DS} AS d, RTRIM(p.Vendedor) AS v, RTRIM(i.Produto) AS p, i.Quant AS q, i.ValorTotal AS val, i.DescontoTotal AS des, CAST(p.CodOp AS int) AS op
      FROM ${P} p ${venda} JOIN ${I} i ON i.Numero = p.Numero
      WHERE ${faturado} AND RTRIM(p.CodClFo) = @cli AND ${DS} >= @ini12${FP('i.Produto')}`,
    cliReceber: `SELECT DocPag AS doc, DataEmi AS de, DataVen AS dv, ValPre AS val, NroNF AS nf, Protestado AS prot FROM ${R} WHERE RTRIM(Codigo) = @cli`,
    cliCadastro: `SELECT RTRIM(Codigo) AS cod, Nome_Fanta AS fan, Razao AS raz, Tel AS tel, email, ${cidCol('cc')} AS cid, ${baiCol('cc')} AS bai,
        RTRIM(Categoria) AS cat, RTRIM(TipoPDV) AS pdv, LimPerCred AS lim, PrazoMedio AS prz, DataCada AS dc, RTRIM(MotBloqVnd) AS blq,
        RTRIM(Vendedor1) AS v1, RTRIM(Vendedor2) AS v2, RTRIM(Vendedor3) AS v3, RTRIM(Vendedor4) AS v4, RTRIM(Vendedor5) AS v5
      FROM ${C} cc WHERE RTRIM(cc.Codigo) = @cli`,
  };
}

/** Datas do período. ini = "De" (sem ele: dia 1º do mês de "Até"); hoje = "Até". */
function datas(hoje, iniP) {
  const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const h = new Date(hoje + 'T00:00:00');
  const iniMes = new Date(h.getFullYear(), h.getMonth(), 1);
  const ini = iniP && /^\d{4}-\d{2}-\d{2}$/.test(iniP) && iniP <= hoje ? iniP : f(iniMes);
  const i0 = new Date(ini + 'T00:00:00');
  const ini3 = f(new Date(i0.getFullYear(), i0.getMonth() - 3, i0.getDate()));          // 3 meses antes do início (médias)
  const dias = Math.round((h - i0) / 86400000) + 1;
  // período anterior de mesmo tamanho (só para períodos de até ~3 meses: mais que isso pesaria demais no banco)
  const antIni = dias <= 93 ? f(new Date(i0.getFullYear(), i0.getMonth(), i0.getDate() - dias)) : null;
  return {
    hoje, ini, ini3, antIni, iniCarga: antIni && antIni < ini3 ? antIni : ini3,
    aaIni: f(new Date(i0.getFullYear() - 1, i0.getMonth(), i0.getDate())), aaFim: f(new Date(h.getFullYear() - 1, h.getMonth(), h.getDate())),
    ini12: f(new Date(iniMes.getFullYear(), iniMes.getMonth() - 11, 1)),
    ini24: f(new Date(iniMes.getFullYear(), iniMes.getMonth() - 23, 1)),
  };
}

/** Dia da semana no formato do SeqVis (1..7), conforme a configuração. */
function diaRoteiro(hoje, primeiro) {
  const js = new Date(hoje + 'T00:00:00').getDay();         // 0 = domingo
  return primeiro === 'segunda' ? (js === 0 ? 7 : js) : js + 1;
}

async function rodar(p, texto, codigos, params, nome = '') {
  try { return await rodar0(p, texto, codigos, params); }
  catch (e) { e.message = `[consulta ${nome}] ${e.message}`; throw e; }
}
async function rodar0(p, texto, codigos, params) {
  const req = p.request();
  for (const [k, [tipo, v]] of Object.entries(params)) req.input(k, sql[tipo], v);
  const nums = (l) => '(' + ((l || []).map(Number).filter(Number.isFinite).join(', ') || '-999999') + ')';   // só números: vão direto no texto
  const q = texto.replace('{TV}', nums(codigos.opVenda)).replace('{TD}', nums(codigos.opDevolucao)).replace('{TB}', nums(codigos.opBonificacao)).replace(/\{SC\}/g, () => lista(req, 'sc' + Math.random().toString(36).slice(2, 6), codigos.situacaoCancelado));
  return (await req.query(q)).recordset;
}

// Classifica as operações pelo nome (ex.: "VENDA BOLETO 28" = venda, "DEVOLUÇÃO" = devolução,
// "BONIFICAÇÃO", "TROCA", "TRANSFERÊNCIA" = fora das vendas). Assim ninguém precisa informar código nenhum.
const RX_DEVOL = /DEVOL/i;
const RX_FORA = /BONIF|TROCA|TRANSF|REMESSA|AMOSTRA|BRINDE|CONSIGN|COMODATO|DOA[CÇ]|ENTRADA|COMPRA|ACERTO|AJUSTE|PERDA|AVARIA|CONSUMO|USO E|RETORNO|DEMONSTR|CANCEL|ESTORNO|INVENT|SIMPLES FAT|BAIXA|CESTA|CAUTELA|OUTRAS SA|SA[IÍ]DA DE PRODU|N[AÃ]O USAR|FUNCION|KIT /i;
// venda só quando o nome/natureza diz que é venda ou forma de pagamento; operação sem nome fica de fora
const RX_VENDA = /VENDA|VENDIDO|BOLETO|PIX|DINHEIRO|DEP[OÓ]SITO|CART[AÃ]O|CHEQUE|[AÀ] VISTA|A PRAZO|FATURAD/i;
// Se o supervisor marcou tipos de operação (TipoOp) nas Configurações, vale o que ele marcou.
// Sem marcação: pelo nome ("VENDA BOLETO" = venda, "DEVOLUÇÃO" = devolução, "BONIFICAÇÃO" = bonificação).
const RX_BONIF = /BONIF/i;
/** Para que serve cada tipo de operação marcado: D/DEVOL... = devolução, B/BONIF... = bonificação, o resto = venda. */
function papelTipo(tipo, nomes) {
  const t = String(tipo || '').trim().toUpperCase();
  const ns = (nomes || []).filter(Boolean);
  const maioria = (rx) => ns.length > 0 && ns.filter((n) => rx.test(n)).length * 2 > ns.length;
  if (t === 'D' || maioria(RX_DEVOL)) return 'devolucao';
  if (t === 'B' || maioria(RX_BONIF)) return 'bonificacao';
  return 'venda';
}
/** Tipos marcados nas Configurações → grupos venda, bonificação e devolução (pelo papel de cada tipo). */
function gruposDosTipos(ops, marcados) {
  const g = { venda: [], bonificacao: [], devolucao: [] };
  for (const t of marcados || []) g[papelTipo(t, ops.filter((o) => String(o.tipo || '').trim() === t).map((o) => o.nome))].push(t);
  return g;
}
function classificarOperacoes(ops, tiposVenda = [], tiposBonif = [], tiposDevol = []) {
  const venda = [], devolucao = [], bonificacao = [], fora = [];
  tiposVenda = tiposVenda || []; tiposBonif = tiposBonif || []; tiposDevol = tiposDevol || [];
  // algum tipo marcado: só os marcados entram (sem marcação = automático pelo nome)
  const porTipo = tiposVenda.length + tiposBonif.length + tiposDevol.length > 0;
  for (const o of ops) {
    const cod = Number(String(o.cod).trim()); if (!Number.isFinite(cod)) continue;
    const nome = String(o.nome || '').trim(), tipo = String(o.tipo || '').trim();
    if (porTipo ? tiposDevol.includes(tipo) : RX_DEVOL.test(nome)) devolucao.push(cod);
    else if (porTipo ? tiposBonif.includes(tipo) : RX_BONIF.test(nome)) bonificacao.push(cod);
    else if (porTipo) (tiposVenda.includes(tipo) ? venda : fora).push(cod);
    else if (!nome || RX_FORA.test(nome) || !RX_VENDA.test(nome)) fora.push(cod);
    else venda.push(cod);
  }
  return { venda, devolucao, bonificacao, fora };
}
// Tabelas auxiliares do ATIVO: se existirem, dão nome às coisas sem ninguém digitar nada.
const VERSAO_CALIBRACAO = 12;   // subir quando calibrar passar a ler algo novo (ex.: fabricantes)
const precisaCalibrar = (k) => !k.opVenda || !k.opVenda.length || !k.extras || k.versaoCalibracao !== VERSAO_CALIBRACAO
  || !k.calibradoEm || Date.now() - new Date(k.calibradoEm).getTime() > 24 * 3600 * 1000;
const AUX = {
  equipes: 'Equipes', categorias: 'Categorias de Produto', fabricantes: 'Fabricantes', familias: 'Famílias de Produtos', motivos: 'Motivos de Retorno',
  feriados: 'Feriados', situacoesVend: 'PessoalSituacoes', setores: 'Equipes de Vendas', bairros: 'Bairros', metas: 'painel_metas', metasCat: 'painel_metas_categoria',
  visitas: 'ClientesVisitas', motivosNaoCompra: 'MotivosNaoCompra', prevendas: 'Prevendas', geoClientes: 'URPClientesGeolocalizacao', nfClientes: 'NFsClientes', cargas: 'Cargas',
};
async function tentar(p, q) { try { return (await p.request().query(q)).recordset; } catch { return null; } }

// ---------- VENCIMENTO dos produtos: tabela de sublocais (um registro por produto, com a data de vencimento) ----------
// Os nomes são descobertos no banco (o ATIVO diferencia maiúsculas): tabela parecida com "Sublocais",
// coluna do produto e coluna de vencimento. Se houver coluna de quantidade, usa só os registros com saldo.
async function vencimentosDoBanco(p) {
  const cols = await tentar(p, `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS tipo FROM INFORMATION_SCHEMA.COLUMNS
    WHERE REPLACE(REPLACE(REPLACE(UPPER(TABLE_NAME), ' ', ''), '-', ''), '_', '') LIKE '%SUBLOCA%' ORDER BY TABLE_NAME, ORDINAL_POSITION`);
  // no ATIVO a tabela é [Sub-locais] (com hífen); ignora as de conferência (ex.: Sub-locaisChecagem)
  const norm = (t) => String(t).replace(/[\s\-_]/g, '').toUpperCase();
  const okCols = (cols || []).filter((r) => r && r.t && r.c && /SUBLOCA/.test(norm(r.t)))
    .sort((a, b) => (/CHECAGEM|CONFER/.test(norm(a.t)) ? 1 : 0) - (/CHECAGEM|CONFER/.test(norm(b.t)) ? 1 : 0) || norm(a.t).length - norm(b.t).length);
  if (!okCols.length) return { achou: false, motivo: 'tabela de sublocais não encontrada' };
  const porT = new Map(); for (const r of okCols) { const l = porT.get(r.t) || []; l.push(r); porT.set(r.t, l); }
  const ehData = (x) => /date|time/i.test(String(x.tipo || ''));
  const acha = (l, nomes) => { for (const n of nomes) { const c = l.find((x) => x.c.toUpperCase() === n); if (c) return c.c; } return null; };
  let esc = null;
  for (const [t, l] of porT) {
    if (/CHECAGEM|CONFER/.test(norm(t))) continue;
    const venc = acha(l, ['DATAVENC', 'VENCIMENTO', 'DTVENC', 'DATAVENCIMENTO', 'VALIDADE']) || (l.find((x) => ehData(x) && /VENC/i.test(x.c)) || l.find((x) => ehData(x) && /VALID/i.test(x.c)) || {}).c;
    const prod = acha(l, ['PRODUTO', 'CODPRODUTO', 'CODPROD', 'COD_PRODUTO', 'CODIGOPRODUTO']);
    if (venc && prod) { esc = { t, venc, prod, qtd: acha(l, ['QUANT', 'QUANTIDADE', 'SALDO', 'ESTOQUE', 'QTDE', 'QTD', 'DISPONIVEL']), lote: acha(l, ['LOTE', 'NROLOTE', 'NUMLOTE', 'NUMEROLOTE', 'CODLOTE']), local: acha(l, ['SUBLOCAL', 'LOCAL', 'CODSUBLOCAL', 'CODIGO', 'IDLOCAL']), bloco: acha(l, ['BLOCO']), nivel: acha(l, ['NIVEL']), numero: acha(l, ['NUMERO']) }; break; }
  }
  if (!esc) return { achou: false, motivo: 'tabela sem coluna de produto/vencimento', tabelas: [...porT.keys()] };
  // cada registro = um lote/vencimento do produto (só os com saldo, quando a tabela tem quantidade)
  const q = `SELECT TOP 300000 RTRIM(s.${br(esc.prod)}) AS p, s.${br(esc.venc)} AS venc${esc.qtd ? `, s.${br(esc.qtd)} AS q` : ''}${esc.lote ? `, RTRIM(CAST(s.${br(esc.lote)} AS varchar(40))) AS lote` : ''}${esc.local && esc.local !== esc.lote ? `, RTRIM(CAST(s.${br(esc.local)} AS varchar(20)))${[esc.bloco, esc.nivel, esc.numero].filter(Boolean).map((c) => ` + ' ' + RTRIM(CAST(s.${br(c)} AS varchar(10)))`).join('')} AS local` : ''}
    FROM ${br(esc.t)} s WHERE s.${br(esc.venc)} IS NOT NULL AND s.${br(esc.venc)} > '1901-01-01'`;
  const rs = await tentar(p, q);
  if (!rs) return { achou: false, motivo: 'falha ao ler a tabela', ...esc };
  const m = new Map();
  for (const r of rs) {
    if (!r.p || !r.venc) continue;
    const k = String(r.p).trim(); const o = m.get(k) || { lotes: [] };
    o.lotes.push({ venc: new Date(r.venc).toISOString().slice(0, 10), q: r.q === undefined ? null : Number(r.q) || 0, lote: r.lote || '', local: r.local || '' });
    m.set(k, o);
  }
  for (const o of m.values()) {
    o.lotes.sort((a, b) => (a.venc < b.venc ? -1 : 1));
    const comSaldo = o.lotes.filter((x) => x.q === null || x.q > 0), ref = comSaldo.length ? comSaldo : o.lotes;   // a data da lista: dos lotes com saldo (se houver)
    o.proximo = ref[0].venc; o.ultimo = ref[ref.length - 1].venc;
  }
  // estoque físico = soma de todos os sub-locais do produto (com ou sem vencimento)
  if (esc.qtd) {
    const tot = await tentar(p, `SELECT RTRIM(s.${br(esc.prod)}) AS p, SUM(s.${br(esc.qtd)}) AS q FROM ${br(esc.t)} s GROUP BY RTRIM(s.${br(esc.prod)})`);
    for (const r of tot || []) { if (!r.p) continue; const k = String(r.p).trim(); const o = m.get(k) || { lotes: [] }; o.total = Number(r.q) || 0; m.set(k, o); }
  }
  return { achou: true, ...esc, mapa: m };
}

async function calibrar(p, c) {
  const O = br(c.tabelas.operacao), P = br(c.tabelas.pedido);
  // qual coluna do cadastro de operações bate com o CodOp do pedido?
  const ult = `(SELECT DATEADD(day, -180, MAX(Data)) FROM ${P})`;
  const porCodigo = await tentar(p, `SELECT COUNT(*) AS n FROM ${P} p JOIN ${O} o ON TRY_CAST(o.Codigo AS int) = p.CodOp WHERE p.Data >= ${ult}`);
  const porCodOp = await tentar(p, `SELECT COUNT(*) AS n FROM ${P} p JOIN ${O} o ON o.CodOp = p.CodOp WHERE p.Data >= ${ult}`);
  const nC = porCodigo ? Number(porCodigo[0].n) : 0, nO = porCodOp ? Number(porCodOp[0].n) : 0;
  const joinOp = nO > nC ? 'codop' : 'codigo';
  const ops = (await p.request().query(`SELECT RTRIM(CAST(${joinOp === 'codop' ? 'CodOp' : 'Codigo'} AS varchar(10))) AS cod, RTRIM(Operacao) AS nome, RTRIM(ISNULL(Natureza, '')) AS nat, RTRIM(ISNULL(TipoOp, '')) AS tipo FROM ${O}`)).recordset
    .map((o) => ({ cod: o.cod, nome: `${o.nome} ${o.nat}`, tipo: o.tipo }));
  const gr = gruposDosTipos(ops, c.codigos.filtroTipoOp);
  const k = classificarOperacoes(ops, gr.venda, gr.bonificacao, gr.devolucao);
  const cod = { versaoCalibracao: VERSAO_CALIBRACAO, opVenda: k.venda, opDevolucao: k.devolucao, opBonificacao: k.bonificacao, opFora: k.fora, opNomes: Object.fromEntries(ops.map((o) => [String(o.cod).trim(), o.nome.trim()])), calibradoEm: new Date().toISOString() };

  const mapa = (rs) => (rs && rs.length ? Object.fromEntries(rs.map((r) => [String(r.c).trim(), String(r.n || '').trim()]).filter(([a, b]) => a && b)) : null);
  const eq = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Nome) AS n FROM ${br(AUX.equipes)}`));
  const cat = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Categ_Prod) AS n FROM ${br(AUX.categorias)}`));
  const mot = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Motivo_Ret) AS n FROM ${br(AUX.motivos)}`));
  const fabBruto = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Nome) AS n FROM ${br(AUX.fabricantes)}`));
  const fab = fabBruto ? Object.fromEntries(Object.entries(fabBruto).map(([k2, n]) => [config.normCod(k2), n])) : null;
  const fam = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Descricao) AS n FROM ${br(AUX.familias)}`));
  const fer = await tentar(p, `SELECT CONVERT(char(10), Data, 23) AS d FROM ${br(AUX.feriados)} WHERE Data >= DATEADD(year, -3, GETDATE())`);
  const sit = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Descricao) AS n FROM ${br(AUX.situacoesVend)}`));
  const temBairros = !!(await tentar(p, `SELECT TOP 0 Estado, Cidade, Codigo, Nome FROM ${br(AUX.bairros)}`));
  const temCidades = !!(await tentar(p, 'SELECT TOP 0 Estado, Codigo, Nome FROM [Cidades]'));
  const temSetores = !!(await tentar(p, `SELECT TOP 0 Equipe, Codigo, Vendedor FROM ${br(AUX.setores)}`));
  const temMetas = !!(await tentar(p, `SELECT TOP 0 Ano, Mes, Vendedor, Faturamento FROM ${br(AUX.metas)}`));
  const temVisitas = !!(await tentar(p, `SELECT TOP 0 Cliente, Equipe, Setor, DataAgenda, Situacao, Motivo, DataVisita FROM ${br(AUX.visitas)}`));
  const temPrevendas = !!(await tentar(p, `SELECT TOP 0 Codigo, Vendedor, Setor, Equipe, Data, DataVisita, HoraVisita, Latitude, Longitude, Pedido, Ano, Numero FROM ${br(AUX.prevendas)}`));
  const temGeoCli = !!(await tentar(p, `SELECT TOP 0 Cliente, Latitude, Longitude FROM ${br(AUX.geoClientes)}`));
  const temNfCli = !!(await tentar(p, `SELECT TOP 0 Pedido, NroNF, Carga FROM ${br(AUX.nfClientes)}`));
  const temCargas = !!(await tentar(p, `SELECT TOP 0 Carga, Situacao FROM ${br(AUX.cargas)}`));
  const mnc = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Descricao) AS n FROM ${br(AUX.motivosNaoCompra)}`));
  const tpdv = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(TipoPDV) AS n FROM [Tipos de PDV]`));   // canal do cliente
  const catCli = mapa(await tentar(p, `SELECT RTRIM(Codigo) AS c, RTRIM(Categoria) AS n FROM [Categorias]`));   // categoria do cliente
  if (tpdv) cod.tiposPdv = tpdv;
  if (catCli) cod.categoriasCli = catCli;
  if (mnc) cod.motivosNaoCompra = mnc;
  const temMetasCat = !!(await tentar(p, `SELECT TOP 0 Ano, Mes, Categoria, Faturamento FROM ${br(AUX.metasCat)}`));
  if (eq) cod.equipes = eq;
  if (cat) cod.categorias = cat;
  if (mot) cod.motivosDevolucao = mot;
  if (fab) cod.fabricantes = fab;
  if (fam) cod.familias = fam;
  if (fer && fer.length) cod.feriados = fer.map((r) => String(r.d).slice(0, 10));
  // situações de vendedor: "ATIVO" se existir; senão, todas menos as de inativo/desligado; sem a tabela, sem filtro
  if (sit) {
    const ativos = Object.entries(sit).filter(([, n]) => /^ATIV/i.test(n)).map(([c2]) => c2);
    const naoInativos = Object.entries(sit).filter(([, n]) => !/INATIV|DESLIG|DEMIT|AFAST|BLOQ|EXCLU|CANCEL/i.test(n)).map(([c2]) => c2);
    cod.vendedorAtivo = ativos.length ? ativos : naoInativos;
  } else cod.vendedorAtivo = [];
  cod.extras = { joinOp, setores: temSetores ? AUX.setores : null, bairros: temBairros ? AUX.bairros : null, cidades: temCidades ? 'Cidades' : null, metas: temMetas ? AUX.metas : null, metasCat: temMetasCat ? AUX.metasCat : null, visitas: temVisitas ? AUX.visitas : null, prevendas: temPrevendas ? AUX.prevendas : null, geoClientes: temGeoCli ? AUX.geoClientes : null, nfClientes: temNfCli ? AUX.nfClientes : null, cargas: temCargas ? AUX.cargas : null };

  const atual = config.ler(); atual.codigos = { ...atual.codigos, ...cod };
  // tabelas: a padrão do ATIVO vale quando existe (ex.: dbo.Contas a Receber em vez de ContasReceberConsolidados)
  for (const [id, padrao] of Object.entries(config.PADRAO.tabelas)) {
    if (atual.tabelas[id] !== padrao && await tentar(p, `SELECT TOP 0 * FROM ${br(padrao)}`)) atual.tabelas[id] = padrao;
  }
  config.gravar(atual);
  return cod;
}

/** Metas gravadas no banco (tabelas painel_metas*), no mesmo formato do metas.json. */
async function metasDoBanco(p, extras, hoje) {
  const out = {};
  const desde = Number(hoje.slice(0, 4)) * 100 + Number(hoje.slice(5, 7)) - 100;   // ~13 meses
  if (extras.metas) {
    const rs = await tentar(p, `SELECT Ano AS a, Mes AS m, RTRIM(Vendedor) AS v, Faturamento AS fat, PositivacaoPct AS posit, Mix AS mix, ClientesNovos AS novos, MargemPct AS margem
      FROM ${br(extras.metas)} WHERE Ano * 100 + Mes >= ${desde}`) || [];
    for (const r of rs) {
      const k = `${r.a}-${String(r.m).padStart(2, '0')}`;
      const o = (out[k] = out[k] || { vendedores: {}, categorias: {} });
      const m = {}; for (const f of ['fat', 'posit', 'mix', 'novos', 'margem']) if (r[f] !== null && r[f] !== undefined) m[f] = Number(r[f]);
      o.vendedores[config.normCod(r.v)] = m;
    }
  }
  if (extras.metasCat) {
    const rs = await tentar(p, `SELECT Ano AS a, Mes AS m, RTRIM(Categoria) AS c, Faturamento AS fat FROM ${br(extras.metasCat)} WHERE Ano * 100 + Mes >= ${desde}`) || [];
    for (const r of rs) { const k = `${r.a}-${String(r.m).padStart(2, '0')}`; (out[k] = out[k] || { vendedores: {}, categorias: {} }).categorias[r.c] = Number(r.fat); }
  }
  return out;
}

/** Carteira: no ATIVO, Clientes.Vendedor1..5 guarda o SETOR do cliente em cada equipe.
 *  A tabela "Equipes de Vendas" (Equipe, Codigo = setor, Vendedor) diz quem atende o setor. */
async function setoresDoBanco(p, extras) {
  if (!extras || !extras.setores) return null;
  const rs = await tentar(p, `SELECT RTRIM(Equipe) AS eq, RTRIM(Codigo) AS setor, RTRIM(Vendedor) AS ven FROM ${br(extras.setores)}`);
  if (!rs || !rs.length) return null;
  const m = new Map();
  for (const r of rs) if (r.ven) m.set(`${String(r.eq).trim()}|${config.normCod(r.setor)}`, config.normCod(r.ven));
  return m;
}
function registrarCarteira(base, setores) {
  try {   // diagnóstico: códigos da carteira, a quem foram ligados e os que ficaram sem vendedor
    const cad = new Set(base.vendedores.map((v) => v.cod));
    const porCod = new Map();
    for (const c of base.clientes) { const k = `${c.eq}|${c.setor}`; const o = porCod.get(k) || { equipe: c.eq, codigo: c.setor, vendedor: c.ven, noPessoal: cad.has(c.ven), clientes: 0 }; o.clientes++; porCod.set(k, o); }
    require('fs').writeFileSync(require('path').join(config.PASTA_DADOS, 'diagnostico' + config.sufixo() + '-carteira.json'), JSON.stringify({
      quando: new Date().toISOString(), tabelaSetores: !!setores, setoresCadastrados: setores ? setores.size : 0,
      carteira: [...porCod.values()].sort((a, b) => b.clientes - a.clientes),
    }, null, 2));
  } catch { /* sem arquivo */ }
}

/** Tudo o que o painel precisa para o mês de `hoje` (e equipe, se informada). */
async function carregarBase({ hoje, equipe, ini }) {
  let c = config.ler();
  const p = await conectar(c);
  if (precisaCalibrar(c.codigos)) { await calibrar(p, c); c = config.ler(); }
  const T = textos(c.tabelas, { ...c.codigos.extras, tiposProduto: tiposProdutoDe(c) }), D = datas(hoje, ini), k = c.codigos;
  const par = {
    hoje: ['Date', D.hoje], ini: ['Date', D.ini], iniCarga: ['Date', D.iniCarga], ini24: ['Date', D.ini24],
    equipe: ['VarChar', equipe || null], dia: ['Int', diaRoteiro(hoje, k.diaSemana1)],
    aaIni: ['Date', D.aaIni], aaFim: ['Date', D.aaFim],
  };
  const [vendas, clientesCompras, historico, abertos, abertosItens, clientes, vendedores, produtos, receber, devolucoes, operacoes] = await Promise.all(
    ['vendas', 'clientesCompras', 'historico', 'abertos', 'abertosItens', 'clientes', 'vendedores', 'produtos', 'receber', 'devolucoes', 'operacoes']
      .map((n) => rodar(p, T[n], k, par, n)),
  );
  // partes que não podem derrubar o painel: se falharem, a seção some
  const opcional = async (n) => { if (!T[n]) return null; try { return await rodar(p, T[n], k, par, n); } catch (e) { registrarFalha(n, e); return null; } };
  const [anoAntVend, anoAntFab, visitas, bonificacoes, devolucoesPed, prevendas, geoClientes, ruptPv, ruptPed, statusPed, devItens] = await Promise.all(['anoAntVend', 'anoAntFab', 'visitas', 'bonificacoes', 'devolucoesPed', 'prevendas', 'geoClientes', 'ruptPv', 'ruptPed', 'statusPed', 'devItens'].map(opcional));
  const base = normalizar({ vendas, clientesCompras, historico, abertos, abertosItens, clientes, vendedores, produtos, receber, devolucoes, operacoes,
    anoAntVend: anoAntVend || [], anoAntFab: anoAntFab || [], visitas: visitas || [], bonificacoes: bonificacoes || [], devolucoesPed: devolucoesPed || [], prevendas: prevendas || [], geoClientes: geoClientes || [], ruptPv: ruptPv || [], ruptPed: ruptPed || [], statusPed: statusPed || [], devItens: devItens || [] });
  base.temRuptura = !!ruptPv;
  base.temGps = !!(prevendas || (visitas && c.codigos.extras && c.codigos.extras.visitas));
  base.temAnoAnterior = !!anoAntVend; base.temVisitas = !!visitas;
  const setores = await setoresDoBanco(p, c.codigos.extras);
  for (const pv of [...base.prevendas, ...base.ruptPv]) {   // pré-venda sem vendedor: pelo setor
    if (!pv.v) { const st = config.normCod(pv.setor); pv.v = setores && setores.has(`${String(pv.eq).trim()}|${st}`) ? setores.get(`${String(pv.eq).trim()}|${st}`) : st; }
  }
  for (const vi of base.visitas) {   // setor da agenda → vendedor
    vi.setor = config.normCod(vi.setor);
    vi.ven = setores && setores.has(`${String(vi.eq).trim()}|${vi.setor}`) ? setores.get(`${String(vi.eq).trim()}|${vi.setor}`) : vi.setor;
  }
  registrarDiagnosticoNovo(base);
  for (const cl of base.clientes) {   // setor → vendedor (sem a tabela ou sem cadastro, fica o código)
    cl.setor = cl.ven;
    if (setores && setores.has(`${String(cl.eq).trim()}|${cl.ven}`)) cl.ven = setores.get(`${String(cl.eq).trim()}|${cl.ven}`);
  }
  registrarCarteira(base, setores);
  base.metasBanco = await metasDoBanco(p, c.codigos.extras || {}, hoje);
  {   // nomes das categorias de cliente lidos a cada carga (a calibração pode ser antiga e não ter as categorias novas)
    const r = await tentar(p, 'SELECT RTRIM(Codigo) AS c, RTRIM(Categoria) AS n FROM [Categorias]');
    base.nomesCatCli = {}; for (const x of r || []) if (x && x.c && x.n) base.nomesCatCli[String(x.c).trim()] = String(x.n).trim();
  }
  try {   // vencimento de cada produto (tabela de sublocais)
    const vc = await vencimentosDoBanco(p);
    base.temVencimento = !!vc.achou;
    if (vc.achou) for (const pr of base.produtos) { const v = vc.mapa.get(String(pr.cod).trim()); if (v) { if (v.lotes.length) { pr.venc = v.ultimo; pr.vencProx = v.proximo; pr.lotes = v.lotes; } if (v.total !== undefined) pr.estUnid = v.total; } }
    require('fs').writeFileSync(require('path').join(config.PASTA_DADOS, 'diagnostico' + config.sufixo() + '-vencimento.json'),
      JSON.stringify({ quando: new Date().toISOString(), achou: vc.achou, motivo: vc.motivo || null, tabela: vc.t || null, colProduto: vc.prod || null, colVencimento: vc.venc || null, colQuantidade: vc.qtd || null, colLote: vc.lote || null, colLocal: vc.local || null,
        produtosComVencimento: vc.mapa ? vc.mapa.size : 0, tabelasVistas: vc.tabelas || null }, null, 1));
  } catch (e) { registrarFalha('vencimento', e); }
  try {   // produtos vendidos que não acharam o cadastro (aparecem sem descrição)
    const cad = new Set(base.produtos.map((x) => x.cod));
    const sem = [...new Set(base.vendas.map((x) => x.p))].filter((x) => !cad.has(x));
    require('fs').writeFileSync(require('path').join(config.PASTA_DADOS, 'diagnostico' + config.sufixo() + '-produtos.json'), JSON.stringify({
      quando: new Date().toISOString(), produtosNoCadastro: base.produtos.length, produtosVendidos: new Set(base.vendas.map((x) => x.p)).size,
      semCadastro: sem.length, exemplos: sem.slice(0, 30), exemplosCadastro: base.produtos.slice(0, 10).map((x) => ({ cod: x.cod, des: x.des })),
      estoque: base.produtos.filter((x) => x.dispUnid).slice(0, 15).map((x) => ({ cod: x.cod, des: x.des, unidade: x.un, fator: x.fat, estoqueEmUnidades: x.dispUnid, estoqueNaUnidadeDeVenda: x.disp })),
    }, null, 2));
  } catch { /* sem arquivo */ }
  return base;
}

async function carregarCliente({ hoje, cliente }) {
  let c = config.ler();
  const p = await conectar(c);
  if (precisaCalibrar(c.codigos)) { await calibrar(p, c); c = config.ler(); }
  const T = textos(c.tabelas, { ...c.codigos.extras, tiposProduto: tiposProdutoDe(c) }), D = datas(hoje), k = c.codigos;
  const par = { cli: ['VarChar', String(cliente)], ini12: ['Date', D.ini12] };
  const [historico, itens, receber, cadastro] = await Promise.all(['cliHistorico', 'cliItens', 'cliReceber', 'cliCadastro'].map((n) => rodar(p, T[n], k, par, n)));
  const det = normalizar({ historico, itens, receber, cadastro });
  const setores = await setoresDoBanco(p, c.codigos.extras);
  if (setores) for (const cd of det.cadastro) for (let i = 1; i <= 5; i++) { const k2 = `${i}|${cd['v' + i]}`; if (cd['v' + i] && setores.has(k2)) cd['v' + i] = setores.get(k2); }
  return det;
}

function registrarFalha(n, e) {
  try { require('fs').appendFileSync(require('path').join(config.PASTA_DADOS, 'erros.log'), `${new Date().toLocaleString('pt-BR')}  [${n}] ${e.message}\r\n`); } catch { /* sem log */ }
}
/** O que existe no cadastro para os filtros das Configurações: tipos de produto e de operação, com exemplos. */
async function opcoesFiltros() {
  const c = config.ler();
  const p = await conectar(c);
  const PR = br(c.tabelas.produto), O = br(c.tabelas.operacao);
  const prod = (await p.request().query(`SELECT t, COUNT(*) AS n, MAX(CASE WHEN rn = 1 THEN des END) AS e1, MAX(CASE WHEN rn = 2 THEN des END) AS e2, MAX(CASE WHEN rn = 3 THEN des END) AS e3
    FROM (SELECT RTRIM(ISNULL(pr.Tipo, '')) AS t, RTRIM(pr.Descricao) AS des, ROW_NUMBER() OVER (PARTITION BY RTRIM(ISNULL(pr.Tipo, '')) ORDER BY pr.Codigo) AS rn FROM ${PR} pr) x
    GROUP BY t ORDER BY COUNT(*) DESC`)).recordset;
  const ops = (await p.request().query(`SELECT RTRIM(ISNULL(o.TipoOp, '')) AS t, RTRIM(o.Operacao) AS nome FROM ${O} o`)).recordset;
  const porTipo = new Map();
  for (const o of ops) { const k = String(o.t || '').trim(); const l = porTipo.get(k) || []; l.push(String(o.nome || '').trim()); porTipo.set(k, l); }
  return {
    tiposProduto: prod.map((r) => ({ cod: String(r.t || '').trim(), n: Number(r.n) || 0, exemplos: [r.e1, r.e2, r.e3].filter(Boolean).map((x) => String(x).trim()) })),
    tiposOp: [...porTipo.entries()].map(([t, l]) => ({ cod: t, n: l.length, papel: papelTipo(t, l), exemplos: l.filter(Boolean).slice(0, 6) })).sort((a, b) => b.n - a.n),
    marcados: { tiposProduto: tiposProdutoDe(c), tiposOp: c.codigos.filtroTipoOp || [] }, raioGps: c.codigos.raioGps || 300,
  };
}

/** Retrato dos campos novos (corte e visitas) para conferir o significado no banco real. */
function registrarDiagnosticoNovo(base) {
  try {
    const qc = { semValor: 0, zero: 0, igual: 0, menor: 0, maior: 0 };
    for (const x of base.vendas) { if (x.qc === null || x.qc === undefined) qc.semValor++; else if (x.qc === 0) qc.zero++; else if (x.qc === x.q) qc.igual++; else if (x.qc < x.q) qc.menor++; else qc.maior++; }
    const sit = {}, mot = {}; let comData = 0;
    for (const v of base.visitas) { sit[v.sit] = (sit[v.sit] || 0) + 1; if (v.mot) mot[v.mot] = (mot[v.mot] || 0) + 1; if (v.dv) comData++; }
    require('fs').writeFileSync(require('path').join(config.PASTA_DADOS, 'diagnostico' + config.sufixo() + '-novos.json'), JSON.stringify({
      quando: new Date().toISOString(), quantConf: qc, visitas: { linhas: base.visitas.length, comDataVisita: comData, porSituacao: sit, porMotivo: mot, exemplos: base.visitas.slice(0, 15) },
      anoAnterior: base.anoAntVend.length,
      unidades: { exemplosItens: base.vendas.slice(0, 12).map((x) => ({ produto: x.p, Quant: x.q, QuantUnid: x.qu, QutUndPro: x.fp })),
        exemplosProdutos: base.produtos.filter((x) => x.packFor || x.fhl).slice(0, 12).map((x) => ({ cod: x.cod, unid: x.un, Unidades: x.fat, unidFor: x.unFor, QutUndFor: x.packFor, Fator_HL: x.fhl })),
        ruptura: { linhasPreVenda: (base.ruptPv || []).length, linhasPedido: (base.ruptPed || []).length, exemplos: (base.ruptPv || []).slice(0, 8) } },
      situacaoPedidos: (base.statusPed || []).slice().sort((a, b) => (String(b.n) > String(a.n) ? 1 : -1)).slice(0, 40).map((x) => ({ pedido: x.n, nota: x.nf, carga: x.carga, dataCarga: x.dataCarga, situacaoCarga: x.sitCarga, dataAcerto: x.dataAcerto })),
      gps: { prevendas: (base.prevendas || []).length, prevendasComPonto: (base.prevendas || []).filter((x) => x.lat && x.lon).length, visitasComPonto: base.visitas.filter((x) => x.lat && x.lon).length,
        clientesComPonto: (base.geoClientes || []).length, exemplos: (base.prevendas || []).slice(0, 8) },
    }, null, 2));
  } catch { /* sem arquivo */ }
}

/** Datas viram "AAAA-MM-DD" e números viram Number (o driver devolve Date e às vezes string). */
function normalizar(obj) {
  const iso = (d) => (d instanceof Date ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` : d);
  for (const k of Object.keys(obj)) {
    obj[k] = (obj[k] || []).map((r) => {
      const o = {};
      for (const [c, v] of Object.entries(r)) o[c] = v instanceof Date ? iso(v) : (typeof v === 'string' ? v.trim() : v);
      // números (no cadastro de produtos "des" é a DESCRIÇÃO, não o desconto: não vira número)
      for (const c of ['val', 'des', 'custo', 'vi', 'pmin', 'com', 'q', 'qc', 'lim', 'disp', 'dd', 'dmax', 'cli', 'itens', 'lat', 'lon', 'fat', 'dispUnid', 'estUnid', 'qu', 'fp', 'packFor', 'preco', 'fhl']) {
        if (c === 'des' && k === 'produtos') continue;
        if (o[c] !== undefined && o[c] !== null) o[c] = Number(o[c]);
      }
      // vendedor e fabricante: mesmo código em todas as tabelas ("012" no pedido = "12" no Pessoal)
      for (const c of ['v', 'ven', 'fab', 'v1', 'v2', 'v3', 'v4', 'v5']) if (o[c] !== undefined && o[c] !== null) o[c] = config.normCod(o[c]);
      if (k === 'vendedores' && o.cod !== undefined) { o.codigo = String(o.cod).trim(); o.cod = config.normCod(o.cod); }   // codigo = como está no ATIVO (ex.: 012)
      // produto: código fica como no ATIVO (6 caracteres, ex.: 000629)
      return o;
    });
  }
  return obj;
}

// Colunas que identificam cada tabela do ATIVO (todas precisam existir na tabela).
const ASSINATURAS = {
  pedido: ['Numero', 'DataSai', 'CodClFo', 'CodOp', 'Equipe', 'Vendedor', 'Situacao'],
  item: ['Numero', 'Produto', 'Quant', 'ValorItem', 'ValorTotal', 'DescontoTotal', 'CustoComer'],
  produto: ['Codigo', 'Descricao', 'Categoria', 'CustoComer', 'PrecoMin'],
  cliente: ['Codigo', 'Nome_Fanta', 'Razao', 'Vendedor1', 'SeqVis11', 'LimPerCred'],
  vendedor: ['Codigo', 'Nome', 'Situacao', 'Cargo', 'Nome_Guer'],
  estoque: ['Produto', 'QuantDisp', 'QuantPed', 'DemaDiaria'],
  receber: ['Codigo', 'DocPag', 'DataVen', 'ValPre', 'Vendedor'],
  operacao: ['Codigo', 'TipoOp', 'Prazo01', 'PerDescMax'],
};

/** Escolhe, para cada tabela do painel, a tabela do banco que tem todas as colunas (desempate: menos colunas sobrando, depois mais linhas). */
function escolherTabelas(colunas, linhas) {
  const porTab = new Map();
  for (const x of colunas) {
    const k = x.s + '.' + x.t;
    if (!porTab.has(k)) porTab.set(k, { nome: k, cols: new Set(), total: x.total || 0 });
    porTab.get(k).cols.add(String(x.col).toLowerCase());
  }
  const out = {};
  for (const [id, ass] of Object.entries(ASSINATURAS)) {
    const cand = [...porTab.values()].filter((t) => config.IDENT.test(t.nome) && ass.every((c) => t.cols.has(c.toLowerCase())))
      .map((t) => ({ nome: t.nome, linhas: linhas.get(t.nome.toLowerCase()) || 0, sobra: t.total - ass.length }))
      .sort((a, b) => (b.linhas > 0) - (a.linhas > 0) || b.linhas - a.linhas);
    out[id] = { escolhida: cand[0] ? cand[0].nome : '', opcoes: cand.slice(0, 5) };
  }
  return out;
}

/** Confere as tabelas configuradas; a que não existir é procurada no banco pelas colunas. */
async function descobrirTabelas() {
  const c = config.ler();
  const p = await conectar(c);
  const todas = [...new Set(Object.values(ASSINATURAS).flat())];
  const lista = todas.map((x) => `'${x}'`).join(',');
  const rc = await p.request().query(`
    SELECT c.TABLE_SCHEMA AS s, c.TABLE_NAME AS t, c.COLUMN_NAME AS col,
           (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS c2 WHERE c2.TABLE_SCHEMA = c.TABLE_SCHEMA AND c2.TABLE_NAME = c.TABLE_NAME) AS total
    FROM INFORMATION_SCHEMA.COLUMNS c
    WHERE c.COLUMN_NAME IN (${lista})`);
  const rl = await p.request().query(`
    SELECT s.name AS s, o.name AS t, SUM(pt.rows) AS n
    FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
    JOIN sys.partitions pt ON pt.object_id = o.object_id AND pt.index_id IN (0, 1)
    WHERE o.type = 'U' GROUP BY s.name, o.name`);
  const linhas = new Map(rl.recordset.map((x) => [(x.s + '.' + x.t).toLowerCase(), Number(x.n) || 0]));
  const achou = escolherTabelas(rc.recordset, linhas);
  const novas = {};
  for (const [id, a] of Object.entries(achou)) {
    // ordem: a tabela padrão do ATIVO (ex.: dbo.Pedidos) → a que já estava configurada → a achada pelas colunas
    const existe = async (nome) => { if (!nome) return false; try { await p.request().query(`SELECT TOP 0 * FROM ${br(nome)}`); return true; } catch { return false; } };
    const padrao = config.PADRAO.tabelas[id], atual = c.tabelas[id];
    novas[id] = (await existe(padrao)) ? padrao : (await existe(atual)) ? atual : (a.escolhida || padrao);
    a.usada = novas[id];
  }
  config.salvar({ tabelas: novas });
  return achou;
}

async function testarConexao() {
  let c = config.ler();
  const p = await conectar(c);
  const r = await p.request().query('SELECT DB_NAME() AS banco, @@VERSION AS versao');
  let achou = null;
  if (Object.values(c.tabelas).some((t) => !t)) { achou = await descobrirTabelas(); c = config.ler(); }
  const faltando = [];
  for (const [nome, tab] of Object.entries(c.tabelas)) {
    if (!tab) { faltando.push(`${nome}: não informada`); continue; }
    try { await p.request().query(`SELECT TOP 0 * FROM ${br(tab)}`); } catch (e) { faltando.push(`${nome} (${tab}): ${e.message}`); }
  }
  return { banco: r.recordset[0].banco, problemas: faltando, tabelas: c.tabelas, achou };
}

/** Contagens simples para mostrar, depois do Conectar, se cada parte tem dado (e até que data vai o banco). */
async function diagnostico(hoje) {
  const c = config.ler();
  const p = await conectar(c);
  const t = c.tabelas, k = c.codigos;
  const nums = (l) => '(' + ((l || []).map(Number).filter(Number.isFinite).join(', ') || '-999999') + ')';
  const testes = {
    pedidos: `SELECT COUNT(*) AS n, CONVERT(char(10), MAX(DataSai), 23) AS ult FROM ${br(t.pedido)}`,
    vendas: `SELECT COUNT(*) AS n, CONVERT(char(10), MAX(ISNULL(p.DataSai, p.Data)), 23) AS ult FROM ${br(t.pedido)} p WHERE CAST(p.CodOp AS int) IN ${nums(k.opVenda)} AND (p.DataSai IS NOT NULL OR ISNULL(NULLIF(NULLIF(LTRIM(RTRIM(CAST(p.NroNF AS varchar(60)))), ''), '0'), '') <> '')`,
    itens: `SELECT COUNT(*) AS n FROM ${br(t.item)}`,
    clientes: `SELECT COUNT(*) AS n FROM ${br(t.cliente)}`,
    vendedores: `SELECT COUNT(*) AS n FROM ${br(t.vendedor)}`,
    produtos: `SELECT COUNT(*) AS n FROM ${br(t.produto)}`,
    receber: `SELECT COUNT(*) AS n FROM ${br(t.receber)}`,
  };
  const out = {};
  await Promise.all(Object.entries(testes).map(async ([nome, q]) => {
    try { const r = (await p.request().query(q)).recordset[0]; out[nome] = { ok: true, n: Number(r.n) || 0, ult: r.ult ? String(r.ult).slice(0, 10) : null }; }
    catch (e) { out[nome] = { ok: false, erro: e.message }; }
  }));
  // retrato dos pedidos dos últimos 4 meses (para conferir as regras quando algum número não bater)
  const P = br(t.pedido), O = br(t.operacao);
  const ini4 = `(SELECT DATEADD(month, -4, MAX(Data)) FROM ${P})`;
  const OKc = (k.extras && k.extras.joinOp === 'codop') ? 'o.CodOp' : 'TRY_CAST(o.Codigo AS int)';
  const det = {
    porMes: await tentar(p, `SELECT CONVERT(char(7), Data, 23) AS mes, COUNT(*) AS pedidos, SUM(CASE WHEN DataSai IS NOT NULL THEN 1 ELSE 0 END) AS comDataSai,
        SUM(CASE WHEN ${'ISNULL(NULLIF(NULLIF(LTRIM(RTRIM(CAST(NroNF AS varchar(60)))), \'\'), \'0\'), \'\') <> \'\''} THEN 1 ELSE 0 END) AS comNF
      FROM ${P} WHERE Data >= ${ini4} GROUP BY CONVERT(char(7), Data, 23) ORDER BY 1`),
    porSituacao: await tentar(p, `SELECT RTRIM(Situacao) AS situacao, COUNT(*) AS pedidos, SUM(CASE WHEN DataSai IS NOT NULL THEN 1 ELSE 0 END) AS comDataSai FROM ${P} WHERE Data >= ${ini4} GROUP BY RTRIM(Situacao)`),
    porOperacao: await tentar(p, `SELECT CAST(p.CodOp AS int) AS codop, MAX(RTRIM(o.Operacao)) AS operacao, COUNT(*) AS pedidos FROM ${P} p LEFT JOIN ${O} o ON ${OKc} = p.CodOp WHERE p.Data >= ${ini4} GROUP BY CAST(p.CodOp AS int) ORDER BY 3 DESC`),
    porEquipe: await tentar(p, `SELECT RTRIM(Equipe) AS equipe, COUNT(*) AS pedidos FROM ${P} WHERE Data >= ${ini4} GROUP BY RTRIM(Equipe)`),
    regras: { opVenda: k.opVenda, opDevolucao: k.opDevolucao, opBonificacao: k.opBonificacao, opFora: k.opFora, extras: k.extras, situacaoCancelado: k.situacaoCancelado },
  };
  try { require('fs').writeFileSync(require('path').join(config.PASTA_DADOS, 'diagnostico.json'), JSON.stringify({ quando: new Date().toISOString(), contagens: out, ...det }, null, 2)); } catch { /* sem arquivo */ }
  const ult = out.vendas && out.vendas.ult;
  const atual = config.ler(); atual.ultimaVenda = ult || null; config.gravar(atual);
  return { ...out, ultimaVenda: ult || null, dadosAtrasados: !!ult && ult.slice(0, 7) < hoje.slice(0, 7) };
}

const conectarPublico = (c) => conectar(c);

module.exports = { papelTipo, gruposDosTipos, opcoesFiltros, normalizar, diagnostico, conectarPublico, calibrar, classificarOperacoes, carregarBase, carregarCliente, testarConexao, descobrirTabelas, escolherTabelas, ASSINATURAS, textos, datas, diaRoteiro };
