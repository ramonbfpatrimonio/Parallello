// ============================================================
// ANOTAÇÃO FIXA DO CLIENTE
// Uma nota por cliente que fica sempre no topo do painel do cliente, para todos os operadores
// (ex.: "Pagamento só às sextas", "Falar com o Sr. João depois das 14h").
// Diferente do registro de cobrança, que é de cada ligação.
// ============================================================
import { consultar, executar } from '../db';
import type { ClientePainel } from '../../shared/types';
import { fmtDataHora } from '../core/regras';

interface Nota { texto: string; usuario: string; em: string }
let cache: { quando: number; mapa: Map<string, Nota> } | null = null;

async function notas(): Promise<Map<string, Nota>> {
  if (cache && Date.now() - cache.quando < 60_000) return cache.mapa;
  const r = await consultar<{ CodCliente: string; Nota: string; Usuario: string | null; AlteradoEm: Date }>('SELECT CodCliente, Nota, Usuario, AlteradoEm FROM dbo.Cob_NotaCliente').catch(() => []);
  const mapa = new Map(r.map((x) => [String(x.CodCliente), { texto: x.Nota, usuario: x.Usuario ?? '', em: fmtDataHora(new Date(x.AlteradoEm)) }]));
  cache = { quando: Date.now(), mapa };
  return mapa;
}

/** Coloca a anotação fixa em cada cliente da fila. */
export async function anotarNotas(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  const m = await notas();
  if (m.size) for (const c of clientes) { const n = m.get(c.codigo); if (n) c.nota = n; }
  return clientes;
}

/** Grava (ou apaga, com texto vazio) a anotação fixa do cliente. */
export async function salvarNota(codigo: string, texto: string, usuario: string): Promise<Nota | null> {
  const cod = String(codigo ?? '').trim().slice(0, 20);
  if (!cod) throw new Error('Cliente não informado.');
  const t = String(texto ?? '').replace(/\r/g, '').trim().slice(0, 1000);
  if (!t) {
    await executar('DELETE FROM dbo.Cob_NotaCliente WHERE CodCliente = @c', { c: cod });
    cache = null;
    return null;
  }
  await executar(`
    MERGE dbo.Cob_NotaCliente AS D USING (SELECT @c AS CodCliente) AS O ON D.CodCliente = O.CodCliente
    WHEN MATCHED THEN UPDATE SET Nota = @t, Usuario = @u, AlteradoEm = GETDATE()
    WHEN NOT MATCHED THEN INSERT (CodCliente, Nota, Usuario, AlteradoEm) VALUES (@c, @t, @u, GETDATE());`, { c: cod, t, u: usuario });
  cache = null;
  return { texto: t, usuario, em: fmtDataHora(new Date()) };
}
