// ============================================================
// DOCUMENTOS FORMAIS
//  - Borderô de envio: relação dos títulos entregues ao escritório de assessoria/jurídico.
//  - Carta de anuência (protesto) / declaração de quitação (negativação): o credor declara
//    que recebeu e autoriza o cancelamento. O cartório exige a carta para cancelar o protesto
//    (Lei 9.492/1997, art. 26).
// Os dados da credora (razão social, CNPJ, endereço, quem assina) ficam por empresa do ERP
// no grupo DOCUMENTOS da Cob_Config; sem cadastro, usa os Dados da empresa.
// ============================================================
import { consultar, executar } from '../db';
import type { AssinaturaDoc, CredorDoc, DadosAnuencia, DadosBordero, TituloAnuencia, TituloDoc } from '../../shared/types';
import { codPadrao, fmtData, fmtDataHora, round2 } from '../core/regras';
import { enviarEmailComAnexos } from './email';
import { EXPR_RECEBIDO, basesErp, sqlClientes, sqlReceber, sqlRecebidas, sqlRecebidasComCliente } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { lerDadosEmpresa } from './dadosEmpresa';
import { descreverContrato, listarEscritorios } from './terceirizacao';
import { exigirSupervisor } from './usuarios';

const CAMPOS: (keyof Omit<CredorDoc, 'empresa'>)[] = ['razaoSocial', 'cnpj', 'endereco', 'cidade', 'responsavel', 'cargo'];

async function empresaPrincipal(): Promise<string> {
  return (await basesErp().catch(() => [])).find((b) => b.ordem === 1)?.nome ?? '';
}

async function empresaDoDoc(): Promise<(doc: string) => string> {
  const bases = await basesErp().catch(() => []);
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  return (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    return m ? bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1].toUpperCase() : principal;
  };
}

/** A credora é sempre a empresa (Dados da empresa): um CNPJ só. As bases do ERP existem só pela inscrição estadual. */
export async function lerCredores(_empresas: string[] = []): Promise<CredorDoc[]> {
  const emp = await lerDadosEmpresa().catch(() => null);
  const ass = await lerAssinatura().catch(() => null);
  return [{
    empresa: emp?.nome ?? '', razaoSocial: emp?.razaoSocial || emp?.nome || '', cnpj: emp?.cnpj ?? '', endereco: emp?.endereco ?? '',
    cidade: '', responsavel: ass?.nome ?? '', cargo: ass?.cargo ?? '', telefone: emp?.telefone ?? '', email: emp?.email ?? '', site: emp?.site ?? '', logo: emp?.logo ?? '',
    assinatura: ass?.imagem ?? '',
  }];
}

export async function salvarCredores(lista: CredorDoc[]): Promise<void> {
  const s = exigirSupervisor();
  const valores: Record<string, string> = {};
  for (const c of lista ?? []) {
    const e = String(c.empresa ?? '').trim();
    if (!e) continue;
    for (const k of CAMPOS) valores[`${e}|${k}`] = String(c[k] ?? '').trim().slice(0, 200);
  }
  if (Object.keys(valores).length) await salvarGrupo('DOCUMENTOS', valores, s.nome);
}

// ---------------- borderô ----------------
/** Títulos de um caso como estavam no envio (envios antigos: busca no ERP). */
async function titulosDoCaso(x: Record<string, any>): Promise<TituloDoc[]> {
  let titulos: TituloDoc[] = [];
  try { titulos = JSON.parse(String(x.TitulosEnvio ?? '[]')); } catch { titulos = []; }
  const docs = String(x.Documentos ?? '').split(',').map((d) => d.trim()).filter(Boolean);
  if (titulos.length || !docs.length) return titulos;
  const emp = await empresaDoDoc();
  const p: Record<string, unknown> = {};
  const nomes = docs.map((d, j) => { p[`d${j}`] = d; return `@d${j}`; });
  const ab = await consultar<Record<string, any>>(`SELECT R.Doc, R.Base, R.NroNF, R.NroParc, R.DataEmi, R.DataVen, R.ValPre FROM ${await sqlReceber()} AS R WHERE R.Doc IN (${nomes.join(',')})`, p);
  const pg = await consultar<Record<string, any>>(`SELECT R.Doc, R.Base, R.DataVen, R.ValPre FROM ${await sqlRecebidas()} AS R WHERE R.Doc IN (${nomes.join(',')})`, p);
  return docs.map((d) => {
    const a = ab.find((r) => String(r.Doc).toUpperCase() === d.toUpperCase());
    const r = a ?? pg.find((q) => String(q.Doc).toUpperCase() === d.toUpperCase());
    return {
      documento: d, empresa: String(r?.Base ?? emp(d)), nf: String(a?.NroNF ?? '').trim(), parcela: String(a?.NroParc ?? '').trim(),
      emissao: a?.DataEmi ? fmtData(new Date(a.DataEmi)) : '', vencimento: r?.DataVen ? fmtData(new Date(r.DataVen)) : '', valor: round2(Number(r?.ValPre) || 0),
    };
  });
}

/** Borderô de um envio. Pelo caso (id do caso) traz o borderô inteiro em que ele foi enviado. */
export async function dadosBordero(casoId: number, borderoId = 0): Promise<DadosBordero> {
  exigirSupervisor();
  let bId = Number(borderoId) || 0;
  if (!bId) {
    const c = (await consultar<{ BorderoId: number | null }>('SELECT BorderoId FROM dbo.Cob_Terceirizacao WHERE Id = @id', { id: casoId }))[0];
    if (!c) throw new Error('Envio não encontrado.');
    bId = Number(c.BorderoId) || 0;
  }
  const casos = bId
    ? await consultar<Record<string, any>>('SELECT * FROM dbo.Cob_Terceirizacao WHERE BorderoId = @b ORDER BY Cliente', { b: bId })
    : await consultar<Record<string, any>>('SELECT * FROM dbo.Cob_Terceirizacao WHERE Id = @id', { id: casoId });
  if (!casos.length) throw new Error('Envio não encontrado.');
  const x = casos[0];
  const bor = bId ? (await consultar<{ DataHora: Date; EmailPara: string | null; EmailEnviadoEm: Date | null }>('SELECT DataHora, EmailPara, EmailEnviadoEm FROM dbo.Cob_Borderos WHERE Id = @b', { b: bId }))[0] : null;
  const cods = [...new Set(casos.map((c) => codPadrao(c.CodCliente)))];
  const pc: Record<string, unknown> = {};
  const nc = cods.map((c, i) => { pc[`c${i}`] = c; return `@c${i}`; });
  const cad = await consultar<{ Chave: string; Nome: string; NroInsc: string; Tel: string; email: string }>(
    `SELECT K.Chave, MAX(K.NomeChave) AS Nome, MAX(K.NroInsc) AS NroInsc, MAX(K.Tel) AS Tel, MAX(K.email) AS email FROM ${await sqlClientes()} AS K WHERE K.Chave IN (${nc.join(',')}) GROUP BY K.Chave`, pc).catch(() => []);
  const clientes = [];
  for (const c of casos) {
    const cod = codPadrao(c.CodCliente);
    const k = cad.find((q) => codPadrao(q.Chave) === cod);
    const titulos = await titulosDoCaso(c);
    clientes.push({ codigo: cod, nome: String(c.Cliente ?? k?.Nome ?? ''), cnpj: String(k?.NroInsc ?? ''), telefone: String(k?.Tel ?? ''), email: String(k?.email ?? ''),
      titulos, total: round2(titulos.reduce((s, t) => s + t.valor, 0)) });
  }
  const esc = (await listarEscritorios()).find((e) => e.id === Number(x.EscritorioId));
  const vig = esc && (esc.vigenciaInicio || esc.vigenciaFim)
    ? `${esc.vigenciaInicio ? fmtData(new Date(esc.vigenciaInicio + 'T12:00:00')) : ''} a ${esc.vigenciaFim ? fmtData(new Date(esc.vigenciaFim + 'T12:00:00')) : 'prazo indeterminado'}` : '';
  const perc = Number(x.ComissaoPerc) || 0;
  const todos = clientes.flatMap((c) => c.titulos);
  return {
    mostrarRemuneracao: await lerOpcaoBordero('Borderô: exibir remuneração', true),
    borderoId: bId, emailPara: String(bor?.EmailPara ?? ''), emailEnviadoEm: bor?.EmailEnviadoEm ? fmtDataHora(new Date(bor.EmailEnviadoEm)) : '',
    numero: String(bId || x.Id).padStart(6, '0'), data: fmtData(new Date(bor?.DataHora ?? x.EnviadoEm)), destino: x.Destino === 'JURIDICO' ? 'JURIDICO' : 'ASSESSORIA',
    fase: x.Fase === 'JUDICIAL' ? 'Judicial' : 'Extrajudicial', processo: casos.length === 1 ? String(x.Processo ?? '') : '', enviadoPor: String(x.EnviadoPor ?? ''),
    observacao: [...new Set(casos.map((c) => String(c.Observacao ?? '').trim()).filter(Boolean))].join(' · '),
    escritorio: {
      id: Number(x.EscritorioId) || 0, nome: String(x.Escritorio ?? ''), documento: esc?.documento ?? '', contato: esc?.contato ?? '', telefone: esc?.telefone ?? '', email: esc?.email ?? '',
      nroContrato: esc?.nroContrato ?? '', vigencia: vig,
      remuneracao: descreverContrato({ modelo: (x.Modelo || 'COMISSAO'), percComissao: perc, percComissaoJud: x.ComissaoPercJud == null ? perc : Number(x.ComissaoPercJud) || 0, percHonorarios: Number(x.PercHonorarios) || 0 }),
      prazoRepasse: Number(x.PrazoRepasseDias) || 0,
    },
    clientes, credores: await lerCredores(todos.map((t) => t.empresa)), qtdTitulos: todos.length, total: round2(todos.reduce((s, t) => s + t.valor, 0)),
  };
}

// ---------------- carta de anuência ----------------
export async function dadosAnuencia(ids: number[]): Promise<DadosAnuencia[]> {
  exigirSupervisor();
  const lista = [...new Set((ids ?? []).map(Number).filter((n) => n > 0))];
  if (!lista.length) throw new Error('Marque os títulos primeiro.');
  const p: Record<string, unknown> = {};
  const nomes = lista.map((n, j) => { p[`i${j}`] = n; return `@i${j}`; });
  const regs = await consultar<Record<string, any>>(`SELECT * FROM dbo.Cob_Negativacao WHERE Id IN (${nomes.join(',')}) ORDER BY CodCliente, Documento`, p);
  if (!regs.length) throw new Error('Títulos não encontrados.');
  const emp = await empresaDoDoc();
  const pd: Record<string, unknown> = {};
  const nd = regs.map((r, j) => { pd[`d${j}`] = String(r.Documento); return `@d${j}`; });
  const pagos = await consultar<{ Doc: string; DataPag: Date; V: number }>(`SELECT R.Doc, R.DataPag, ${EXPR_RECEBIDO.replace(/\[/g, 'R.[')} AS V FROM ${await sqlRecebidas()} AS R WHERE R.Doc IN (${nd.join(',')})`, pd);
  const porCliente = new Map<string, DadosAnuencia>();
  for (const r of regs) {
    const doc = String(r.Documento);
    const pg = pagos.filter((q) => String(q.Doc).toUpperCase() === doc.toUpperCase());
    const t: TituloAnuencia = {
      id: r.Id, documento: doc, empresa: emp(doc), vencimento: r.Vencimento ? fmtData(new Date(r.Vencimento)) : '', valor: Number(r.Valor) || 0,
      tipo: r.Tipo === 'PROTESTO' ? 'PROTESTO' : r.Tipo === 'NEGATIVACAO' ? 'NEGATIVACAO' : '', efetivadoEm: r.EfetivadoEm ? fmtData(new Date(r.EfetivadoEm)) : '',
      dataPagamento: pg.length ? fmtData(new Date(Math.max(...pg.map((q) => new Date(q.DataPag).getTime())))) : '', valorPago: round2(pg.reduce((s, q) => s + (Number(q.V) || 0), 0)),
    };
    const chave = codPadrao(r.CodCliente);
    const d = porCliente.get(chave) ?? { codigo: codPadrao(r.CodCliente), cliente: String(r.Cliente ?? ''), cnpj: String(r.CnpjCpf ?? ''), credores: [], titulos: [] };
    d.titulos.push(t);
    porCliente.set(chave, d);
  }
  const res = [...porCliente.values()];
  for (const d of res) d.credores = await lerCredores([d.titulos[0].empresa]);
  return res;
}

/** Guarda os dados da credora e registra que a carta foi emitida (prova do prazo de 5 dias úteis). */
export async function registrarAnuencia(ids: number[], credores: CredorDoc[]): Promise<string> {
  const s = exigirSupervisor();
  await salvarCredores(credores);
  const lista = [...new Set((ids ?? []).map(Number).filter((n) => n > 0))];
  for (const id of lista) {
    const r = (await consultar<Record<string, any>>('SELECT CodCliente, Cliente, Documento, Valor, Tipo FROM dbo.Cob_Negativacao WHERE Id = @id', { id }))[0];
    if (!r) continue;
    await executar('UPDATE dbo.Cob_Negativacao SET AnuenciaEm = GETDATE(), AtualizadoEm = GETDATE() WHERE Id = @id', { id });
    await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
      VALUES (GETDATE(), @c, @n, @d, '', @o, @sit, @u, 'NEGATIVACAO')`, {
      c: r.CodCliente, n: r.Cliente, d: r.Documento, u: s.nome,
      o: r.Tipo === 'PROTESTO' ? 'CARTA DE ANUÊNCIA EMITIDA PARA O CANCELAMENTO DO PROTESTO' : 'DECLARAÇÃO DE QUITAÇÃO EMITIDA',
      sit: r.Tipo === 'PROTESTO' ? 'CARTA DE ANUÊNCIA' : 'DECLARAÇÃO DE QUITAÇÃO',
    });
  }
  return `${lista.length} título(s) com a carta registrada.`;
}

export async function salvarCredoresCanal(lista: CredorDoc[]): Promise<string> {
  await salvarCredores(lista);
  return 'Dados da credora salvos.';
}

// ---------------- carta avulsa (protesto feito fora do sistema, direto no ERP ou no cartório) ----------------
/** Clientes com títulos pagos nos últimos 2 anos, por código ou parte do nome. */
export async function buscarClientesPagos(termo: string): Promise<{ codigo: string; nome: string; cnpj: string; qtd: number; ultimo: string }[]> {
  exigirSupervisor();
  const t = String(termo ?? '').trim();
  if (t.length < 2) throw new Error('Digite o código ou pelo menos 2 letras do nome.');
  const r = await consultar<{ Codigo: string; Nome: string; Qtd: number; Ultimo: Date }>(
    `SELECT TOP 40 R.Codigo, MAX(R.Nome_Fanta) AS Nome, COUNT(*) AS Qtd, MAX(R.DataPag) AS Ultimo FROM ${await sqlRecebidasComCliente()} AS R
     WHERE R.DataPag >= DATEADD(year, -2, GETDATE()) AND (R.Codigo = @c OR R.Nome_Fanta LIKE @n)
     GROUP BY R.Codigo ORDER BY MAX(R.DataPag) DESC`, { c: codPadrao(t), n: `%${t}%` });
  const cl = r.length ? await consultar<{ Chave: string; NroInsc: string }>(`SELECT K.Chave, MAX(K.NroInsc) AS NroInsc FROM ${await sqlClientes()} AS K WHERE K.Chave IN (${r.map((_, i) => `@k${i}`).join(',')}) GROUP BY K.Chave`,
    Object.fromEntries(r.map((x, i) => [`k${i}`, x.Codigo]))) : [];
  return r.map((x) => ({ codigo: String(x.Codigo), nome: String(x.Nome ?? ''), cnpj: String(cl.find((c) => c.Chave === x.Codigo)?.NroInsc ?? ''), qtd: Number(x.Qtd) || 0, ultimo: x.Ultimo ? fmtData(new Date(x.Ultimo)) : '' }));
}

/** Títulos pagos do cliente (últimos 2 anos) para escolher os que vão na carta. */
export async function titulosPagosCliente(codigo: string): Promise<TituloAnuencia[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>(
    `SELECT R.Doc, R.Base, R.DataVen, R.DataPag, R.ValPre, ${EXPR_RECEBIDO.replace(/\[/g, 'R.[')} AS V FROM ${await sqlRecebidasComCliente()} AS R
     WHERE R.Codigo = @c AND R.DataPag >= DATEADD(year, -2, GETDATE()) ORDER BY R.DataPag DESC, R.Doc`, { c: codPadrao(codigo) });
  const prot = await consultar<{ Documento: string; EfetivadoEm: Date | null; Tipo: string }>("SELECT Documento, EfetivadoEm, Tipo FROM dbo.Cob_Negativacao WHERE CodCliente = @c AND Status <> 'CANCELADO'", { c: codPadrao(codigo) }).catch(() => []);
  const porDoc = new Map<string, TituloAnuencia>();
  for (const x of r) {
    const doc = String(x.Doc);
    const p = prot.find((q) => String(q.Documento).toUpperCase() === doc.toUpperCase());
    const a = porDoc.get(doc.toUpperCase()) ?? { id: 0, documento: doc, empresa: String(x.Base ?? ''), vencimento: x.DataVen ? fmtData(new Date(x.DataVen)) : '', valor: 0,
      tipo: (p?.Tipo === 'NEGATIVACAO' ? 'NEGATIVACAO' : 'PROTESTO') as TituloAnuencia['tipo'], efetivadoEm: p?.EfetivadoEm ? fmtData(new Date(p.EfetivadoEm)) : '', dataPagamento: '', valorPago: 0 };
    a.valor = round2(a.valor + (Number(x.ValPre) || 0));
    a.valorPago = round2(a.valorPago + (Number(x.V) || 0));
    const dp = x.DataPag ? fmtData(new Date(x.DataPag)) : '';
    if (dp && (!a.dataPagamento || dp.split('/').reverse().join('') > a.dataPagamento.split('/').reverse().join(''))) a.dataPagamento = dp;
    porDoc.set(doc.toUpperCase(), a);
  }
  return [...porDoc.values()];
}

/** Monta as cartas (uma por empresa credora) para os títulos escolhidos e registra no histórico. */
export async function anuenciaAvulsa(codigo: string, nome: string, cnpj: string, titulos: TituloAnuencia[]): Promise<DadosAnuencia[]> {
  exigirSupervisor();
  if (!titulos?.length) throw new Error('Escolha pelo menos um título.');
  return [{ codigo: codPadrao(codigo), cliente: nome, cnpj, credores: await lerCredores(), titulos }];
}

export async function registrarAnuenciaAvulsa(codigo: string, nome: string, docs: string[], protesto: boolean, credores: CredorDoc[]): Promise<string> {
  const s = exigirSupervisor();
  await salvarCredores(credores);
  for (const d of docs ?? []) {
    await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
      VALUES (GETDATE(), @c, @n, @d, '', @o, @sit, @u, 'NEGATIVACAO')`, {
      c: codPadrao(codigo), n: nome, d: String(d), u: s.nome,
      o: protesto ? 'CARTA DE ANUÊNCIA EMITIDA PARA O CANCELAMENTO DO PROTESTO' : 'DECLARAÇÃO DE QUITAÇÃO EMITIDA', sit: protesto ? 'CARTA DE ANUÊNCIA' : 'DECLARAÇÃO DE QUITAÇÃO',
    });
    await executar("UPDATE dbo.Cob_Negativacao SET AnuenciaEm = GETDATE() WHERE CodCliente = @c AND UPPER(Documento) = UPPER(@d) AND Status <> 'CANCELADO'", { c: codPadrao(codigo), d: String(d) });
  }
  return 'Carta registrada no histórico do cliente.';
}

// ---------------- borderô por e-mail ----------------
export interface EnvioBorderoEmail { casoId: number; borderoId: number; para: string; cc: string; mensagem: string; html: string; salvarNoCadastro: boolean }

const CSS_DOC = `body{font-family:Arial,Helvetica,sans-serif;color:#111;background:#fff}
.doc-folha{max-width:780px;margin:0 auto;padding:24px 28px;font-size:13px;line-height:1.5}
.doc-folha h1{font-size:17px;text-align:center;text-transform:uppercase;letter-spacing:.5px;margin:18px 0 14px}
.doc-topo{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #111;padding-bottom:8px;font-size:12px}
.doc-num{text-align:right}.doc-dados{width:100%;border-collapse:collapse;margin-bottom:12px}
.doc-dados th{text-align:left;width:110px;vertical-align:top;padding:3px 8px 3px 0;color:#444}
.doc-titulos{width:100%;border-collapse:collapse;margin:10px 0 14px;font-size:12px}
.doc-titulos th,.doc-titulos td{border:1px solid #999;padding:4px 6px;text-align:left}.doc-titulos th{background:#eee}
.doc-titulos .d{text-align:right;white-space:nowrap}.doc-titulos tfoot td{font-weight:700}
.doc-titulos tr.doc-cli td{background:#F3F5F8;border-top:2px solid #777}.doc-titulos tr.doc-sub td{font-weight:600;background:#FAFAFA}
.doc-texto{text-align:justify}.doc-assinaturas{display:flex;justify-content:space-between;align-items:flex-end;gap:40px;margin-top:46px}
.doc-assina{flex:1;max-width:320px;text-align:center;font-size:12px}.doc-linha-ass{border-top:1px solid #111;margin-bottom:4px}
.doc-falta{color:#111}.doc-ass-img{display:block;margin:0 auto -6px;max-height:70px;max-width:260px}.doc-marca{display:flex;align-items:center;gap:10px}.doc-marca img{max-height:42px;max-width:140px}.doc-rodape{margin-top:28px;padding-top:6px;border-top:1px solid #999;font-size:10.5px;color:#444;text-align:center}@page{size:A4 portrait;margin:16mm}@media print{.doc-folha{padding:0;max-width:none}}`;

/** Manda o borderô para o e-mail do escritório (no corpo e como anexo para imprimir) e registra o envio. */
export async function enviarBorderoEmail(e: EnvioBorderoEmail): Promise<string> {
  const s = exigirSupervisor();
  const d = await dadosBordero(Number(e.casoId) || 0, Number(e.borderoId) || 0);
  const para = String(e.para ?? '').split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
  const cc = String(e.cc ?? '').split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
  const ok = (x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
  if (!para.length) throw new Error('Informe o e-mail do escritório.');
  const ruim = [...para, ...cc].find((x) => !ok(x));
  if (ruim) throw new Error(`E-mail inválido: ${ruim}`);
  const pagina = String(e.html ?? '');
  if (!pagina.includes('doc-folha')) throw new Error('Não consegui montar o borderô para o e-mail.');
  if (e.salvarNoCadastro && d.escritorio.id) {
    await executar('UPDATE dbo.Cob_Escritorios SET Email = @m, AtualizadoEm = GETDATE(), AtualizadoPor = @u WHERE Id = @id', { m: para.join('; ').slice(0, 150), u: s.nome, id: d.escritorio.id });
  }
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const msg = String(e.mensagem ?? '').trim();
  const assunto = `Borderô nº ${d.numero} - ${d.clientes.length === 1 ? d.clientes[0].nome : `${d.clientes.length} clientes`} - ${d.qtdTitulos} título(s)`;
  const capa = msg ? `<div style="font-family:Arial,sans-serif;font-size:14px;max-width:780px;margin:0 auto 16px;white-space:pre-wrap">${esc(msg)}</div><hr style="max-width:780px">` : '';
  // logotipo: no corpo do e-mail vai como imagem anexada (o Gmail bloqueia imagem embutida); no anexo .html fica embutido
  const anexosLogo: { nome: string; conteudo: Buffer; tipo: string; cid: string }[] = [];
  const corpoPagina = pagina.replace(/src="data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)"/g, (_m, tipo: string, b64: string) => {
    const cid = `img${anexosLogo.length + 1}`;
    anexosLogo.push({ nome: `${cid}.${tipo.split('/')[1]}`, conteudo: Buffer.from(b64, 'base64'), tipo, cid });
    return `src="cid:${cid}"`;
  });
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS_DOC}</style></head><body>${capa}${corpoPagina}</body></html>`;
  const anexo = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(assunto)}</title><style>${CSS_DOC}</style></head><body>${pagina}</body></html>`;
  const texto = `${msg}\n\nBorderô nº ${d.numero} de ${d.data}: ${d.clientes.length} cliente(s), ${d.qtdTitulos} título(s), total R$ ${d.total.toFixed(2).replace('.', ',')}.\nO borderô completo segue no corpo deste e-mail e em anexo para impressão e assinatura.`;
  await enviarEmailComAnexos(para.join(', '), cc.join(', '), assunto, texto, html, [{ nome: `bordero-${d.numero}.html`, conteudo: anexo, tipo: 'text/html; charset=utf-8' }, ...anexosLogo]);
  if (d.borderoId) await executar('UPDATE dbo.Cob_Borderos SET EmailPara = @p, EmailEnviadoEm = GETDATE(), EmailEnviadoPor = @u WHERE Id = @b', { p: [...para, ...cc].join('; ').slice(0, 300), u: s.nome, b: d.borderoId });
  for (const c of d.clientes) {
    await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
      VALUES (GETDATE(), @c, @n, '', '', @o, @sit, @u, 'TERCEIRIZACAO')`, {
      c: c.codigo, n: c.nome, u: s.nome, o: `BORDERÔ Nº ${d.numero} ENVIADO POR E-MAIL PARA ${d.escritorio.nome.toUpperCase()} (${para.join(', ')})`, sit: d.destino === 'JURIDICO' ? 'JURÍDICO' : 'ASSESSORIA',
    });
  }
  return `Borderô nº ${d.numero} enviado para ${para.join(', ')}.`;
}

// ---------------- opções do borderô (grupo DOCUMENTOS) ----------------
async function lerOpcaoBordero(chave: string, padrao: boolean): Promise<boolean> {
  const cfg = await lerConfiguracao('DOCUMENTOS').catch(() => ({} as Record<string, string>));
  const v = String(cfg[chave] ?? '').trim().toUpperCase();
  return v ? v === 'SIM' : padrao;
}

export async function salvarOpcaoBordero(chave: string, valor: boolean): Promise<string> {
  const s = exigirSupervisor();
  if (!['Borderô: exibir remuneração', 'Assinatura: usar no borderô', 'Assinatura: usar na carta'].includes(chave)) throw new Error('Opção desconhecida.');
  await salvarGrupo('DOCUMENTOS', { [chave]: valor ? 'SIM' : 'NÃO' }, s.nome);
  return 'Opção salva.';
}

// ---------------- assinatura eletrônica (imagem) de quem assina pela empresa ----------------
export async function lerAssinatura(): Promise<AssinaturaDoc> {
  const cfg = await lerConfiguracao('DOCUMENTOS').catch(() => ({} as Record<string, string>));
  const sim = (k: string) => String(cfg[k] ?? 'SIM').toUpperCase() !== 'NÃO';
  return { imagem: cfg['Assinatura: imagem'] ?? '', nome: cfg['Assinatura: nome'] ?? '', cargo: cfg['Assinatura: cargo'] ?? '',
    usarNoBordero: sim('Assinatura: usar no borderô'), usarNaCarta: sim('Assinatura: usar na carta') };
}

export async function salvarAssinatura(a: AssinaturaDoc): Promise<string> {
  const s = exigirSupervisor();
  const img = String(a.imagem ?? '');
  if (img && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) throw new Error('A assinatura precisa ser uma imagem PNG, JPG ou WEBP.');
  if (img.length > 300 * 1024) throw new Error('A imagem da assinatura está muito grande. Use uma de até 200 KB.');
  if (img && !String(a.nome ?? '').trim()) throw new Error('Informe o nome de quem assina.');
  await salvarGrupo('DOCUMENTOS', {
    'Assinatura: imagem': img, 'Assinatura: nome': String(a.nome ?? '').trim().slice(0, 120), 'Assinatura: cargo': String(a.cargo ?? '').trim().slice(0, 120),
    'Assinatura: usar no borderô': a.usarNoBordero === false ? 'NÃO' : 'SIM', 'Assinatura: usar na carta': a.usarNaCarta === false ? 'NÃO' : 'SIM',
  }, s.nome);
  return img ? 'Assinatura salva.' : 'Assinatura removida.';
}
