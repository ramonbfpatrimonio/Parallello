-- Tabelas do sistema de cobrança.
-- O aplicativo cria tudo sozinho na primeira conexão. Use este script só se o
-- usuário do banco não tiver permissão de CREATE TABLE (peça ao DBA para rodar no banco do ERP).
IF OBJECT_ID('dbo.Cob_Usuarios') IS NULL
CREATE TABLE dbo.Cob_Usuarios (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Nome NVARCHAR(100) NOT NULL,
  Perfil VARCHAR(20) NOT NULL CONSTRAINT DF_CobUsu_Perfil DEFAULT 'OPERADOR',
  Ativo BIT NOT NULL CONSTRAINT DF_CobUsu_Ativo DEFAULT 1,
  Capacidade INT NOT NULL CONSTRAINT DF_CobUsu_Cap DEFAULT 30,
  Faixas VARCHAR(100) NOT NULL CONSTRAINT DF_CobUsu_Faixas DEFAULT 'TODAS',
  SenhaHash VARCHAR(200) NULL,
  CriadoEm DATETIME NOT NULL CONSTRAINT DF_CobUsu_Criado DEFAULT GETDATE(),
  AlteradoEm DATETIME NULL,
  CONSTRAINT UX_CobUsu_Nome UNIQUE (Nome)
);

IF OBJECT_ID('dbo.Cob_Config') IS NULL
CREATE TABLE dbo.Cob_Config (
  Grupo VARCHAR(20) NOT NULL,
  Chave NVARCHAR(150) NOT NULL,
  Valor NVARCHAR(MAX) NULL,
  Ordem INT NOT NULL CONSTRAINT DF_CobCfg_Ordem DEFAULT 0,
  AlteradoEm DATETIME NULL,
  AlteradoPor NVARCHAR(100) NULL,
  CONSTRAINT PK_Cob_Config PRIMARY KEY (Grupo, Chave)
);

IF OBJECT_ID('dbo.Cob_Historico') IS NULL
CREATE TABLE dbo.Cob_Historico (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobHist_Data DEFAULT GETDATE(),
  CodCliente VARCHAR(20) NULL,
  Cliente NVARCHAR(200) NULL,
  Documento NVARCHAR(60) NULL,
  Valor NVARCHAR(50) NULL,
  Vendedor NVARCHAR(100) NULL,
  Parcela NVARCHAR(20) NULL,
  Observacao NVARCHAR(MAX) NULL,
  ResultadoContato NVARCHAR(150) NULL,
  Proxima NVARCHAR(5) NULL,
  DataPrevista DATE NULL,
  HoraPrevista VARCHAR(5) NULL,
  Situacao NVARCHAR(150) NULL,
  Usuario NVARCHAR(100) NULL,
  Tipo VARCHAR(20) NOT NULL CONSTRAINT DF_CobHist_Tipo DEFAULT 'REGISTRO'
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_Cliente')
  CREATE INDEX IX_CobHist_Cliente ON dbo.Cob_Historico (CodCliente, DataHora);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_Documento')
  CREATE INDEX IX_CobHist_Documento ON dbo.Cob_Historico (Documento);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_Data')
  CREATE INDEX IX_CobHist_Data ON dbo.Cob_Historico (DataHora);

-- cobranças PIX dinâmicas (API Pix do banco)
IF OBJECT_ID('dbo.Cob_Pix') IS NULL
CREATE TABLE dbo.Cob_Pix (
  Txid VARCHAR(40) NOT NULL PRIMARY KEY,
  CriadoEm DATETIME NOT NULL CONSTRAINT DF_CobPix_Data DEFAULT GETDATE(),
  ExpiraEm DATETIME NULL,
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  Documentos NVARCHAR(MAX) NULL,
  Valor DECIMAL(18,2) NOT NULL,
  CopiaECola NVARCHAR(MAX) NULL,
  Status VARCHAR(20) NOT NULL CONSTRAINT DF_CobPix_Status DEFAULT 'ATIVA',   -- ATIVA, PAGA, EXPIRADA, ERRO
  Origem VARCHAR(20) NULL,             -- OPERADOR, PORTAL
  Usuario NVARCHAR(100) NULL,
  PagoEm DATETIME NULL,
  ValorPago DECIMAL(18,2) NULL,
  E2EId VARCHAR(60) NULL,
  Pagador NVARCHAR(200) NULL,
  UltimaConsulta DATETIME NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobPix_Status')
  CREATE INDEX IX_CobPix_Status ON dbo.Cob_Pix (Status, CriadoEm);

-- links de autoatendimento do cliente
IF OBJECT_ID('dbo.Cob_Links') IS NULL
CREATE TABLE dbo.Cob_Links (
  Token VARCHAR(64) NOT NULL PRIMARY KEY,
  CodCliente VARCHAR(20) NOT NULL,
  CriadoEm DATETIME NOT NULL CONSTRAINT DF_CobLink_Data DEFAULT GETDATE(),
  ExpiraEm DATETIME NOT NULL,
  Acessos INT NOT NULL CONSTRAINT DF_CobLink_Acessos DEFAULT 0,
  UltimoAcesso DATETIME NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobLink_Cliente')
  CREATE INDEX IX_CobLink_Cliente ON dbo.Cob_Links (CodCliente, ExpiraEm);

-- funil de negativação e protesto
IF OBJECT_ID('dbo.Cob_Negativacao') IS NULL
CREATE TABLE dbo.Cob_Negativacao (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Tipo VARCHAR(12) NOT NULL,             -- NEGATIVACAO ou PROTESTO
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  CnpjCpf VARCHAR(20) NULL,
  Documento NVARCHAR(60) NOT NULL,
  Valor DECIMAL(18,2) NOT NULL,
  Vencimento DATE NULL,
  Status VARCHAR(20) NOT NULL,           -- NOTIFICADO, ENVIADO, NEGATIVADO, PROTESTADO, BAIXADO, CANCELADO
  NotificadoEm DATETIME NULL,
  NotificadoPor VARCHAR(20) NULL,        -- EMAIL, WHATSAPP, CARTA
  PrazoAte DATE NULL,
  EnviadoEm DATETIME NULL,
  EfetivadoEm DATETIME NULL,
  BaixadoEm DATETIME NULL,
  Usuario NVARCHAR(100) NULL,
  Observacao NVARCHAR(MAX) NULL,
  AtualizadoEm DATETIME NOT NULL CONSTRAINT DF_CobNeg_Atu DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobNeg_Doc')
  CREATE INDEX IX_CobNeg_Doc ON dbo.Cob_Negativacao (Documento, Status);

-- perfil de pagamento de cada cliente (recalculado todo dia)
IF OBJECT_ID('dbo.Cob_PerfilCliente') IS NULL
CREATE TABLE dbo.Cob_PerfilCliente (
  CodCliente VARCHAR(20) NOT NULL PRIMARY KEY,
  Classe VARCHAR(20) NOT NULL,
  Score INT NOT NULL,
  Qtd INT NOT NULL,
  PctEmDia DECIMAL(9,2) NOT NULL,
  AtrasoMedio DECIMAL(9,2) NOT NULL,
  MaiorAtraso INT NOT NULL,
  PctAposCobranca DECIMAL(9,2) NOT NULL,
  ValorPago DECIMAL(18,2) NOT NULL,
  AtualizadoEm DATETIME NOT NULL
);

-- modelos de mensagem editáveis pela supervisão
IF OBJECT_ID('dbo.Cob_Modelos') IS NULL
CREATE TABLE dbo.Cob_Modelos (
  Chave VARCHAR(40) NOT NULL PRIMARY KEY,
  Assunto NVARCHAR(300) NULL,
  Corpo NVARCHAR(MAX) NOT NULL,
  Ativo BIT NOT NULL CONSTRAINT DF_CobMod_Ativo DEFAULT 1,
  AlteradoPor NVARCHAR(100) NULL,
  AlteradoEm DATETIME NULL
);

-- clientes que pediram para não receber mensagens (por canal)
IF OBJECT_ID('dbo.Cob_OptOut') IS NULL
CREATE TABLE dbo.Cob_OptOut (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  Canal VARCHAR(10) NOT NULL,            -- WHATSAPP, EMAIL ou TODOS
  Origem VARCHAR(20) NOT NULL,           -- CLIENTE (respondeu SAIR) ou OPERADOR
  Motivo NVARCHAR(300) NULL,
  Usuario NVARCHAR(100) NULL,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobOpt_Data DEFAULT GETDATE(),
  Ativo BIT NOT NULL CONSTRAINT DF_CobOpt_Ativo DEFAULT 1,
  RemovidoPor NVARCHAR(100) NULL,
  RemovidoEm DATETIME NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobOpt_Cliente')
  CREATE INDEX IX_CobOpt_Cliente ON dbo.Cob_OptOut (CodCliente, Ativo);

-- execuções das tarefas automáticas (backup, régua, resumo diário): uma por tarefa por dia
IF OBJECT_ID('dbo.Cob_Execucoes') IS NULL
CREATE TABLE dbo.Cob_Execucoes (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Tarefa VARCHAR(40) NOT NULL,
  Dia DATE NOT NULL,
  Inicio DATETIME NOT NULL CONSTRAINT DF_CobExec_Ini DEFAULT GETDATE(),
  Fim DATETIME NULL,
  Ok BIT NULL,
  Resultado NVARCHAR(MAX) NULL,
  Manual BIT NOT NULL CONSTRAINT DF_CobExec_Manual DEFAULT 0
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobExec_TarefaDia')
  CREATE INDEX IX_CobExec_TarefaDia ON dbo.Cob_Execucoes (Tarefa, Dia);

-- origem do registro (ex.: ligação feita por agendamento)
IF COL_LENGTH('dbo.Cob_Historico', 'Origem') IS NULL
  ALTER TABLE dbo.Cob_Historico ADD Origem NVARCHAR(80) NULL;

-- cadastros próprios: resultados de contato e situações (não dependem mais do ERP)
-- acordos fechados no simulador (cabeçalho e parcelas)
IF OBJECT_ID('dbo.Cob_Acordos') IS NULL
CREATE TABLE dbo.Cob_Acordos (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobAc_Data DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  Documentos NVARCHAR(MAX) NULL,
  ValorOriginal DECIMAL(18,2) NOT NULL,
  Juros DECIMAL(18,2) NOT NULL,
  Multa DECIMAL(18,2) NOT NULL,
  DescPrincipalPerc DECIMAL(9,4) NOT NULL,
  DescJurosPerc DECIMAL(9,4) NOT NULL,
  DescMultaPerc DECIMAL(9,4) NOT NULL,
  Desconto DECIMAL(18,2) NOT NULL,
  ValorAcordo DECIMAL(18,2) NOT NULL,
  Entrada DECIMAL(18,2) NOT NULL,
  DataEntrada DATE NULL,
  QtdParcelas INT NOT NULL,
  TaxaMes DECIMAL(9,4) NOT NULL,
  TotalPagar DECIMAL(18,2) NOT NULL,
  AcimaDoLimite BIT NOT NULL CONSTRAINT DF_CobAc_Limite DEFAULT 0,
  Observacao NVARCHAR(MAX) NULL,
  Status VARCHAR(20) NOT NULL CONSTRAINT DF_CobAc_Status DEFAULT 'ATIVO'
);
IF OBJECT_ID('dbo.Cob_AcordoParcelas') IS NULL
CREATE TABLE dbo.Cob_AcordoParcelas (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  AcordoId INT NOT NULL,
  Numero INT NOT NULL,              -- 0 = entrada
  Vencimento DATE NOT NULL,
  Valor DECIMAL(18,2) NOT NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobAcParc_Acordo')
  CREATE INDEX IX_CobAcParc_Acordo ON dbo.Cob_AcordoParcelas (AcordoId);
-- último status calculado (para avisar quando um acordo quebra)
IF COL_LENGTH('dbo.Cob_Acordos', 'StatusCalculado') IS NULL
  ALTER TABLE dbo.Cob_Acordos ADD StatusCalculado VARCHAR(20) NULL, DataStatus DATETIME NULL, CanceladoPor NVARCHAR(100) NULL;

-- envios da régua automática (cada etapa vai uma vez por título e vencimento)
IF OBJECT_ID('dbo.Cob_ReguaEnvios') IS NULL
CREATE TABLE dbo.Cob_ReguaEnvios (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobRegua_Data DEFAULT GETDATE(),
  Tipo VARCHAR(10) NOT NULL,           -- REGUA ou LEMBRETE
  Etapa INT NOT NULL,                  -- dias em relação ao vencimento (lembrete: número da parcela)
  Documento NVARCHAR(60) NOT NULL,     -- lembrete: ACORDO-<id>
  Vencimento DATE NULL,
  Canal VARCHAR(10) NOT NULL,
  CodCliente VARCHAR(20) NULL,
  Ok BIT NOT NULL,
  Erro NVARCHAR(500) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobRegua_Doc')
  CREATE INDEX IX_CobRegua_Doc ON dbo.Cob_ReguaEnvios (Documento, Etapa, Canal);

-- mensagens de WhatsApp recebidas dos clientes (webhook da API)
IF OBJECT_ID('dbo.Cob_WhatsRecebidas') IS NULL
CREATE TABLE dbo.Cob_WhatsRecebidas (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobWIn_Data DEFAULT GETDATE(),
  Telefone VARCHAR(30) NOT NULL,
  CodCliente VARCHAR(20) NULL,
  Cliente NVARCHAR(200) NULL,
  Texto NVARCHAR(MAX) NULL,
  MsgId NVARCHAR(200) NULL,
  Provedor VARCHAR(20) NULL,
  Operador NVARCHAR(100) NULL,         -- último operador que cobrou o cliente
  Lida BIT NOT NULL CONSTRAINT DF_CobWIn_Lida DEFAULT 0,
  LidaPor NVARCHAR(100) NULL,
  LidaEm DATETIME NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobWIn_Cliente')
  CREATE INDEX IX_CobWIn_Cliente ON dbo.Cob_WhatsRecebidas (CodCliente, DataHora);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobWIn_MsgId')
  CREATE INDEX IX_CobWIn_MsgId ON dbo.Cob_WhatsRecebidas (MsgId);

IF OBJECT_ID('dbo.Cob_Resultados') IS NULL
BEGIN
  CREATE TABLE dbo.Cob_Resultados (
    Id INT IDENTITY(1,1) PRIMARY KEY,
    Codigo VARCHAR(2) NOT NULL CONSTRAINT UQ_CobRes_Codigo UNIQUE,
    Descricao NVARCHAR(150) NOT NULL,
    Tipo VARCHAR(20) NOT NULL CONSTRAINT DF_CobRes_Tipo DEFAULT 'OUTRO',
    Ativo BIT NOT NULL CONSTRAINT DF_CobRes_Ativo DEFAULT 1,
    Ordem INT NOT NULL CONSTRAINT DF_CobRes_Ordem DEFAULT 0,
    AlteradoEm DATETIME NULL,
    AlteradoPor NVARCHAR(100) NULL
  );
  EXEC(N'INSERT INTO dbo.Cob_Resultados (Codigo, Descricao, Tipo, Ativo, Ordem) VALUES
    (''01'', N''Atendido - Conversa Realizada'', ''ATENDIDO'', 1, 1),
    (''02'', N''Atendido por Terceiro - Recado Deixado'', ''ATENDIDO'', 1, 2),
    (''03'', N''Atendido por Terceiro - Recado Não Aceito'', ''ATENDIDO'', 1, 3),
    (''04'', N''WhatsApp - Mensagem Enviada'', ''OUTRO'', 1, 4),
    (''05'', N''WhatsApp - Mensagem Visualizada'', ''OUTRO'', 1, 5),
    (''06'', N''WhatsApp - Resposta Recebida'', ''OUTRO'', 1, 6),
    (''07'', N''Contato por E-mail'', ''OUTRO'', 1, 7),
    (''08'', N''Outro Setor / Responsável'', ''OUTRO'', 1, 8),
    (''09'', N''Cliente Já Pagou - Confirmar Baixa'', ''OUTRO'', 1, 9),
    (''10'', N''Dúvida Esclarecida - Sem Negócio'', ''OUTRO'', 1, 10),
    (''11'', N''Recusou Falar / Sem Interesse'', ''OUTRO'', 1, 11),
    (''12'', N''Cliente Pediu Retorno - Com Data'', ''OUTRO'', 1, 12),
    (''13'', N''Cliente Pediu Retorno - Sem Data'', ''OUTRO'', 1, 13),
    (''14'', N''Em Negociação - Em Andamento'', ''OUTRO'', 1, 14),
    (''15'', N''Acordo Fechado - Aguardando Pagamento'', ''OUTRO'', 1, 15),
    (''16'', N''WhatsApp - Aguardando Resposta'', ''OUTRO'', 1, 16),
    (''17'', N''Protesto - Informado ao Cliente'', ''OUTRO'', 1, 17),
    (''18'', N''Protesto - Cliente Regularizará Imediatamente'', ''OUTRO'', 1, 18),
    (''19'', N''Protesto - Cliente Contestou - Verificar'', ''OUTRO'', 1, 19),
    (''20'', N''Protesto - Prazo Cumprido - Enviar para Cartório'', ''OUTRO'', 1, 20),
    (''21'', N''Protesto - Enviado ao Cartório - Aguardando Registro'', ''OUTRO'', 1, 21),
    (''22'', N''Protesto - Registrado - Aguardando Levantamento'', ''OUTRO'', 1, 22),
    (''23'', N''Protesto - Pago - Solicitar Baixa no Cartório'', ''OUTRO'', 1, 23),
    (''24'', N''Protesto - Levantado - Confirmar Recebimento'', ''OUTRO'', 1, 24),
    (''25'', N''Não Atendido - Sem Resposta'', ''NAO_ATENDIDO'', 1, 25),
    (''26'', N''Não Atendido - Linha Ocupada'', ''NAO_ATENDIDO'', 1, 26),
    (''27'', N''Não Atendido - Número Inválido'', ''NAO_ATENDIDO'', 1, 27),
    (''28'', N''WhatsApp - Número Sem WhatsApp'', ''OUTRO'', 1, 28),
    (''29'', N''Recado via Correio de Voz'', ''OUTRO'', 1, 29),
    (''30'', N''Bloqueado / Não Aceita Chamadas'', ''OUTRO'', 1, 30),
    (''31'', N''Ligação Caiu / Sinal Ruim'', ''NAO_ATENDIDO'', 1, 31),
    (''32'', N''Cliente Desconhecido / Mudou-se'', ''OUTRO'', 1, 32),
    (''33'', N''Ligar Outro Dia'', ''OUTRO'', 1, 33)');
END;

IF OBJECT_ID('dbo.Cob_Situacoes') IS NULL
BEGIN
  CREATE TABLE dbo.Cob_Situacoes (
    Id INT IDENTITY(1,1) PRIMARY KEY,
    Codigo NVARCHAR(10) NOT NULL CONSTRAINT UQ_CobSit_Codigo UNIQUE,
    Descricao NVARCHAR(150) NOT NULL,
    Ativo BIT NOT NULL CONSTRAINT DF_CobSit_Ativo DEFAULT 1,
    Ordem INT NOT NULL CONSTRAINT DF_CobSit_Ordem DEFAULT 0,
    AlteradoEm DATETIME NULL,
    AlteradoPor NVARCHAR(100) NULL
  );
  -- primeira carga: copia uma única vez as situações que existiam no ERP
  IF OBJECT_ID('dbo.HistoricoCobrancasSituacoes') IS NOT NULL
    EXEC(N'INSERT INTO dbo.Cob_Situacoes (Codigo, Descricao, Ativo, Ordem)
          SELECT LEFT(LTRIM(RTRIM(CAST(Codigo AS NVARCHAR(20)))), 10), LEFT(REPLACE(REPLACE(LTRIM(RTRIM(CAST(Descricao AS NVARCHAR(200)))), ''('', ''-''), '')'', ''-''), 150), 1, 0
          FROM dbo.HistoricoCobrancasSituacoes
          WHERE LTRIM(RTRIM(ISNULL(CAST(Codigo AS NVARCHAR(20)), ''''))) <> '''' AND LTRIM(RTRIM(ISNULL(CAST(Descricao AS NVARCHAR(200)), ''''))) <> ''''');
END;

IF OBJECT_ID('dbo.Cob_LogLigacoes') IS NULL
CREATE TABLE dbo.Cob_LogLigacoes (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL,
  Operador NVARCHAR(100) NULL,
  CodCliente VARCHAR(20) NULL,
  Cliente NVARCHAR(200) NULL,
  Documento NVARCHAR(60) NULL,
  Valor NVARCHAR(50) NULL,
  CodResultado VARCHAR(5) NULL,
  Resultado NVARCHAR(150) NULL,
  Status NVARCHAR(20) NULL,
  Observacao NVARCHAR(MAX) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobLog_Data')
  CREATE INDEX IX_CobLog_Data ON dbo.Cob_LogLigacoes (DataHora, Operador);

IF OBJECT_ID('dbo.Cob_Tarefas') IS NULL
CREATE TABLE dbo.Cob_Tarefas (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  CriadaEm DATETIME NOT NULL CONSTRAINT DF_CobTar_Criada DEFAULT GETDATE(),
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  QtdTitulos INT NOT NULL CONSTRAINT DF_CobTar_Qtd DEFAULT 0,
  ValorVencido DECIMAL(18,2) NOT NULL CONSTRAINT DF_CobTar_Valor DEFAULT 0,
  MaiorAtraso INT NOT NULL CONSTRAINT DF_CobTar_Atraso DEFAULT 0,
  Faixa VARCHAR(20) NULL,
  Operador NVARCHAR(100) NOT NULL,
  Origem VARCHAR(20) NOT NULL,
  Status VARCHAR(20) NOT NULL CONSTRAINT DF_CobTar_Status DEFAULT 'PENDENTE',
  Prazo DATE NULL,
  EncerradaEm DATETIME NULL,
  AtribuidoPor NVARCHAR(100) NULL,
  Observacao NVARCHAR(MAX) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobTar_Status')
  CREATE INDEX IX_CobTar_Status ON dbo.Cob_Tarefas (Status, Operador);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobTar_Cliente')
  CREATE INDEX IX_CobTar_Cliente ON dbo.Cob_Tarefas (CodCliente, Status);

-- arquivos de retorno do banco (boletos pagos)
IF OBJECT_ID('dbo.Cob_Retorno') IS NULL
CREATE TABLE dbo.Cob_Retorno (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Arquivo NVARCHAR(200) NOT NULL,
  Banco VARCHAR(3) NULL,
  Layout VARCHAR(3) NOT NULL,
  ImportadoEm DATETIME NOT NULL CONSTRAINT DF_CobRet_Imp DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  Ocorrencia VARCHAR(3) NOT NULL,
  SeuNumero NVARCHAR(30) NULL,
  NossoNumero NVARCHAR(30) NULL,
  Documento NVARCHAR(60) NULL,          -- chave do título no sistema (NULL = não encontrado)
  CodCliente VARCHAR(20) NULL,
  Cliente NVARCHAR(200) NULL,
  Vencimento DATE NULL,
  DataPagamento DATE NULL,
  DataCredito DATE NULL,
  ValorTitulo DECIMAL(18,2) NULL,
  ValorPago DECIMAL(18,2) NULL,
  Juros DECIMAL(18,2) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobRet_Doc')
  CREATE INDEX IX_CobRet_Doc ON dbo.Cob_Retorno (Documento, DataPagamento);

-- acordos aguardando aprovação do supervisor
IF COL_LENGTH('dbo.Cob_Acordos', 'Aprovacao') IS NULL
  ALTER TABLE dbo.Cob_Acordos ADD Aprovacao VARCHAR(20) NULL, AprovadoPor NVARCHAR(100) NULL, AprovadoEm DATETIME NULL, MotivoAprovacao NVARCHAR(500) NULL, DadosPendentes NVARCHAR(MAX) NULL;

-- clientes enviados para assessoria de cobrança ou jurídico
IF OBJECT_ID('dbo.Cob_Terceirizacao') IS NULL
CREATE TABLE dbo.Cob_Terceirizacao (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  Destino VARCHAR(20) NOT NULL,          -- ASSESSORIA ou JURIDICO
  Escritorio NVARCHAR(150) NOT NULL,
  Documentos NVARCHAR(MAX) NULL,
  ValorEnviado DECIMAL(18,2) NOT NULL,
  ComissaoPerc DECIMAL(9,2) NULL,
  EnviadoEm DATETIME NOT NULL CONSTRAINT DF_CobTerc_Env DEFAULT GETDATE(),
  EnviadoPor NVARCHAR(100) NULL,
  Status VARCHAR(20) NOT NULL,           -- ATIVO, DEVOLVIDO, ENCERRADO
  EncerradoEm DATETIME NULL,
  EncerradoPor NVARCHAR(100) NULL,
  Observacao NVARCHAR(MAX) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobTerc_Cli')
  CREATE INDEX IX_CobTerc_Cli ON dbo.Cob_Terceirizacao (CodCliente, Status);

-- ligações feitas pelo sistema (clique para ligar)
IF OBJECT_ID('dbo.Cob_Ligacoes') IS NULL
CREATE TABLE dbo.Cob_Ligacoes (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobLig_Data DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  Ramal VARCHAR(20) NULL,
  CodCliente VARCHAR(20) NULL,
  Telefone VARCHAR(30) NOT NULL,
  Modo VARCHAR(10) NOT NULL,
  Ok BIT NOT NULL,
  Resposta NVARCHAR(500) NULL
);

-- empresas que cada usuário pode ver (vazio = todas)
IF COL_LENGTH('dbo.Cob_Usuarios', 'Empresas') IS NULL
  ALTER TABLE dbo.Cob_Usuarios ADD Empresas NVARCHAR(400) NULL;

-- auditoria: quem fez o quê
IF OBJECT_ID('dbo.Cob_Auditoria') IS NULL
CREATE TABLE dbo.Cob_Auditoria (
  Id BIGINT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobAud_Data DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  Maquina NVARCHAR(100) NULL,
  Acao VARCHAR(60) NOT NULL,
  Detalhe NVARCHAR(MAX) NULL,
  Ok BIT NOT NULL,
  Erro NVARCHAR(500) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobAud_Data')
  CREATE INDEX IX_CobAud_Data ON dbo.Cob_Auditoria (DataHora) INCLUDE (Usuario, Acao, Ok);

-- foto diária da carteira (para comparar com meses anteriores)
IF OBJECT_ID('dbo.Cob_Snapshot') IS NULL
CREATE TABLE dbo.Cob_Snapshot (
  Dia DATE NOT NULL,
  Base NVARCHAR(60) NOT NULL,
  Faixa VARCHAR(20) NOT NULL,
  Qtd INT NOT NULL,
  Clientes INT NOT NULL,
  Valor DECIMAL(18,2) NOT NULL,
  CONSTRAINT PK_CobSnap PRIMARY KEY (Dia, Base, Faixa)
);

IF OBJECT_ID('dbo.Cob_Presenca') IS NULL
CREATE TABLE dbo.Cob_Presenca (
  Usuario NVARCHAR(100) NOT NULL PRIMARY KEY,
  Perfil VARCHAR(20) NULL,
  Maquina NVARCHAR(100) NULL,
  AtualizadoEm DATETIME NOT NULL
);
GO
IF COL_LENGTH('dbo.Cob_Historico', 'DocChave') IS NULL
  ALTER TABLE dbo.Cob_Historico ADD DocChave AS CAST(UPPER(LTRIM(RTRIM(ISNULL(Documento, '')))) AS NVARCHAR(60)) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_DocChave')
  CREATE INDEX IX_CobHist_DocChave ON dbo.Cob_Historico (DocChave, Id) INCLUDE (Tipo, DataHora, Usuario, DataPrevista);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_TipoData')
  CREATE INDEX IX_CobHist_TipoData ON dbo.Cob_Historico (Tipo, DataHora) INCLUDE (Usuario, DocChave, DataPrevista, CodCliente);
GO
