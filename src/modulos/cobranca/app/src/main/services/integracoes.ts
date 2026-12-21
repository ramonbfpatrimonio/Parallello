// ============================================================
// INTEGRAÇÕES: SMTP próprio do sistema e WhatsApp por API
// (Meta Cloud API oficial, Evolution API, Z-API ou webhook genérico)
// Segredos (senha/tokens) ficam cifrados em Cob_Config e nunca voltam para a tela.
// ============================================================
import * as nodemailer from 'nodemailer';
import type { ConfigEmail, ConfigWhatsApp, ProvedorWhats, SegredosIntegracao } from '../../shared/types';
import { cifrarSegredo, decifrarSegredo } from '../config';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { exigirSupervisor } from './usuarios';
import { chaveWebhook } from './whatsEntrada';

const t = (v: unknown) => String(v ?? '').trim();
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// ---------------------------------------------------------------- E-MAIL
export async function lerConfigEmail(): Promise<ConfigEmail & { senha: string }> {
  const c = await lerConfiguracao('EMAIL');
  const porta = parseInt(t(c['Porta']), 10) || 587;
  return {
    origem: t(c['Origem']).toUpperCase() === 'SISTEMA' ? 'SISTEMA' : 'ERP',
    servidor: t(c['Servidor']), porta,
    seguranca: (['SSL', 'STARTTLS', 'NENHUMA'].includes(t(c['Segurança']).toUpperCase()) ? t(c['Segurança']).toUpperCase() : (porta === 465 ? 'SSL' : 'STARTTLS')) as ConfigEmail['seguranca'],
    usuario: t(c['Usuário']), senha: decifrarSegredo(t(c['Senha'])), temSenha: !!t(c['Senha']),
    remetenteNome: t(c['Nome do remetente']), remetenteEmail: t(c['E-mail do remetente']),
    responderPara: t(c['Responder para']), copiaOculta: t(c['Cópia oculta']),
    validarCertificado: t(c['Validar certificado']).toUpperCase() === 'SIM',
  };
}

export async function configEmailParaTela(): Promise<ConfigEmail> {
  exigirSupervisor();
  const { senha: _s, ...c } = await lerConfigEmail();
  return c;
}

export async function salvarConfigEmail(c: ConfigEmail, segredos: SegredosIntegracao): Promise<string> {
  const s = exigirSupervisor();
  if (c.origem === 'SISTEMA') {
    if (!t(c.servidor)) throw new Error('Informe o servidor SMTP (ex.: smtp.gmail.com, smtp.office365.com).');
    if (!(c.porta > 0 && c.porta < 65536)) throw new Error('Porta inválida. Use 465 (SSL) ou 587 (STARTTLS).');
    if (!t(c.usuario)) throw new Error('Informe o usuário do SMTP (normalmente o próprio e-mail).');
    if (c.remetenteEmail && !emailOk(c.remetenteEmail)) throw new Error('E-mail do remetente inválido.');
    if (c.responderPara && !emailOk(c.responderPara)) throw new Error('"Responder para" precisa ser um e-mail válido.');
    if (c.copiaOculta && !c.copiaOculta.split(/[;,]/).map((x) => x.trim()).filter(Boolean).every(emailOk)) throw new Error('Cópia oculta: use e-mails separados por vírgula.');
  }
  const v: Record<string, string> = {
    'Origem': c.origem, 'Servidor': t(c.servidor), 'Porta': String(c.porta || ''), 'Segurança': c.seguranca,
    'Usuário': t(c.usuario), 'Nome do remetente': t(c.remetenteNome), 'E-mail do remetente': t(c.remetenteEmail),
    'Responder para': t(c.responderPara), 'Cópia oculta': t(c.copiaOculta), 'Validar certificado': c.validarCertificado ? 'SIM' : 'NÃO',
  };
  if (segredos.senha !== undefined && segredos.senha !== '') v['Senha'] = cifrarSegredo(segredos.senha);
  await salvarGrupo('EMAIL', v, s.nome);
  return c.origem === 'SISTEMA' ? 'Configuração de e-mail salva. Use "Testar conexão" para conferir.' : 'O sistema vai usar o SMTP cadastrado no ERP.';
}

/** Transporte do SMTP próprio (ou null quando a origem é o ERP). */
export async function transporteSistema(): Promise<{ transporte: nodemailer.Transporter; de: string; replyTo?: string; bcc?: string } | null> {
  const c = await lerConfigEmail();
  if (c.origem !== 'SISTEMA') return null;
  if (!c.servidor || !c.usuario) throw new Error('O SMTP do sistema está incompleto. Ajuste em Supervisão → E-mail (SMTP).');
  const transporte = nodemailer.createTransport({
    host: c.servidor, port: c.porta,
    secure: c.seguranca === 'SSL',
    requireTLS: c.seguranca === 'STARTTLS',
    ignoreTLS: c.seguranca === 'NENHUMA',
    auth: { user: c.usuario, pass: c.senha },
    connectionTimeout: 30000,
    tls: { rejectUnauthorized: c.validarCertificado },
  });
  const email = c.remetenteEmail || c.usuario;
  return {
    transporte,
    de: c.remetenteNome ? `"${c.remetenteNome.replace(/"/g, '')}" <${email}>` : email,
    replyTo: c.responderPara || undefined,
    bcc: c.copiaOculta || undefined,
  };
}

function explicarErroSmtp(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/Invalid login|535|auth/i.test(m)) return `Usuário ou senha recusados pelo servidor. No Gmail e no Office 365 é preciso usar uma "senha de app". Detalhe: ${m}`;
  if (/ETIMEDOUT|timeout/i.test(m)) return `O servidor não respondeu. Confira o endereço, a porta e se o firewall libera a saída. Detalhe: ${m}`;
  if (/ENOTFOUND|getaddrinfo/i.test(m)) return `Servidor SMTP não encontrado. Confira o endereço. Detalhe: ${m}`;
  if (/certificate|self.signed/i.test(m)) return `Problema com o certificado do servidor. Desmarque "Validar certificado" se o servidor for interno. Detalhe: ${m}`;
  if (/wrong version number|ssl3/i.test(m)) return `Tipo de segurança errado para essa porta. Use SSL na 465 e STARTTLS na 587. Detalhe: ${m}`;
  return m;
}

export async function testarEmail(destino: string): Promise<string> {
  exigirSupervisor();
  const tr = await transporteSistema();
  if (!tr) throw new Error('A origem está como "SMTP do ERP". Escolha "SMTP próprio do sistema" e salve antes de testar.');
  try {
    await tr.transporte.verify();
    if (t(destino)) {
      if (!emailOk(t(destino))) throw new Error('E-mail de teste inválido.');
      await tr.transporte.sendMail({
        from: tr.de, to: t(destino), replyTo: tr.replyTo, subject: 'Teste do sistema de cobrança',
        text: 'Este é um e-mail de teste enviado pelo sistema de cobrança. Se chegou, o SMTP está funcionando.',
      });
      return `Conexão ok e e-mail de teste enviado para ${t(destino)}. Confira a caixa de entrada (e o spam).`;
    }
    return 'Conexão com o servidor SMTP ok.';
  } catch (e) {
    throw new Error(explicarErroSmtp(e));
  }
}

// ---------------------------------------------------------------- WHATSAPP
export async function lerConfigWhats(): Promise<Omit<ConfigWhatsApp, 'webhook'> & { token: string; clientToken: string }> {
  const c = await lerConfiguracao('WHATSAPP');
  const prov = t(c['Provedor']).toUpperCase();
  return {
    modo: t(c['Modo']).toUpperCase() === 'API' ? 'API' : 'LINK',
    provedor: (['META', 'EVOLUTION', 'ZAPI', 'WEBHOOK'].includes(prov) ? prov : 'META') as ProvedorWhats,
    url: t(c['URL']).replace(/\/+$/, ''), instancia: t(c['Instância']),
    // token separado por provedor: trocar de provedor nunca manda o token de um para o outro
    token: decifrarSegredo(t(c[`Token ${prov}`])), temToken: !!t(c[`Token ${prov}`]),
    tokensGravados: (['META', 'EVOLUTION', 'ZAPI', 'WEBHOOK'] as ProvedorWhats[]).filter((p) => !!t(c[`Token ${p}`])),
    clientToken: decifrarSegredo(t(c['Client-Token'])), temClientToken: !!t(c['Client-Token']),
    phoneNumberId: t(c['Phone Number ID']), versaoGraph: t(c['Versão da Graph API']) || 'v23.0',
    metaTipo: t(c['Tipo de envio (Meta)']).toUpperCase() === 'TEMPLATE' ? 'TEMPLATE' : 'TEXTO',
    template: t(c['Template']), idioma: t(c['Idioma do template']) || 'pt_BR', parametros: t(c['Parâmetros do template']),
  };
}

export async function configWhatsParaTela(): Promise<ConfigWhatsApp> {
  exigirSupervisor();
  const { token: _a, clientToken: _b, ...c } = await lerConfigWhats();
  return { ...c, webhook: `/webhook/whatsapp/${await chaveWebhook()}` };
}

export async function salvarConfigWhats(c: Omit<ConfigWhatsApp, 'webhook'>, segredos: SegredosIntegracao): Promise<string> {
  const s = exigirSupervisor();
  if (c.modo === 'API') {
    if (c.provedor === 'META' && !t(c.phoneNumberId)) throw new Error('Informe o Phone Number ID (painel da Meta → WhatsApp → Configuração da API).');
    if (c.provedor === 'META' && c.metaTipo === 'TEMPLATE' && !t(c.template)) throw new Error('Informe o nome do template aprovado na Meta.');
    if ((c.provedor === 'EVOLUTION' || c.provedor === 'WEBHOOK') && !/^https?:\/\//i.test(t(c.url))) throw new Error('Informe a URL começando com http:// ou https://.');
    if ((c.provedor === 'EVOLUTION' || c.provedor === 'ZAPI') && !t(c.instancia)) throw new Error('Informe a instância.');
  }
  const v: Record<string, string> = {
    'Modo': c.modo, 'Provedor': c.provedor, 'URL': t(c.url), 'Instância': t(c.instancia),
    'Phone Number ID': t(c.phoneNumberId), 'Versão da Graph API': t(c.versaoGraph) || 'v23.0',
    'Tipo de envio (Meta)': c.metaTipo, 'Template': t(c.template), 'Idioma do template': t(c.idioma) || 'pt_BR',
    'Parâmetros do template': t(c.parametros),
  };
  if (segredos.token) v[`Token ${c.provedor}`] = cifrarSegredo(segredos.token);
  if (segredos.clientToken) v['Client-Token'] = cifrarSegredo(segredos.clientToken);
  await salvarGrupo('WHATSAPP', v, s.nome);
  return c.modo === 'API' ? 'Configuração do WhatsApp salva. Use "Enviar teste" para conferir.' : 'O WhatsApp vai abrir no computador do operador, como antes.';
}

/** Dados que podem ir nos parâmetros do template da Meta. */
export interface ContextoMensagem { nome: string; valor: string; qtd: number; vencimento?: string; empresa?: string }

function valorParametro(nome: string, ctx: ContextoMensagem, texto: string): string {
  switch (nome.trim().toLowerCase()) {
    case 'nome': case 'cliente': return ctx.nome;
    case 'valor': case 'total': return ctx.valor;
    case 'qtd': case 'quantidade': case 'titulos': return String(ctx.qtd);
    case 'vencimento': return ctx.vencimento ?? '';
    case 'empresa': return ctx.empresa ?? '';
    case 'mensagem': case 'texto': return texto.replace(/\s*\n+\s*/g, ' ').slice(0, 1000);
    default: return nome;
  }
}

async function postar(url: string, cabecalhos: Record<string, string>, corpo: unknown): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`Não foi possível falar com a API do WhatsApp (${url.replace(/token\/[^/]+/i, 'token/***')}): ${e instanceof Error ? e.message : e}`);
  }
  const txt = await r.text();
  let json: unknown = txt;
  try { json = JSON.parse(txt); } catch { /* resposta em texto */ }
  if (!r.ok) {
    const det = typeof json === 'object' && json ? JSON.stringify(json).slice(0, 400) : String(txt).slice(0, 400);
    throw new Error(`A API do WhatsApp recusou o envio (HTTP ${r.status}). ${det}`);
  }
  return json;
}

/** Envia uma mensagem de texto pela API configurada. Devolve o id da mensagem quando a API informa. */
export async function enviarPelaApi(telefone: string, texto: string, ctx: ContextoMensagem): Promise<string> {
  const c = await lerConfigWhats();
  if (c.modo !== 'API') throw new Error('O WhatsApp está no modo "abrir no computador". Ative a API em Supervisão → WhatsApp (API).');
  const tel = telefone.replace(/\D/g, '');
  let resp: unknown;
  switch (c.provedor) {
    case 'META': {
      if (!c.token || !c.phoneNumberId) throw new Error('Meta: falta o token de acesso ou o Phone Number ID.');
      const corpo = c.metaTipo === 'TEMPLATE'
        ? {
            messaging_product: 'whatsapp', to: tel, type: 'template',
            template: {
              name: c.template, language: { code: c.idioma || 'pt_BR' },
              ...(c.parametros ? { components: [{ type: 'body', parameters: c.parametros.split(',').filter((x) => x.trim()).map((p) => ({ type: 'text', text: valorParametro(p, ctx, texto) })) }] } : {}),
            },
          }
        : { messaging_product: 'whatsapp', recipient_type: 'individual', to: tel, type: 'text', text: { preview_url: false, body: texto } };
      resp = await postar(`https://graph.facebook.com/${c.versaoGraph || 'v23.0'}/${c.phoneNumberId}/messages`, { Authorization: `Bearer ${c.token}` }, corpo);
      const m = (resp as { messages?: { id?: string }[] })?.messages?.[0]?.id;
      return m ?? '';
    }
    case 'EVOLUTION': {
      if (!c.url || !c.instancia || !c.token) throw new Error('Evolution: falta a URL, a instância ou a apikey.');
      resp = await postar(`${c.url}/message/sendText/${encodeURIComponent(c.instancia)}`, { apikey: c.token }, { number: tel, text: texto });
      return (resp as { key?: { id?: string } })?.key?.id ?? '';
    }
    case 'ZAPI': {
      if (!c.instancia || !c.token) throw new Error('Z-API: falta o ID da instância ou o token.');
      const cab: Record<string, string> = c.clientToken ? { 'Client-Token': c.clientToken } : {};
      resp = await postar(`https://api.z-api.io/instances/${encodeURIComponent(c.instancia)}/token/${encodeURIComponent(c.token)}/send-text`, cab, { phone: tel, message: texto });
      return (resp as { messageId?: string; zaapId?: string })?.messageId ?? (resp as { zaapId?: string })?.zaapId ?? '';
    }
    case 'WEBHOOK': {
      if (!c.url) throw new Error('Webhook: falta a URL.');
      resp = await postar(c.url, c.token ? { Authorization: `Bearer ${c.token}` } : {},
        { telefone: tel, mensagem: texto, cliente: ctx.nome, valor: ctx.valor, titulos: ctx.qtd, origem: 'sistema-cobranca' });
      return t((resp as { id?: string })?.id);
    }
  }
}

export async function testarWhats(telefone: string): Promise<string> {
  exigirSupervisor();
  const tel = telefone.replace(/\D/g, '');
  if (tel.length < 12) throw new Error('Informe o telefone de teste com DDI e DDD (ex.: 5592999999999).');
  const id = await enviarPelaApi(tel, 'Teste do sistema de cobrança: se esta mensagem chegou, a integração com o WhatsApp está funcionando.',
    { nome: 'TESTE', valor: 'R$ 0,00', qtd: 0 });
  return `Mensagem de teste enviada para ${tel}${id ? ` (id ${id})` : ''}. Confira no celular.`;
}
