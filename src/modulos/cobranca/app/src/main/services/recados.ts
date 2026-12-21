// ============================================================
// RECADOS DO SUPERVISOR PARA A EQUIPE
// O supervisor escreve; aparece na tela do operador até ele clicar em "Entendi".
// Um recado para vários operadores vira uma linha por operador (mesmo Grupo), para saber quem leu.
// ============================================================
import { consultar, executar } from '../db';
import { fmtDataHora } from '../core/regras';
import { exigirSessao, exigirSupervisor, operadoresAtivos } from './usuarios';
import type { Recado, RecadoEnviado } from '../../shared/types';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

export async function enviarRecado(para: string[], texto: string, urgente: boolean): Promise<string> {
  const s = exigirSupervisor();
  const t = txt(texto).replace(/\s+\n/g, '\n').slice(0, 600);
  if (t.length < 3) throw new Error('Escreva o recado.');
  let lista = (para ?? []).map(txt).filter(Boolean);
  if (!lista.length || lista.includes('*')) lista = await operadoresAtivos();
  lista = [...new Map(lista.map((x) => [x.toUpperCase(), x])).values()];
  if (!lista.length) throw new Error('Nenhum operador ativo para receber o recado.');
  const g = await consultar<{ G: number | null }>('SELECT ISNULL(MAX(Grupo), 0) + 1 AS G FROM dbo.Cob_Recado');
  const grupo = g[0]?.G ?? 1;
  for (const p of lista) {
    await executar('INSERT INTO dbo.Cob_Recado (Grupo, De, Para, Texto, Urgente, CriadoEm) VALUES (@g, @de, @p, @t, @u, GETDATE())',
      { g: grupo, de: s.nome.trim(), p, t, u: urgente ? 1 : 0 });
  }
  return lista.length === 1 ? `Recado enviado para ${lista[0]}.` : `Recado enviado para ${lista.length} operadores.`;
}

const linha = (r: Record<string, unknown>): Recado => ({
  id: Number(r.Id), grupo: r.Grupo === null ? null : Number(r.Grupo), de: txt(r.De), para: txt(r.Para), texto: txt(r.Texto),
  urgente: !!r.Urgente, criadoEm: fmtDataHora(new Date(r.CriadoEm as Date)), lidoEm: r.LidoEm ? fmtDataHora(new Date(r.LidoEm as Date)) : '',
  respostaA: r.RespostaA === null || r.RespostaA === undefined ? null : Number(r.RespostaA), textoOriginal: txt(r.TextoOriginal),
});

/** Recados ainda não lidos de quem está logado (o operador busca a cada minuto). */
export async function meusRecados(): Promise<Recado[]> {
  const s = exigirSessao();
  const r = await consultar<Record<string, unknown>>(`
    SELECT TOP 10 R.*, O.Texto AS TextoOriginal FROM dbo.Cob_Recado R LEFT JOIN dbo.Cob_Recado O ON O.Id = R.RespostaA
    WHERE R.LidoEm IS NULL AND UPPER(LTRIM(RTRIM(R.Para))) = UPPER(@u) AND R.CriadoEm >= DATEADD(day, -7, GETDATE())
    ORDER BY R.Id`, { u: s.nome.trim() });
  return r.map(linha);
}

export async function marcarLido(id: number): Promise<void> {
  const s = exigirSessao();
  await executar('UPDATE dbo.Cob_Recado SET LidoEm = GETDATE() WHERE Id = @id AND LidoEm IS NULL AND UPPER(LTRIM(RTRIM(Para))) = UPPER(@u)', { id: Number(id), u: s.nome.trim() });
}

/** Responde um recado recebido: grava a resposta no recado e manda um recado de volta para quem escreveu. */
export async function responderRecado(id: number, texto: string): Promise<string> {
  const s = exigirSessao();
  const t = txt(texto).replace(/\s+\n/g, '\n').slice(0, 600);
  if (t.length < 1) throw new Error('Escreva a resposta.');
  const r = await consultar<{ De: string; Para: string }>('SELECT De, Para FROM dbo.Cob_Recado WHERE Id = @id', { id: Number(id) });
  if (!r[0] || txt(r[0].Para).toUpperCase() !== s.nome.trim().toUpperCase()) throw new Error('Recado não encontrado.');
  await executar('UPDATE dbo.Cob_Recado SET Resposta = @t, RespondidoEm = GETDATE(), LidoEm = ISNULL(LidoEm, GETDATE()) WHERE Id = @id', { t, id: Number(id) });
  const g = await consultar<{ G: number | null }>('SELECT ISNULL(MAX(Grupo), 0) + 1 AS G FROM dbo.Cob_Recado');
  await executar('INSERT INTO dbo.Cob_Recado (Grupo, De, Para, Texto, Urgente, CriadoEm, RespostaA) VALUES (@g, @de, @p, @t, 0, GETDATE(), @id)',
    { g: g[0]?.G ?? 1, de: s.nome.trim(), p: txt(r[0].De), t, id: Number(id) });
  return `Resposta enviada para ${txt(r[0].De)}.`;
}

/** Recados enviados nos últimos dias e quem já leu. */
export async function recadosEnviados(dias = 7): Promise<RecadoEnviado[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, unknown>>(`
    SELECT * FROM dbo.Cob_Recado WHERE RespostaA IS NULL AND CriadoEm >= DATEADD(day, -@d, CAST(GETDATE() AS DATE)) ORDER BY Grupo DESC, Para`, { d: Math.max(1, Math.min(60, Number(dias) || 7)) });
  const grupos = new Map<number, RecadoEnviado>();
  for (const x of r.map(linha)) {
    const k = x.grupo ?? -x.id;
    const g = grupos.get(k) ?? { grupo: k, de: x.de, texto: x.texto, urgente: x.urgente, criadoEm: x.criadoEm, para: [] };
    g.para.push({ operador: x.para, lidoEm: x.lidoEm, resposta: txt(r.find((y) => Number(y.Id) === x.id)?.Resposta), respondidoEm: (() => { const v = r.find((y) => Number(y.Id) === x.id)?.RespondidoEm; return v ? fmtDataHora(new Date(v as Date)) : ''; })() });
    grupos.set(k, g);
  }
  return [...grupos.values()];
}

export async function apagarRecado(grupo: number): Promise<void> {
  exigirSupervisor();
  await executar('DELETE FROM dbo.Cob_Recado WHERE Grupo = @g OR (Grupo IS NULL AND Id = -@g)', { g: Number(grupo) });
}
