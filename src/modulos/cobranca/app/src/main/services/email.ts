// ============================================================
// E-MAIL (SMTP do ERP + QR Code PIX embutido) e disparo de 7 dias
// ============================================================
import { sqlReceber } from '../erp';
import * as nodemailer from 'nodemailer';
import { emailClienteHtml } from '../core/emailHtml';
import * as QRCode from 'qrcode';
import { consultar } from '../db';
import type { ClientePainel, EmailPreparado, Titulo } from '../../shared/types';
import {
  codPadrao, cfgSim, dataValidadePix, diasValidadePix, ehNao, fmtData, gerarPixCopiaCola, lerCfg, moeda, montarRodape, round2, valorPixTitulo,
} from '../core/regras';
import { emailAlerta7Dias, emailVenceHojeLista, emailDoTitulo, emailTodosVencidos, textoAVencer, textoVenceHoje, variaveisTitulo } from '../core/mensagens';
import { lerConfiguracao } from './configuracoes';
import { gravarEnvio } from './historico';
import { empresa } from './painel';
import { exigirSessao } from './usuarios';
import { transporteSistema } from './integracoes';
import { aplicarModelo, listaTitulos } from './modelos';
import { bloqueado } from './optout';
import { linkCliente } from './portalLink';

async function smtp() {
  const r = await consultar<{ SerSMTPCob: string; ConSMTPCob: string; SenSMTPCob: string; PorSMTPCob: string | number }>(
    'SELECT TOP 1 [SerSMTPCob], [ConSMTPCob], [SenSMTPCob], [PorSMTPCob] FROM [dbo].[ConfiguraçõesAdm]');
  const c = r[0];
  if (!c || !String(c.SerSMTPCob ?? '').trim()) throw new Error('Configurações de e-mail (SMTP) não encontradas no ERP.');
  const porta = parseInt(String(c.PorSMTPCob ?? '465'), 10) || 465;
  const usuario = String(c.ConSMTPCob ?? '').trim();
  return {
    usuario,
    transporte: nodemailer.createTransport({
      host: String(c.SerSMTPCob).trim(),
      port: porta,
      secure: porta === 465,
      requireTLS: porta !== 465 && porta !== 25,
      auth: { user: usuario, pass: String(c.SenSMTPCob ?? '').replace(/\s/g, '') },
      connectionTimeout: 60000,
      tls: { rejectUnauthorized: false },
    }),
  };
}

function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Envia o e-mail. incluirQR segue a configuração "Exibir QR Code PIX". */
export async function enviarEmailSMTP(para: string, assunto: string, corpo: string, valorPix: number): Promise<void> {
  const cfg = await lerConfiguracao('FINANCEIRO');
  // SMTP próprio do sistema (Supervisão → E-mail) ou, se não configurado, o do ERP
  const proprio = await transporteSistema();
  const { usuario, transporte } = proprio ? { usuario: proprio.de, transporte: proprio.transporte } : await smtp();
  // texto puro + HTML no mesmo layout do e-mail dos vendedores (as informações são as mesmas)
  const html = emailClienteHtml(corpo);
  const msg: nodemailer.SendMailOptions = { from: usuario, to: para, subject: assunto, text: corpo, html: `<html><body>${html}</body></html>`, replyTo: proprio?.replyTo, bcc: proprio?.bcc };

  const querQR = cfgSim(cfg, 'Exibir QR Code PIX') && lerCfg(cfg, 'Chave PIX') !== '' &&
    lerCfg(cfg, 'Incluir dados bancários').toUpperCase() === 'SIM';
  if (querQR) {
    const payload = gerarPixCopiaCola(cfg, valorPix);
    if (payload) {
      const png = await QRCode.toBuffer(payload, { width: 300, margin: 1 });
      let legenda = 'PIX - Escaneie o QR Code';
      if (valorPix > 0 && !ehNao(lerCfg(cfg, 'PIX com valor'))) {
        legenda += ` - Valor: ${moeda(valorPix)}`;
        if (diasValidadePix(cfg) > 0) legenda += ` - válido até ${fmtData(dataValidadePix(cfg, new Date()))}`;
      }
      msg.html = `<html><body>${html}` +
        `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;margin-top:14px"><b>${htmlEscape(legenda)}:</b><br><img src="cid:qrpix" width="220" height="220" alt="QR Code PIX"></div></body></html>`;
      msg.attachments = [{ filename: 'qr_pix.png', content: png, cid: 'qrpix', contentDisposition: 'inline' }];
    }
  }
  await transporte.sendMail(msg);
}

/** E-mail em HTML com anexos (borderô para o escritório). */
export async function enviarEmailComAnexos(para: string, cc: string, assunto: string, texto: string, html: string, anexos: { nome: string; conteudo: string | Buffer; tipo: string; cid?: string }[]): Promise<void> {
  const proprio = await transporteSistema();
  const { usuario, transporte } = proprio ? { usuario: proprio.de, transporte: proprio.transporte } : await smtp();
  await transporte.sendMail({ from: usuario, to: para, cc: cc || undefined, subject: assunto, text: texto, html, replyTo: proprio?.replyTo, bcc: proprio?.bcc,
    attachments: anexos.map((a) => ({ filename: a.nome, content: a.conteudo, contentType: a.tipo, ...(a.cid ? { cid: a.cid, contentDisposition: 'inline' as const } : {}) })) });
}

/** E-mail interno em HTML (resumo diário do supervisor). */
export async function enviarEmailHtml(para: string, assunto: string, texto: string, html: string): Promise<void> {
  const proprio = await transporteSistema();
  const { usuario, transporte } = proprio ? { usuario: proprio.de, transporte: proprio.transporte } : await smtp();
  await transporte.sendMail({ from: usuario, to: para, subject: assunto, text: texto, html, replyTo: proprio?.replyTo });
}

function valorPixCliente(cli: ClientePainel, validade: number, apenasVencidos: boolean): number {
  return round2(cli.titulos
    .filter((t) => !apenasVencidos || t.faixa.includes('VENCIDO'))
    .reduce((s, t) => s + valorPixTitulo(t.valorAtual, t.dias, t.juros, validade), 0));
}

/** Prepara o e-mail de um título (para o operador revisar antes de enviar). */
export async function prepararEmailTitulo(cli: ClientePainel, documento: string): Promise<EmailPreparado> {
  exigirSessao();
  const t = cli.titulos.find((x) => x.documento === documento);
  if (!t) throw new Error('Título não encontrado.');
  const [cfg, emp] = await Promise.all([lerConfiguracao('FINANCEIRO'), empresa()]);
  const vPix = valorPixTitulo(t.valorAtual, t.dias, t.juros, diasValidadePix(cfg));
  const hoje = new Date();
  const e = emailDoTitulo(cli, t, emp.nome, cfg, vPix, hoje);
  const m = await aplicarModelo([e.chave, 'EMAIL_TITULO'], varsTitulo(cli, t, emp.nome, await linkCliente(cli.codigo)), e, montarRodape(cfg, 'EMAIL', vPix, hoje));
  return {
    para: cli.email, assunto: m.assunto, corpo: m.corpo, valorPix: vPix, codigo: cli.codigo, nome: cli.nome, documento: t.documento, tipo: e.tipo,
    aviso: (await bloqueado(cli.codigo, 'EMAIL')) ? 'Este cliente pediu para não receber e-mails de cobrança. Envie só se ele pediu este e-mail.' : undefined,
  };
}

/** Modelos rápidos da tela de e-mail: "Notificação" (a vencer) e "Vence hoje". */
export async function modeloEmail(cli: ClientePainel, documento: string, modelo: 'AVENCER' | 'VENCEHOJE', valorPix: number) {
  const t = cli.titulos.find((x) => x.documento === documento);
  const [cfg, emp] = await Promise.all([lerConfiguracao('FINANCEIRO'), empresa()]);
  const venc = t ? fmtData(new Date(t.vencimento + 'T00:00:00')) : '-';
  const valor = t ? moeda(t.valorAtual) : '';
  const base = modelo === 'AVENCER'
    ? textoAVencer(cli.nome, documento, valor, venc, emp.nome, t?.nf ?? '')
    : textoVenceHoje(cli.nome, documento, valor, venc, emp.nome, t?.nf ?? '');
  return {
    assunto: base.assunto,
    corpo: base.corpo + montarRodape(cfg, 'EMAIL', modelo === 'AVENCER' ? valorPix : 0, new Date()),
    tipo: modelo === 'AVENCER' ? 'Notificação' as const : 'Cobrança' as const,
  };
}

/** Prepara o e-mail com todos os títulos vencidos do cliente. */
export async function prepararEmailTodos(cli: ClientePainel): Promise<EmailPreparado> {
  exigirSessao();
  const [cfg, emp] = await Promise.all([lerConfiguracao('FINANCEIRO'), empresa()]);
  const vPix = valorPixCliente(cli, diasValidadePix(cfg), true);
  const hoje = new Date();
  const e = emailTodosVencidos(cli, emp.nome, cfg, vPix, hoje);
  if (!e) throw new Error('Este cliente não possui títulos vencidos para cobrança no momento.');
  const venc = cli.titulos.filter((t) => t.faixa.includes('VENCIDO'));
  const m = await aplicarModelo('EMAIL_VENCIDOS', varsLista(cli.nome, venc, emp.nome, 'EMAIL', await linkCliente(cli.codigo)), e, montarRodape(cfg, 'EMAIL', vPix, hoje));
  return {
    para: cli.email, assunto: m.assunto, corpo: m.corpo, valorPix: vPix, codigo: cli.codigo, nome: cli.nome, documento: 'Diversos', tipo: 'Cobrança',
    aviso: (await bloqueado(cli.codigo, 'EMAIL')) ? 'Este cliente pediu para não receber e-mails de cobrança. Envie só se ele pediu este e-mail.' : undefined,
  };
}

/** Envia e registra no histórico. */
export async function enviarEmailPreparado(e: EmailPreparado): Promise<string> {
  exigirSessao();
  const ends = (e.para ?? '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (!ends.length || ends.length > 5 || ends.some((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x))) throw new Error('Informe e-mail(s) válido(s) (até 5, separados por vírgula).');
  e.para = ends.join(', ');
  await enviarEmailSMTP(e.para, e.assunto, e.corpo, e.valorPix);
  const tipo = /notifica/i.test(e.assunto) ? 'Notificação' : e.tipo;
  await gravarEnvio('EMAIL', e.codigo, e.nome, e.documento, '', '', '', `E-mail de ${tipo}`);
  return `E-mail enviado com sucesso para ${e.para}!`;
}

export interface LinhaDisparo { status: 'ENVIADO' | 'FALHA' | 'SEM E-MAIL' | 'NÃO ENVIADO'; codigo: string; cliente: string; obs: string }

/** Disparo em massa: títulos que vencem nos próximos 7 dias. */
export async function dispararEmail7Dias(progresso?: (atual: number, total: number) => void): Promise<LinhaDisparo[]> {
  exigirSessao();
  const r = await consultar<{ Codigo: string; Nome_Fanta: string; email: string; DocPag: string; DataVen: Date; ValPre: number; NroNF: string | null }>(`
    SELECT V.[Codigo], V.[Nome_Fanta], V.[email], V.[Doc] AS DocPag, V.[DataVen], V.[ValPre], V.[NroNF]
    FROM ${await sqlReceber()} AS V
    WHERE V.[DataVen] > GETDATE() AND V.[DataVen] <= DATEADD(day, 7, GETDATE())
    ORDER BY V.[Nome_Fanta], V.[DataVen]`);
  if (!r.length) throw new Error('Nenhum título encontrado para vencer nos próximos 7 dias.');
  const [cfg, emp] = await Promise.all([lerConfiguracao('FINANCEIRO'), empresa()]);
  const hoje = new Date();
  const clientes = new Map<string, { nome: string; email: string; linhas: { doc: string; venc: Date; dias: number; valor: number; nf: string }[]; total: number }>();
  for (const l of r) {
    const cod = String(l.Codigo).trim();
    let c = clientes.get(cod);
    if (!c) { c = { nome: String(l.Nome_Fanta ?? '').trim(), email: String(l.email ?? '').trim(), linhas: [], total: 0 }; clientes.set(cod, c); }
    const venc = new Date(l.DataVen);
    const dias = Math.round((Date.UTC(venc.getFullYear(), venc.getMonth(), venc.getDate()) - Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())) / 86400000);
    c.linhas.push({ doc: String(l.DocPag).trim(), venc, dias, valor: Number(l.ValPre) || 0, nf: String(l.NroNF ?? '').trim() });
    c.total += Number(l.ValPre) || 0;
  }
  const saida: LinhaDisparo[] = [];
  let i = 0;
  for (const [cod, c] of clientes) {
    i++;
    progresso?.(i, clientes.size);
    if (!c.email || !c.email.includes('@')) {
      saida.push({ status: 'SEM E-MAIL', codigo: cod, cliente: c.nome, obs: 'Cliente não possui e-mail cadastrado.' });
      continue;
    }
    const e = emailAlerta7Dias(c.nome, c.linhas, emp.nome, cfg, c.total, hoje);
    try {
      await enviarEmailSMTP(c.email, e.assunto, e.corpo, c.total);
      await gravarEnvio('EMAIL', cod, c.nome, 'Diversos', '', '', '', 'E-mail de Cobrança');
      saida.push({ status: 'ENVIADO', codigo: cod, cliente: c.nome, obs: 'E-mail disparado com sucesso.' });
    } catch (err) {
      saida.push({ status: 'FALHA', codigo: cod, cliente: c.nome, obs: `Erro no servidor SMTP: ${(err as Error).message}` });
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return saida;
}

/** Disparo em massa: títulos que vencem hoje. Não repete para quem já recebeu hoje e respeita quem pediu para não receber. */
export async function dispararEmailVenceHoje(progresso?: (atual: number, total: number) => void): Promise<LinhaDisparo[]> {
  exigirSessao();
  const r = await consultar<{ Codigo: string; Nome_Fanta: string; email: string; DocPag: string; DataVen: Date; ValPre: number; NroNF: string | null }>(`
    SELECT V.[Codigo], V.[Nome_Fanta], V.[email], V.[Doc] AS DocPag, V.[DataVen], V.[ValPre], V.[NroNF]
    FROM ${await sqlReceber()} AS V
    WHERE CAST(V.[DataVen] AS DATE) = CAST(GETDATE() AS DATE)
    ORDER BY V.[Nome_Fanta], V.[Doc]`);
  if (!r.length) throw new Error('Nenhum título vence hoje.');
  const jaHoje = new Set((await consultar<{ CodCliente: string }>(`SELECT DISTINCT CodCliente FROM dbo.Cob_Historico
    WHERE Tipo = 'EMAIL' AND Observacao LIKE 'E-mail de vencimento hoje%' AND DataHora >= CAST(GETDATE() AS DATE)`).catch(() => [])).map((x) => codPadrao(x.CodCliente)));
  const [cfg, emp] = await Promise.all([lerConfiguracao('FINANCEIRO'), empresa()]);
  const hoje = new Date();
  const clientes = new Map<string, { nome: string; email: string; linhas: { doc: string; venc: Date; valor: number; nf: string }[]; total: number }>();
  for (const l of r) {
    const cod = String(l.Codigo).trim();
    let c = clientes.get(cod);
    if (!c) { c = { nome: String(l.Nome_Fanta ?? '').trim(), email: String(l.email ?? '').trim(), linhas: [], total: 0 }; clientes.set(cod, c); }
    c.linhas.push({ doc: String(l.DocPag).trim(), venc: new Date(l.DataVen), valor: Number(l.ValPre) || 0, nf: String(l.NroNF ?? '').trim() });
    c.total += Number(l.ValPre) || 0;
  }
  const saida: LinhaDisparo[] = [];
  let i = 0;
  for (const [cod, c] of clientes) {
    i++;
    progresso?.(i, clientes.size);
    const docs = c.linhas.map((l) => l.doc).join(', ');
    if (!c.email || !c.email.includes('@')) { saida.push({ status: 'SEM E-MAIL', codigo: cod, cliente: c.nome, obs: `Sem e-mail cadastrado (${docs}).` }); continue; }
    if (jaHoje.has(codPadrao(cod))) { saida.push({ status: 'NÃO ENVIADO', codigo: cod, cliente: c.nome, obs: 'Já recebeu o aviso de vencimento hoje.' }); continue; }
    if (await bloqueado(cod, 'EMAIL')) { saida.push({ status: 'NÃO ENVIADO', codigo: cod, cliente: c.nome, obs: 'Pediu para não receber e-mails.' }); continue; }
    const e = emailVenceHojeLista(c.nome, c.linhas, emp.nome, cfg, c.total, hoje);
    try {
      await enviarEmailSMTP(c.email, e.assunto, e.corpo, c.total);
      await gravarEnvio('EMAIL', cod, c.nome, c.linhas.length === 1 ? c.linhas[0].doc : 'Diversos', moeda(c.total), '', '', `E-mail de vencimento hoje (${docs})`);
      saida.push({ status: 'ENVIADO', codigo: cod, cliente: c.nome, obs: `Enviado para ${c.email}: ${docs} · ${moeda(c.total)}` });
    } catch (err) {
      saida.push({ status: 'FALHA', codigo: cod, cliente: c.nome, obs: `Erro no servidor SMTP: ${(err as Error).message}` });
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return saida;
}

/** Variáveis dos modelos de mensagem. */
export function varsTitulo(cli: { nome: string }, t: Titulo, empresa: string, link: string): Record<string, string | number> {
  return variaveisTitulo(cli.nome, t, empresa, new Date(), link);
}
export function varsLista(nome: string, titulos: Titulo[], empresa: string, formato: 'EMAIL' | 'WHATSAPP', link: string): Record<string, string | number> {
  return { nome, lista: listaTitulos(titulos, formato), total: moeda(round2(titulos.reduce((s, t) => s + t.valorAtual, 0))), qtd: titulos.length, empresa, link };
}
