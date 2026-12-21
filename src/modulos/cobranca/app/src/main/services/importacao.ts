// ============================================================
// IMPORTAÇÃO DA PLANILHA COBRANCA.xlsm PARA O BANCO
// Traz usuários, configurações, histórico, log de ligações e tarefas.
// Cada parte só é importada se a tabela correspondente estiver vazia.
// ============================================================
import * as XLSX from 'xlsx';
import { consultar, transacao, Tx } from '../db';
import type { ResultadoImportacao } from '../../shared/types';
import { codPadrao, lerData, normalizarHora } from '../core/regras';
import { CAMPOS_DISTRIBUICAO, salvarGrupo } from './configuracoes';
import { exigirSupervisor, gerarHash, normalizarPerfil } from './usuarios';

type Linha = unknown[];

function aba(wb: XLSX.WorkBook, nome: string): Linha[] | null {
  const ws = wb.Sheets[nome];
  if (!ws) return null;
  return XLSX.utils.sheet_to_json<Linha>(ws, { header: 1, raw: true, defval: null, blankrows: true });
}

const t = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** Número de série do Excel -> Date local. */
function serial(n: number): Date {
  const d = new Date(Math.round((n - 25569) * 86400000));
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}

function data(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v > 0 ? serial(v) : null;
  if (v instanceof Date) return v;
  const s = t(v);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    let a = +m[3]; if (a < 100) a += 2000;
    return new Date(a, +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  return lerData(s);
}

function hora(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') {
    const frac = v - Math.floor(v);
    const min = Math.round(frac * 24 * 60);
    return `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  }
  return normalizarHora(t(v)) || t(v).slice(0, 5);
}

function valorTexto(v: unknown): string {
  if (typeof v === 'number') return 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return t(v);
}

function tipoHistorico(obs: string, sit: string): string {
  const o = obs.toUpperCase();
  const s = sit.toUpperCase();
  if (o === 'ENVIO DE WHATSAPP' || s === 'WHATSAPP ENVIADO') return 'WHATSAPP';
  if (o.startsWith('E-MAIL DE') || s === 'E-MAIL ENVIADO') return 'EMAIL';
  return 'REGISTRO';
}

async function vazia(tabela: string): Promise<boolean> {
  const r = await consultar<{ n: number }>(`SELECT COUNT(*) AS n FROM dbo.${tabela}`);
  return (r[0]?.n ?? 0) === 0;
}

/** INSERT em lotes (limite de 2100 parâmetros por comando no SQL Server). */
async function inserirLotes(tx: Tx, tabela: string, colunas: string[], linhas: unknown[][]): Promise<void> {
  const porLote = Math.max(1, Math.floor(2000 / colunas.length));
  for (let i = 0; i < linhas.length; i += porLote) {
    const lote = linhas.slice(i, i + porLote);
    const params: Record<string, unknown> = {};
    const valores = lote.map((l, r) => '(' + l.map((v, c) => {
      const k = `p${r}_${c}`;
      params[k] = v;
      return '@' + k;
    }).join(',') + ')');
    await tx.executar(`INSERT INTO dbo.${tabela} (${colunas.join(',')}) VALUES ${valores.join(',')}`, params);
  }
}

/** Recebe o conteúdo do arquivo enviado pelo navegador. */
export async function importarPlanilha(arquivo: Buffer): Promise<ResultadoImportacao> {
  const s = exigirSupervisor();
  const wb = XLSX.read(arquivo, { type: 'buffer', cellDates: false, bookVBA: false });
  const res: ResultadoImportacao = { usuarios: 0, financeiro: 0, distribuicao: 0, historico: 0, ligacoes: 0, tarefas: 0, avisos: [] };

  // ---------- configurações financeiras ----------
  const fin = aba(wb, 'CONFIG_FINANCEIRO');
  if (fin) {
    const valores: Record<string, string> = {};
    for (let i = 1; i < fin.length; i++) {
      const k = t(fin[i]?.[0]);
      if (!k) break;
      valores[k] = t(fin[i]?.[1]);
    }
    await salvarGrupo('FINANCEIRO', valores, s.nome);
    res.financeiro = Object.keys(valores).length;
  } else res.avisos.push('Aba CONFIG_FINANCEIRO não encontrada.');

  // ---------- regras e operadores ----------
  const dist = aba(wb, 'CONFIG_DISTRIBUICAO');
  if (dist) {
    const valores: Record<string, string> = {};
    const conhecidas = new Set(CAMPOS_DISTRIBUICAO.map((c) => c.chave.toUpperCase()));
    for (let i = 1; i < dist.length; i++) {
      const k = t(dist[i]?.[0]);
      if (!k) break;
      if (k.toUpperCase() === 'SENHA DA SUPERVISÃO') continue; // o login agora tem senha por usuário
      if (conhecidas.has(k.toUpperCase()) || k.toUpperCase().startsWith('CODIGOS DE NAO')) valores[k] = t(dist[i]?.[1]);
    }
    await salvarGrupo('DISTRIBUICAO', valores, s.nome);
    res.distribuicao = Object.keys(valores).length;

    const existentes = new Set((await consultar<{ Nome: string }>('SELECT Nome FROM dbo.Cob_Usuarios')).map((u) => u.Nome.trim().toUpperCase()));
    const novos: unknown[][] = [];
    for (let i = 1; i <= 30 && i < dist.length; i++) {
      const nome = t(dist[i]?.[3]);
      if (!nome || existentes.has(nome.toUpperCase())) continue;
      existentes.add(nome.toUpperCase());
      const ativo = !['NÃO', 'NAO', 'N'].includes(t(dist[i]?.[5]).toUpperCase());
      const cap = parseInt(t(dist[i]?.[6]), 10) || 30;
      const senha = t(dist[i]?.[8]);
      novos.push([nome, normalizarPerfil(t(dist[i]?.[4])), ativo, cap, (t(dist[i]?.[7]) || 'TODAS').toUpperCase().replace(/\s/g, ''), senha ? gerarHash(senha) : null]);
    }
    if (novos.length) {
      await transacao((tx) => inserirLotes(tx, 'Cob_Usuarios', ['Nome', 'Perfil', 'Ativo', 'Capacidade', 'Faixas', 'SenhaHash'], novos));
    }
    res.usuarios = novos.length;
  } else res.avisos.push('Aba CONFIG_DISTRIBUICAO não encontrada.');

  // ---------- histórico ----------
  const hist = aba(wb, 'HISTORICO_COBRANCA');
  if (hist) {
    if (!(await vazia('Cob_Historico'))) res.avisos.push('Histórico não importado: a tabela Cob_Historico já tem registros.');
    else {
      const linhas: unknown[][] = [];
      for (let i = 1; i < hist.length; i++) {
        const l = hist[i] ?? [];
        if (!t(l[2]) && !t(l[3])) continue;
        const dh = data(l[1]);
        if (!dh) continue;
        const obs = t(l[8]);
        const sit = t(l[13]);
        linhas.push([
          dh, codPadrao(l[2]), t(l[3]).slice(0, 200), t(l[4]).slice(0, 60), valorTexto(l[5]).slice(0, 50), t(l[6]).slice(0, 100),
          t(l[7]).slice(0, 20), obs, t(l[9]).slice(0, 150), t(l[10]).toUpperCase().slice(0, 5), data(l[11]), hora(l[12]),
          sit.slice(0, 150), t(l[14]).slice(0, 100), tipoHistorico(obs, sit),
        ]);
      }
      if (linhas.length) {
        await transacao((tx) => inserirLotes(tx, 'Cob_Historico',
          ['DataHora', 'CodCliente', 'Cliente', 'Documento', 'Valor', 'Vendedor', 'Parcela', 'Observacao', 'ResultadoContato', 'Proxima',
            'DataPrevista', 'HoraPrevista', 'Situacao', 'Usuario', 'Tipo'], linhas));
      }
      res.historico = linhas.length;
    }
  } else res.avisos.push('Aba HISTORICO_COBRANCA não encontrada.');

  // ---------- log de ligações ----------
  const log = aba(wb, 'LOG_LIGACOES');
  if (log) {
    if (!(await vazia('Cob_LogLigacoes'))) res.avisos.push('Log de ligações não importado: a tabela Cob_LogLigacoes já tem registros.');
    else {
      const linhas: unknown[][] = [];
      for (let i = 1; i < log.length; i++) {
        const l = log[i] ?? [];
        const d = data(l[0]);
        if (!d) continue;
        const h = typeof l[1] === 'number' ? serial(l[1]) : null;
        const dh = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h ? h.getHours() : 0, h ? h.getMinutes() : 0, h ? h.getSeconds() : 0);
        linhas.push([dh, t(l[2]).slice(0, 100), codPadrao(l[3]), t(l[4]).slice(0, 200), t(l[5]).slice(0, 60), valorTexto(l[6]).slice(0, 50),
          ('0' + t(l[7])).slice(-2), t(l[8]).slice(0, 150), t(l[9]).slice(0, 20), t(l[10])]);
      }
      if (linhas.length) {
        await transacao((tx) => inserirLotes(tx, 'Cob_LogLigacoes',
          ['DataHora', 'Operador', 'CodCliente', 'Cliente', 'Documento', 'Valor', 'CodResultado', 'Resultado', 'Status', 'Observacao'], linhas));
      }
      res.ligacoes = linhas.length;
    }
  } else res.avisos.push('Aba LOG_LIGACOES não encontrada.');

  // ---------- tarefas ----------
  const tar = aba(wb, 'TAREFAS_COBRANCA');
  if (tar) {
    if (!(await vazia('Cob_Tarefas'))) res.avisos.push('Tarefas não importadas: a tabela Cob_Tarefas já tem registros.');
    else {
      const linhas: unknown[][] = [];
      for (let i = 1; i < tar.length; i++) {
        const l = tar[i] ?? [];
        const id = parseInt(t(l[0]), 10);
        if (!id || !t(l[2])) continue;
        linhas.push([id, data(l[1]) ?? new Date(), codPadrao(l[2]), t(l[3]).slice(0, 200), parseInt(t(l[4]), 10) || 0,
          Number(l[5]) || 0, parseInt(t(l[6]), 10) || 0, t(l[7]).slice(0, 20), t(l[8]).slice(0, 100) || '-', (t(l[9]) || 'AUTO').slice(0, 20),
          (t(l[10]) || 'PENDENTE').toUpperCase().slice(0, 20), data(l[11]), data(l[12]), t(l[13]).slice(0, 100), t(l[14])]);
      }
      if (linhas.length) {
        await transacao(async (tx) => {
          await tx.executar('SET IDENTITY_INSERT dbo.Cob_Tarefas ON');
          await inserirLotes(tx, 'Cob_Tarefas',
            ['Id', 'CriadaEm', 'CodCliente', 'Cliente', 'QtdTitulos', 'ValorVencido', 'MaiorAtraso', 'Faixa', 'Operador', 'Origem', 'Status',
              'Prazo', 'EncerradaEm', 'AtribuidoPor', 'Observacao'], linhas);
          await tx.executar('SET IDENTITY_INSERT dbo.Cob_Tarefas OFF');
        });
      }
      res.tarefas = linhas.length;
    }
  } else res.avisos.push('Aba TAREFAS_COBRANCA não encontrada.');

  return res;
}
