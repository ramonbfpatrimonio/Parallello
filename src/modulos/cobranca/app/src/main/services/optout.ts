// ============================================================
// "NÃO QUERO RECEBER" (opt-out) por canal
// O cliente pede respondendo SAIR no WhatsApp, ou o operador registra.
// A régua e os lembretes automáticos respeitam; o operador vê o aviso antes de enviar.
// ============================================================
import { consultar, executar } from '../db';
import type { CanalOptOut, OptOut } from '../../shared/types';
import { codPadrao, fmtDataHora } from '../core/regras';
import { exigirSessao } from './usuarios';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

/** Pedido de descadastro na resposta do cliente? (SAIR, PARAR, STOP, NÃO QUERO RECEBER...) */
export function ehPedidoDeSaida(texto: string): boolean {
  const t = texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(sair|parar|pare|stop|cancelar|descadastrar|remover)( .{0,20})?$/.test(t) || /nao quero (mais )?receber/.test(t);
}

/** Clientes bloqueados por canal: Map<código, Set<'WHATSAPP'|'EMAIL'>> */
export async function bloqueios(): Promise<Map<string, Set<'WHATSAPP' | 'EMAIL'>>> {
  const r = await consultar<{ CodCliente: string; Canal: string }>('SELECT CodCliente, Canal FROM dbo.Cob_OptOut WHERE Ativo = 1').catch(() => []);
  const m = new Map<string, Set<'WHATSAPP' | 'EMAIL'>>();
  for (const x of r) {
    const k = codPadrao(x.CodCliente);
    const s = m.get(k) ?? new Set();
    if (x.Canal === 'TODOS') { s.add('WHATSAPP'); s.add('EMAIL'); } else s.add(x.Canal as 'WHATSAPP' | 'EMAIL');
    m.set(k, s);
  }
  return m;
}

export async function bloqueado(codigo: string, canal: 'WHATSAPP' | 'EMAIL'): Promise<boolean> {
  return (await bloqueios()).get(codPadrao(codigo))?.has(canal) ?? false;
}

export async function registrarOptOut(codigo: string, cliente: string, canal: CanalOptOut, origem: 'CLIENTE' | 'OPERADOR', motivo: string, usuario: string): Promise<void> {
  const cod = codPadrao(codigo);
  const ja = await consultar<{ N: number }>('SELECT COUNT(*) AS N FROM dbo.Cob_OptOut WHERE Ativo = 1 AND CodCliente = @c AND Canal IN (@k, \'TODOS\')', { c: cod, k: canal });
  if ((ja[0]?.N ?? 0) > 0) return;
  await executar('INSERT INTO dbo.Cob_OptOut (CodCliente, Cliente, Canal, Origem, Motivo, Usuario) VALUES (@c, @n, @k, @o, @m, @u)',
    { c: cod, n: cliente, k: canal, o: origem, m: motivo || null, u: usuario });
}

export async function marcarOptOut(codigo: string, cliente: string, canal: CanalOptOut, motivo: string): Promise<string> {
  const s = exigirSessao();
  if (!['WHATSAPP', 'EMAIL', 'TODOS'].includes(canal)) throw new Error('Canal inválido.');
  if (String(motivo ?? '').trim().length < 5) throw new Error('Informe o motivo (ex.: "cliente pediu por telefone").');
  await registrarOptOut(codigo, cliente, canal, 'OPERADOR', String(motivo).trim(), s.nome);
  return `Registrado: ${cliente} não recebe mais mensagens ${canal === 'TODOS' ? 'automáticas' : `por ${canal === 'EMAIL' ? 'e-mail' : 'WhatsApp'}`} da régua.`;
}

export async function removerOptOut(id: number): Promise<string> {
  const s = exigirSessao();
  const n = await executar('UPDATE dbo.Cob_OptOut SET Ativo = 0, RemovidoPor = @u, RemovidoEm = GETDATE() WHERE Id = @id AND Ativo = 1', { id, u: s.nome });
  if (!n) throw new Error('Registro não encontrado.');
  return 'Cliente volta a receber as mensagens.';
}

export async function listarOptOuts(codigo?: string): Promise<OptOut[]> {
  exigirSessao();
  const r = await consultar<Record<string, unknown>>(
    `SELECT TOP 1000 * FROM dbo.Cob_OptOut WHERE Ativo = 1 ${codigo ? 'AND CodCliente = @c' : ''} ORDER BY Id DESC`, { c: codigo ? codPadrao(codigo) : null });
  return r.map((x) => ({
    id: Number(x.Id), codigo: txt(x.CodCliente), cliente: txt(x.Cliente), canal: txt(x.Canal) as CanalOptOut, origem: txt(x.Origem),
    motivo: txt(x.Motivo), usuario: txt(x.Usuario), dataHora: fmtDataHora(new Date(x.DataHora as Date)),
  }));
}
