// ============================================================
// CONEXÃO COM O SQL SERVER + CRIAÇÃO DAS TABELAS DO SISTEMA
// ============================================================
import * as sql from 'mssql';
import type { ConfigBanco } from '../shared/types';
import * as fs from 'fs';
import * as path from 'path';

/** Consulta que passou de 3 s: vai para dados\\logs\\sql-lento-AAAAMMDD.log (para achar o que está lento). */
function registrarSqlLento(texto: string, ms: number): void {
  try {
    const d = new Date();
    const dir = path.join(process.env.COBRANCA_DADOS || path.join(__dirname, '..', '..', 'dados'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const sqlCurto = texto.replace(/\s+/g, ' ').trim().slice(0, 400);
    fs.appendFileSync(path.join(dir, `sql-lento-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.log`),
      `${d.toLocaleString('pt-BR')} ${(ms / 1000).toFixed(1)} s | ${sqlCurto}\r\n`);
  } catch { /* log não impede o sistema */ }
}
async function medir<R>(texto: string, fn: () => Promise<R>): Promise<R> {
  const t0 = Date.now();
  try { return await fn(); } finally { const ms = Date.now() - t0; if (ms > 3000) registrarSqlLento(texto, ms); }
}

let pool: sql.ConnectionPool | null = null;

export type Params = Record<string, unknown>;

export function montarConfig(c: ConfigBanco & { senha: string; criptografar?: boolean }, timeoutSeg = 15): sql.config {
  // Aceita "SERVIDOR", "SERVIDOR\\INSTANCIA" e "SERVIDOR,1433"
  let server = c.instancia.trim();
  let instanceName: string | undefined;
  let port: number | undefined;
  const virg = server.indexOf(',');
  if (virg > 0) {
    port = parseInt(server.slice(virg + 1), 10) || undefined;
    server = server.slice(0, virg);
  }
  const barra = server.indexOf('\\');
  if (barra > 0) {
    instanceName = server.slice(barra + 1);
    server = server.slice(0, barra);
  }
  return {
    server,
    port,
    database: c.banco.trim(),
    user: c.usuario.trim(),
    password: c.senha,
    connectionTimeout: timeoutSeg * 1000,
    requestTimeout: 120000,
    pool: { max: 25, min: 0, idleTimeoutMillis: 60000 },
    options: {
      instanceName,
      encrypt: !!c.criptografar, // conexão do Parallello com "criptografar" marcado
      trustServerCertificate: true,
      useUTC: false, // datas do ERP são horário local
      enableArithAbort: true,
    },
  };
}

export async function conectar(c: ConfigBanco & { senha: string; criptografar?: boolean }): Promise<void> {
  await desconectar();
  const p = new sql.ConnectionPool(montarConfig(c));
  await p.connect();
  pool = p;
}

export async function desconectar(): Promise<void> {
  if (pool) {
    try { await pool.close(); } catch { /* ignora */ }
    pool = null;
  }
}

export function conectado(): boolean {
  return !!pool && pool.connected;
}

export async function testarConexao(c: ConfigBanco & { senha: string }): Promise<string> {
  const p = new sql.ConnectionPool(montarConfig(c, 8));
  try {
    await p.connect();
    const r = await p.request().query('SELECT DB_NAME() AS BancoAtual');
    return `Conectado ao banco ${r.recordset[0].BancoAtual}.`;
  } finally {
    try { await p.close(); } catch { /* ignora */ }
  }
}

function obterPool(): sql.ConnectionPool {
  if (!pool || !pool.connected) throw new Error('Sem conexão com o banco de dados. Confira o servidor do banco.');
  return pool;
}

function preparar(req: sql.Request, params?: Params): sql.Request {
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) req.input(k, sql.NVarChar, null);
      else if (typeof v === 'string') req.input(k, sql.NVarChar(sql.MAX), v);
      else if (typeof v === 'number') req.input(k, Number.isInteger(v) ? sql.Int : sql.Decimal(18, 4), v);
      else if (typeof v === 'boolean') req.input(k, sql.Bit, v);
      else if (v instanceof Date) req.input(k, sql.DateTime, v);
      else req.input(k, v);
    }
  }
  return req;
}

// Quando este servidor edita ou apaga registros do histórico de cobrança, o painel confere o histórico em memória na hora.
let histMudouEm = 0;
const RE_HIST = /Cob_Historico/i, RE_MUDA = /\b(UPDATE|DELETE|MERGE|TRUNCATE)\b/i;
const RE_TIT = /Contas a Receber|Contas Recebidas|Cob_ErpReceber|Cob_ErpRecebidas/i, RE_GRAVA = /\b(INSERT|UPDATE|DELETE|MERGE)\b/i;
let titulosMudouEm = 0;
function marcarHist(texto: string): void {
  if (RE_HIST.test(texto) && RE_MUDA.test(texto)) histMudouEm = Date.now();
  if (RE_TIT.test(texto) && RE_GRAVA.test(texto) && !/Cob_TitulosAbertos/i.test(texto)) titulosMudouEm = Date.now();
}
/** Momento (ms) da última gravação em títulos (baixa, alteração) feita por este servidor. */
export function titulosAlteradosEm(): number { return titulosMudouEm; }
/** Momento (ms) da última edição/exclusão no histórico de cobrança feita por este servidor. */
export function histAlteradoEm(): number { return histMudouEm; }

/** Executa uma consulta e devolve as linhas. Use @nome no SQL e passe { nome: valor }. */
export async function consultar<T = Record<string, unknown>>(texto: string, params?: Params): Promise<T[]> {
  marcarHist(texto);
  const r = await medir(texto, () => preparar(obterPool().request(), params).query(texto));
  return (r.recordset ?? []) as T[];
}

export async function executar(texto: string, params?: Params): Promise<number> {
  marcarHist(texto);
  const r = await medir(texto, () => preparar(obterPool().request(), params).query(texto));
  return r.rowsAffected.reduce((a, b) => a + b, 0);
}

export type TipoColunaLote = 'texto' | 'data' | 'decimal' | 'bit';
export interface ColunaLote { nome: string; tipo: TipoColunaLote; tamanho?: number }

export interface Tx {
  consultar<T = Record<string, unknown>>(texto: string, params?: Params): Promise<T[]>;
  executar(texto: string, params?: Params): Promise<number>;
  /** Insere muitas linhas de uma vez (bulk insert) numa tabela do sistema. */
  lote(tabela: string, colunas: ColunaLote[], linhas: unknown[][]): Promise<number>;
}

function tabelaLote(tabela: string, colunas: ColunaLote[], linhas: unknown[][]): sql.Table {
  const t = new sql.Table(tabela);
  t.create = false;
  for (const c of colunas) {
    if (c.tipo === 'texto') t.columns.add(c.nome, sql.NVarChar(c.tamanho ?? 200), { nullable: true });
    else if (c.tipo === 'data') t.columns.add(c.nome, sql.Date, { nullable: true });
    else if (c.tipo === 'decimal') t.columns.add(c.nome, sql.Decimal(18, 6), { nullable: true });
    else t.columns.add(c.nome, sql.Bit, { nullable: true });
  }
  for (const l of linhas) t.rows.add(...(l as never[]));
  return t;
}

/** Roda várias instruções numa transação (tudo ou nada). */
export async function transacao<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
  const t = new sql.Transaction(obterPool());
  await t.begin();
  const tx: Tx = {
    async consultar<T>(texto: string, params?: Params) {
      marcarHist(texto);
      const r = await preparar(new sql.Request(t), params).query(texto);
      return (r.recordset ?? []) as T[];
    },
    async executar(texto: string, params?: Params) {
      marcarHist(texto);
      const r = await preparar(new sql.Request(t), params).query(texto);
      return r.rowsAffected.reduce((a, b) => a + b, 0);
    },
    async lote(tabela: string, colunas: ColunaLote[], linhas: unknown[][]) {
      if (!linhas.length) return 0;
      let n = 0;
      for (let i = 0; i < linhas.length; i += 5000) {
        const r = await new sql.Request(t).bulk(tabelaLote(tabela, colunas, linhas.slice(i, i + 5000)));
        n += r.rowsAffected;
      }
      return n;
    },
  };
  try {
    const res = await fn(tx);
    await t.commit();
    return res;
  } catch (e) {
    try { await t.rollback(); } catch { /* ignora */ }
    throw e;
  }
}

// ------------------------------------------------------------
// TABELAS DO SISTEMA (criadas sozinhas na primeira conexão)
// ------------------------------------------------------------
export const SQL_TABELAS = `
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

-- classificação das tarefas pelos dias de atraso (cadastro da supervisão)
IF OBJECT_ID('dbo.Cob_ClassAtraso') IS NULL
BEGIN
  CREATE TABLE dbo.Cob_ClassAtraso (
    Id INT IDENTITY(1,1) PRIMARY KEY,
    Nome NVARCHAR(40) NOT NULL,
    DiasDe INT NOT NULL,
    DiasAte INT NULL,                -- NULL = sem limite
    Cor VARCHAR(12) NULL
  );
  INSERT INTO dbo.Cob_ClassAtraso (Nome, DiasDe, DiasAte, Cor) VALUES
    (N'PRIORIDADE', 1, 30, 'AMARELO'), (N'URGENTE', 31, 60, 'LARANJA'), (N'CRÍTICO', 61, 90, 'VERMELHO'), (N'EXTRAJUDICIAL', 91, NULL, 'ROXO');
END

-- perfis de cobrador (júnior, pleno, sênior): quais classificações de atraso cada um recebe na distribuição
IF OBJECT_ID('dbo.Cob_NiveisCobrador') IS NULL
BEGIN
  CREATE TABLE dbo.Cob_NiveisCobrador (
    Id INT IDENTITY(1,1) PRIMARY KEY,
    Nome NVARCHAR(40) NOT NULL,
    Classes NVARCHAR(400) NOT NULL,   -- nomes da Classificação por atraso, separados por vírgula, ou TODAS
    Descricao NVARCHAR(200) NULL
  );
  INSERT INTO dbo.Cob_NiveisCobrador (Nome, Classes, Descricao) VALUES
    (N'JÚNIOR', N'PRIORIDADE', N'Clientes com pouco atraso: lembrete e negociação simples'),
    (N'PLENO', N'URGENTE,CRÍTICO', N'Atraso médio: negociação e acordo'),
    (N'SÊNIOR', N'EXTRAJUDICIAL', N'Atraso longo: casos difíceis, protesto e jurídico');
END
IF COL_LENGTH('dbo.Cob_Usuarios', 'Nivel') IS NULL
  ALTER TABLE dbo.Cob_Usuarios ADD Nivel NVARCHAR(40) NULL;

-- cadastro de vendedores do sistema de cobrança (nome, e-mail, ativo e o código em cada empresa)
IF OBJECT_ID('dbo.Cob_Vendedores') IS NULL
CREATE TABLE dbo.Cob_Vendedores (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Nome NVARCHAR(100) NOT NULL,
  Email NVARCHAR(200) NULL,
  Ativo BIT NOT NULL CONSTRAINT DF_CobVend_Ativo DEFAULT 1,
  Codigos NVARCHAR(1000) NULL,          -- EMPRESA=código;EMPRESA2=código1,código2
  AlteradoEm DATETIME NULL
);

-- o que cada situação representa para os filtros "Com acordo" e "Negociação"
IF COL_LENGTH('dbo.Cob_Situacoes', 'Grupo') IS NULL
BEGIN
  ALTER TABLE dbo.Cob_Situacoes ADD Grupo VARCHAR(20) NULL;
  -- primeira vez: marca pelo nome, como o sistema fazia antes
  EXEC(N'UPDATE dbo.Cob_Situacoes SET Grupo = ''ACORDO'' WHERE UPPER(Descricao) LIKE ''%ACORDO%'';
         UPDATE dbo.Cob_Situacoes SET Grupo = ''NEGOCIACAO'' WHERE Grupo IS NULL AND UPPER(Descricao) LIKE ''%NEGOCIA%'';');
END;

-- vencimento do título registrado (separa títulos com o mesmo número de documento)
IF COL_LENGTH('dbo.Cob_Historico', 'Vencimento') IS NULL
  ALTER TABLE dbo.Cob_Historico ADD Vencimento DATE NULL;
-- registro corrigido depois de gravado (situação, próxima cobrança, observação): quem e quando
IF COL_LENGTH('dbo.Cob_Historico', 'EditadoEm') IS NULL
  ALTER TABLE dbo.Cob_Historico ADD EditadoEm DATETIME NULL, EditadoPor NVARCHAR(100) NULL;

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

-- escritórios de assessoria/jurídico e as condições do contrato
IF OBJECT_ID('dbo.Cob_Escritorios') IS NULL
CREATE TABLE dbo.Cob_Escritorios (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Nome NVARCHAR(150) NOT NULL,
  Tipo VARCHAR(20) NOT NULL,              -- ASSESSORIA, JURIDICO, AMBOS
  Documento VARCHAR(30) NULL,             -- CNPJ / OAB
  Contato NVARCHAR(150) NULL, Telefone VARCHAR(40) NULL, Email NVARCHAR(150) NULL,
  NroContrato NVARCHAR(60) NULL, VigenciaInicio DATE NULL, VigenciaFim DATE NULL,
  Modelo VARCHAR(20) NOT NULL,            -- COMISSAO, HONORARIOS, MISTO
  PercComissao DECIMAL(9,2) NULL,         -- pago pela empresa, sobre o recuperado (extrajudicial)
  PercComissaoJud DECIMAL(9,2) NULL,      -- pago pela empresa, sobre o recuperado na fase judicial
  PercHonorarios DECIMAL(9,2) NULL,       -- cobrado do devedor, por cima da dívida
  JurosMultaDe VARCHAR(20) NULL,          -- CREDOR ou ESCRITORIO
  DescontoMaxPerc DECIMAL(9,2) NULL,      -- desconto que o escritório pode dar sem consultar
  DescontoSaiDe VARCHAR(20) NULL,         -- HONORARIOS ou PRINCIPAL
  PrazoRepasseDias INT NULL, PrestacaoContasDias INT NULL, PrazoDevolucaoDias INT NULL,
  CustasPor VARCHAR(20) NULL,             -- CREDOR ou ESCRITORIO (custas judiciais)
  Ativo BIT NOT NULL CONSTRAINT DF_CobEsc_Ativo DEFAULT 1,
  Observacao NVARCHAR(MAX) NULL,
  AtualizadoEm DATETIME NULL, AtualizadoPor NVARCHAR(100) NULL
);
-- borderô: um envio para o escritório, com um ou mais clientes
IF OBJECT_ID('dbo.Cob_Borderos') IS NULL
CREATE TABLE dbo.Cob_Borderos (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobBor_Data DEFAULT GETDATE(),
  EscritorioId INT NULL, Escritorio NVARCHAR(150) NULL, Destino VARCHAR(20) NULL, Usuario NVARCHAR(100) NULL
);
-- funções da supervisão liberadas para cada usuário (Funcao = '*' libera tudo)
IF OBJECT_ID('dbo.Cob_Permissoes') IS NULL
CREATE TABLE dbo.Cob_Permissoes (
  Usuario NVARCHAR(100) NOT NULL,
  Funcao NVARCHAR(150) NOT NULL,
  LiberadoPor NVARCHAR(100) NULL,
  LiberadoEm DATETIME NOT NULL CONSTRAINT DF_CobPerm_Em DEFAULT GETDATE(),
  CONSTRAINT PK_Cob_Permissoes PRIMARY KEY (Usuario, Funcao)
);
IF COL_LENGTH('dbo.Cob_Borderos', 'EmailPara') IS NULL
  ALTER TABLE dbo.Cob_Borderos ADD EmailPara NVARCHAR(300) NULL, EmailEnviadoEm DATETIME NULL, EmailEnviadoPor NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.Cob_Terceirizacao', 'BorderoId') IS NULL
  ALTER TABLE dbo.Cob_Terceirizacao ADD BorderoId INT NULL;
IF COL_LENGTH('dbo.Cob_Terceirizacao', 'TitulosEnvio') IS NULL
  ALTER TABLE dbo.Cob_Terceirizacao ADD TitulosEnvio NVARCHAR(MAX) NULL;   -- títulos como estavam no envio (borderô)
IF COL_LENGTH('dbo.Cob_Negativacao', 'AnuenciaEm') IS NULL
  ALTER TABLE dbo.Cob_Negativacao ADD AnuenciaEm DATETIME NULL;           -- carta de anuência / declaração de quitação emitida
-- perfil de pagamento: último pagamento do cliente (dia e valor pago nesse dia)
IF COL_LENGTH('dbo.Cob_PerfilCliente', 'UltimoPag') IS NULL
  ALTER TABLE dbo.Cob_PerfilCliente ADD UltimoPag DATE NULL, ValorUltimo DECIMAL(18,2) NULL;
-- contatos do cliente (além do telefone do ERP) e telefones marcados como "número errado"
IF OBJECT_ID('dbo.Cob_PedidoContato') IS NULL
CREATE TABLE dbo.Cob_PedidoContato (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  CodCliente NVARCHAR(40) NOT NULL,
  Cliente NVARCHAR(200) NULL,
  Vendedor NVARCHAR(100) NULL,
  Email NVARCHAR(200) NULL,
  EnviadoEm DATETIME NOT NULL,
  Usuario NVARCHAR(100) NULL
);
IF OBJECT_ID('dbo.Cob_ContatoCliente') IS NULL
CREATE TABLE dbo.Cob_ContatoCliente (
  Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  CodCliente VARCHAR(20) NOT NULL,
  Nome NVARCHAR(80) NULL,
  Cargo NVARCHAR(60) NULL,
  Telefone VARCHAR(30) NULL,
  Horario NVARCHAR(80) NULL,
  Obs NVARCHAR(200) NULL,
  Errado BIT NOT NULL DEFAULT 0,
  Origem VARCHAR(10) NOT NULL DEFAULT 'MANUAL',   -- MANUAL = cadastrado aqui; ERP = só a marca de número errado do telefone do ERP
  Usuario NVARCHAR(100) NULL,
  AlteradoEm DATETIME NOT NULL
);
-- e-mail alternativo do contato (além do e-mail do cadastro do ERP)
IF COL_LENGTH('dbo.Cob_ContatoCliente', 'Email') IS NULL ALTER TABLE dbo.Cob_ContatoCliente ADD Email NVARCHAR(150) NULL;
-- pausas declaradas pelo operador (almoço, café, reunião...)
IF OBJECT_ID('dbo.Cob_Pausas') IS NULL
CREATE TABLE dbo.Cob_Pausas (
  Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  Usuario NVARCHAR(100) NOT NULL,
  Motivo NVARCHAR(40) NOT NULL,
  Inicio DATETIME NOT NULL,
  Fim DATETIME NULL
);
-- anotação fixa do cliente (fica no topo do painel do cliente para todos os operadores)
IF OBJECT_ID('dbo.Cob_NotaCliente') IS NULL
CREATE TABLE dbo.Cob_NotaCliente (
  CodCliente VARCHAR(20) NOT NULL PRIMARY KEY,
  Nota NVARCHAR(1000) NOT NULL,
  Usuario NVARCHAR(100) NULL,
  AlteradoEm DATETIME NOT NULL
);
-- comprovantes de pagamento enviados pelo cliente: os títulos param de ser cobrados até a baixa no ERP
-- janela do recuperado passou de 60 para 30 dias (dez/2026): troca só quem ainda estava no padrão antigo, uma vez
IF NOT EXISTS (SELECT 1 FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = 'Migração: janela do recuperado 30 dias')
BEGIN
  UPDATE dbo.Cob_Config SET Valor = '30' WHERE Grupo = 'METAS' AND Chave = 'Dias para atribuir o recebimento ao operador' AND LTRIM(RTRIM(Valor)) = '60';
  INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, AlteradoEm, AlteradoPor) VALUES ('SISTEMA', 'Migração: janela do recuperado 30 dias', 'feito', GETDATE(), 'SISTEMA');
END
-- resultados de contato que não contam como cobrança no recuperado (além dos do tipo "Não atendido")
IF COL_LENGTH('dbo.Cob_Resultados', 'ContaRecuperado') IS NULL
BEGIN
  ALTER TABLE dbo.Cob_Resultados ADD ContaRecuperado BIT NOT NULL CONSTRAINT DF_CobRes_ContaRec DEFAULT 1;
  EXEC(N'UPDATE dbo.Cob_Resultados SET ContaRecuperado = 0 WHERE Codigo IN (''28'', ''30'', ''32'')');
END
IF OBJECT_ID('dbo.Cob_Comprovante') IS NULL
CREATE TABLE dbo.Cob_Comprovante (
  Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  CodCliente VARCHAR(20) NOT NULL,
  Cliente NVARCHAR(150) NULL,
  Valor DECIMAL(18,2) NULL,
  DataPagamento DATE NULL,
  Obs NVARCHAR(300) NULL,
  Arquivo VARBINARY(MAX) NOT NULL,
  NomeArquivo NVARCHAR(200) NULL,
  Tipo VARCHAR(60) NULL,
  Tamanho INT NULL,
  Usuario NVARCHAR(100) NOT NULL,
  CriadoEm DATETIME NOT NULL,
  LimiteEm DATE NOT NULL,
  Status VARCHAR(15) NOT NULL DEFAULT 'AGUARDANDO',
  ConferidoPor NVARCHAR(100) NULL,
  ConferidoEm DATETIME NULL,
  Motivo NVARCHAR(300) NULL
);
-- pagamento conferido no extrato, sem arquivo: Forma = 'EXTRATO' (Arquivo fica vazio)
IF COL_LENGTH('dbo.Cob_Comprovante', 'Forma') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Forma VARCHAR(10) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'MeioPagto') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD MeioPagto NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'Identificacao') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Identificacao NVARCHAR(80) NULL;
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.Cob_Comprovante') AND name = 'Arquivo' AND is_nullable = 0)
  ALTER TABLE dbo.Cob_Comprovante ALTER COLUMN Arquivo VARBINARY(MAX) NULL;
IF OBJECT_ID('dbo.Cob_ComprovanteDoc') IS NULL
CREATE TABLE dbo.Cob_ComprovanteDoc (
  IdComprovante INT NOT NULL,
  Documento NVARCHAR(60) NOT NULL,
  Valor DECIMAL(18,2) NULL
);
-- composição do valor pago de cada título (o Contas a Receber do ERP tem um campo só para juros + multa na baixa)
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'ValorOriginal') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD ValorOriginal DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'Juros') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD Juros DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'Multa') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD Multa DECIMAL(18,2) NULL;
-- isenção acima da alçada (quem autorizou), pagamento parcial, conferência do supervisor e conciliação com o extrato
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'JurosCalculado') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD JurosCalculado DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'MultaCalculada') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD MultaCalculada DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'AutorizadoPor') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD AutorizadoPor NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'Parcial') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Parcial BIT NOT NULL CONSTRAINT DF_CobComp_Parcial DEFAULT 0;
IF COL_LENGTH('dbo.Cob_Comprovante', 'Conferir') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Conferir BIT NOT NULL CONSTRAINT DF_CobComp_Conferir DEFAULT 0;
IF COL_LENGTH('dbo.Cob_Comprovante', 'ConciliadoEm') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD ConciliadoEm DATETIME NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'ConciliadoCom') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD ConciliadoCom NVARCHAR(300) NULL;
IF COL_LENGTH('dbo.Cob_ComprovanteDoc', 'PagoPrincipal') IS NULL ALTER TABLE dbo.Cob_ComprovanteDoc ADD PagoJuros DECIMAL(18,2) NULL, PagoMulta DECIMAL(18,2) NULL, PagoPrincipal DECIMAL(18,2) NULL, Saldo DECIMAL(18,2) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'RegraParcial') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD RegraParcial NVARCHAR(20) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'Aprovar') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Aprovar BIT NOT NULL CONSTRAINT DF_CobComp_Aprovar DEFAULT 0;
IF COL_LENGTH('dbo.Cob_Comprovante', 'DescontoQuitacao') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD DescontoQuitacao DECIMAL(18,2) NULL;
-- por onde o cliente informou o pagamento (LIGACAO, WHATSAPP, EMAIL, COMPROVANTE, EXTRATO): também vira ocorrência no histórico
IF COL_LENGTH('dbo.Cob_Comprovante', 'Canal') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD Canal VARCHAR(20) NULL;
-- pagamento confirmado pelo supervisor: não tem mais prazo nem volta para a cobrança, só falta baixar no ERP
IF COL_LENGTH('dbo.Cob_Comprovante', 'ConfirmadoEm') IS NULL ALTER TABLE dbo.Cob_Comprovante ADD ConfirmadoEm DATETIME NULL, ConfirmadoPor NVARCHAR(100) NULL;
IF COL_LENGTH('dbo.Cob_Comprovante', 'ConfirmadoEm') IS NOT NULL
  EXEC(N'UPDATE dbo.Cob_Comprovante SET ConfirmadoEm = GETDATE(), ConfirmadoPor = LTRIM(SUBSTRING(ConciliadoCom, 16, CHARINDEX('' em '', ConciliadoCom + '' em '', 16) - 16)),
          Status = CASE WHEN Status = ''SEM_BAIXA'' THEN ''AGUARDANDO'' ELSE Status END
        WHERE ConfirmadoEm IS NULL AND ConciliadoCom LIKE ''confirmado por %'' AND Status IN (''AGUARDANDO'', ''SEM_BAIXA'')');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobCompDoc_Doc') CREATE INDEX IX_CobCompDoc_Doc ON dbo.Cob_ComprovanteDoc (Documento, IdComprovante);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobComp_Status') CREATE INDEX IX_CobComp_Status ON dbo.Cob_Comprovante (Status, CriadoEm);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobPix_PagoEm') CREATE INDEX IX_CobPix_PagoEm ON dbo.Cob_Pix (PagoEm);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobRet_DocImp') CREATE INDEX IX_CobRet_DocImp ON dbo.Cob_Retorno (Documento, ImportadoEm);
-- baixas feitas pela tela "Baixar contas a receber" (o que foi tirado do Contas a Receber e posto no Contas Recebidas do ERP)
IF OBJECT_ID('dbo.Cob_BaixaReceber') IS NULL
CREATE TABLE dbo.Cob_BaixaReceber (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  DataHora DATETIME NOT NULL CONSTRAINT DF_CobBxRec_Data DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  IdComprovante INT NULL,
  Base NVARCHAR(128) NULL,
  Documento NVARCHAR(60) NULL,
  DataPag DATE NULL,
  ValorTitulo DECIMAL(18,2) NULL,
  Principal DECIMAL(18,2) NULL,
  Desconto DECIMAL(18,2) NULL,
  Multa DECIMAL(18,2) NULL,
  Juros DECIMAL(18,2) NULL,
  Total DECIMAL(18,2) NULL,
  Parcial BIT NOT NULL CONSTRAINT DF_CobBxRec_Parcial DEFAULT 0,
  Forma NVARCHAR(30) NULL,
  Cheque NVARCHAR(30) NULL,
  Obs NVARCHAR(300) NULL
);
-- forma de pagamento do ERP e o lançamento no caixa/banco feito junto com a baixa
IF COL_LENGTH('dbo.Cob_BaixaReceber', 'MovData') IS NULL ALTER TABLE dbo.Cob_BaixaReceber ADD MovData DATE NULL, MovNumero VARCHAR(10) NULL, MovConta VARCHAR(10) NULL, MovGrupo VARCHAR(10) NULL;
-- extrato do banco importado (OFX): créditos para conciliar com os pagamentos lançados
IF OBJECT_ID('dbo.Cob_ExtratoBanco') IS NULL
CREATE TABLE dbo.Cob_ExtratoBanco (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  FitId NVARCHAR(120) NOT NULL,
  Conta NVARCHAR(60) NULL,
  Data DATE NOT NULL,
  Valor DECIMAL(18,2) NOT NULL,
  Descricao NVARCHAR(300) NULL,
  Arquivo NVARCHAR(200) NULL,
  ImportadoEm DATETIME NOT NULL,
  Usuario NVARCHAR(100) NULL,
  IdComprovante INT NULL
);
-- recados do supervisor para os operadores (aparecem na tela do operador até ele clicar em Entendi)
IF OBJECT_ID('dbo.Cob_Recado') IS NULL
CREATE TABLE dbo.Cob_Recado (
  Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  Grupo INT NULL,
  De NVARCHAR(100) NOT NULL,
  Para NVARCHAR(100) NOT NULL,
  Texto NVARCHAR(600) NOT NULL,
  Urgente BIT NOT NULL DEFAULT 0,
  CriadoEm DATETIME NOT NULL,
  LidoEm DATETIME NULL
);
IF COL_LENGTH('dbo.Cob_Recado', 'Resposta') IS NULL ALTER TABLE dbo.Cob_Recado ADD Resposta NVARCHAR(600) NULL, RespondidoEm DATETIME NULL, RespostaA INT NULL;
-- ligações transcritas: texto, resumo e a avaliação de qualidade (checklist)
IF OBJECT_ID('dbo.Cob_LigacaoTranscrita') IS NULL
CREATE TABLE dbo.Cob_LigacaoTranscrita (
  Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
  DataHora DATETIME NOT NULL,
  Usuario NVARCHAR(100) NOT NULL,
  CodCliente VARCHAR(20) NULL,
  Cliente NVARCHAR(150) NULL,
  Documento NVARCHAR(60) NULL,
  Faixa VARCHAR(20) NULL,
  Segundos INT NULL,
  Texto NVARCHAR(MAX) NOT NULL,
  Resumo NVARCHAR(1000) NULL,
  Nota DECIMAL(4,1) NULL,
  Itens NVARCHAR(MAX) NULL,
  PontoForte NVARCHAR(400) NULL,
  Melhorar NVARCHAR(400) NULL,
  AvaliadaEm DATETIME NULL,
  Erro NVARCHAR(300) NULL
);
IF COL_LENGTH('dbo.Cob_Terceirizacao', 'MotivoEncerramento') IS NULL
  ALTER TABLE dbo.Cob_Terceirizacao ADD MotivoEncerramento NVARCHAR(500) NULL;
IF COL_LENGTH('dbo.Cob_Terceirizacao', 'EscritorioId') IS NULL
  ALTER TABLE dbo.Cob_Terceirizacao ADD EscritorioId INT NULL, Modelo VARCHAR(20) NULL, ComissaoPercJud DECIMAL(9,2) NULL, PercHonorarios DECIMAL(9,2) NULL,
    PrazoRepasseDias INT NULL, PrazoDevolucaoDias INT NULL, Fase VARCHAR(20) NULL, Processo NVARCHAR(60) NULL, FaseJudicialEm DATETIME NULL;

-- prestação de contas do escritório (cada repasse recebido)
IF OBJECT_ID('dbo.Cob_TercRepasses') IS NULL
CREATE TABLE dbo.Cob_TercRepasses (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  TercId INT NOT NULL,
  DataPagamento DATE NULL,                -- quando o devedor pagou ao escritório
  DataRepasse DATE NOT NULL,              -- quando o escritório repassou para a empresa
  PagoDevedor DECIMAL(18,2) NOT NULL,     -- total que o devedor pagou
  Principal DECIMAL(18,2) NOT NULL,
  JurosMulta DECIMAL(18,2) NOT NULL,
  Honorarios DECIMAL(18,2) NOT NULL,      -- ficou com o escritório (cobrado do devedor)
  Comissao DECIMAL(18,2) NOT NULL,        -- descontada pelo escritório (custo da empresa)
  Desconto DECIMAL(18,2) NOT NULL,        -- desconto dado ao devedor
  Repassado DECIMAL(18,2) NOT NULL,
  Observacao NVARCHAR(500) NULL,
  Usuario NVARCHAR(100) NULL,
  CriadoEm DATETIME NOT NULL CONSTRAINT DF_CobRep_Criado DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobRep_Terc')
  CREATE INDEX IX_CobRep_Terc ON dbo.Cob_TercRepasses (TercId);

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

-- ============ TABELAS PADRÃO DO ERP (alimentadas pela carga; ver services/cargaErp.ts) ============
-- Base = nome do banco/base cadastrado no sistema (a mesma chave das bases do ERP).
IF OBJECT_ID('dbo.Cob_ErpClientes') IS NULL
CREATE TABLE dbo.Cob_ErpClientes (
  Base NVARCHAR(128) NOT NULL, Codigo NVARCHAR(40) NOT NULL, Nome NVARCHAR(200) NULL,
  Documento NVARCHAR(40) NULL, Telefone NVARCHAR(100) NULL, Email NVARCHAR(300) NULL,
  AtualizadoEm DATETIME NOT NULL DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobErpCli')
CREATE CLUSTERED INDEX IX_CobErpCli ON dbo.Cob_ErpClientes (Base, Codigo);
-- endereço do cliente (opcional no de-para): o birô manda o comunicado de negativação por carta
IF COL_LENGTH('dbo.Cob_ErpClientes', 'RazaoSocial') IS NULL
  ALTER TABLE dbo.Cob_ErpClientes ADD RazaoSocial NVARCHAR(200) NULL, Endereco NVARCHAR(200) NULL, Numero NVARCHAR(20) NULL, Complemento NVARCHAR(100) NULL,
    Bairro NVARCHAR(100) NULL, Cidade NVARCHAR(100) NULL, UF NVARCHAR(2) NULL, CEP NVARCHAR(10) NULL;

-- ============ BIRÔ (Serasa / SPC / Boa Vista): arquivos de remessa gerados e retornos ============
IF OBJECT_ID('dbo.Cob_BiroLote') IS NULL
CREATE TABLE dbo.Cob_BiroLote (
  Id INT IDENTITY(1,1) PRIMARY KEY,
  Tipo CHAR(1) NOT NULL,                  -- I = inclusão (negativar), E = exclusão (tirar o nome)
  Biro VARCHAR(12) NOT NULL,
  Sequencial INT NOT NULL,
  Arquivo NVARCHAR(200) NOT NULL,
  Via VARCHAR(12) NOT NULL CONSTRAINT DF_CobBiroLote_Via DEFAULT 'ARQUIVO',   -- ARQUIVO ou WEBSERVICE
  Qtd INT NOT NULL, Valor DECIMAL(18,2) NOT NULL,
  Conteudo NVARCHAR(MAX) NULL,
  GeradoEm DATETIME NOT NULL CONSTRAINT DF_CobBiroLote_Em DEFAULT GETDATE(),
  Usuario NVARCHAR(100) NULL,
  RetornoEm DATETIME NULL, RetornoResumo NVARCHAR(400) NULL
);
-- endereço digitado na tela quando o ERP não tem (vale para o CNPJ/CPF em todas as empresas)
IF OBJECT_ID('dbo.Cob_BiroEndereco') IS NULL
CREATE TABLE dbo.Cob_BiroEndereco (
  Cnpj VARCHAR(14) NOT NULL PRIMARY KEY,
  Nome NVARCHAR(200) NULL, Endereco NVARCHAR(200) NULL, Numero NVARCHAR(20) NULL, Complemento NVARCHAR(100) NULL,
  Bairro NVARCHAR(100) NULL, Cidade NVARCHAR(100) NULL, UF NVARCHAR(2) NULL, CEP NVARCHAR(10) NULL,
  AlteradoEm DATETIME NOT NULL CONSTRAINT DF_CobBiroEnd_Em DEFAULT GETDATE(), AlteradoPor NVARCHAR(100) NULL
);
IF COL_LENGTH('dbo.Cob_Negativacao', 'LoteInclusao') IS NULL
  ALTER TABLE dbo.Cob_Negativacao ADD LoteInclusao INT NULL, LoteExclusao INT NULL, ExclusaoEnviadaEm DATETIME NULL, RetornoBiro NVARCHAR(300) NULL;

IF OBJECT_ID('dbo.Cob_ErpTiposDoc') IS NULL
CREATE TABLE dbo.Cob_ErpTiposDoc (
  Base NVARCHAR(128) NOT NULL, Codigo NVARCHAR(20) NOT NULL, Sigla NVARCHAR(30) NULL, Descricao NVARCHAR(100) NULL,
  AtualizadoEm DATETIME NOT NULL DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobErpTip')
CREATE CLUSTERED INDEX IX_CobErpTip ON dbo.Cob_ErpTiposDoc (Base, Codigo);

IF OBJECT_ID('dbo.Cob_ErpReceber') IS NULL
CREATE TABLE dbo.Cob_ErpReceber (
  Base NVARCHAR(128) NOT NULL, Documento NVARCHAR(60) NOT NULL, Cliente NVARCHAR(40) NOT NULL,
  TipoDoc NVARCHAR(20) NULL, NotaFiscal NVARCHAR(30) NULL, Parcela NVARCHAR(10) NULL, Vendedor NVARCHAR(30) NULL,
  Emissao DATE NULL, Vencimento DATE NULL, Valor DECIMAL(18,2) NULL, JurosDia DECIMAL(18,6) NULL, Multa DECIMAL(18,2) NULL,
  Protestado BIT NULL, AtualizadoEm DATETIME NOT NULL DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobErpRec')
CREATE CLUSTERED INDEX IX_CobErpRec ON dbo.Cob_ErpReceber (Base, Documento);

IF OBJECT_ID('dbo.Cob_ErpRecebidas') IS NULL
CREATE TABLE dbo.Cob_ErpRecebidas (
  Base NVARCHAR(128) NOT NULL, Documento NVARCHAR(60) NOT NULL, Cliente NVARCHAR(40) NULL,
  TipoDoc NVARCHAR(20) NULL, FormaPagamento NVARCHAR(60) NULL, Vencimento DATE NULL, Pagamento DATE NOT NULL,
  Valor DECIMAL(18,2) NULL, Multa DECIMAL(18,2) NULL, Juros DECIMAL(18,2) NULL, Acrescimos DECIMAL(18,2) NULL,
  TaxaCobranca DECIMAL(18,2) NULL, Desconto DECIMAL(18,2) NULL, AtualizadoEm DATETIME NOT NULL DEFAULT GETDATE()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobErpPag')
CREATE CLUSTERED INDEX IX_CobErpPag ON dbo.Cob_ErpRecebidas (Base, Pagamento);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobErpPagDoc')
CREATE INDEX IX_CobErpPagDoc ON dbo.Cob_ErpRecebidas (Documento);

-- títulos marcados como protestados pelo sistema (a carga não apaga essa marca)
IF OBJECT_ID('dbo.Cob_ErpProtestos') IS NULL
CREATE TABLE dbo.Cob_ErpProtestos (
  Base NVARCHAR(128) NOT NULL, Documento NVARCHAR(60) NOT NULL, MarcadoEm DATETIME NOT NULL DEFAULT GETDATE(),
  CONSTRAINT PK_CobErpProt PRIMARY KEY (Base, Documento)
);

-- histórico de cada carga
IF OBJECT_ID('dbo.Cob_ErpCarga') IS NULL
CREATE TABLE dbo.Cob_ErpCarga (
  Id INT IDENTITY(1,1) PRIMARY KEY, Base NVARCHAR(128) NOT NULL, Tabela VARCHAR(20) NOT NULL,
  Inicio DATETIME NOT NULL, Fim DATETIME NULL, Linhas INT NULL, Completa BIT NOT NULL DEFAULT 0,
  Ok BIT NOT NULL DEFAULT 0, Erro NVARCHAR(1000) NULL
);

-- metas de cada mês (para o histórico): carteira, empresas e operadores
IF OBJECT_ID('dbo.Cob_MetasMes') IS NULL
CREATE TABLE dbo.Cob_MetasMes (
  Mes CHAR(7) NOT NULL,                 -- aaaa-mm
  Tipo VARCHAR(10) NOT NULL,            -- CARTEIRA | EMPRESA | OPERADOR
  Nome NVARCHAR(100) NOT NULL,          -- '' na carteira
  Meta DECIMAL(18,2) NOT NULL,
  Manual BIT NOT NULL DEFAULT 0,        -- digitada à mão no histórico (mês antigo)
  AlteradoEm DATETIME NOT NULL DEFAULT GETDATE(),
  AlteradoPor NVARCHAR(100) NULL,
  CONSTRAINT PK_CobMetasMes PRIMARY KEY (Mes, Tipo, Nome)
);

IF OBJECT_ID('dbo.Cob_Presenca') IS NULL
CREATE TABLE dbo.Cob_Presenca (
  Usuario NVARCHAR(100) NOT NULL PRIMARY KEY,
  Perfil VARCHAR(20) NULL,
  Maquina NVARCHAR(100) NULL,
  AtualizadoEm DATETIME NOT NULL
);
`;

// Desempenho: chave do documento já normalizada e indexada no histórico.
// Fica num lote separado: se o SQL Server recusar (permissão), o sistema continua com a expressão antiga.
const SQL_DOCCHAVE = `
IF COL_LENGTH('dbo.Cob_Historico', 'DocChave') IS NULL
  ALTER TABLE dbo.Cob_Historico ADD DocChave AS CAST(UPPER(LTRIM(RTRIM(ISNULL(Documento, '')))) AS NVARCHAR(60)) PERSISTED;
`;
const SQL_DOCCHAVE_IDX = `
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_DocChave')
  CREATE INDEX IX_CobHist_DocChave ON dbo.Cob_Historico (DocChave, Id) INCLUDE (Tipo, DataHora, Usuario, DataPrevista);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_TipoData')
  CREATE INDEX IX_CobHist_TipoData ON dbo.Cob_Historico (Tipo, DataHora) INCLUDE (Usuario, DocChave, DataPrevista, CodCliente);
-- agendamentos do dia (Agendados para hoje, lembretes, resumo dos agendamentos)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobHist_Agenda')
  CREATE INDEX IX_CobHist_Agenda ON dbo.Cob_Historico (DataPrevista, Tipo) INCLUDE (DocChave, Usuario, CodCliente, HoraPrevista, Vencimento);
-- tarefas pendentes (lidas a cada abertura do painel)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CobTarefas_Status') AND OBJECT_ID('dbo.Cob_Tarefas') IS NOT NULL
  CREATE INDEX IX_CobTarefas_Status ON dbo.Cob_Tarefas (Status) INCLUDE (CodCliente, Operador);
`;
let temDocChave = false;

/** Expressão da chave do documento no histórico: usa a coluna indexada quando ela existe. */
/** Regra do "recuperado pela cobrança", igual para qualquer forma de pagamento (boleto, retorno do banco, PIX, depósito):
 *  só conta título pago DEPOIS do vencimento (pago em dia o cliente pagaria de qualquer jeito). Vai dentro da
 *  subconsulta que acha a última cobrança registrada antes do pagamento (alias da baixa: R). */
export const SO_EM_ATRASO = (r: string): string => `AND CAST(${r}.[DataPag] AS DATE) > CAST(${r}.[DataVen] AS DATE)`;

/** Cobrança que vale para o recuperado (alias do histórico: h; da baixa: r). Fica de fora:
 *  - resultado sem contato efetivo: tipo "Não atendido" ou marcado como "não conta no recuperado" no cadastro de resultados;
 *  - registro feito depois de o sistema já saber do pagamento: PIX do sistema pago, título no retorno do banco,
 *    ou "Já pagou" lançado por outro usuário, ou pelo mesmo usuário mais de 30 minutos antes (o Já pagou feito na
 *    própria ligação, dentro do registro, continua valendo). */
export const COBRANCA_VALIDA = (h: string, r: string): string => {
  const doc = `UPPER(LTRIM(RTRIM(${r}.[Doc])))`;
  return `AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Resultados RS WHERE RS.Codigo = LEFT(LTRIM(ISNULL(${h}.ResultadoContato, '')), 2) AND (RS.Tipo = 'NAO_ATENDIDO' OR RS.ContaRecuperado = 0))
    AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Pix PX WHERE PX.PagoEm IS NOT NULL AND PX.PagoEm <= ${h}.DataHora AND (',' + UPPER(REPLACE(ISNULL(PX.Documentos, ''), ' ', '')) + ',') LIKE '%,' + REPLACE(${doc}, ' ', '') + ',%')
    AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Retorno RT WHERE RT.Documento IS NOT NULL AND UPPER(LTRIM(RTRIM(RT.Documento))) = ${doc} AND RT.ImportadoEm <= ${h}.DataHora)
    AND NOT EXISTS (SELECT 1 FROM dbo.Cob_ComprovanteDoc CD INNER JOIN dbo.Cob_Comprovante CC ON CC.Id = CD.IdComprovante
      WHERE UPPER(LTRIM(RTRIM(CD.Documento))) = ${doc} AND CC.Status <> 'COBRAR'
        AND (CC.CriadoEm < DATEADD(minute, -30, ${h}.DataHora) OR (CC.CriadoEm <= ${h}.DataHora AND UPPER(LTRIM(RTRIM(CC.Usuario))) <> UPPER(LTRIM(RTRIM(${h}.Usuario))))))`;
};
export function docHist(alias: string): string {
  return temDocChave ? `${alias}.DocChave` : `UPPER(LTRIM(RTRIM(${alias}.Documento)))`;
}

export async function criarTabelas(): Promise<void> {
  await obterPool().request().batch(SQL_TABELAS);
  try {
    await obterPool().request().batch(SQL_DOCCHAVE);
    await obterPool().request().batch(SQL_DOCCHAVE_IDX);
  } catch (e) {
    console.error('Aviso: não foi possível criar a coluna indexada DocChave (o sistema segue funcionando, só mais lento):', (e as Error).message);
  }
  const r = await consultar<{ Tem: number }>("SELECT CASE WHEN COL_LENGTH('dbo.Cob_Historico', 'DocChave') IS NULL THEN 0 ELSE 1 END AS Tem");
  temDocChave = r[0]?.Tem === 1;
}
