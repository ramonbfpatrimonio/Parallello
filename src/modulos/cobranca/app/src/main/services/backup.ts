// ============================================================
// BACKUP DAS TABELAS DO SISTEMA (Cob_*)
// Gera dados\backup\cobranca-AAAAMMDD-HHMM.json.gz com todas as tabelas Cob_*
// e, se configurada, uma cópia numa pasta extra (outro disco ou pasta da rede).
// ============================================================
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { consultar, transacao } from '../db';
import { pastaDados } from '../config';

const PREFIXO = 'cobranca-';

export function pastaBackup(): string {
  return path.join(pastaDados(), 'backup');
}

const doisDig = (n: number) => String(n).padStart(2, '0');

export interface InfoBackup { arquivo: string; tamanho: number; data: string }

/** Lê as tabelas Cob_* e grava o arquivo compactado. Devolve um resumo. */
export async function fazerBackup(pastaExtra: string, manterDias: number, sufixo = ''): Promise<string> {
  const tabelas = (await consultar<{ name: string }>("SELECT name FROM sys.tables WHERE name LIKE 'Cob[_]%' ORDER BY name")).map((t) => t.name);
  const dados: Record<string, unknown[]> = {};
  let linhas = 0;
  for (const t of tabelas) {
    if (!/^Cob_[A-Za-z0-9_]+$/.test(t)) continue;
    const r = await consultar(`SELECT * FROM dbo.[${t}]`);
    dados[t] = r;
    linhas += r.length;
  }
  const banco = (await consultar<{ Nome: string }>('SELECT DB_NAME() AS Nome'))[0]?.Nome ?? '';
  const agora = new Date();
  const nome = `${PREFIXO}${agora.getFullYear()}${doisDig(agora.getMonth() + 1)}${doisDig(agora.getDate())}-${doisDig(agora.getHours())}${doisDig(agora.getMinutes())}${doisDig(agora.getSeconds())}${sufixo}.json.gz`;
  const conteudo = zlib.gzipSync(Buffer.from(JSON.stringify({ sistema: 'cobranca', versao: 1, banco, geradoEm: agora.toISOString(), tabelas: dados })));
  fs.mkdirSync(pastaBackup(), { recursive: true });
  const destino = path.join(pastaBackup(), nome);
  fs.writeFileSync(destino, conteudo);
  limparAntigos(pastaBackup(), manterDias);

  let extra = '';
  if (pastaExtra.trim()) {
    try {
      fs.mkdirSync(pastaExtra.trim(), { recursive: true });
      fs.copyFileSync(destino, path.join(pastaExtra.trim(), nome));
      limparAntigos(pastaExtra.trim(), manterDias);
      extra = ` Cópia em ${pastaExtra.trim()}.`;
    } catch (e) {
      extra = ` ATENÇÃO: não foi possível copiar para ${pastaExtra.trim()} (${(e as Error).message}).`;
    }
  }
  const mb = (conteudo.length / 1048576).toFixed(2).replace('.', ',');
  return `Backup de ${Object.keys(dados).length} tabelas (${linhas.toLocaleString('pt-BR')} linhas, ${mb} MB) gravado em ${destino}.${extra}`;
}

function limparAntigos(pasta: string, manterDias: number): void {
  if (!(manterDias > 0)) return;
  const limite = Date.now() - manterDias * 86400000;
  for (const f of fs.readdirSync(pasta)) {
    if (!f.startsWith(PREFIXO) || !f.endsWith('.json.gz')) continue;
    const p = path.join(pasta, f);
    try { if (fs.statSync(p).mtimeMs < limite) fs.unlinkSync(p); } catch { /* ignora */ }
  }
}

export function listarBackups(): InfoBackup[] {
  const pasta = pastaBackup();
  if (!fs.existsSync(pasta)) return [];
  return fs.readdirSync(pasta)
    .filter((f) => f.startsWith(PREFIXO) && f.endsWith('.json.gz'))
    .map((f) => { const st = fs.statSync(path.join(pasta, f)); return { arquivo: f, tamanho: st.size, data: st.mtime.toISOString() }; })
    .sort((a, b) => b.data.localeCompare(a.data));
}

// ---------------------------------------------------------------- restauração
/** Conteúdo resumido de um backup (para conferir antes de restaurar). */
export function lerBackup(arquivo: string): { geradoEm: string; banco: string; tabelas: { nome: string; linhas: number }[]; dados: Record<string, Record<string, unknown>[]> } {
  if (!/^cobranca-\d{8}-\d{4,6}(-seguranca|-antes-limpeza)?\.json\.gz$/.test(arquivo)) throw new Error('Arquivo de backup inválido.');
  const p = path.join(pastaBackup(), arquivo);
  if (!fs.existsSync(p)) throw new Error('Backup não encontrado na pasta de backup.');
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
  if (j?.sistema !== 'cobranca' || typeof j.tabelas !== 'object') throw new Error('Este arquivo não é um backup do sistema de cobrança.');
  const dados = j.tabelas as Record<string, Record<string, unknown>[]>;
  return { geradoEm: String(j.geradoEm ?? ''), banco: String(j.banco ?? ''), tabelas: Object.entries(dados).map(([nome, l]) => ({ nome, linhas: l.length })), dados };
}

/** Tabelas que nunca voltam do backup: a auditoria registra inclusive a própria restauração. */
const NAO_RESTAURAR = new Set(['Cob_Auditoria', 'Cob_Presenca']);

/**
 * Restaura as tabelas Cob_* do backup. Antes, grava um backup de segurança do estado atual.
 * Tudo numa transação: se uma tabela falhar, nada muda.
 */
export async function restaurarBackup(arquivo: string): Promise<string> {
  const b = lerBackup(arquivo);
  const seguranca = await fazerBackup('', 0, '-seguranca');
  const existentes = new Set((await consultar<{ name: string }>("SELECT name FROM sys.tables WHERE name LIKE 'Cob[_]%'")).map((t) => t.name));
  const alvo = Object.keys(b.dados).filter((t) => /^Cob_[A-Za-z0-9_]+$/.test(t) && existentes.has(t) && !NAO_RESTAURAR.has(t));
  let linhas = 0;
  await transacao(async (tx) => {
    for (const t of alvo) {
      const cols = await tx.consultar<{ name: string; tipo: string; ident: number }>(`
        SELECT c.name, TYPE_NAME(c.user_type_id) AS tipo, c.is_identity AS ident
        FROM sys.columns c WHERE c.object_id = OBJECT_ID(@t) AND c.is_computed = 0 AND TYPE_NAME(c.user_type_id) NOT IN ('timestamp','rowversion')
        ORDER BY c.column_id`, { t: `dbo.${t}` });
      const temIdent = cols.some((c) => c.ident);
      await tx.executar(`DELETE FROM dbo.[${t}]`);
      const rows = b.dados[t];
      if (!rows.length) continue;
      const usadas = cols.filter((c) => Object.prototype.hasOwnProperty.call(rows[0], c.name) || rows.some((r) => c.name in r));
      if (!usadas.length) continue;
      const porLote = Math.max(1, Math.floor(2000 / usadas.length));
      for (let i = 0; i < rows.length; i += porLote) {
        const parte = rows.slice(i, i + porLote);
        const p: Record<string, unknown> = {};
        const valores = parte.map((r, j) => `(${usadas.map((c, k) => {
          const nomeP = `p${j}_${k}`;
          p[nomeP] = converter(r[c.name], c.tipo);
          return `@${nomeP}`;
        }).join(',')})`);
        const colunas = usadas.map((c) => `[${c.name.replace(/]/g, ']]')}]`).join(',');
        await tx.executar(`${temIdent ? `SET IDENTITY_INSERT dbo.[${t}] ON;` : ''}
          INSERT INTO dbo.[${t}] (${colunas}) VALUES ${valores.join(',')};
          ${temIdent ? `SET IDENTITY_INSERT dbo.[${t}] OFF;` : ''}`, p);
        linhas += parte.length;
      }
    }
  });
  return `Backup de ${b.geradoEm ? new Date(b.geradoEm).toLocaleString('pt-BR') : arquivo} restaurado: ${alvo.length} tabelas, ${linhas.toLocaleString('pt-BR')} linhas.\n\nAntes disso foi feito um backup de segurança do estado anterior:\n${seguranca}\n\nReinicie o serviço (parar.bat e ligar.bat) para limpar as informações guardadas em memória.`;
}

function converter(v: unknown, tipo: string): unknown {
  if (v === null || v === undefined) return null;
  const t = tipo.toLowerCase();
  if ((t.includes('date') || t === 'smalldatetime') && typeof v === 'string') { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; }
  if (t === 'bit') return !!v;
  if ((t.includes('binary') || t === 'image') && v && typeof v === 'object' && (v as { type?: string }).type === 'Buffer') return Buffer.from((v as { data: number[] }).data);
  if ((t === 'bigint') && typeof v === 'number') return String(v);
  if (typeof v === 'number' && (t === 'decimal' || t === 'numeric' || t === 'money' || t === 'float' || t === 'real')) return v;
  return v;
}
