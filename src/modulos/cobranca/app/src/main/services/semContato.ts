// ============================================================
// CLIENTES SEM CONTATO
// Cliente com título vencido e SEM TELEFONE que funcione (telefone do ERP com DDD que não foi
// marcado como errado, ou telefone de "+ Contato") não vai para — e-mail não conta: só ele não basta
// as tarefas dos operadores: fica na lista "Clientes sem contato" da Supervisão, de onde o
// supervisor pede ao vendedor o contato atualizado. Quando o cadastro é corrigido, o cliente
// sai da lista sozinho e volta para a distribuição.
// ============================================================
import type { ClienteSemContato } from '../../shared/types';
import { consultar, executar } from '../db';
import { sqlReceber } from '../erp';
import { montarPainel } from '../core/painel';
import { codPadrao, moeda } from '../core/regras';
import { mapaVendedores } from './cadVendedores';
import { lerConfigVendedores } from './automacao';
import { transporteSistema } from './integracoes';
import { empresa, lerEntrada } from './painel';
import { exigirSupervisor } from './usuarios';
import { codigosTerceirizados } from './terceirizacao';

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const dig = (s: string) => s.replace(/\D/g, '');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const emailValido = (e: string) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]{2,}$/.test(e.trim());

interface ContatoLinha { tel: string; email: string; errado: boolean; origem: string }

/** Contatos cadastrados no sistema, por cliente. */
async function contatosPorCliente(): Promise<Map<string, ContatoLinha[]>> {
  const r = await consultar<{ CodCliente: string; Telefone: string | null; Email: string | null; Errado: boolean | number; Origem: string | null }>(
    'SELECT CodCliente, Telefone, Email, Errado, Origem FROM dbo.Cob_ContatoCliente');
  const m = new Map<string, ContatoLinha[]>();
  for (const x of r) {
    const k = codPadrao(txt(x.CodCliente));
    const l = m.get(k) ?? [];
    l.push({ tel: txt(x.Telefone).trim(), email: txt(x.Email).trim(), errado: !!x.Errado, origem: txt(x.Origem).toUpperCase() });
    m.set(k, l);
  }
  return m;
}

/** Tem pelo menos um telefone que funcione? (telefone do ERP + contatos do sistema). E-mail não conta. */
export function temContato(telsErp: string[], _emailsErp: string[], contatos: ContatoLinha[]): boolean {
  const errados = contatos.filter((c) => c.errado).map((c) => dig(c.tel)).filter((d) => d.length >= 8);
  const eErrado = (d: string) => errados.some((e) => d.endsWith(e) || e.endsWith(d));
  for (const t of telsErp) {
    for (const n of t.split(/[\/,;]| - /)) {
      const d = dig(n);
      if (d.length >= 8 && !eErrado(d)) return true;
    }
  }
  for (const c of contatos) {
    if (c.origem === 'ERP') continue;   // linha que só guarda a marca de número errado
    if (!c.errado && dig(c.tel).length >= 8) return true;
  }
  return false;
}

/** Códigos (chave do painel) dos clientes com título vencido e sem nenhum contato. Usado na distribuição. */
export async function codigosSemContato(): Promise<Set<string>> {
  const [r, contatos] = await Promise.all([
    consultar<{ Codigo: string; Tel: string | null; email: string | null }>(`
      SELECT V.[Codigo], V.[Tel], V.[email] FROM ${await sqlReceber()} AS V
      WHERE CAST(V.[DataVen] AS DATE) < CAST(GETDATE() AS DATE)
      GROUP BY V.[Codigo], V.[Tel], V.[email]`),
    contatosPorCliente(),
  ]);
  const porCli = new Map<string, { tels: string[]; emails: string[] }>();
  for (const x of r) {
    const k = codPadrao(txt(x.Codigo));
    const c = porCli.get(k) ?? { tels: [], emails: [] };
    if (x.Tel) c.tels.push(txt(x.Tel)); if (x.email) c.emails.push(txt(x.email));
    porCli.set(k, c);
  }
  const sem = new Set<string>();
  for (const [k, c] of porCli) if (!temContato(c.tels, c.emails, contatos.get(k) ?? [])) sem.add(k);
  return sem;
}

/** Lista da Supervisão: clientes sem contato, com o vendedor de cada um e o último pedido feito. */
export async function listarSemContato(): Promise<ClienteSemContato[]> {
  exigirSupervisor();
  const [entrada, contatos, vend, terc, pedidos] = await Promise.all([
    lerEntrada(), contatosPorCliente(), mapaVendedores(), codigosTerceirizados(),
    consultar<{ CodCliente: string; EnviadoEm: Date; Vendedor: string; Usuario: string; N: number }>(`
      SELECT P.CodCliente, P.EnviadoEm, P.Vendedor, P.Usuario, (SELECT COUNT(*) FROM dbo.Cob_PedidoContato P3 WHERE P3.CodCliente = P.CodCliente) AS N FROM dbo.Cob_PedidoContato P
      WHERE P.Id = (SELECT MAX(P2.Id) FROM dbo.Cob_PedidoContato P2 WHERE P2.CodCliente = P.CodCliente)`),
  ]);
  const ped = new Map(pedidos.map((p) => [codPadrao(txt(p.CodCliente)), p]));
  const painel = montarPainel(entrada, 'TODOS', new Date(), false);
  const saida: ClienteSemContato[] = [];
  for (const c of painel.clientes) {
    const cod = codPadrao(c.codigo);
    if (terc.has(cod)) continue;
    const venc = c.titulos.filter((t) => t.dias > 0 && !t.comprovante);
    if (!venc.length) continue;
    if (temContato([c.telefone ?? ''], [c.email ?? ''], contatos.get(cod) ?? [])) continue;
    // vendedor: o do título vencido de maior valor (cadastro de vendedores: empresa + código)
    const vendedores = new Map<string, { nome: string; email: string; valor: number }>();
    for (const t of venc) {
      const v = t.codVendedor ? vend.get(`${String(t.base ?? '').toUpperCase()}|${t.codVendedor.trim().toUpperCase()}`) : undefined;
      const nome = v?.nome ?? (t.codVendedor ? `CÓD. ${t.codVendedor}` : 'Sem vendedor');
      const x = vendedores.get(nome) ?? { nome, email: v?.ativo ? (v.email ?? '') : '', valor: 0 };
      x.valor += t.valorAtual;
      vendedores.set(nome, x);
    }
    const principal = [...vendedores.values()].sort((a, b) => b.valor - a.valor)[0];
    const p = ped.get(cod);
    saida.push({
      codigo: c.codigo, cliente: c.nome, cnpj: c.cnpj ?? '',
      empresas: [...new Set(venc.map((t) => t.base ?? ''))].filter(Boolean).join(', '),
      titulos: venc.length, valor: venc.reduce((a, t) => a + t.valorAtual, 0), maiorAtraso: Math.max(...venc.map((t) => t.dias)),
      telefoneErp: c.telefone ?? '', emailErp: c.email ?? '',
      vendedor: principal?.nome ?? 'Sem vendedor', emailVendedor: principal?.email ?? '',
      pedidoEm: p ? new Date(p.EnviadoEm).toLocaleString('pt-BR').slice(0, 17) : '', pedidoPor: p ? txt(p.Usuario) : '', pedidos: p ? Number(p.N) || 1 : 0,
    });
  }
  return saida.sort((a, b) => b.valor - a.valor);
}

/** E-mail a cada vendedor com os clientes dele sem contato. Devolve o resumo. */
/** emailOutro: para os clientes cujo vendedor não tem e-mail no cadastro (ex.: gerente comercial). */
export async function pedirAoVendedor(codigos: string[], usuario: string, emailOutro = ''): Promise<string> {
  exigirSupervisor();
  const quer = new Set(codigos.map((c) => codPadrao(c)));
  const lista = (await listarSemContato()).filter((x) => quer.has(codPadrao(x.codigo)));
  if (!lista.length) throw new Error('Nenhum dos clientes escolhidos está sem contato agora (o cadastro pode já ter sido corrigido). Clique em Atualizar.');
  const outro = String(emailOutro ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (outro.some((x) => !emailValido(x))) throw new Error('E-mail inválido para os clientes sem e-mail do vendedor.');
  if (outro.length) for (const x of lista) if (!x.emailVendedor) x.emailVendedor = outro.join(', ');
  const semEmail = lista.filter((x) => !x.emailVendedor);
  const comEmail = lista.filter((x) => x.emailVendedor);
  if (!comEmail.length) throw new Error(`Os vendedores desses clientes não têm e-mail no cadastro de vendedores. Informe um e-mail para receber o pedido (ex.: gerente comercial) ou cadastre os vendedores em Supervisão → Cadastros → Vendedores.`);
  const tr = await transporteSistema();
  if (!tr) throw new Error('O e-mail do sistema (SMTP) não está configurado em Integrações.');
  const emp = (await empresa()).nome;
  const copia = (await lerConfigVendedores().catch(() => null))?.copia || undefined;
  const porVend = new Map<string, ClienteSemContato[]>();
  for (const x of comEmail) porVend.set(x.emailVendedor, [...(porVend.get(x.emailVendedor) ?? []), x]);
  let ok = 0; const falhas: string[] = [];
  for (const [email, cls] of porVend) {
    const total = cls.reduce((a, x) => a + x.valor, 0);
    const linhas = cls.map((x) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(x.cliente)}<br><small style="color:#666">cód. ${esc(x.codigo)}${x.cnpj ? ` · ${esc(x.cnpj)}` : ''}${x.empresas ? ` · ${esc(x.empresas)}` : ''}</small></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(x.vendedor)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${moeda(x.valor)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center">${x.maiorAtraso} dias</td></tr>`).join('');
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
      <p>Olá${cls.every((x) => x.vendedor === cls[0].vendedor) && !/^CÓD\.|^Sem vendedor/.test(cls[0].vendedor) ? `, ${esc(cls[0].vendedor)}` : ''}.</p>
      <p>Os clientes abaixo estão com títulos em atraso e <b>sem telefone</b> no cadastro, e a cobrança não consegue falar com eles.</p>
      <p><b>Responda este e-mail com o telefone (com DDD) e o e-mail do responsável pelo financeiro de cada um.</b></p>
      <table style="border-collapse:collapse;font-size:13px"><tr style="background:#f3f5f8"><th style="padding:6px 8px;text-align:left">Cliente</th><th style="padding:6px 8px;text-align:left">Vendedor</th><th style="padding:6px 8px">Em atraso</th><th style="padding:6px 8px">Maior atraso</th></tr>${linhas}</table>
      <p style="margin-top:12px">Total: <b>${moeda(total)}</b></p><p style="color:#666">${esc(emp)} · Cobrança</p></div>`;
    const texto = `Olá.\nOs clientes abaixo estão em atraso e sem telefone no cadastro. Responda com o telefone (com DDD) e o e-mail do financeiro de cada um.\n\n`
      + cls.map((x) => `${x.cliente} (cód. ${x.codigo}${x.cnpj ? `, ${x.cnpj}` : ''}) - vendedor ${x.vendedor} - ${moeda(x.valor)} - ${x.maiorAtraso} dias`).join('\n') + `\n\nTotal: ${moeda(total)}\n${emp} · Cobrança`;
    try {
      await tr.transporte.sendMail({ from: tr.de, to: email, cc: copia, replyTo: tr.replyTo, subject: `Contato desatualizado: ${cls.length} cliente(s) em atraso sem telefone - ${moeda(total)}`, html, text: texto });
      for (const x of cls) await executar(`INSERT INTO dbo.Cob_PedidoContato (CodCliente, Cliente, Vendedor, Email, EnviadoEm, Usuario) VALUES (@c, @n, @v, @e, GETDATE(), @u)`,
        { c: codPadrao(x.codigo), n: x.cliente.slice(0, 200), v: x.vendedor.slice(0, 100), e: email.slice(0, 200), u: usuario });
      ok++;
    } catch (e) { falhas.push(`${email}: ${(e as Error).message.slice(0, 100)}`); }
  }
  const nCli = comEmail.length;
  return `Pedido enviado para ${ok} e-mail(s), com ${nCli} cliente(s).`
    + (semEmail.length ? `\n\n${semEmail.length} cliente(s) ficaram de fora porque o vendedor não tem e-mail no cadastro: ${[...new Set(semEmail.map((x) => x.vendedor))].join(', ')}.` : '')
    + (falhas.length ? `\n\nFalhas: ${falhas.join('; ')}` : '');
}
