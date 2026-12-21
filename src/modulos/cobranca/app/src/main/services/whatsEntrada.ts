// ============================================================
// RESPOSTAS DOS CLIENTES NO WHATSAPP (webhook da API)
// Endereço: /webhook/whatsapp/<chave>  (a chave fica em Supervisão → WhatsApp (API))
// Aceita o formato da Meta (Cloud API), Evolution API, Z-API e o genérico { telefone, mensagem }.
// ============================================================
import * as crypto from 'crypto';
import { consultar, executar } from '../db';
import type { AvisoWhats, MensagemRecebida } from '../../shared/types';
import { codPadrao, fmtDataHora } from '../core/regras';
import { clientePorTelefone } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { exigirSessao } from './usuarios';
import { ehPedidoDeSaida, registrarOptOut } from './optout';
import { enviarPelaApi } from './integracoes';

export interface MsgEntrada { telefone: string; texto: string; id: string; provedor: string }

/** Chave secreta do endereço do webhook (criada na primeira vez). */
export async function chaveWebhook(): Promise<string> {
  const c = await lerConfiguracao('WHATSAPP');
  let k = String(c['Webhook: chave'] ?? '').trim();
  if (!k) {
    k = crypto.randomBytes(18).toString('base64url');
    await salvarGrupo('WHATSAPP', { 'Webhook: chave': k }, 'SISTEMA');
  }
  return k;
}

const txt = (v: unknown) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));

/** Extrai as mensagens de texto recebidas do corpo enviado pela API (ignora as enviadas por nós e grupos). */
export function extrairMensagens(corpo: unknown): MsgEntrada[] {
  const b = corpo as Record<string, any>;
  const out: MsgEntrada[] = [];
  if (!b || typeof b !== 'object') return out;

  // Meta Cloud API: { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [...] } }] }] }
  if (Array.isArray(b.entry)) {
    for (const e of b.entry) for (const ch of e?.changes ?? []) for (const m of ch?.value?.messages ?? []) {
      const texto = m?.text?.body ?? m?.button?.text ?? m?.interactive?.button_reply?.title ?? m?.interactive?.list_reply?.title
        ?? (m?.type && m.type !== 'text' ? `[${m.type}]` : '');
      if (m?.from) out.push({ telefone: txt(m.from), texto: txt(texto), id: txt(m.id), provedor: 'META' });
    }
    return out;
  }
  // Evolution API: { event: 'messages.upsert', data: { key: { remoteJid, fromMe, id }, message: { conversation | extendedTextMessage.text } } }
  if (b.event && b.data) {
    const lista = Array.isArray(b.data) ? b.data : [b.data];
    for (const d of lista) {
      const jid = txt(d?.key?.remoteJid);
      if (d?.key?.fromMe || !jid || jid.endsWith('@g.us') || jid.includes('status@')) continue;
      const m = d?.message ?? {};
      const texto = m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.buttonsResponseMessage?.selectedDisplayText
        ?? (Object.keys(m)[0] ? `[${Object.keys(m)[0].replace('Message', '')}]` : '');
      out.push({ telefone: jid.split('@')[0], texto: txt(texto), id: txt(d?.key?.id), provedor: 'EVOLUTION' });
    }
    return out;
  }
  // Z-API: { phone, fromMe, isGroup, messageId, text: { message } }
  if (b.phone !== undefined && (b.text !== undefined || b.messageId !== undefined)) {
    if (b.fromMe || b.isGroup) return out;
    const texto = b.text?.message ?? b.image?.caption ?? b.buttonsResponseMessage?.message ?? (b.type ? `[${b.type}]` : '');
    out.push({ telefone: txt(b.phone), texto: txt(texto), id: txt(b.messageId), provedor: 'ZAPI' });
    return out;
  }
  // genérico (n8n, Make...): { telefone, mensagem, id? }
  if (b.telefone && (b.mensagem || b.texto)) out.push({ telefone: txt(b.telefone), texto: txt(b.mensagem ?? b.texto), id: txt(b.id), provedor: 'WEBHOOK' });
  return out;
}

/** Grava as mensagens recebidas e devolve os avisos para as telas. */
export async function registrarRecebidas(msgs: MsgEntrada[], conhecido?: { codigo: string; nome: string }): Promise<AvisoWhats[]> {
  const avisos: AvisoWhats[] = [];
  for (const m of msgs) {
    const tel = m.telefone.replace(/\D/g, '');
    if ((!tel && !conhecido) || !m.texto.trim()) continue;
    if (m.id) {
      const ja = await consultar<{ N: number }>('SELECT COUNT(*) AS N FROM dbo.Cob_WhatsRecebidas WHERE MsgId = @id', { id: m.id });
      if ((ja[0]?.N ?? 0) > 0) continue;    // a API reenviou a mesma mensagem
    }
    const cli = conhecido ?? await clientePorTelefone(tel).catch(() => null);
    let operador = '';
    if (cli) {
      const r = await consultar<{ Usuario: string }>(`SELECT TOP 1 LTRIM(RTRIM(Usuario)) AS Usuario FROM dbo.Cob_Historico
        WHERE CodCliente = @c AND Tipo IN ('REGISTRO', 'WHATSAPP', 'EMAIL') AND ISNULL(Usuario, '') NOT IN ('', 'SISTEMA') ORDER BY Id DESC`, { c: codPadrao(cli.codigo) });
      operador = r[0]?.Usuario ?? '';
    }
    const ins = await consultar<{ Id: number }>(`INSERT INTO dbo.Cob_WhatsRecebidas (Telefone, CodCliente, Cliente, Texto, MsgId, Provedor, Operador)
      OUTPUT INSERTED.Id VALUES (@tel, @cod, @cli, @texto, @id, @prov, @op)`,
    { tel, cod: cli ? codPadrao(cli.codigo) : null, cli: cli?.nome ?? null, texto: m.texto.slice(0, 4000), id: m.id || null, prov: m.provedor, op: operador || null });
    let texto = m.texto.slice(0, 300);
    // "SAIR": para de mandar a régua por WhatsApp para este cliente e confirma para ele
    if (cli && ehPedidoDeSaida(m.texto)) {
      await registrarOptOut(cli.codigo, cli.nome, 'WHATSAPP', 'CLIENTE', `Respondeu "${m.texto.slice(0, 60)}" no WhatsApp`, 'SISTEMA').catch(() => undefined);
      await enviarPelaApi(tel, 'Pronto! Você não vai mais receber nossos lembretes automáticos por aqui. Se precisar de algo, é só responder esta mensagem.',
        { nome: cli.nome, valor: '', qtd: 0 }).catch(() => undefined);
      texto = `[pediu para não receber mais] ${texto}`;
    }
    avisos.push({ id: ins[0]?.Id ?? 0, codigo: cli ? codPadrao(cli.codigo) : '', cliente: cli?.nome ?? `+${tel}`, texto, operador, telefone: tel });
  }
  return avisos;
}

function paraMensagem(r: Record<string, unknown>): MensagemRecebida {
  return {
    id: Number(r.Id), dataHora: fmtDataHora(new Date(r.DataHora as Date)), telefone: txt(r.Telefone), codigo: txt(r.CodCliente), cliente: txt(r.Cliente) || `+${txt(r.Telefone)}`,
    texto: txt(r.Texto), operador: txt(r.Operador), lida: !!r.Lida, lidaPor: txt(r.LidaPor),
  };
}

/** Operador: mensagens dos clientes dele (e as sem operador). Supervisor: todas. */
export async function mensagensRecebidas(apenasNaoLidas: boolean, codigo?: string): Promise<MensagemRecebida[]> {
  const s = exigirSessao();
  const f: string[] = [];
  const p: Record<string, unknown> = {};
  if (apenasNaoLidas) f.push('Lida = 0');
  if (codigo) { f.push('CodCliente = @c'); p.c = codPadrao(codigo); }
  if (!s.ehSupervisor && !codigo) { f.push("(UPPER(ISNULL(Operador, '')) = UPPER(@u) OR ISNULL(Operador, '') = '')"); p.u = s.nome; }
  const r = await consultar(`SELECT TOP 300 * FROM dbo.Cob_WhatsRecebidas ${f.length ? `WHERE ${f.join(' AND ')}` : ''} ORDER BY Id DESC`, p);
  return r.map(paraMensagem);
}

export async function marcarLidas(ids: number[]): Promise<string> {
  const s = exigirSessao();
  const lista = ids.map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 500);
  if (!lista.length) return 'Nada para marcar.';
  await executar(`UPDATE dbo.Cob_WhatsRecebidas SET Lida = 1, LidaPor = @u, LidaEm = GETDATE() WHERE Lida = 0 AND Id IN (${lista.join(',')})`, { u: s.nome });
  return `${lista.length} mensagem(ns) marcada(s) como lida(s).`;
}

export async function contarNaoLidas(usuario: string, supervisor: boolean): Promise<number> {
  const r = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_WhatsRecebidas WHERE Lida = 0
    ${supervisor ? '' : "AND (UPPER(ISNULL(Operador, '')) = UPPER(@u) OR ISNULL(Operador, '') = '')"}`, { u: usuario });
  return r[0]?.N ?? 0;
}
