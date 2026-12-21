// ============================================================
// CADASTROS INICIAIS (instalação em cliente novo)
// O "Setup para cliente novo" leva um arquivo cadastros-iniciais.json com os cadastros fixos
// desta instalação: situações, resultados de contato, classificação por atraso, perfis de cobrador,
// modelos de mensagem, textos prontos e as regras das Configurações (acordo, distribuição,
// negativação, comissão, LGPD). Não leva nada da empresa nem do dia a dia: dados da empresa,
// usuários, senhas, e-mail, WhatsApp, PIX, telefonia, vendedores, metas, histórico, acordos...
// Na primeira conexão num banco novo (sem histórico), o sistema aplica o arquivo uma única vez.
// ============================================================
import * as fs from 'fs';
import * as path from 'path';
import { consultar, executar, transacao } from '../db';
import { pastaDados } from '../config';

export const TABELAS_FIXAS = ['Cob_Situacoes', 'Cob_Resultados', 'Cob_ClassAtraso', 'Cob_NiveisCobrador', 'Cob_Modelos'];
/** Grupos da Configuração que são regras do sistema (não são da empresa nem segredos). */
const GRUPOS_CONFIG = ['FINANCEIRO', 'DISTRIBUICAO', 'METAS', 'NEGATIVACAO', 'TEXTOS', 'ROTEIROS', 'COMISSAO', 'LGPD'];
/** Chaves desses grupos que são da empresa (metas em R$, metas de cada operador...). */
const CHAVES_FORA = new Set([
  'Meta de recebimento do mês (R$)', 'Meta de ligações por dia (por operador)', 'Metas de ligações por operador',
  'Meta de recuperação por operador (R$ no mês)', 'Metas de recuperação por operador', 'Metas por empresa',
]);
const MARCA = 'Cadastros iniciais aplicados';

export interface ArquivoCadastros {
  tipo: 'cadastros-iniciais'; geradoEm: string; versao: string;
  tabelas: Record<string, Record<string, unknown>[]>;
  config: { Grupo: string; Chave: string; Valor: string | null; Ordem: number }[];
}

/** Lê os cadastros fixos deste banco (usado pelo gerar-setup-cliente.bat). */
export async function exportarCadastros(versao: string): Promise<ArquivoCadastros> {
  const tabelas: Record<string, Record<string, unknown>[]> = {};
  for (const t of TABELAS_FIXAS) tabelas[t] = await consultar(`SELECT * FROM dbo.[${t}]`).catch(() => []);
  const cfg = await consultar<{ Grupo: string; Chave: string; Valor: string | null; Ordem: number }>(
    `SELECT Grupo, Chave, Valor, Ordem FROM dbo.Cob_Config WHERE Grupo IN (${GRUPOS_CONFIG.map((g) => `'${g}'`).join(',')})`);
  return { tipo: 'cadastros-iniciais', geradoEm: new Date().toISOString(), versao, tabelas, config: cfg.filter((c) => !CHAVES_FORA.has(c.Chave)) };
}

function acharArquivo(): string | null {
  const lugares = [
    process.env.COBRANCA_CADASTROS ?? '',
    path.join(__dirname, '..', '..', 'cadastros-iniciais.json'),        // dist/cadastros-iniciais.json (dentro do programa)
    path.join(__dirname, '..', '..', '..', 'cadastros-iniciais.json'),  // pasta do sistema
    path.join(pastaDados(), 'cadastros-iniciais.json'),
  ].filter(Boolean);
  return lugares.find((p) => fs.existsSync(p)) ?? null;
}

/**
 * Na primeira conexão num banco novo: aplica o cadastros-iniciais.json (uma vez só).
 * Banco que já tem histórico de cobrança nunca é tocado.
 */
export async function aplicarCadastrosIniciais(): Promise<string | null> {
  const arq = acharArquivo();
  if (!arq) return null;
  const ja = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @c`, { c: MARCA });
  if ((ja[0]?.N ?? 0) > 0) return null;
  const uso = await consultar<{ N: number }>('SELECT (SELECT COUNT(*) FROM dbo.Cob_Historico) + (SELECT COUNT(*) FROM dbo.Cob_Acordos) AS N');
  const marcar = (texto: string) => executar(`INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES ('SISTEMA', @c, @v, 0, GETDATE(), 'instalação')`, { c: MARCA, v: texto });
  if ((uso[0]?.N ?? 0) > 0) { await marcar('não aplicados: o banco já tinha uso'); return null; }
  const a = JSON.parse(fs.readFileSync(arq, 'utf8')) as ArquivoCadastros;
  if (a.tipo !== 'cadastros-iniciais') return null;
  let linhas = 0;
  await transacao(async (tx) => {
    for (const t of TABELAS_FIXAS) {
      const rows = a.tabelas?.[t];
      if (!rows?.length) continue;
      const cols = await tx.consultar<{ name: string; tipo: string; ident: number }>(`
        SELECT c.name, TYPE_NAME(c.user_type_id) AS tipo, c.is_identity AS ident FROM sys.columns c
        WHERE c.object_id = OBJECT_ID(@t) AND c.is_computed = 0 AND TYPE_NAME(c.user_type_id) NOT IN ('timestamp','rowversion') ORDER BY c.column_id`, { t: `dbo.${t}` });
      const usadas = cols.filter((c) => rows.some((r) => c.name in r));
      if (!usadas.length) continue;
      const temIdent = usadas.some((c) => c.ident);
      await tx.executar(`DELETE FROM dbo.[${t}]`);
      for (const r of rows) {
        const p: Record<string, unknown> = {};
        usadas.forEach((c, k) => {
          let v = r[c.name] ?? null;
          if (v !== null && /date/i.test(c.tipo) && typeof v === 'string') v = new Date(v);
          if (v !== null && c.tipo === 'bit') v = !!v;
          p[`p${k}`] = v;
        });
        await tx.executar(`${temIdent ? `SET IDENTITY_INSERT dbo.[${t}] ON;` : ''}
          INSERT INTO dbo.[${t}] (${usadas.map((c) => `[${c.name}]`).join(',')}) VALUES (${usadas.map((_c, k) => `@p${k}`).join(',')});
          ${temIdent ? `SET IDENTITY_INSERT dbo.[${t}] OFF;` : ''}`, p);
        linhas++;
      }
    }
    for (const c of a.config ?? []) {
      if (!GRUPOS_CONFIG.includes(c.Grupo) || CHAVES_FORA.has(c.Chave)) continue;
      await tx.executar(`MERGE dbo.Cob_Config AS T USING (SELECT @g AS Grupo, @c AS Chave) AS O ON T.Grupo = O.Grupo AND T.Chave = O.Chave
        WHEN MATCHED THEN UPDATE SET Valor = @v, AlteradoEm = GETDATE(), AlteradoPor = 'instalação'
        WHEN NOT MATCHED THEN INSERT (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES (@g, @c, @v, @o, GETDATE(), 'instalação');`,
        { g: c.Grupo, c: c.Chave, v: c.Valor, o: c.Ordem ?? 0 });
      linhas++;
    }
  });
  const msg = `aplicados em ${new Date().toLocaleString('pt-BR')} (${linhas} registro(s), arquivo de ${new Date(a.geradoEm).toLocaleDateString('pt-BR')})`;
  await marcar(msg);
  return `Cadastros iniciais ${msg}.`;
}
