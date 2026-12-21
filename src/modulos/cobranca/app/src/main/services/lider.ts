// ============================================================
// QUEM RODA AS AUTOMAÇÕES
// No modo programa (cada computador com o sistema completo), todos
// os computadores ligados ao mesmo banco tentariam mandar a régua,
// os e-mails, o backup e a distribuição. Para não duplicar, um só
// "assume" pelo banco e renova a cada minuto; se ele for desligado,
// outro assume depois de 3 minutos. No modo servidor (um só) sempre roda.
// ============================================================
import * as os from 'os';
import { consultar } from '../db';

const CHAVE = 'Computador das automações';
export const modoLocal = (): boolean => process.env.COBRANCA_LOCAL === '1';
const eu = (): string => `${os.hostname()}`.toUpperCase().slice(0, 60);

let cache: { em: number; sou: boolean } | null = null;

/** true = este computador deve rodar as automações agora. */
export async function souResponsavel(): Promise<boolean> {
  if (!modoLocal()) return true;
  if (cache && Date.now() - cache.em < 30_000) return cache.sou;
  try {
    const r = await consultar<{ Valor: string }>(`
      DECLARE @agora DATETIME2 = SYSUTCDATETIME();
      DECLARE @novo NVARCHAR(200) = @eu + N'|' + CONVERT(VARCHAR(30), @agora, 126);
      UPDATE dbo.Cob_Config WITH (UPDLOCK, HOLDLOCK) SET Valor = @novo, AlteradoEm = GETDATE()
        WHERE Grupo = 'SISTEMA' AND Chave = @k
          AND (Valor LIKE @eu + N'|%'
               OR ISNULL(TRY_CONVERT(DATETIME2, SUBSTRING(Valor, CHARINDEX(N'|', Valor) + 1, 40), 126), '20000101') < DATEADD(MINUTE, -3, @agora));
      IF @@ROWCOUNT = 0 AND NOT EXISTS (SELECT 1 FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @k)
        INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, AlteradoEm) VALUES ('SISTEMA', @k, @novo, GETDATE());
      SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @k;`, { eu: eu(), k: CHAVE });
    const sou = String(r[0]?.Valor ?? '').toUpperCase().startsWith(`${eu()}|`);
    cache = { em: Date.now(), sou };
    return sou;
  } catch {
    return false;
  }
}

/** Nome do computador que está rodando as automações (para mostrar na tela). */
export async function computadorDasAutomacoes(): Promise<string> {
  if (!modoLocal()) return os.hostname();
  const r = await consultar<{ Valor: string }>("SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @k", { k: CHAVE }).catch(() => []);
  return String(r[0]?.Valor ?? '').split('|')[0] || '';
}
