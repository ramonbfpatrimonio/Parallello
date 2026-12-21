// ============================================================
// PAUSA DECLARADA DO OPERADOR
// O operador avisa que entrou em pausa (almoço, café, reunião...). A supervisão vê o motivo
// e o operador em pausa não aparece como "parado sem registrar".
// A pausa termina quando ele volta (Disponível), registra uma cobrança ou sai do sistema.
// ============================================================
import { consultar, executar } from '../db';

export const MOTIVOS_PAUSA = ['Almoço', 'Café / banheiro', 'Reunião', 'Treinamento', 'Outro'];
export interface PausaAtual { motivo: string; inicio: string }
export interface PausaDia { usuario: string; motivo: string; inicio: Date; fim: Date | null }

export async function pausaDe(usuario: string): Promise<PausaAtual | null> {
  const r = await consultar<{ Motivo: string; Inicio: Date }>(
    `SELECT TOP 1 Motivo, Inicio FROM dbo.Cob_Pausas WHERE Usuario=@u AND Fim IS NULL ORDER BY Inicio DESC`, { u: usuario }).catch(() => []);
  return r[0] ? { motivo: r[0].Motivo, inicio: new Date(r[0].Inicio).toISOString() } : null;
}

export async function iniciarPausa(usuario: string, motivo: string): Promise<PausaAtual> {
  const m = MOTIVOS_PAUSA.includes(motivo) ? motivo : 'Outro';
  await executar(`UPDATE dbo.Cob_Pausas SET Fim=GETDATE() WHERE Usuario=@u AND Fim IS NULL;
    INSERT INTO dbo.Cob_Pausas (Usuario, Motivo, Inicio) VALUES (@u, @m, GETDATE());`, { u: usuario, m });
  return { motivo: m, inicio: new Date().toISOString() };
}

export async function encerrarPausa(usuario: string): Promise<void> {
  await executar('UPDATE dbo.Cob_Pausas SET Fim=GETDATE() WHERE Usuario=@u AND Fim IS NULL', { u: usuario }).catch(() => undefined);
}

/** Pausas de hoje de todos (para o ritmo do dia na supervisão). */
export async function pausasDeHoje(): Promise<PausaDia[]> {
  const r = await consultar<{ Usuario: string; Motivo: string; Inicio: Date; Fim: Date | null }>(
    `SELECT Usuario, Motivo, Inicio, Fim FROM dbo.Cob_Pausas WHERE Inicio >= CAST(GETDATE() AS DATE) ORDER BY Inicio`).catch(() => []);
  return r.map((x) => ({ usuario: String(x.Usuario).trim(), motivo: x.Motivo, inicio: new Date(x.Inicio), fim: x.Fim ? new Date(x.Fim) : null }));
}
