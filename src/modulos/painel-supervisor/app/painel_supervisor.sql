/* =====================================================================
   PAINEL DO SUPERVISOR DE VENDAS · consultas para SQL Server
   ---------------------------------------------------------------------
   Montado sobre as tabelas enviadas (pedido, itens, produtos, clientes,
   vendedores, estoque, contas a receber).

   COMO USAR
   1. Troque os nomes da seção 0 pelos nomes reais das tabelas.
   2. Confira os pontos marcados com  >>> CONFIRMAR  (códigos de situação,
      operação e equipe que não dá para deduzir só pela estrutura).
   3. Rode a seção 1 uma vez: cria as 3 tabelas que faltam no ERP
      (dias úteis, metas e produtos foco).
   4. As seções 2 em diante são as visões e consultas de cada bloco do painel.

   Valores em R$. Datas: @Hoje é hoje; o mês é o de @Hoje.
   ===================================================================== */


/* ---------------------------------------------------------------------
   0. NOMES DAS TABELAS  >>> TROQUE PELOS NOMES REAIS
   --------------------------------------------------------------------- */
-- CREATE SYNONYM dbo.P_PEDIDO     FOR dbo.<tabela de pedidos>;         -- Numero, Data, DataSai, Situacao, Vendedor, CodClFo, CodOp...
-- CREATE SYNONYM dbo.P_ITEM       FOR dbo.<tabela de itens do pedido>; -- Numero, Produto, Quant, ValorTotal, CustoComer...
-- CREATE SYNONYM dbo.P_PRODUTO    FOR dbo.<tabela de produtos>;        -- Codigo, Descricao, Categoria, Familia...
-- CREATE SYNONYM dbo.P_CLIENTE    FOR dbo.<tabela de clientes>;        -- Codigo, Nome_Fanta, Vendedor1..5, SeqVis11..57...
-- CREATE SYNONYM dbo.P_VENDEDOR   FOR dbo.<tabela de vendedores>;      -- Codigo, Nome, Situacao, Cargo
-- CREATE SYNONYM dbo.P_ESTOQUE    FOR dbo.<tabela de estoque>;         -- Produto, QuantDisp, DemaDiaria...
-- CREATE SYNONYM dbo.P_RECEBER    FOR dbo.<tabela de contas a receber>;-- Codigo, DataVen, ValPre...
-- CREATE SYNONYM dbo.P_OPERACAO   FOR dbo.<tabela de operações>;       -- Codigo, Operacao, TipoOp, Prazo01..12, PerDescMax...
GO


/* ---------------------------------------------------------------------
   1. TABELAS QUE O ERP NÃO TEM (criar uma vez)
   --------------------------------------------------------------------- */

-- Dias úteis: um registro por dia; Util = 0 em domingos, feriados e dias sem venda.
IF OBJECT_ID('dbo.painel_dias_uteis') IS NULL
CREATE TABLE dbo.painel_dias_uteis (
    Data date NOT NULL PRIMARY KEY,
    Util bit  NOT NULL
);
GO
-- Preenche 2025 a 2027 com segunda a sábado como útil (ajuste feriados depois com UPDATE).
IF NOT EXISTS (SELECT 1 FROM dbo.painel_dias_uteis)
BEGIN
    DECLARE @d date = '2025-01-01';
    WHILE @d <= '2027-12-31'
    BEGIN
        -- DATEDIFF a partir de uma segunda-feira conhecida: 6 = domingo (não depende de SET DATEFIRST)
        INSERT dbo.painel_dias_uteis (Data, Util)
        VALUES (@d, CASE WHEN DATEDIFF(day, '19000101', @d) % 7 = 6 THEN 0 ELSE 1 END);
        SET @d = DATEADD(day, 1, @d);
    END
END
GO
-- Exemplo de feriado: UPDATE dbo.painel_dias_uteis SET Util = 0 WHERE Data IN ('2026-12-25','2027-01-01');

-- Metas por vendedor e mês (pode ser importada da planilha de metas).
IF OBJECT_ID('dbo.painel_metas') IS NULL
CREATE TABLE dbo.painel_metas (
    Ano            smallint      NOT NULL,
    Mes            tinyint       NOT NULL,
    Vendedor       varchar(3)    NOT NULL,
    Faturamento    numeric(13,2) NOT NULL,
    PositivacaoPct numeric(5,2)  NULL,   -- ex.: 75.00 = 75% da carteira
    Mix            numeric(5,2)  NULL,   -- itens por pedido, ex.: 9.00
    ClientesNovos  smallint      NULL,
    MargemPct      numeric(5,2)  NULL,   -- ex.: 25.00
    PRIMARY KEY (Ano, Mes, Vendedor)
);
GO
-- Meta por categoria (opcional, para o bloco "Vendas por categoria").
IF OBJECT_ID('dbo.painel_metas_categoria') IS NULL
CREATE TABLE dbo.painel_metas_categoria (
    Ano smallint NOT NULL, Mes tinyint NOT NULL, Categoria char(3) NOT NULL,
    Faturamento numeric(13,2) NOT NULL,
    PRIMARY KEY (Ano, Mes, Categoria)
);
GO
-- Produtos foco da campanha do mês e meta de clientes que devem comprar cada um.
IF OBJECT_ID('dbo.painel_produtos_foco') IS NULL
CREATE TABLE dbo.painel_produtos_foco (
    Ano smallint NOT NULL, Mes tinyint NOT NULL, Produto char(6) NOT NULL,
    MetaClientes int NOT NULL,
    PRIMARY KEY (Ano, Mes, Produto)
);
GO


/* ---------------------------------------------------------------------
   2a. OPERAÇÕES: tipo, prazo médio e desconto máximo de cada operação
   O pedido guarda CodOp (número) e a tabela de operações guarda Codigo (texto):
   a ligação é feita pelo valor numérico.
   >>> CONFIRMAR: valores de TipoOp (qual letra é venda, bonificação, devolução,
       troca, transferência). Abaixo está assumido 'V' = venda e 'D' = devolução.
   --------------------------------------------------------------------- */
CREATE OR ALTER VIEW dbo.vw_painel_operacao AS
SELECT TRY_CAST(o.Codigo AS int) AS CodOp,
       o.Codigo, o.Operacao, o.TipoOp, o.FormaPag, o.PerDescMax, o.CodOpDevol, o.Estoque,
       prz.Parcelas,
       prz.PrazoMedio,                                         -- média dos prazos das parcelas (dias)
       CASE WHEN o.TipoOp = 'V' THEN 1 ELSE 0 END AS EhVenda,  -- >>> CONFIRMAR
       CASE WHEN o.TipoOp = 'D' THEN 1 ELSE 0 END AS EhDevolucao
FROM dbo.P_OPERACAO o
CROSS APPLY (
    SELECT COUNT(*) AS Parcelas,
           ISNULL(AVG(1.0 * x.Prazo), 0) AS PrazoMedio
    FROM (VALUES (o.Prazo01), (o.Prazo02), (o.Prazo03), (o.Prazo04), (o.Prazo05), (o.Prazo06),
                 (o.Prazo07), (o.Prazo08), (o.Prazo09), (o.Prazo10), (o.Prazo11), (o.Prazo12)) x(Prazo)
    WHERE x.Prazo > 0
) prz;
GO


/* ---------------------------------------------------------------------
   2. VISÃO BASE: cada item vendido e faturado
   Só entram operações de venda (pela tabela de operações).
   >>> CONFIRMAR
     - Situacao de pedido CANCELADO.
     - "Faturado" = tem NroNF e DataSai. DataSai é a data de faturamento/saída?
     - CustoComer do item é por unidade da mesma medida de Quant?
   --------------------------------------------------------------------- */
CREATE OR ALTER VIEW dbo.vw_painel_venda_item AS
SELECT
    p.Numero,
    p.Data                         AS DataPedido,
    p.DataSai                      AS DataFat,
    p.Equipe,
    p.Setor,
    p.Origem,
    p.Vendedor,
    p.TeleOpera,
    p.CodClFo                      AS Cliente,
    p.CodOp,
    i.Produto,
    pr.Categoria,
    pr.Familia,
    pr.Fabricante,
    i.Quant,
    i.ValorTotal                   AS Valor,
    i.DescontoTotal                AS Desconto,
    i.ValorTotal + i.DescontoTotal AS ValorCheio,
    i.CustoComer * i.Quant         AS Custo,
    i.ValorItem,
    i.PrecoMin,
    i.ValorTotal * i.PerComis / 100.0 AS Comissao,
    i.Promocao,
    o.Operacao,
    o.PrazoMedio,
    o.PerDescMax,
    CASE WHEN o.PrazoMedio = 0 THEN 'À vista' ELSE o.Operacao END AS Condicao
FROM dbo.P_PEDIDO  p
JOIN dbo.vw_painel_operacao o ON o.CodOp = p.CodOp AND o.EhVenda = 1
JOIN dbo.P_ITEM    i  ON i.Numero  = p.Numero
JOIN dbo.P_PRODUTO pr ON pr.Codigo = i.Produto
WHERE p.Situacao NOT IN ('C')        -- >>> CONFIRMAR: código de CANCELADO
  AND ISNULL(p.NroNF, '') <> ''
  AND p.DataSai IS NOT NULL;
GO

-- Devoluções (para o bloco financeiro). CodRet parece ser o motivo do retorno.
CREATE OR ALTER VIEW dbo.vw_painel_devolucao_item AS
SELECT p.Numero, p.Data, p.Vendedor, p.CodClFo AS Cliente, p.CodRet AS Motivo,
       i.Produto, i.ValorTotal AS Valor
FROM dbo.P_PEDIDO p
JOIN dbo.vw_painel_operacao o ON o.CodOp = p.CodOp AND o.EhDevolucao = 1
JOIN dbo.P_ITEM   i ON i.Numero = p.Numero
WHERE p.Situacao NOT IN ('C');
GO

-- Carteira: cada cliente com o vendedor de cada equipe (Vendedor1..5 = equipes 1..5).
-- >>> CONFIRMAR: Vendedor1..5 corresponde ao campo Equipe ('1'..'5') do pedido?
-- >>> CONFIRMAR: cliente ativo = Motivo_Des vazio?
CREATE OR ALTER VIEW dbo.vw_painel_carteira AS
SELECT c.Codigo AS Cliente, c.Nome_Fanta, c.Razao, c.Categoria, c.TipoPDV, c.Rede,
       c.CidEndEnt, c.BaiEndEnt, c.DataCada, c.LimPerCred, c.LimProCred, c.PrazoMedio,
       c.MotBloqVnd, v.Equipe, v.Vendedor
FROM dbo.P_CLIENTE c
CROSS APPLY (VALUES ('1', c.Vendedor1), ('2', c.Vendedor2), ('3', c.Vendedor3),
                    ('4', c.Vendedor4), ('5', c.Vendedor5)) v(Equipe, Vendedor)
WHERE ISNULL(v.Vendedor, '') <> ''
  AND ISNULL(c.Motivo_Des, '') = '';
GO

-- Roteiro planejado: SeqVis<equipe><dia> preenchido = cliente está no roteiro daquele dia.
-- >>> CONFIRMAR: o 2º dígito é o dia da semana (1 = domingo ou 1 = segunda?).
CREATE OR ALTER VIEW dbo.vw_painel_roteiro AS
SELECT c.Codigo AS Cliente, r.Equipe, r.DiaSemana, r.Sequencia,
       CASE r.Equipe WHEN '1' THEN c.Vendedor1 WHEN '2' THEN c.Vendedor2 WHEN '3' THEN c.Vendedor3
                     WHEN '4' THEN c.Vendedor4 ELSE c.Vendedor5 END AS Vendedor
FROM dbo.P_CLIENTE c
CROSS APPLY (VALUES
        ('1',1,c.SeqVis11), ('1',2,c.SeqVis12), ('1',3,c.SeqVis13), ('1',4,c.SeqVis14), ('1',5,c.SeqVis15),
        ('1',6,c.SeqVis16), ('1',7,c.SeqVis17), ('2',1,c.SeqVis21), ('2',2,c.SeqVis22), ('2',3,c.SeqVis23),
        ('2',4,c.SeqVis24), ('2',5,c.SeqVis25), ('2',6,c.SeqVis26), ('2',7,c.SeqVis27), ('3',1,c.SeqVis31),
        ('3',2,c.SeqVis32), ('3',3,c.SeqVis33), ('3',4,c.SeqVis34), ('3',5,c.SeqVis35), ('3',6,c.SeqVis36),
        ('3',7,c.SeqVis37), ('4',1,c.SeqVis41), ('4',2,c.SeqVis42), ('4',3,c.SeqVis43), ('4',4,c.SeqVis44),
        ('4',5,c.SeqVis45), ('4',6,c.SeqVis46), ('4',7,c.SeqVis47), ('5',1,c.SeqVis51), ('5',2,c.SeqVis52),
        ('5',3,c.SeqVis53), ('5',4,c.SeqVis54), ('5',5,c.SeqVis55), ('5',6,c.SeqVis56), ('5',7,c.SeqVis57)
    ) r(Equipe, DiaSemana, Sequencia)
WHERE ISNULL(r.Sequencia, '') <> ''
  AND ISNULL(c.Motivo_Des, '') = '';
GO


/* =====================================================================
   3. CONSULTAS DO PAINEL (cada uma alimenta um bloco)
   ===================================================================== */
DECLARE @Hoje date = CAST(GETDATE() AS date);
DECLARE @Ini  date = DATEFROMPARTS(YEAR(@Hoje), MONTH(@Hoje), 1);
DECLARE @Fim  date = EOMONTH(@Hoje);
DECLARE @Ini3 date = DATEADD(month, -3, @Ini);                       -- início dos 3 meses anteriores
DECLARE @DiasMes int     = (SELECT COUNT(*) FROM dbo.painel_dias_uteis WHERE Data BETWEEN @Ini AND @Fim  AND Util = 1);
DECLARE @DiasPassados int = (SELECT COUNT(*) FROM dbo.painel_dias_uteis WHERE Data BETWEEN @Ini AND @Hoje AND Util = 1);
DECLARE @PctMes numeric(9,6) = 1.0 * @DiasPassados / NULLIF(@DiasMes, 0);


/* 3.1 RANKING DA EQUIPE + RITMO + PROJEÇÃO + COMISSÃO ------------------ */
WITH venda AS (
    SELECT Vendedor,
           SUM(Valor)                         AS Realizado,
           COUNT(DISTINCT Numero)             AS Pedidos,
           COUNT(DISTINCT Cliente)            AS Positivados,
           SUM(Valor) - SUM(Custo)            AS MargemValor,
           SUM(Desconto)                      AS Desconto,
           SUM(ValorCheio)                    AS ValorCheio,
           SUM(Comissao)                      AS Comissao
    FROM dbo.vw_painel_venda_item
    WHERE DataFat BETWEEN @Ini AND @Hoje
    GROUP BY Vendedor
),
mix AS (   -- itens distintos por pedido, em média
    SELECT Vendedor, AVG(1.0 * Itens) AS Mix
    FROM (SELECT Vendedor, Numero, COUNT(DISTINCT Produto) AS Itens
          FROM dbo.vw_painel_venda_item WHERE DataFat BETWEEN @Ini AND @Hoje
          GROUP BY Vendedor, Numero) x
    GROUP BY Vendedor
),
carteira AS (SELECT Vendedor, COUNT(DISTINCT Cliente) AS Carteira FROM dbo.vw_painel_carteira GROUP BY Vendedor)
SELECT v.Codigo AS Vendedor, v.Nome,
       m.Faturamento                                         AS Meta,
       ISNULL(s.Realizado, 0)                                AS Realizado,
       ISNULL(s.Realizado, 0) / NULLIF(m.Faturamento, 0)     AS PctMeta,
       ISNULL(s.Realizado, 0) / NULLIF(@DiasPassados, 0) * @DiasMes AS Projecao,
       ISNULL(s.Realizado, 0) / NULLIF(m.Faturamento, 0) / NULLIF(@PctMes, 0) AS Ritmo,   -- >= 1 no ritmo
       (m.Faturamento - ISNULL(s.Realizado, 0)) / NULLIF(@DiasMes - @DiasPassados, 0)  AS NecessarioPorDia,
       s.Positivados, c.Carteira, 1.0 * s.Positivados / NULLIF(c.Carteira, 0) AS PctPositivacao,
       s.Realizado / NULLIF(s.Pedidos, 0)                    AS Ticket,
       x.Mix,
       s.MargemValor / NULLIF(s.Realizado, 0)                AS PctMargem,
       s.Desconto / NULLIF(s.ValorCheio, 0)                  AS PctDesconto,
       s.Comissao                                            AS ComissaoAteHoje,
       s.Comissao / NULLIF(@DiasPassados, 0) * @DiasMes      AS ComissaoProjetada
FROM dbo.P_VENDEDOR v
LEFT JOIN dbo.painel_metas m ON m.Vendedor = v.Codigo AND m.Ano = YEAR(@Hoje) AND m.Mes = MONTH(@Hoje)
LEFT JOIN venda    s ON s.Vendedor = v.Codigo
LEFT JOIN mix      x ON x.Vendedor = v.Codigo
LEFT JOIN carteira c ON c.Vendedor = v.Codigo
WHERE v.Situacao = 'A'          -- >>> CONFIRMAR: código de vendedor ativo
  AND v.Cargo = 'V'             -- >>> CONFIRMAR: código do cargo vendedor
ORDER BY Ritmo DESC;


/* 3.2 GRÁFICO DO MÊS: realizado acumulado por dia útil ------------------ */
SELECT d.Data,
       SUM(SUM(ISNULL(f.Valor, 0))) OVER (ORDER BY d.Data) AS Acumulado
FROM dbo.painel_dias_uteis d
LEFT JOIN dbo.vw_painel_venda_item f ON f.DataFat = d.Data
WHERE d.Data BETWEEN @Ini AND @Hoje AND d.Util = 1
GROUP BY d.Data
ORDER BY d.Data;


/* 3.3 HISTÓRICO DE 12 MESES (este ano e o anterior) --------------------- */
SELECT YEAR(DataFat) AS Ano, MONTH(DataFat) AS Mes, SUM(Valor) AS Faturamento
FROM dbo.vw_painel_venda_item
WHERE DataFat >= DATEADD(month, -23, @Ini)
GROUP BY YEAR(DataFat), MONTH(DataFat)
ORDER BY Ano, Mes;


/* 3.4 CLIENTES SEM COMPRAR POR FAIXA DE DIAS ---------------------------- */
WITH ultima AS (
    SELECT c.Cliente, c.Vendedor, MAX(f.DataFat) AS UltimaCompra
    FROM dbo.vw_painel_carteira c
    LEFT JOIN dbo.vw_painel_venda_item f ON f.Cliente = c.Cliente
    GROUP BY c.Cliente, c.Vendedor
)
SELECT CASE WHEN UltimaCompra IS NULL                         THEN 'nunca comprou'
            WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 30     THEN '0 a 30'
            WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 60     THEN '31 a 60'
            WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 90     THEN '61 a 90'
            WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 180    THEN '91 a 180'
            ELSE 'mais de 180' END AS Faixa,
       COUNT(*) AS Clientes
FROM ultima
GROUP BY CASE WHEN UltimaCompra IS NULL THEN 'nunca comprou'
              WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 30 THEN '0 a 30'
              WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 60 THEN '31 a 60'
              WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 90 THEN '61 a 90'
              WHEN DATEDIFF(day, UltimaCompra, @Hoje) <= 180 THEN '91 a 180'
              ELSE 'mais de 180' END;


/* 3.5 CLIENTES IMPORTANTES COMPRANDO MENOS (projeção do mês x média de 3 meses) */
WITH media3 AS (
    SELECT Cliente, SUM(Valor) / 3.0 AS Media3m
    FROM dbo.vw_painel_venda_item
    WHERE DataFat >= @Ini3 AND DataFat < @Ini
    GROUP BY Cliente
),
mes AS (
    SELECT Cliente, SUM(Valor) AS NoMes, MAX(DataFat) AS UltimoPedido
    FROM dbo.vw_painel_venda_item
    WHERE DataFat BETWEEN @Ini AND @Hoje
    GROUP BY Cliente
),
curva AS (   -- curva ABC pelo faturamento dos 3 meses: A até 80%, B até 95%
    SELECT Cliente, Media3m,
           SUM(Media3m) OVER (ORDER BY Media3m DESC ROWS UNBOUNDED PRECEDING) / SUM(Media3m) OVER () AS Acum
    FROM media3
)
SELECT TOP 20 c.Cliente, cl.Nome_Fanta, cl.CidEndEnt, cl.BaiEndEnt,
       CASE WHEN c.Acum <= 0.80 THEN 'A' WHEN c.Acum <= 0.95 THEN 'B' ELSE 'C' END AS Curva,
       c.Media3m,
       ISNULL(m.NoMes, 0) / NULLIF(@DiasPassados, 0) * @DiasMes AS ProjecaoMes,
       ISNULL(m.NoMes, 0) / NULLIF(@DiasPassados, 0) * @DiasMes / NULLIF(c.Media3m, 0) - 1 AS Variacao,
       m.UltimoPedido, cart.Vendedor
FROM curva c
JOIN dbo.P_CLIENTE cl ON cl.Codigo = c.Cliente
LEFT JOIN mes m ON m.Cliente = c.Cliente
OUTER APPLY (SELECT TOP 1 Vendedor FROM dbo.vw_painel_carteira k WHERE k.Cliente = c.Cliente) cart
WHERE c.Acum <= 0.95
ORDER BY (c.Media3m - ISNULL(m.NoMes, 0) / NULLIF(@DiasPassados, 0) * @DiasMes) DESC;


/* 3.6 VENDAS POR CATEGORIA x META ESPERADA ATÉ HOJE ---------------------- */
SELECT f.Categoria, SUM(f.Valor) AS Realizado, mc.Faturamento AS MetaMes,
       SUM(f.Valor) / NULLIF(mc.Faturamento * @PctMes, 0) AS PctEsperado
FROM dbo.vw_painel_venda_item f
LEFT JOIN dbo.painel_metas_categoria mc ON mc.Categoria = f.Categoria AND mc.Ano = YEAR(@Hoje) AND mc.Mes = MONTH(@Hoje)
WHERE f.DataFat BETWEEN @Ini AND @Hoje
GROUP BY f.Categoria, mc.Faturamento
ORDER BY Realizado DESC;


/* 3.7 PRODUTOS FOCO: clientes que compraram x meta ---------------------- */
SELECT pf.Produto, pr.Descricao, pf.MetaClientes,
       COUNT(DISTINCT f.Cliente) AS Clientes,
       1.0 * COUNT(DISTINCT f.Cliente) / NULLIF(pf.MetaClientes, 0) AS PctMeta,
       e.QuantDisp
FROM dbo.painel_produtos_foco pf
JOIN dbo.P_PRODUTO pr ON pr.Codigo = pf.Produto
LEFT JOIN dbo.vw_painel_venda_item f ON f.Produto = pf.Produto AND f.DataFat BETWEEN @Ini AND @Hoje
LEFT JOIN dbo.P_ESTOQUE e ON e.Produto = pf.Produto
WHERE pf.Ano = YEAR(@Hoje) AND pf.Mes = MONTH(@Hoje)
GROUP BY pf.Produto, pr.Descricao, pf.MetaClientes, e.QuantDisp;


/* 3.8 PRODUTOS: curva ABC, variação e cobertura de estoque -------------- */
WITH mes AS (
    SELECT Produto, SUM(Valor) AS NoMes, COUNT(DISTINCT Cliente) AS Clientes
    FROM dbo.vw_painel_venda_item WHERE DataFat BETWEEN @Ini AND @Hoje GROUP BY Produto
),
m3 AS (
    SELECT Produto, SUM(Valor) / 3.0 AS Media3m
    FROM dbo.vw_painel_venda_item WHERE DataFat >= @Ini3 AND DataFat < @Ini GROUP BY Produto
),
abc AS (
    SELECT Produto, NoMes, Clientes,
           SUM(NoMes) OVER (ORDER BY NoMes DESC ROWS UNBOUNDED PRECEDING) / SUM(NoMes) OVER () AS Acum
    FROM mes
)
SELECT a.Produto, pr.Descricao, pr.Categoria,
       CASE WHEN a.Acum <= 0.80 THEN 'A' WHEN a.Acum <= 0.95 THEN 'B' ELSE 'C' END AS Curva,
       a.NoMes,
       a.NoMes / NULLIF(@DiasPassados, 0) * @DiasMes / NULLIF(m3.Media3m, 0) - 1 AS VarVs3m,
       a.Clientes,
       e.QuantDisp,
       e.QuantDisp / NULLIF(e.DemaDiaria, 0) AS DiasCobertura,      -- DemaDiaria = demanda média diária
       CASE WHEN ISNULL(e.QuantDisp, 0) <= 0 THEN 'Ruptura'
            WHEN e.QuantDisp / NULLIF(e.DemaDiaria, 0) < 7 THEN 'Repor logo'
            ELSE 'Ok' END AS Situacao
FROM abc a
JOIN dbo.P_PRODUTO pr ON pr.Codigo = a.Produto
LEFT JOIN m3 ON m3.Produto = a.Produto
LEFT JOIN dbo.P_ESTOQUE e ON e.Produto = a.Produto
ORDER BY a.NoMes DESC;


/* 3.9 FUNIL E PEDIDOS PARADOS ------------------------------------------- */
-- >>> CONFIRMAR: o que significa cada código de Situacao (aberto, bloqueado crédito,
--     bloqueado preço, aguardando estoque, faturado, cancelado...).
SELECT p.Situacao, COUNT(DISTINCT p.Numero) AS Pedidos, SUM(i.ValorTotal) AS Valor
FROM dbo.P_PEDIDO p
JOIN dbo.P_ITEM i ON i.Numero = p.Numero
WHERE p.Data BETWEEN @Ini AND @Hoje AND p.CodOp IN (SELECT CodOp FROM dbo.vw_painel_operacao WHERE EhVenda = 1)
GROUP BY p.Situacao;

-- Pedidos em aberto ainda não faturados (carteira a faturar)
SELECT COUNT(DISTINCT p.Numero) AS Pedidos, SUM(i.ValorTotal) AS Valor
FROM dbo.P_PEDIDO p
JOIN dbo.P_ITEM i ON i.Numero = p.Numero
WHERE p.CodOp IN (SELECT CodOp FROM dbo.vw_painel_operacao WHERE EhVenda = 1) AND p.Situacao NOT IN ('C') AND ISNULL(p.NroNF, '') = '';

-- Itens faltando no estoque para pedidos em aberto
SELECT i.Produto, pr.Descricao, SUM(i.Quant) AS QuantPedida, e.QuantDisp,
       COUNT(DISTINCT i.Numero) AS Pedidos
FROM dbo.P_PEDIDO p
JOIN dbo.P_ITEM i ON i.Numero = p.Numero
JOIN dbo.P_PRODUTO pr ON pr.Codigo = i.Produto
LEFT JOIN dbo.P_ESTOQUE e ON e.Produto = i.Produto
WHERE p.CodOp IN (SELECT CodOp FROM dbo.vw_painel_operacao WHERE EhVenda = 1) AND p.Situacao NOT IN ('C') AND ISNULL(p.NroNF, '') = ''
GROUP BY i.Produto, pr.Descricao, e.QuantDisp
HAVING SUM(i.Quant) > ISNULL(e.QuantDisp, 0);


/* 3.10 PREÇO E MARGEM ---------------------------------------------------- */
-- Itens vendidos abaixo do preço mínimo do produto
SELECT Vendedor, COUNT(DISTINCT Numero) AS Pedidos, COUNT(*) AS Itens,
       SUM((PrecoMin - ValorItem) * Quant) AS ValorAbaixoDoMinimo
FROM dbo.vw_painel_venda_item
WHERE DataFat BETWEEN @Ini AND @Hoje AND PrecoMin > 0 AND ValorItem < PrecoMin
GROUP BY Vendedor;

-- Pedidos abaixo da margem mínima (18%: troque pelo valor da política)
SELECT Vendedor, COUNT(*) AS Pedidos, SUM(Valor) AS Valor
FROM (SELECT Vendedor, Numero, SUM(Valor) AS Valor, (SUM(Valor) - SUM(Custo)) / NULLIF(SUM(Valor), 0) AS Margem
      FROM dbo.vw_painel_venda_item WHERE DataFat BETWEEN @Ini AND @Hoje
      GROUP BY Vendedor, Numero) x
WHERE Margem < 0.18
GROUP BY Vendedor;


-- Desconto acima do máximo permitido na operação (PerDescMax), por vendedor
SELECT Vendedor,
       COUNT(DISTINCT Numero)                         AS PedidosAcima,
       SUM(Desconto)                                  AS DescontoConcedido,
       SUM(Desconto - ValorCheio * PerDescMax / 100.0) AS DescontoAlemDaPolitica
FROM (SELECT Vendedor, Numero, PerDescMax, SUM(Desconto) AS Desconto, SUM(ValorCheio) AS ValorCheio
      FROM dbo.vw_painel_venda_item WHERE DataFat BETWEEN @Ini AND @Hoje AND PerDescMax > 0
      GROUP BY Vendedor, Numero, PerDescMax) x
WHERE Desconto / NULLIF(ValorCheio, 0) * 100 > PerDescMax
GROUP BY Vendedor;


/* 3.10b PRAZO E CONDIÇÕES DE PAGAMENTO ----------------------------------- */
-- Prazo médio ponderado pelo valor vendido, por vendedor
SELECT Vendedor, SUM(Valor * PrazoMedio) / NULLIF(SUM(Valor), 0) AS PrazoMedioPonderado
FROM dbo.vw_painel_venda_item
WHERE DataFat BETWEEN @Ini AND @Hoje
GROUP BY Vendedor;

-- Participação de cada condição (operação) no faturamento do mês
SELECT Condicao, PrazoMedio, SUM(Valor) AS Valor,
       SUM(Valor) / NULLIF(SUM(SUM(Valor)) OVER (), 0) AS Participacao
FROM dbo.vw_painel_venda_item
WHERE DataFat BETWEEN @Ini AND @Hoje
GROUP BY Condicao, PrazoMedio
ORDER BY Valor DESC;

-- Vendas com prazo acima do padrão do cliente (Clientes.PrazoMedio)
SELECT f.Vendedor, COUNT(DISTINCT f.Numero) AS Pedidos, SUM(f.Valor) AS Valor
FROM dbo.vw_painel_venda_item f
JOIN dbo.P_CLIENTE c ON c.Codigo = f.Cliente
WHERE f.DataFat BETWEEN @Ini AND @Hoje AND c.PrazoMedio > 0 AND f.PrazoMedio > c.PrazoMedio
GROUP BY f.Vendedor;


/* 3.11 FINANCEIRO DA CARTEIRA (títulos em aberto) ----------------------- */
-- >>> CONFIRMAR: esta tabela guarda só títulos em aberto? (não tem data de pagamento)
SELECT r.Vendedor,
       SUM(r.ValPre)                                                           AS EmAberto,
       SUM(CASE WHEN r.DataVen <  @Hoje THEN r.ValPre ELSE 0 END)              AS Vencido,
       SUM(CASE WHEN DATEDIFF(day, r.DataVen, @Hoje) > 30 THEN r.ValPre ELSE 0 END) AS VencidoMais30,
       AVG(1.0 * DATEDIFF(day, r.DataEmi, r.DataVen))                          AS PrazoMedioDias,
       SUM(CASE WHEN r.Protestado = 1 THEN r.ValPre ELSE 0 END)                AS Protestado
FROM dbo.P_RECEBER r
GROUP BY r.Vendedor;

-- Crédito usado por cliente (para o detalhe do cliente)
SELECT c.Codigo, c.Nome_Fanta, c.LimPerCred AS Limite, SUM(r.ValPre) AS EmAberto,
       SUM(r.ValPre) / NULLIF(c.LimPerCred, 0) AS PctUsado,
       SUM(CASE WHEN r.DataVen < @Hoje THEN r.ValPre ELSE 0 END) AS Vencido
FROM dbo.P_CLIENTE c
JOIN dbo.P_RECEBER r ON r.Codigo = c.Codigo
GROUP BY c.Codigo, c.Nome_Fanta, c.LimPerCred;

-- Devoluções do mês por motivo
SELECT Motivo, SUM(Valor) AS Valor, COUNT(DISTINCT Numero) AS Notas
FROM dbo.vw_painel_devolucao_item
WHERE Data BETWEEN @Ini AND @Hoje
GROUP BY Motivo;


/* 3.12 ROTEIRO: clientes do roteiro de hoje que compraram --------------- */
-- DiaSemana: ajuste a conta abaixo depois de confirmar se 1 = domingo ou 1 = segunda.
DECLARE @DiaSemana int = (DATEDIFF(day, '19000101', @Hoje) % 7) + 2;   -- segunda = 2 ... domingo = 8
IF @DiaSemana = 8 SET @DiaSemana = 1;                                   -- domingo = 1 (padrão 1 = domingo)
SELECT r.Vendedor,
       COUNT(DISTINCT r.Cliente) AS NoRoteiroHoje,
       COUNT(DISTINCT CASE WHEN p.Numero IS NOT NULL THEN r.Cliente END) AS ComPedidoHoje
FROM dbo.vw_painel_roteiro r
LEFT JOIN dbo.P_PEDIDO p ON p.CodClFo = r.Cliente AND p.Data = @Hoje AND p.CodOp IN (SELECT CodOp FROM dbo.vw_painel_operacao WHERE EhVenda = 1)
WHERE r.DiaSemana = @DiaSemana
GROUP BY r.Vendedor;


/* 3.13 CLIENTES NOVOS E REATIVADOS NO MÊS ------------------------------- */
WITH primeira AS (
    SELECT Cliente, MIN(DataFat) AS PrimeiraCompra FROM dbo.vw_painel_venda_item GROUP BY Cliente
),
compras AS (
    SELECT f.Cliente, f.Vendedor, MIN(f.DataFat) AS PrimeiraNoMes
    FROM dbo.vw_painel_venda_item f WHERE f.DataFat BETWEEN @Ini AND @Hoje
    GROUP BY f.Cliente, f.Vendedor
)
SELECT c.Vendedor,
       SUM(CASE WHEN pr.PrimeiraCompra >= @Ini THEN 1 ELSE 0 END) AS Novos,
       SUM(CASE WHEN pr.PrimeiraCompra < @Ini AND NOT EXISTS (
                SELECT 1 FROM dbo.vw_painel_venda_item a
                WHERE a.Cliente = c.Cliente AND a.DataFat >= DATEADD(day, -90, c.PrimeiraNoMes) AND a.DataFat < c.PrimeiraNoMes)
                THEN 1 ELSE 0 END) AS Reativados
FROM compras c
JOIN primeira pr ON pr.Cliente = c.Cliente
GROUP BY c.Vendedor;


/* 3.14 ORIGEM DOS PEDIDOS (visita, telefone, app) ------------------------ */
-- >>> CONFIRMAR: significado dos códigos de Origem e se TeleOpera preenchido = televendas.
SELECT Origem, CASE WHEN ISNULL(TeleOpera, '') <> '' THEN 'Televendas' ELSE 'Campo' END AS Canal,
       COUNT(DISTINCT Numero) AS Pedidos, SUM(Valor) AS Valor
FROM dbo.vw_painel_venda_item
WHERE DataFat BETWEEN @Ini AND @Hoje
GROUP BY Origem, CASE WHEN ISNULL(TeleOpera, '') <> '' THEN 'Televendas' ELSE 'Campo' END;
