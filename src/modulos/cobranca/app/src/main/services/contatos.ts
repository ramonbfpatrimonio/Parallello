// ============================================================
// CONTATOS DO CLIENTE
// Pessoas e telefones além do telefone do ERP (nome, cargo, melhor horário) e a marca
// de "número errado" (vale também para o telefone que vem do ERP: não liga mais para ele).
// ============================================================
import { consultar, executar } from '../db';
import type { ClientePainel, ContatoCliente } from '../../shared/types';
import { fmtDataHora } from '../core/regras';

let cache: { quando: number; mapa: Map<string, ContatoCliente[]> } | null = null;
const dig = (t: string) => String(t ?? '').replace(/\D/g, '');

async function todos(): Promise<Map<string, ContatoCliente[]>> {
  if (cache && Date.now() - cache.quando < 60_000) return cache.mapa;
  const r = await consultar<Record<string, any>>('SELECT * FROM dbo.Cob_ContatoCliente ORDER BY CodCliente, Errado, Id').catch(() => []);
  const mapa = new Map<string, ContatoCliente[]>();
  for (const x of r) {
    const k = String(x.CodCliente);
    const l = mapa.get(k) ?? [];
    l.push({ id: Number(x.Id), nome: x.Nome ?? '', cargo: x.Cargo ?? '', telefone: x.Telefone ?? '', email: x.Email ?? '', horario: x.Horario ?? '', obs: x.Obs ?? '',
      errado: !!x.Errado, origem: x.Origem === 'ERP' ? 'ERP' : 'MANUAL', usuario: x.Usuario ?? '', em: fmtDataHora(new Date(x.AlteradoEm)) });
    mapa.set(k, l);
  }
  cache = { quando: Date.now(), mapa };
  return mapa;
}

export async function anotarContatos(clientes: ClientePainel[]): Promise<ClientePainel[]> {
  const m = await todos();
  if (m.size) for (const c of clientes) { const l = m.get(c.codigo); if (l) c.contatos = l; }
  return clientes;
}

export async function contatosDoCliente(codigo: string): Promise<ContatoCliente[]> {
  return (await todos()).get(String(codigo)) ?? [];
}

export async function salvarContato(codigo: string, c: Partial<ContatoCliente>, usuario: string): Promise<ContatoCliente[]> {
  const cod = String(codigo ?? '').trim().slice(0, 20);
  const t = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
  if (!cod) throw new Error('Cliente não informado.');
  const em = t(c.email, 150).toLowerCase();
  if (!t(c.nome, 80) && !t(c.telefone, 30) && !em) throw new Error('Informe pelo menos o nome, o telefone ou o e-mail do contato.');
  if (t(c.telefone, 30) && dig(c.telefone ?? '').length < 8) throw new Error('Telefone incompleto: informe com DDD.');
  if (em && !/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]{2,}$/.test(em)) throw new Error('E-mail inválido. Ex.: financeiro@empresa.com.br');
  const p = { cod, n: t(c.nome, 80), cg: t(c.cargo, 60), tel: t(c.telefone, 30), em: em || null, hr: t(c.horario, 80), ob: t(c.obs, 200), u: usuario };
  if (c.id) await executar(`UPDATE dbo.Cob_ContatoCliente SET Nome=@n, Cargo=@cg, Telefone=@tel, Email=@em, Horario=@hr, Obs=@ob, Usuario=@u, AlteradoEm=GETDATE() WHERE Id=@id AND CodCliente=@cod`, { ...p, id: c.id });
  else await executar(`INSERT INTO dbo.Cob_ContatoCliente (CodCliente, Nome, Cargo, Telefone, Email, Horario, Obs, Errado, Origem, Usuario, AlteradoEm) VALUES (@cod, @n, @cg, @tel, @em, @hr, @ob, 0, 'MANUAL', @u, GETDATE())`, p);
  cache = null;
  return contatosDoCliente(cod);
}

export async function excluirContato(codigo: string, id: number): Promise<ContatoCliente[]> {
  await executar('DELETE FROM dbo.Cob_ContatoCliente WHERE Id=@id AND CodCliente=@cod', { id: Number(id), cod: String(codigo) });
  cache = null;
  return contatosDoCliente(String(codigo));
}

/** Marca (ou desmarca) um telefone como número errado. Telefone do ERP vira uma linha só com a marca. */
export async function numeroErrado(codigo: string, telefone: string, errado: boolean, usuario: string): Promise<ContatoCliente[]> {
  const cod = String(codigo ?? '').trim().slice(0, 20);
  const d = dig(telefone);
  if (!cod || d.length < 8) throw new Error('Telefone inválido.');
  const lista = await contatosDoCliente(cod);
  const doMesmo = lista.filter((x) => dig(x.telefone).endsWith(d.slice(-8)));
  if (doMesmo.length) {
    for (const x of doMesmo) {
      if (x.origem === 'ERP' && !errado) await executar('DELETE FROM dbo.Cob_ContatoCliente WHERE Id=@id', { id: x.id });
      else await executar('UPDATE dbo.Cob_ContatoCliente SET Errado=@e, Usuario=@u, AlteradoEm=GETDATE() WHERE Id=@id', { e: errado ? 1 : 0, u: usuario, id: x.id });
    }
  } else if (errado) {
    await executar(`INSERT INTO dbo.Cob_ContatoCliente (CodCliente, Telefone, Errado, Origem, Usuario, AlteradoEm) VALUES (@cod, @tel, 1, 'ERP', @u, GETDATE())`, { cod, tel: String(telefone).trim().slice(0, 30), u: usuario });
  }
  cache = null;
  return contatosDoCliente(cod);
}
