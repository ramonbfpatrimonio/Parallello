// ============================================================
// AVISO DIÁRIO AOS VENDEDORES
// Cada vendedor recebe a lista dos clientes dele com títulos vencidos, com sugestão de
// bloquear novas vendas a partir de N dias de atraso e o perfil de pagamento do cliente.
// ============================================================
import type { CodigoSemCadastro, ConfigVendedores, LinhaVendedor, Vendedor } from '../../shared/types';
import { basesErp } from '../erp';
import { codigosSemCadastro, listarVendedores, mapaVendedores } from './cadVendedores';
import { montarPainel } from '../core/painel';
import { moeda, round2 } from '../core/regras';
import { lerConfigVendedores, salvarConfigVendedores } from './automacao';
import { transporteSistema } from './integracoes';
import { empresa, lerEntrada } from './painel';
import { perfis, ROTULO_PERFIL } from './perfil';
import { exigirSupervisor } from './usuarios';

export { lerConfigVendedores, salvarConfigVendedores };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));


/** Monta a lista de cada vendedor (sem enviar). O vendedor do título vem do cadastro (empresa + código). */
export async function previaVendedores(cfg?: ConfigVendedores): Promise<LinhaVendedor[]> {
  const c = cfg ?? await lerConfigVendedores();
  const [painel, pf, mapa] = await Promise.all([lerEntrada().then((e) => montarPainel(e, 'TODOS', new Date(), false)), perfis(), mapaVendedores()]);
  const porVend = new Map<string, LinhaVendedor>();
  // vendedor do título: cadastro (empresa + código)
  const doTitulo = (t: { base: string; codVendedor?: string }) => {
    const cod = (t.codVendedor ?? '').trim().toUpperCase();
    const v = cod ? mapa.get(`${t.base.toUpperCase()}|${cod}`) : undefined;
    const k = v ? `V${v.id}` : `SEM|${t.base}|${cod}`;
    const base = v
      ? { vendedor: v.nome, email: v.ativo ? v.email : '', situacao: (!v.ativo ? 'INATIVO' : v.email ? 'OK' : 'SEM_EMAIL') as LinhaVendedor['situacao'] }
      : { vendedor: cod ? 'Sem cadastro' : `Sem vendedor`, email: '', situacao: 'SEM_CADASTRO' as const };
    const l = porVend.get(k) ?? { ...base, clientes: [], total: 0, porEmpresa: [] };
    porVend.set(k, l);
    return { l, cod };
  };
  const ids = new Map<LinhaVendedor, number>();
  const porVendKey = (l: LinhaVendedor) => { if (!ids.has(l)) ids.set(l, ids.size); return ids.get(l); };
  const empDa = (l: LinhaVendedor, empresa: string, codigo: string) => {
    let e = l.porEmpresa!.find((x) => x.empresa === empresa);
    if (!e) { e = { empresa, codigo, aReceber: 0, vencido: 0, titulos: 0 }; l.porEmpresa!.push(e); }
    if (codigo && !e.codigo.split(', ').includes(codigo)) e.codigo = e.codigo ? `${e.codigo}, ${codigo}` : codigo;
    return e;
  };
  for (const cli of painel.clientes) {
    // um item por cliente e empresa (o e-mail ao vendedor separa por empresa)
    const doCliente = new Map<string, { l: LinhaVendedor; empresa: string; ts: typeof cli.titulos }>();
    for (const t of cli.titulos) {
      const { l, cod } = doTitulo(t);
      const emp = t.base.toUpperCase();
      const e = empDa(l, emp, cod);
      e.aReceber = round2(e.aReceber + t.valorAtual); e.titulos++;
      if (t.dias >= c.diasAtraso) {
        e.vencido = round2(e.vencido + t.valorAtual);
        const k = `${porVendKey(l)}|${emp}`;
        const x = doCliente.get(k) ?? { l, empresa: emp, ts: [] };
        x.ts.push(t); doCliente.set(k, x);
      }
    }
    for (const { l, empresa: emp, ts } of doCliente.values()) {
      const maior = Math.max(...ts.map((t) => t.dias));
      const valor = round2(ts.reduce((s, t) => s + t.valorAtual, 0));
      const p = pf.get(cli.codigo);
      l.clientes.push({
        empresa: emp,
        detalhe: [...ts].sort((a, b) => b.dias - a.dias).map((t) => ({
          documento: t.documento.replace(/^[A-Z0-9]{1,6}:/i, ''), nf: String(t.nf ?? '').trim(), vencimento: t.vencimento.split('-').reverse().join('/'), dias: t.dias,
          original: t.valor, juros: t.juros, multa: t.multa, atual: t.valorAtual,
        })),
        codigo: cli.codigo, cliente: cli.nome, titulos: ts.length, valor, maiorAtraso: maior, bloquear: maior >= c.diasBloqueio, perfil: p ? ROTULO_PERFIL[p.classe] : '' });
      l.total = round2(l.total + valor);
    }
  }
  const r = [...porVend.values()];
  for (const l of r) { l.clientes.sort((a, b) => Number(b.bloquear) - Number(a.bloquear) || b.valor - a.valor); l.porEmpresa!.sort((a, b) => a.empresa.localeCompare(b.empresa)); }
  const ordem = { OK: 0, SEM_EMAIL: 1, INATIVO: 2, SEM_CADASTRO: 3 } as const;
  return r.sort((a, b) => ordem[a.situacao ?? 'OK'] - ordem[b.situacao ?? 'OK'] || b.total - a.total);
}

export function htmlVendedor(l: LinhaVendedor, emp: string, c: ConfigVendedores): string {
  const bloq = [...new Set(l.clientes.filter((x) => x.bloquear).map((x) => x.codigo))];   // mesmo cliente em duas empresas conta uma vez
  const td = 'padding:5px 8px;border-bottom:1px solid #eee';
  const th = 'padding:6px 8px';
  // cliente (linha de destaque com o subtotal e a orientação) e, abaixo, cada título
  const linha = (x: LinhaVendedor['clientes'][number]) => {
    const det = x.detalhe ?? [];
    const sum = (k: 'original' | 'juros' | 'multa' | 'atual') => moeda(round2(det.reduce((a, t) => a + t[k], 0)));
    const cab = `<tr style="background:${x.bloquear ? '#fdecea' : '#f7f8fa'}">
      <td style="${td};font-weight:600" colspan="4">${esc(x.cliente)} <span style="color:#888;font-weight:400">(${esc(x.codigo)})</span>${x.perfil ? ` <span style="color:#666;font-weight:400;font-size:12px">· ${esc(x.perfil)}</span>` : ''}</td>
      <td style="${td};text-align:right;font-weight:600">${sum('original')}</td>
      <td style="${td};text-align:right;font-weight:600">${sum('juros')}</td>
      <td style="${td};text-align:right;font-weight:600">${sum('multa')}</td>
      <td style="${td};text-align:right;font-weight:700">${moeda(x.valor)}</td>
      <td style="${td};font-weight:600;color:${x.bloquear ? '#b3261e' : '#555'}">${x.bloquear ? 'Não vender a prazo' : 'Atenção'}</td></tr>`;
    const tits = det.map((t) => `<tr>
      <td style="${td};padding-left:22px;color:#444">${esc(t.documento)}</td>
      <td style="${td};text-align:center">${esc(t.nf || '-')}</td>
      <td style="${td};text-align:center">${esc(t.vencimento)}</td>
      <td style="${td};text-align:center">${t.dias} dias</td>
      <td style="${td};text-align:right">${moeda(t.original)}</td>
      <td style="${td};text-align:right">${moeda(t.juros)}</td>
      <td style="${td};text-align:right">${moeda(t.multa)}</td>
      <td style="${td};text-align:right">${moeda(t.atual)}</td>
      <td style="${td}"></td></tr>`).join('');
    return cab + tits;
  };
  // um bloco por empresa, com o subtotal e o código do vendedor naquela empresa
  const empresas = [...new Set(l.clientes.map((x) => x.empresa ?? ''))].sort();
  const blocos = empresas.map((e) => {
    const cs = l.clientes.filter((x) => (x.empresa ?? '') === e);
    const sub = round2(cs.reduce((a, x) => a + x.valor, 0));
    const cod = l.porEmpresa?.find((p) => p.empresa === e)?.codigo;
    const nb = cs.filter((x) => x.bloquear).length;
    return `<h3 style="font-size:15px;margin:22px 0 6px;padding:6px 10px;background:#eef3f9;border-left:4px solid #2f5d8a">
      ${esc(e || 'Empresa não identificada')}${cod ? ` <span style="font-weight:400;color:#666;font-size:12px">· seu código ${esc(cod)}</span>` : ''}
      <span style="float:right;font-weight:600">${moeda(sub)}</span></h3>
    <p style="margin:0 0 6px;color:#555;font-size:13px">${cs.length} cliente(s)${nb ? ` · <b style="color:#b3261e">${nb} para não vender a prazo</b>` : ''}</p>
    <table style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr style="background:#e9edf2;text-align:left">
      <th style="${th}">Cliente / Documento</th><th style="${th};text-align:center">Nota fiscal</th><th style="${th};text-align:center">Vencimento</th><th style="${th};text-align:center">Atraso</th>
      <th style="${th};text-align:right">Valor do título</th><th style="${th};text-align:right">Juros</th><th style="${th};text-align:right">Multa</th>
      <th style="${th};text-align:right">Valor total</th><th style="${th}">Orientação</th>
    </tr></thead><tbody>${cs.map(linha).join('')}</tbody></table>`;
  }).join('');
  const resumoEmp = empresas.length > 1
    ? `<p style="margin:4px 0 0">${empresas.map((e) => `${esc(e || '-')}: <b>${moeda(round2(l.clientes.filter((x) => (x.empresa ?? '') === e).reduce((a, x) => a + x.valor, 0)))}</b>`).join(' &nbsp;·&nbsp; ')}</p>`
    : '';
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:920px">
  <p>Olá, ${esc(l.vendedor)}.</p>
  <p>Seus clientes com títulos vencidos há ${c.diasAtraso} dias ou mais somam <b>${moeda(l.total)}</b>.${bloq.length ? ` <b style="color:#b3261e">${bloq.length} cliente(s)</b> passaram de ${c.diasBloqueio} dias: antes de vender a prazo, fale com o financeiro.` : ''}</p>
  ${resumoEmp}
  ${blocos}
  <p style="color:#666;font-size:12px;margin-top:16px">Se o cliente comentar que já pagou ou quer negociar, encaminhe para o setor de cobrança. Mensagem automática do sistema de cobrança de ${esc(emp)}.</p></div>`;
}

export async function enviarAvisoVendedores(): Promise<string> {
  const c = await lerConfigVendedores();
  const lista = (await previaVendedores(c)).filter((l) => l.situacao === 'OK' && l.email && l.clientes.length);
  if (!lista.length) return 'Nenhum vendedor com e-mail cadastrado tem clientes em atraso hoje.';
  const tr = await transporteSistema();
  if (!tr) throw new Error('O e-mail do sistema (SMTP) não está configurado em Integrações.');
  const emp = (await empresa()).nome;
  let ok = 0; const falhas: string[] = [];
  for (const l of lista) {
    const bloq = new Set(l.clientes.filter((x) => x.bloquear).map((x) => x.codigo)).size;
    try {
      await tr.transporte.sendMail({
        from: tr.de, to: l.email, cc: c.copia || undefined, replyTo: tr.replyTo,
        subject: `Clientes em atraso: ${new Set(l.clientes.map((x) => x.codigo)).size}${bloq ? ` (${bloq} para bloquear)` : ''} - ${moeda(l.total)}`,
        html: htmlVendedor(l, emp, c),
        text: l.clientes.map((x) => `[${x.empresa ?? ''}] ${x.cliente} - ${(x.detalhe ?? []).map((t) => `${t.documento}${t.nf ? ` NF ${t.nf}` : ''} venc. ${t.vencimento} (${t.dias}d): ${moeda(t.original)} + juros ${moeda(t.juros)} + multa ${moeda(t.multa)} = ${moeda(t.atual)}`).join('; ')} - ${x.titulos} título(s) - ${moeda(x.valor)} - ${x.maiorAtraso} dias${x.bloquear ? ' - NÃO VENDER A PRAZO' : ''}`).join('\n'),
      });
      ok++;
    } catch (e) { falhas.push(`${l.vendedor}: ${(e as Error).message.slice(0, 100)}`); }
  }
  return `Aviso enviado para ${ok} vendedor(es).${falhas.length ? ` Falhas: ${falhas.join('; ')}` : ''}`;
}

export async function telaVendedores(): Promise<{ config: ConfigVendedores; previa: LinhaVendedor[]; cadastro: Vendedor[]; empresas: string[]; semCadastro: CodigoSemCadastro[] }> {
  exigirSupervisor();
  const config = await lerConfigVendedores();
  const [previa, cadastro, bases, entrada, mapa] = await Promise.all([previaVendedores(config), listarVendedores(), basesErp(), lerEntrada(), mapaVendedores()]);
  const pn = montarPainel(entrada, 'TODOS', new Date(), false);
  const semCadastro = codigosSemCadastro(pn.clientes.flatMap((c) => c.titulos.map((t) => ({
    base: t.base, codVendedor: t.codVendedor, codigoCliente: c.codigo, valor: t.valor, juros: t.juros, multa: t.multa, dias: t.dias, valorAtual: t.valorAtual,
  }))), mapa);
  return { config, previa, cadastro, empresas: bases.filter((b) => b.ativa).map((b) => b.nome.toUpperCase()), semCadastro };
}
