// ============================================================
// HISTÓRICO DE COBRANÇAS DA EQUIPE (supervisão)
// Quem foi cobrado num dia ou período: registros, WhatsApp, e-mails
// e reagendamentos, com operador, resultado e origem.
// ============================================================
import { consultar } from '../db';
import { addDias, codPadrao, dataSemHora, fmtData, fmtDataHora, lerData } from '../core/regras';
import { basesErp } from '../erp';
import { exigirSupervisor, operadoresAtivos } from './usuarios';

export interface LinhaHistoricoGeral {
  id: number;
  dataHora: string;        // dd/mm/aaaa hh:mm
  usuario: string;
  tipo: string;            // REGISTRO, WHATSAPP, EMAIL, AGENDA
  codigo: string;
  cliente: string;
  empresa: string;         // nome reduzido da empresa do documento
  documento: string;       // chave (com sigla nas bases extras)
  valor: string;
  resultado: string;
  situacao: string;
  observacao: string;
  proxima: string;         // dd/mm/aaaa hh:mm ou '-'
  origem: string;          // AGENDAMENTO dd/mm/aaaa hh:mm ou ''
  tarefa: number | null;   // nº da tarefa em que o cliente estava quando foi cobrado
  tarefaDe: string;        // operador da tarefa
}

export interface HistoricoGeral {
  de: string; ate: string;
  linhas: LinhaHistoricoGeral[];
  usuarios: string[];      // para o filtro
  limitado: boolean;       // true quando passou do limite de linhas
}

const LIMITE = 5000;
const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export async function historicoGeral(de: string, ate: string, usuario: string, tipo: string): Promise<HistoricoGeral> {
  exigirSupervisor();
  const hoje = dataSemHora(new Date());
  const ini = lerData(String(de ?? '').trim()) ?? hoje;
  const fim = lerData(String(ate ?? '').trim()) ?? ini;
  if (fim < ini) throw new Error('A data final é anterior à data inicial.');

  const filtros: string[] = ['H.DataHora >= @ini', 'H.DataHora < @fim'];
  const params: Record<string, unknown> = { ini, fim: addDias(fim, 1) };
  if (usuario) { filtros.push('UPPER(LTRIM(RTRIM(H.Usuario))) = UPPER(@usuario)'); params.usuario = usuario; }
  const tipos = ['REGISTRO', 'WHATSAPP', 'EMAIL', 'AGENDA'];
  if (tipos.includes(tipo)) { filtros.push('H.Tipo = @tipo'); params.tipo = tipo; }

  const [r, us, bases, ops, sups] = await Promise.all([
    consultar<{
      Id: number; DataHora: Date; Usuario: string; Tipo: string; CodCliente: string; Cliente: string; Documento: string;
      Valor: string; ResultadoContato: string; Situacao: string; Observacao: string; DataPrevista: Date | null;
      HoraPrevista: string; Proxima: string; Origem: string | null; TarefaId: number | null; TarefaOp: string | null;
    }>(`
      SELECT TOP ${LIMITE + 1} H.Id, H.DataHora, H.Usuario, H.Tipo, H.CodCliente, H.Cliente, H.Documento, H.Valor,
             H.ResultadoContato, H.Situacao, LEFT(ISNULL(H.Observacao, ''), 500) AS Observacao,
             H.DataPrevista, H.HoraPrevista, H.Proxima, H.Origem, T.Id AS TarefaId, T.Operador AS TarefaOp
      FROM dbo.Cob_Historico H
      -- tarefa do cliente aberta no momento da cobrança (a que foi concluída por este registro também conta)
      OUTER APPLY (
        SELECT TOP 1 T.Id, T.Operador FROM dbo.Cob_Tarefas T
        WHERE LTRIM(RTRIM(T.CodCliente)) = LTRIM(RTRIM(H.CodCliente)) AND T.CriadaEm <= H.DataHora
          AND (T.EncerradaEm IS NULL OR T.EncerradaEm >= DATEADD(MINUTE, -2, H.DataHora))   -- vários títulos registrados juntos: a tarefa fecha no 1º
        ORDER BY T.Id DESC
      ) T
      WHERE ${filtros.join(' AND ')}
      ORDER BY H.DataHora DESC, H.Id DESC`, params),
    consultar<{ Usuario: string }>(`
      SELECT DISTINCT LTRIM(RTRIM(Usuario)) AS Usuario FROM dbo.Cob_Historico
      WHERE DataHora >= @ini AND DataHora < @fim AND ISNULL(Usuario, '') <> '' ORDER BY 1`, { ini, fim: addDias(fim, 1) }),
    basesErp(),
    // lista "Operador": os operadores cadastrados e ativos (perfil OPERADOR ou AMBOS), mesmo sem cobrança no período
    operadoresAtivos().catch(() => [] as string[]),
    consultar<{ Nome: string }>("SELECT LTRIM(RTRIM(Nome)) AS Nome FROM dbo.Cob_Usuarios WHERE UPPER(LTRIM(RTRIM(Perfil))) = 'SUPERVISOR'").catch(() => []),
  ]);
  // quem é só SUPERVISOR não faz cobrança: fica fora da lista. Quem cobrou no período e não está mais
  // ativo (ex.: operador desligado) continua aparecendo, para dar para filtrar o que ele fez.
  const soSupervisor = new Set(sups.map((s) => txt(s.Nome).toUpperCase()));
  const nomes = new Map<string, string>();
  for (const n of [...ops, ...us.map((u) => txt(u.Usuario))]) {
    const k = txt(n).toUpperCase();
    if (k && !soSupervisor.has(k) && !nomes.has(k)) nomes.set(k, txt(n));
  }
  const usuarios = [...nomes.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    if (!m) return principal;
    return bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1];
  };

  return {
    de: fmtData(ini), ate: fmtData(fim),
    limitado: r.length > LIMITE,
    usuarios,
    linhas: r.slice(0, LIMITE).map((l) => {
      const doc = txt(l.Documento);
      return {
        id: l.Id,
        dataHora: fmtDataHora(new Date(l.DataHora)).slice(0, 16),
        usuario: txt(l.Usuario), tipo: txt(l.Tipo) || 'REGISTRO',
        codigo: codPadrao(l.CodCliente), cliente: txt(l.Cliente),
        empresa: doc ? empresaDoDoc(doc) : '', documento: doc, valor: txt(l.Valor),
        resultado: txt(l.ResultadoContato), situacao: txt(l.Situacao), observacao: txt(l.Observacao),
        proxima: l.DataPrevista ? `${fmtData(new Date(l.DataPrevista))}${txt(l.HoraPrevista) ? ` ${txt(l.HoraPrevista)}` : ''}` : (txt(l.Proxima).toUpperCase().startsWith('N') ? 'Não' : '-'),
        origem: txt(l.Origem),
        tarefa: l.TarefaId ?? null, tarefaDe: txt(l.TarefaOp),
      };
    }),
  };
}
