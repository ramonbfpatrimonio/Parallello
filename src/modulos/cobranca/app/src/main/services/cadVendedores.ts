// ============================================================
// CADASTRO DE VENDEDORES (do próprio sistema de cobrança)
// Nome, e-mail, ativo e o código do vendedor em cada empresa (o mesmo código
// gravado no Contas a Receber). O nome do vendedor não é mais lido do ERP.
// ============================================================
import { consultar, executar } from '../db';
import type { CodigoSemCadastro, ValoresCodigo, Vendedor } from '../../shared/types';
import { exigirSupervisor } from './usuarios';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const up = (v: unknown) => txt(v).toUpperCase();

/** "COMERCIO=12;INDUSTRIA=7,8" -> { COMERCIO: '12', INDUSTRIA: '7,8' } */
function lerCodigos(t: string): Record<string, string> {
  const r: Record<string, string> = {};
  for (const par of txt(t).split(';')) {
    const [emp, cod] = par.split('=').map((x) => (x ?? '').trim());
    if (emp && cod) r[emp.toUpperCase()] = cod;
  }
  return r;
}
const listaCodigos = (v: string) => v.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);

export async function listarVendedores(): Promise<Vendedor[]> {
  const r = await consultar<{ Id: number; Nome: string; Email: string | null; Ativo: boolean; Codigos: string | null }>(
    'SELECT Id, Nome, Email, Ativo, Codigos FROM dbo.Cob_Vendedores ORDER BY Nome').catch(() => []);
  return r.map((x) => ({ id: x.Id, nome: txt(x.Nome), email: txt(x.Email), ativo: !!x.Ativo, codigos: lerCodigos(txt(x.Codigos)) }));
}

let cache: { quando: number; mapa: Map<string, { id: number; nome: string; ativo: boolean; email: string }> } | null = null;

/** "EMPRESA|CÓDIGO" -> vendedor cadastrado. */
export async function mapaVendedores(): Promise<Map<string, { id: number; nome: string; ativo: boolean; email: string }>> {
  if (cache && Date.now() - cache.quando < 60000) return cache.mapa;
  const mapa = new Map<string, { id: number; nome: string; ativo: boolean; email: string }>();
  for (const v of await listarVendedores()) {
    for (const [emp, cods] of Object.entries(v.codigos)) {
      for (const c of listaCodigos(cods)) mapa.set(`${emp}|${c}`, { id: v.id!, nome: v.nome, ativo: v.ativo, email: v.email });
    }
  }
  cache = { quando: Date.now(), mapa };
  return mapa;
}

export async function salvarVendedor(v: Vendedor): Promise<string> {
  const s = exigirSupervisor();
  const nome = up(v.nome).replace(/\s+/g, ' ');
  if (!nome) throw new Error('Digite o nome do vendedor.');
  const email = txt(v.email);
  if (email && !email.split(/[;,]/).every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()))) throw new Error('E-mail inválido.');
  const codigos: Record<string, string> = {};
  for (const [emp, cod] of Object.entries(v.codigos ?? {})) {
    const l = listaCodigos(txt(cod));
    if (l.length) codigos[up(emp)] = l.join(',');
  }
  if (!Object.keys(codigos).length) throw new Error('Informe o código do vendedor em pelo menos uma empresa.');
  // o mesmo código numa empresa não pode ser de dois vendedores
  for (const o of await listarVendedores()) {
    if (o.id === v.id) continue;
    if (o.nome === nome) throw new Error(`Já existe o vendedor ${nome}.`);
    for (const [emp, cod] of Object.entries(codigos)) {
      const dupl = listaCodigos(cod).filter((c) => listaCodigos(o.codigos[emp] ?? '').includes(c));
      if (dupl.length) throw new Error(`O código ${dupl.join(', ')} na empresa ${emp} já é do vendedor ${o.nome}.`);
    }
  }
  const p = { nome, email: email || null, ativo: v.ativo ? 1 : 0, cods: Object.entries(codigos).map(([e, c]) => `${e}=${c}`).join(';'), id: v.id ?? 0 };
  if (v.id) await executar('UPDATE dbo.Cob_Vendedores SET Nome=@nome, Email=@email, Ativo=@ativo, Codigos=@cods, AlteradoEm=GETDATE() WHERE Id=@id', p);
  else await executar('INSERT INTO dbo.Cob_Vendedores (Nome, Email, Ativo, Codigos, AlteradoEm) VALUES (@nome, @email, @ativo, @cods, GETDATE())', p);
  cache = null;
  void s;
  return `Vendedor ${nome} salvo.`;
}

export async function excluirVendedor(id: number): Promise<string> {
  exigirSupervisor();
  await executar('DELETE FROM dbo.Cob_Vendedores WHERE Id = @id', { id });
  cache = null;
  return 'Vendedor excluído.';
}

/** Códigos de vendedor que aparecem nos títulos em aberto e ainda não estão no cadastro, com os valores por empresa. */
export function codigosSemCadastro(
  titulos: { base: string; codVendedor?: string; codigoCliente: string; valor: number; juros: number; multa: number; dias: number; valorAtual: number }[],
  mapa: Map<string, unknown>,
): CodigoSemCadastro[] {
  const m = new Map<string, { codigo: string; emp: Map<string, ValoresCodigo & { cli: Set<string> }> }>();
  for (const t of titulos) {
    const cod = up(t.codVendedor);
    const emp = up(t.base);
    if (!cod || mapa.has(`${emp}|${cod}`)) continue;
    const x = m.get(cod) ?? { codigo: cod, emp: new Map() };
    const e = x.emp.get(emp) ?? { cli: new Set<string>(), clientes: 0, titulos: 0, original: 0, juros: 0, multa: 0, maiorAtraso: 0, atual: 0 };
    e.cli.add(t.codigoCliente); e.titulos++;
    e.original += t.valor; e.juros += t.juros; e.multa += t.multa; e.atual += t.valorAtual;
    e.maiorAtraso = Math.max(e.maiorAtraso, t.dias);
    x.emp.set(emp, e); m.set(cod, x);
  }
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return [...m.values()].map((x) => {
    const porEmpresa: Record<string, ValoresCodigo> = {};
    for (const [emp, e] of x.emp) {
      porEmpresa[emp] = { clientes: e.cli.size, titulos: e.titulos, original: r2(e.original), juros: r2(e.juros), multa: r2(e.multa), maiorAtraso: Math.max(0, e.maiorAtraso), atual: r2(e.atual) };
    }
    return { codigo: x.codigo, porEmpresa, atual: r2(Object.values(porEmpresa).reduce((a, e) => a + e.atual, 0)) };
  }).sort((a, b) => b.atual - a.atual);
}
