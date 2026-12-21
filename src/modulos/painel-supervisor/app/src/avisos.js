// ============================================================
// AVISOS AUTOMÁTICOS POR E-MAIL
//   Todo dia, no horário escolhido, manda o resumo do dia anterior e os pontos de atenção
//   do painel (pedidos travados, clientes curva A parados, vendedores fora do ritmo...).
//   Funciona enquanto o painel estiver aberto no computador.
//   Configuração em dados\config.json → avisos { ativo, para[], hora, dias[], smtp{...} } (senha cifrada).
// ============================================================
'use strict';
const config = require('./config');

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const invalido = (m) => Object.assign(new Error(m), { status: 400 });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nf = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v) => (v === null || v === undefined ? '—' : 'R$ ' + nf(v));
const pc = (v, d = 1) => (v === null || v === undefined ? '—' : nf(v * 100, d) + '%');
const brD = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

function ler() {
  const a = config.ler().avisos || {};
  return { ativo: !!a.ativo, para: a.para || [], hora: a.hora || '07:00', dias: a.dias || [1, 2, 3, 4, 5, 6], ultimoEnvio: a.ultimoEnvio || null,
    smtp: { host: '', porta: 587, seguro: false, usuario: '', de: '', ...(a.smtp || {}), senhaCifrada: undefined, temSenha: !!(a.smtp && a.smtp.senhaCifrada) } };
}
function salvar(n) {
  const c = config.ler(); const a = c.avisos || {};
  const para = [...new Set(String(Array.isArray(n.para) ? n.para.join(',') : n.para || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean))];
  for (const e of para) if (!EMAIL.test(e)) throw invalido(`E-mail inválido: ${e}`);
  if (para.length > 30) throw invalido('No máximo 30 destinatários.');
  if (n.hora && !HORA.test(n.hora)) throw invalido('Horário inválido (use HH:MM).');
  const s = n.smtp || {}, sa = a.smtp || {};
  const host = String(s.host ?? sa.host ?? '').trim();
  if (host && !/^[\w.-]{1,253}$/.test(host)) throw invalido('Servidor de e-mail inválido.');
  const porta = Number(s.porta ?? sa.porta ?? 587); if (!(porta > 0 && porta < 65536)) throw invalido('Porta do e-mail inválida.');
  const de = String(s.de ?? sa.de ?? '').trim(); if (de && !EMAIL.test(de.replace(/^.*<|>$/g, ''))) throw invalido('Remetente inválido.');
  c.avisos = { ...a, ativo: !!n.ativo, para, hora: n.hora || a.hora || '07:00',
    dias: Array.isArray(n.dias) ? n.dias.map(Number).filter((d) => d >= 0 && d <= 6) : a.dias || [1, 2, 3, 4, 5, 6],
    smtp: { host, porta, seguro: s.seguro !== undefined ? !!s.seguro : !!sa.seguro, usuario: String(s.usuario ?? sa.usuario ?? '').trim(), de,
      senhaCifrada: s.senha ? config.cifrar(String(s.senha)) : sa.senhaCifrada || null } };
  if (c.avisos.ativo && (!c.avisos.para.length || !host)) throw invalido('Para ligar os avisos, preencha o servidor de e-mail e pelo menos um destinatário.');
  config.gravar(c);
  return ler();
}

/** Monta o e-mail: resumo do dia anterior + pontos de atenção. */
function montar({ resumo, painel, equipeNome }) {
  const d = resumo.noPeriodo, m = resumo.mes;
  const linha = (a, b) => `<tr><td style="padding:4px 12px 4px 0;color:#64748B">${a}</td><td style="padding:4px 0;font-weight:600">${b}</td></tr>`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0F172A;max-width:640px">
    <h2 style="margin:0 0 4px">Resumo de vendas · ${esc(brD(resumo.hoje))}</h2><p style="margin:0 0 16px;color:#64748B">${esc(equipeNome)}</p>
    <table style="border-collapse:collapse;font-size:14px">${linha('Faturado no dia', `${rs(d.valor)} · ${nf(d.pedidos)} pedidos · ${nf(d.clientes)} clientes`)}
      ${d.metaPeriodo ? linha('Meta do dia', `${rs(d.metaPeriodo)} (${pc(d.pctPeriodo)})`) : ''}
      ${linha('Mês até agora', `${rs(m.realizado)}${m.meta ? ` de ${rs(m.meta)} (${pc(m.pctMeta)})` : ''}`)}
      ${linha('Projeção do mês', `${rs(m.projecao)}${m.meta ? ` (${pc(m.pctProjecao)} da meta)` : ''}`)}
      ${m.meta && m.necessarioDia ? linha('Precisa por dia útil', rs(m.necessarioDia)) : ''}
      ${linha('Positivação', `${pc(m.positivacao)} (${nf(m.positivados)} de ${nf(m.carteira)})`)}</table>
    <h3 style="margin:20px 0 8px">Vendedores no dia</h3>
    <table style="border-collapse:collapse;font-size:13px;width:100%"><tr style="color:#64748B;text-align:left"><th>Vendedor</th><th style="text-align:right">Vendeu</th><th style="text-align:right">Meta do dia</th><th style="text-align:right">Mês</th></tr>
      ${resumo.vendedores.map((v) => `<tr style="border-top:1px solid #E5E9F0"><td style="padding:5px 0">${esc(v.nome)}</td><td style="text-align:right">${rs(v.valor)}</td><td style="text-align:right;color:${v.bateu === null ? '#64748B' : v.bateu ? '#15803D' : '#B45309'}">${v.metaPeriodo ? rs(v.metaPeriodo) : '—'}</td><td style="text-align:right">${pc(v.pctMeta, 0)}</td></tr>`).join('')}</table>
    ${painel.alertas.length ? `<h3 style="margin:20px 0 8px">O que precisa de atenção</h3>${painel.alertas.slice(0, 10).map((a) => `<div style="border-left:4px solid ${a.nivel === 'urgente' ? '#B91C1C' : '#EA7A1E'};background:#F8FAFC;padding:8px 10px;margin-bottom:6px"><b>${esc(a.titulo)}</b><br><span style="color:#64748B">${esc(a.detalhe || '')}</span></div>`).join('')}` : ''}
    <p style="color:#94A3B8;font-size:12px;margin-top:20px">Enviado automaticamente pelo Painel do Supervisor.</p></div>`;
  const texto = `Resumo de vendas ${brD(resumo.hoje)} - ${equipeNome}\nFaturado: ${rs(d.valor)} (${d.pedidos} pedidos)\nMês: ${rs(m.realizado)}${m.meta ? ` de ${rs(m.meta)}` : ''}\nProjeção: ${rs(m.projecao)}\n\n` +
    painel.alertas.slice(0, 10).map((a) => `- ${a.titulo}: ${a.detalhe || ''}`).join('\n');
  return { assunto: `Resumo de vendas ${brD(resumo.hoje)}: ${rs(d.valor)} · mês ${m.meta ? pc(m.pctMeta, 0) + ' da meta' : rs(m.realizado)}`, html, texto };
}

async function enviar(msg) {
  const a = config.ler().avisos || {}; const s = a.smtp || {};
  if (!s.host || !(a.para || []).length) throw invalido('Configure o servidor de e-mail e os destinatários.');
  let nodemailer; try { nodemailer = require('nodemailer'); } catch { throw new Error('Componente de e-mail não instalado: rode o atualizar.bat.'); }
  const t = nodemailer.createTransport({ host: s.host, port: s.porta || 587, secure: !!s.seguro, auth: s.usuario ? { user: s.usuario, pass: s.senhaCifrada ? config.decifrar(s.senhaCifrada) : '' } : undefined,
    connectionTimeout: 20000, greetingTimeout: 20000 });
  await t.sendMail({ from: s.de || s.usuario, to: a.para.join(', '), subject: msg.assunto, text: msg.texto, html: msg.html });
}
function marcarEnviado(dia) { const c = config.ler(); c.avisos = { ...(c.avisos || {}), ultimoEnvio: dia }; config.gravar(c); }

/** Agenda: confere a cada minuto se chegou o horário (uma vez por dia). gerar() devolve { assunto, html, texto }. */
function agendar(gerar, log) {
  let ocupado = false;
  const tique = async () => {
    if (ocupado) return;
    const a = config.ler().avisos; if (!a || !a.ativo) return;
    const ag = new Date(); const dia = `${ag.getFullYear()}-${String(ag.getMonth() + 1).padStart(2, '0')}-${String(ag.getDate()).padStart(2, '0')}`;
    const hm = `${String(ag.getHours()).padStart(2, '0')}:${String(ag.getMinutes()).padStart(2, '0')}`;
    if (a.ultimoEnvio === dia || hm < (a.hora || '07:00') || !(a.dias || [1, 2, 3, 4, 5, 6]).includes(ag.getDay())) return;
    ocupado = true;
    try { await enviar(await gerar()); marcarEnviado(dia); log(`aviso diário enviado para ${a.para.length} destinatário(s)`); }
    catch (e) { log(`falha no aviso diário: ${e.message}`); marcarEnviado(dia); }   // não insiste no mesmo dia
    finally { ocupado = false; }
  };
  const t = setInterval(tique, 60 * 1000); t.unref();
  return t;
}

module.exports = { ler, salvar, montar, enviar, agendar };
