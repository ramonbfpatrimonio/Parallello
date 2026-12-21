// ============================================================
// QUALIDADE DAS LIGAÇÕES (supervisão)
// Cada ligação transcrita é guardada quando o operador salva o registro e, logo depois,
// conferida contra o checklist do supervisor (itens em Transcrição de ligações).
// ============================================================
import { consultar, executar } from '../db';
import { codPadrao, fmtDataHora } from '../core/regras';
import { exigirSessao, exigirSupervisor } from './usuarios';
import { avaliarLigacao, type ItemAvaliado } from './ia';
import { opcoesIA } from './transcricao';
import type { LigacaoAvaliada, PainelQualidade } from '../../shared/types';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const avaliando = new Set<number>();

export interface NovaLigacao { codigo: string; cliente: string; documento: string; faixa: string; segundos: number; texto: string; resumo: string }

/** Guarda a ligação transcrita e manda avaliar em segundo plano. */
export async function guardarLigacao(l: NovaLigacao): Promise<number | null> {
  const s = exigirSessao();
  const texto = txt(l.texto);
  if (texto.length < 60) return null;   // conversa curta demais (não atendeu, caixa postal)
  const r = await consultar<{ Id: number }>(`
    INSERT INTO dbo.Cob_LigacaoTranscrita (DataHora, Usuario, CodCliente, Cliente, Documento, Faixa, Segundos, Texto, Resumo)
    OUTPUT INSERTED.Id VALUES (GETDATE(), @u, @c, @n, @d, @f, @s, @t, @r)`, {
    u: s.nome.trim(), c: codPadrao(txt(l.codigo)), n: txt(l.cliente).slice(0, 150), d: txt(l.documento).slice(0, 60),
    f: txt(l.faixa).slice(0, 20), s: Math.max(0, Math.round(num(l.segundos))), t: texto.slice(0, 60000), r: txt(l.resumo).slice(0, 1000) || null,
  });
  const id = r[0]?.Id ?? null;
  if (id && (await opcoesIA()).avaliar) void avaliar(id).catch(() => undefined);
  return id;
}

async function avaliar(id: number): Promise<void> {
  if (avaliando.has(id)) return;
  avaliando.add(id);
  try {
    const r = await consultar<{ Texto: string; Faixa: string }>('SELECT Texto, Faixa FROM dbo.Cob_LigacaoTranscrita WHERE Id = @id', { id });
    if (!r[0]) return;
    if (!txt(r[0].Texto)) throw new Error('A conversa já foi apagada pelo prazo de guarda (LGPD): não dá para avaliar de novo.');
    const a = await avaliarLigacao(r[0].Texto, txt(r[0].Faixa));
    await executar(`UPDATE dbo.Cob_LigacaoTranscrita SET Nota = @n, Itens = @i, PontoForte = @pf, Melhorar = @m, AvaliadaEm = GETDATE(), Erro = NULL WHERE Id = @id`,
      { n: a.nota, i: JSON.stringify(a.itens), pf: a.pontoForte, m: a.melhorar, id });
  } catch (e) {
    await executar('UPDATE dbo.Cob_LigacaoTranscrita SET Erro = @e WHERE Id = @id', { e: (e as Error).message.slice(0, 300), id }).catch(() => undefined);
    throw e;
  } finally {
    avaliando.delete(id);
  }
}

/** Avalia de novo (ou pela primeira vez) uma ligação. */
export async function reavaliar(id: number): Promise<LigacaoAvaliada> {
  exigirSupervisor();
  await avaliar(Number(id));
  return detalheLigacao(Number(id));
}

const FAIXAS: Record<string, string> = { A_VENCER: 'A vencer', VENCE_HOJE: 'Vence hoje', F1_30: '1 a 30 dias', F31_60: '31 a 60 dias', F61_90: '61 a 90 dias', F90: 'Mais de 90 dias' };

function linha(r: Record<string, unknown>, comTexto: boolean): LigacaoAvaliada {
  let itens: ItemAvaliado[] = [];
  try { itens = r.Itens ? JSON.parse(String(r.Itens)) as ItemAvaliado[] : []; } catch { itens = []; }
  return {
    id: num(r.Id), dataHora: fmtDataHora(new Date(r.DataHora as Date)), operador: txt(r.Usuario), codigo: txt(r.CodCliente), cliente: txt(r.Cliente),
    documento: txt(r.Documento), faixa: FAIXAS[txt(r.Faixa)] ?? txt(r.Faixa), segundos: num(r.Segundos),
    nota: r.Nota === null || r.Nota === undefined ? null : num(r.Nota), itens, pontoForte: txt(r.PontoForte), melhorar: txt(r.Melhorar),
    resumo: txt(r.Resumo), erro: txt(r.Erro), avaliada: !!r.AvaliadaEm, texto: comTexto ? (txt(r.Texto) || '(conversa apagada pelo prazo de guarda — Privacidade/LGPD)') : '',
  };
}

export async function detalheLigacao(id: number): Promise<LigacaoAvaliada> {
  exigirSupervisor();
  const r = await consultar<Record<string, unknown>>('SELECT * FROM dbo.Cob_LigacaoTranscrita WHERE Id = @id', { id: Number(id) });
  if (!r[0]) throw new Error('Ligação não encontrada.');
  return linha(r[0], true);
}

/** Painel: nota por operador, itens mais esquecidos e as ligações do período. */
export async function painelQualidade(dias: number, operador: string): Promise<PainelQualidade> {
  exigirSupervisor();
  const d = Math.min(365, Math.max(1, Math.round(num(dias) || 7)));
  const prm: Record<string, unknown> = { d };
  let filtro = '';
  if (txt(operador)) { filtro = ' AND UPPER(LTRIM(RTRIM(Usuario))) = UPPER(@op)'; prm.op = txt(operador); }
  const r = await consultar<Record<string, unknown>>(`
    SELECT TOP 500 Id, DataHora, Usuario, CodCliente, Cliente, Documento, Faixa, Segundos, Resumo, Nota, Itens, PontoForte, Melhorar, AvaliadaEm, Erro
    FROM dbo.Cob_LigacaoTranscrita
    WHERE DataHora >= DATEADD(day, -@d, CAST(GETDATE() AS DATE))${filtro}
    ORDER BY Id DESC`, prm);
  const ligacoes = r.map((x) => linha(x, false));
  const porOp = new Map<string, { operador: string; ligacoes: number; avaliadas: number; soma: number; falhas: Map<string, number> }>();
  const falhasGerais = new Map<string, { item: string; falhou: number; aplicavel: number }>();
  for (const l of ligacoes) {
    const k = l.operador.toUpperCase();
    const o = porOp.get(k) ?? { operador: l.operador, ligacoes: 0, avaliadas: 0, soma: 0, falhas: new Map() };
    o.ligacoes++;
    if (l.nota !== null) { o.avaliadas++; o.soma += l.nota; }
    for (const it of l.itens) {
      if (it.ok === null) continue;
      const g = falhasGerais.get(it.item) ?? { item: it.item, falhou: 0, aplicavel: 0 };
      g.aplicavel++;
      if (it.ok === false) { g.falhou++; o.falhas.set(it.item, (o.falhas.get(it.item) ?? 0) + 1); }
      falhasGerais.set(it.item, g);
    }
    porOp.set(k, o);
  }
  return {
    dias: d,
    ligadaAvaliacao: (await opcoesIA()).avaliar,
    operadores: [...porOp.values()].map((o) => {
      const pior = [...o.falhas].sort((a, b) => b[1] - a[1])[0];
      return { operador: o.operador, ligacoes: o.ligacoes, avaliadas: o.avaliadas, nota: o.avaliadas ? Math.round((o.soma / o.avaliadas) * 10) / 10 : null, maisEsquecido: pior ? `${pior[0]} (${pior[1]}x)` : '' };
    }).sort((a, b) => (b.nota ?? -1) - (a.nota ?? -1)),
    itens: [...falhasGerais.values()].map((g) => ({ item: g.item, falhou: g.falhou, aplicavel: g.aplicavel, perc: g.aplicavel ? Math.round((1 - g.falhou / g.aplicavel) * 100) : 0 }))
      .sort((a, b) => a.perc - b.perc),
    ligacoes,
  };
}

/** Avalia as ligações que ficaram sem avaliação (serviço fora do ar na hora). */
export async function avaliarPendentes(): Promise<string> {
  exigirSupervisor();
  const r = await consultar<{ Id: number }>(`SELECT TOP 30 Id FROM dbo.Cob_LigacaoTranscrita WHERE AvaliadaEm IS NULL AND DataHora >= DATEADD(day, -30, GETDATE()) ORDER BY Id`);
  let ok = 0, erro = '';
  for (const x of r) { try { await avaliar(x.Id); ok++; } catch (e) { erro = (e as Error).message; } }
  return r.length ? `${ok} de ${r.length} ligação(ões) avaliada(s).${erro ? ` Último erro: ${erro}` : ''}` : 'Nenhuma ligação esperando avaliação.';
}
