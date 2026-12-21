// ============================================================
// CONFIGURAÇÃO COMPARTILHADA ENTRE OS COMPUTADORES
// Cada computador guarda a configuração em ProgramData\Cobranca\config.json.
// As empresas (bases do ERP) e o modo da integração precisam ser iguais em todos:
// por isso ficam também no banco (Cob_Config, grupo SISTEMA).
//  - Mudou neste computador (incluiu empresa, renomeou...) → publica no banco.
//  - Ao ligar e a cada 2 minutos → se o banco tem outra versão, este computador passa a usá-la.
// Computador recém-instalado (sem empresas configuradas) nunca publica: só recebe.
// ============================================================
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { consultar, executar } from '../db';
import { aplicarCompartilhada, lerCompartilhada, quandoMudarConfig, temConfigCompartilhada, type ConfigCompartilhada } from '../config';
import { limparCacheBases } from '../erp';

const CHAVE = 'Configuração do ERP (compartilhada)';
const resumo = (c: ConfigCompartilhada) => crypto.createHash('sha1').update(JSON.stringify(c)).digest('hex');
let timer: ReturnType<typeof setInterval> | null = null;
let publicando: ReturnType<typeof setTimeout> | null = null;
/** Resumo da parte compartilhada na última vez que conferimos: só publica se ela mudou (salvar a conexão não conta). */
let ultimo = '';

async function lerDoBanco(): Promise<ConfigCompartilhada | null> {
  const r = await consultar<{ Valor: string }>(`SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @k`, { k: CHAVE });
  if (!r[0]?.Valor) return null;
  try { return JSON.parse(r[0].Valor) as ConfigCompartilhada; } catch { return null; }
}

export async function publicar(): Promise<void> {
  const c = lerCompartilhada();
  ultimo = resumo(c);
  const v = JSON.stringify(c);
  await executar(`MERGE dbo.Cob_Config AS T USING (SELECT 'SISTEMA' AS Grupo, @k AS Chave) AS O ON T.Grupo = O.Grupo AND T.Chave = O.Chave
    WHEN MATCHED THEN UPDATE SET Valor = @v, AlteradoEm = GETDATE(), AlteradoPor = HOST_NAME()
    WHEN NOT MATCHED THEN INSERT (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES ('SISTEMA', @k, @v, 0, GETDATE(), HOST_NAME());`, { k: CHAVE, v });
}

/** Traz a configuração do banco (ou publica a deste computador, se o banco ainda não tem). */
export async function sincronizar(): Promise<void> {
  const banco = await lerDoBanco();
  if (!banco) { if (temConfigCompartilhada()) await publicar(); else ultimo = resumo(lerCompartilhada()); return; }
  ultimo = resumo(banco);
  if (resumo(banco) === resumo(lerCompartilhada())) return;
  aplicarCompartilhada(banco);
  limparCacheBases();
  console.log('[config] empresas e integração do ERP atualizadas a partir do banco');
}

/** Empresas que vieram dentro do Setup (config-empresas.json, sem conexão nem senhas): usadas quando
 *  este computador ainda não tem nenhuma configurada. Depois o banco manda (ver sincronizar). */
function aplicarDoSetup(): void {
  if (temConfigCompartilhada()) return;
  const arq = path.join(__dirname, '..', '..', '..', 'config-empresas.json');
  try {
    if (!fs.existsSync(arq)) return;
    aplicarCompartilhada(JSON.parse(fs.readFileSync(arq, 'utf8')) as ConfigCompartilhada);
    limparCacheBases();
    console.log('[config] empresas do sistema de cobrança copiadas do Setup');
  } catch (e) { console.error('[config] config-empresas.json:', (e as Error).message); }
}

export function iniciarConfigCompartilhada(): void {
  aplicarDoSetup();
  if (!ultimo) ultimo = resumo(lerCompartilhada());
  // mudou aqui: publica (com um pequeno atraso para juntar várias gravações seguidas)
  quandoMudarConfig(() => {
    if (resumo(lerCompartilhada()) === ultimo) return;   // mudou só a conexão ou nada que importe aos outros
    if (publicando) clearTimeout(publicando);
    publicando = setTimeout(() => { void publicar().catch((e) => console.error('[config] publicar:', (e as Error).message)); }, 1500);
  });
  void sincronizar().catch((e) => console.error('[config] sincronizar:', (e as Error).message));
  if (!timer) timer = setInterval(() => { void sincronizar().catch(() => undefined); }, 2 * 60_000);
}
