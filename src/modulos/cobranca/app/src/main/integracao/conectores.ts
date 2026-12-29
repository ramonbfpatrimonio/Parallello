// ============================================================
// CONECTORES DE BANCO (só leitura) PARA A CARGA DO ERP
// SQL Server (outro servidor), Oracle, PostgreSQL, MySQL/MariaDB e Firebird.
// Os componentes de cada banco são opcionais (optionalDependencies): são instalados pelo
// atualizar.bat (npm install). Se faltar algum, a mensagem diz qual instalar.
// ============================================================
import * as sql from 'mssql';
import { montarConfig } from '../db';
import type { OrigemErp, TipoBancoErp } from '../config';

export interface Conexao {
  /** Executa um SELECT; parâmetros posicionais (use ph(1), ph(2)... no texto). */
  consultar(texto: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
  fechar(): Promise<void>;
}

export interface Dialeto {
  /** Marcador do parâmetro n (1, 2...). */
  ph(n: number): string;
  /** Nome de tabela/coluna com aspas quando precisa (espaço, acento, minúsculas no Oracle...). */
  nome(n: string): string;
  /** Apelido de coluna que preserva maiúsculas/minúsculas. */
  apelido(n: string): string;
  /** Limita a consulta a N linhas. */
  limitar(selectSemLimite: string, n: number): string;
  /** Expressão convertida para texto (para comparar o código do cliente). */
  texto(expr: string): string;
}

const simples = /^[A-Za-z_][A-Za-z0-9_$#]*$/;
// tabela pode vir com dono/esquema: "DONO.TABELA" ou "dbo.Clientes"
const partes = (n: string, aspas: (p: string) => string, forcar = false) =>
  n.split('.').map((p) => p.trim()).map((p) => (!forcar && simples.test(p) ? p : aspas(p.replace(/^["[`]|["\]`]$/g, '')))).join('.');

export const DIALETOS: Record<TipoBancoErp, Dialeto> = {
  SQLSERVER_MESMO: { ph: (n) => `@p${n}`, nome: (n) => partes(n, (p) => `[${p.replace(/]/g, ']]')}]`, true), apelido: (n) => `[${n}]`, limitar: (s, n) => s.replace(/^\s*SELECT\s/i, `SELECT TOP ${n} `), texto: (e) => `LTRIM(RTRIM(CAST(${e} AS NVARCHAR(40))))` },
  SQLSERVER: { ph: (n) => `@p${n}`, nome: (n) => partes(n, (p) => `[${p.replace(/]/g, ']]')}]`, true), apelido: (n) => `[${n}]`, limitar: (s, n) => s.replace(/^\s*SELECT\s/i, `SELECT TOP ${n} `), texto: (e) => `LTRIM(RTRIM(CAST(${e} AS NVARCHAR(40))))` },
  ORACLE: { ph: (n) => `:${n}`, nome: (n) => partes(n, (p) => `"${p.replace(/"/g, '""')}"`), apelido: (n) => `"${n}"`, limitar: (s, n) => `SELECT * FROM (${s}) WHERE ROWNUM <= ${n}`, texto: (e) => `TRIM(TO_CHAR(${e}))` },
  POSTGRES: { ph: (n) => `$${n}`, nome: (n) => partes(n, (p) => `"${p.replace(/"/g, '""')}"`), apelido: (n) => `"${n}"`, limitar: (s, n) => `${s} LIMIT ${n}`, texto: (e) => `TRIM(CAST(${e} AS TEXT))` },
  MYSQL: { ph: () => '?', nome: (n) => partes(n, (p) => `\`${p.replace(/`/g, '``')}\``, true), apelido: (n) => `\`${n}\``, limitar: (s, n) => `${s} LIMIT ${n}`, texto: (e) => `TRIM(CAST(${e} AS CHAR))` },
  FIREBIRD: { ph: () => '?', nome: (n) => partes(n, (p) => `"${p.replace(/"/g, '""')}"`), apelido: (n) => `"${n}"`, limitar: (s, n) => s.replace(/^\s*SELECT\s/i, `SELECT FIRST ${n} `), texto: (e) => `TRIM(CAST(${e} AS VARCHAR(40)))` },
};

export const NOME_TIPO: Record<TipoBancoErp, string> = {
  SQLSERVER_MESMO: 'SQL Server deste servidor (mesmo do sistema)',
  SQLSERVER: 'SQL Server (outro servidor)',
  ORACLE: 'Oracle',
  POSTGRES: 'PostgreSQL',
  MYSQL: 'MySQL / MariaDB',
  FIREBIRD: 'Firebird',
};
export const PORTA_PADRAO: Partial<Record<TipoBancoErp, number>> = { SQLSERVER: 1433, ORACLE: 1521, POSTGRES: 5432, MYSQL: 3306, FIREBIRD: 3050 };
const PACOTE: Partial<Record<TipoBancoErp, string>> = { ORACLE: 'oracledb', POSTGRES: 'pg', MYSQL: 'mysql2', FIREBIRD: 'node-firebird' };

function carregar(tipo: TipoBancoErp): any {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const pacote = PACOTE[tipo];
  if (!pacote) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(tipo === 'MYSQL' ? 'mysql2/promise' : pacote);
  } catch {
    throw new Error(`O componente de conexão com ${NOME_TIPO[tipo]} não está instalado. No servidor, rode o atualizar.bat como administrador (ele instala o pacote "${pacote}"), ou na pasta do sistema: npm install ${pacote}`);
  }
}

/** Abre a conexão com o banco do ERP do cliente (para o SQL Server deste servidor não é usada). */
export async function abrirConexao(o: OrigemErp, senha: string): Promise<Conexao> {
  const host = (o.host ?? '').trim(), porta = Number(o.porta) || PORTA_PADRAO[o.tipo], banco = (o.banco ?? '').trim(), usuario = (o.usuario ?? '').trim();
  if (o.tipo !== 'SQLSERVER_MESMO' && !host) throw new Error('Informe o servidor (endereço) do banco do ERP.');
  switch (o.tipo) {
    case 'SQLSERVER_MESMO':
      throw new Error('O SQL Server deste servidor é lido direto pela carga.');
    case 'SQLSERVER': {
      const p = new sql.ConnectionPool({ ...montarConfig({ instancia: porta && !host.includes(',') && !host.includes('\\') ? `${host},${porta}` : host, banco, usuario, senha } as never, 15), requestTimeout: 600000 });
      await p.connect();
      return {
        async consultar(texto, params = []) {
          const req = p.request();
          params.forEach((v, i) => req.input(`p${i + 1}`, v instanceof Date ? sql.DateTime : sql.NVarChar(sql.MAX), v));
          return ((await req.query(texto)).recordset ?? []) as Record<string, unknown>[];
        },
        async fechar() { try { await p.close(); } catch { /* ignora */ } },
      };
    }
    case 'ORACLE': {
      const ora = carregar('ORACLE');
      const c = await ora.getConnection({ user: usuario, password: senha, connectString: `${host}:${porta}/${banco}` });
      return {
        async consultar(texto, params = []) {
          const r = await c.execute(texto, params, { outFormat: ora.OUT_FORMAT_OBJECT, fetchArraySize: 1000, maxRows: 0 });
          return (r.rows ?? []) as Record<string, unknown>[];
        },
        async fechar() { try { await c.close(); } catch { /* ignora */ } },
      };
    }
    case 'POSTGRES': {
      const pg = carregar('POSTGRES');
      const c = new pg.Client({ host, port: porta, database: banco, user: usuario, password: senha, connectionTimeoutMillis: 15000 });
      await c.connect();
      return {
        async consultar(texto, params = []) { return ((await c.query(texto, params)).rows ?? []) as Record<string, unknown>[]; },
        async fechar() { try { await c.end(); } catch { /* ignora */ } },
      };
    }
    case 'MYSQL': {
      const my = carregar('MYSQL');
      const c = await my.createConnection({ host, port: porta, database: banco, user: usuario, password: senha, connectTimeout: 15000, dateStrings: false });
      return {
        async consultar(texto, params = []) { const [rows] = await c.query(texto, params); return rows as Record<string, unknown>[]; },
        async fechar() { try { await c.end(); } catch { /* ignora */ } },
      };
    }
    case 'FIREBIRD': {
      const fb = carregar('FIREBIRD');
      const db: any = await new Promise((ok, erro) => fb.attach({ host, port: porta, database: banco, user: usuario, password: senha, lowercase_keys: false },   // eslint-disable-line @typescript-eslint/no-explicit-any
        (e: Error, d: unknown) => (e ? erro(e) : ok(d))));
      return {
        consultar(texto, params = []) {
          return new Promise((ok, erro) => db.query(texto, params, (e: Error, rows: Record<string, unknown>[]) => (e ? erro(e) : ok(rows ?? []))));
        },
        async fechar() { try { db.detach(); } catch { /* ignora */ } },
      };
    }
  }
}

/** Valor de uma linha pelo nome da coluna padrão (Oracle/Firebird podem devolver o nome em maiúsculas). */
export function valorDe(linha: Record<string, unknown>, coluna: string): unknown {
  if (coluna in linha) return linha[coluna];
  const k = Object.keys(linha).find((x) => x.toUpperCase() === coluna.toUpperCase());
  return k ? linha[k] : undefined;
}
