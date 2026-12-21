// ============================================================
// AVISOS PELO WHATSAPP
//   Manda o resumo do dia (de manhã) e um alerta no meio do dia (meta em risco, pedidos travados)
//   para o WhatsApp de cada pessoa cadastrada, pelo serviço gratuito CallMeBot (callmebot.com).
//   Cada pessoa ativa o próprio número uma vez no CallMeBot e recebe uma chave (apikey).
//   As chaves ficam criptografadas no config.json. Funciona enquanto o painel estiver aberto.
//   Configuração em dados\config.json → whatsapp { ativo, hora, horaAlerta, dias[], destinos[{ nome, telefone, chaveCifrada }] }
// ============================================================
'use strict';
const config = require('./config');

const URL_ENVIO = process.env.PAINEL_WHATS_URL || 'https://api.callmebot.com/whatsapp.php';
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const invalido = (m, s = 400) => Object.assign(new Error(m), { status: s });
const nf = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v) => (v === null || v === undefined ? '—' : 'R$ ' + nf(v));
const pc = (v, d = 1) => (v === null || v === undefined ? '—' : nf(v * 100, d) + '%');
const brD = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—');
const soDigitos = (x) => String(x || '').replace(/\D/g, '');

const lerCfg = () => config.comBase('1', () => config.ler().whatsapp || {});
function ler() {
  const w = lerCfg();
  return { ativo: !!w.ativo, hora: w.hora || '07:30', horaAlerta: w.horaAlerta || '', dias: w.dias || [1, 2, 3, 4, 5, 6],
    destinos: (w.destinos || []).map((d) => ({ nome: d.nome, telefone: d.telefone, temChave: !!d.chaveCifrada })), ultimoEnvio: w.ultimoEnvio || null, ultimoAlerta: w.ultimoAlerta || null };
}
function salvar(n) {
  const atual = lerCfg();
  if (n.hora && !HORA.test(n.hora)) throw invalido('Horário do resumo inválido (use HH:MM).');
  if (n.horaAlerta && !HORA.test(n.horaAlerta)) throw invalido('Horário do alerta inválido (use HH:MM).');
  const antigos = new Map((atual.destinos || []).map((d) => [d.telefone, d]));
  const destinos = (Array.isArray(n.destinos) ? n.destinos : []).map((d) => {
    const tel = soDigitos(d.telefone);
    if (tel.length < 12 || tel.length > 13) throw invalido(`Telefone inválido: ${d.telefone || '(vazio)'}. Use DDI + DDD + número, ex.: 55 92 99999-9999.`);
    const chave = String(d.chave || '').trim();
    if (chave && !/^[A-Za-z0-9]{4,20}$/.test(chave)) throw invalido(`Chave do CallMeBot inválida para ${d.nome || tel}.`);
    const velho = antigos.get(tel) || {};
    const cifrada = chave ? config.cifrar(chave) : velho.chaveCifrada;
    if (!cifrada) throw invalido(`Falta a chave do CallMeBot de ${d.nome || tel}.`);
    return { nome: String(d.nome || '').trim().slice(0, 40) || tel, telefone: tel, chaveCifrada: cifrada };
  });
  if (destinos.length > 20) throw invalido('No máximo 20 pessoas.');
  if (n.ativo && !destinos.length) throw invalido('Para ligar, cadastre pelo menos uma pessoa.');
  const novo = { ...atual, ativo: !!n.ativo, hora: n.hora || atual.hora || '07:30', horaAlerta: n.horaAlerta || '',
    dias: Array.isArray(n.dias) ? n.dias.map(Number).filter((d) => d >= 0 && d <= 6) : atual.dias || [1, 2, 3, 4, 5, 6], destinos };
  config.comBase('1', () => { const c = config.ler(); c.whatsapp = novo; config.gravar(c); });
  return ler();
}
function marcar(campo, dia) { config.comBase('1', () => { const c = config.ler(); c.whatsapp = { ...(c.whatsapp || {}), [campo]: dia }; config.gravar(c); }); }

/** Texto do resumo da manhã (mesmo conteúdo da tela Resumo do dia). */
function textoResumo({ resumo, painel, equipeNome }) {
  const d = resumo.noPeriodo, m = resumo.mes;
  return [
    `*Resumo de vendas – ${brD(resumo.hoje)}*`, equipeNome, '',
    `Faturado no dia: ${rs(d.valor)} (${nf(d.pedidos)} pedidos, ${nf(d.clientes)} clientes)`,
    d.metaPeriodo ? `Meta do dia: ${rs(d.metaPeriodo)} → ${d.valor >= d.metaPeriodo ? 'bateu ✅' : `${pc(d.pctPeriodo)} ⚠️`}` : null, '',
    `*Mês:* ${rs(m.realizado)}${m.meta ? ` de ${rs(m.meta)} (${pc(m.pctMeta)})` : ''}`,
    `Projeção: ${rs(m.projecao)}${m.meta ? ` (${pc(m.pctProjecao)} da meta)` : ''}`,
    m.meta && m.necessarioDia ? `Para bater a meta: ${rs(m.necessarioDia)} por dia útil` : null,
    `Positivação: ${pc(m.positivacao)} (${nf(m.positivados)} de ${nf(m.carteira)})`, '',
    '*Vendedores no dia:*',
    ...resumo.vendedores.slice(0, 25).map((v) => `• ${v.guerra || v.nome}: ${rs(v.valor)}${v.bateu === null ? '' : v.bateu ? ' ✅' : ' ⚠️'}${v.pctMeta !== null && v.pctMeta !== undefined ? ` · mês ${pc(v.pctMeta, 0)}` : ''}`),
    (painel.alertas || []).length ? '' : null, (painel.alertas || []).length ? '*Atenção:*' : null,
    ...(painel.alertas || []).slice(0, 8).map((a) => `• ${a.titulo}`),
  ].filter((x) => x !== null).join('\n');
}
/** Alerta do meio do dia: só o que precisa de ação (vendedores críticos, pedidos travados). Vazio = não manda. */
function textoAlerta({ painel, equipeNome }) {
  const crit = (painel.vendedores || []).filter((v) => v.status === 'Crítico');
  const al = (painel.alertas || []).filter((a) => /travad|bloque|parad|estoque|vencid/i.test(a.titulo));
  if (!crit.length && !al.length) return '';
  return [`*Alerta do meio do dia – ${equipeNome}*`, '',
    crit.length ? `*Meta em risco (${crit.length}):*` : null, ...crit.slice(0, 15).map((v) => `• ${v.guerra || v.nome}: ${pc(v.pctMeta, 0)} da meta, ritmo ${pc(v.ritmo, 0)}`),
    al.length ? '' : null, ...al.slice(0, 8).map((a) => `• ${a.titulo}`)].filter((x) => x !== null).join('\n');
}

async function enviarPara(dest, texto) {
  const chave = config.decifrar(dest.chaveCifrada);
  if (!chave) throw invalido(`Não consegui ler a chave de ${dest.nome}.`);
  const u = `${URL_ENVIO}?phone=${encodeURIComponent('+' + dest.telefone)}&text=${encodeURIComponent(texto.slice(0, 3500))}&apikey=${encodeURIComponent(chave)}`;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  let r; try { r = await fetch(u, { signal: ctl.signal }); } catch (e) { throw invalido(e.name === 'AbortError' ? 'O WhatsApp demorou a responder.' : 'Sem acesso à internet para mandar o WhatsApp.', 502); } finally { clearTimeout(t); }
  const corpo = await r.text().catch(() => '');
  if (!r.ok || /error|invalid|not\s+activ/i.test(corpo.slice(0, 600))) throw invalido(`O CallMeBot recusou o envio para ${dest.nome}. Confira o número e a chave.`, 502);
}
async function enviarTodos(texto, so) {
  const ds = (lerCfg().destinos || []).filter((d) => !so || d.telefone === so);
  if (!ds.length) throw invalido('Nenhuma pessoa cadastrada.');
  const erros = [];
  for (const d of ds) { try { await enviarPara(d, texto); } catch (e) { erros.push(e.message); } await new Promise((ok) => setTimeout(ok, 1500)); }
  if (erros.length === ds.length) throw invalido(erros.join(' '), 502);
  return { enviados: ds.length - erros.length, erros };
}

function agendar(gerarResumo, gerarAlerta, log) {
  let ocupado = false;
  const tique = async () => {
    if (ocupado) return;
    const w = lerCfg(); if (!w.ativo || !(w.destinos || []).length) return;
    const ag = new Date(); const dia = `${ag.getFullYear()}-${String(ag.getMonth() + 1).padStart(2, '0')}-${String(ag.getDate()).padStart(2, '0')}`;
    const hm = `${String(ag.getHours()).padStart(2, '0')}:${String(ag.getMinutes()).padStart(2, '0')}`;
    if (!(w.dias || [1, 2, 3, 4, 5, 6]).includes(ag.getDay())) return;
    ocupado = true;
    try {
      if (w.ultimoEnvio !== dia && hm >= (w.hora || '07:30')) {
        marcar('ultimoEnvio', dia);   // não insiste no mesmo dia se falhar
        try { const r = await enviarTodos(await gerarResumo()); log(`WhatsApp: resumo enviado para ${r.enviados} pessoa(s)`); } catch (e) { log(`WhatsApp: falha no resumo: ${e.message}`); }
      } else if (w.horaAlerta && w.ultimoAlerta !== dia && hm >= w.horaAlerta) {
        marcar('ultimoAlerta', dia);
        try { const t = await gerarAlerta(); if (t) { const r = await enviarTodos(t); log(`WhatsApp: alerta enviado para ${r.enviados} pessoa(s)`); } } catch (e) { log(`WhatsApp: falha no alerta: ${e.message}`); }
      }
    } finally { ocupado = false; }
  };
  const t = setInterval(tique, 60 * 1000); t.unref();
  return t;
}

module.exports = { ler, salvar, textoResumo, textoAlerta, enviarTodos, agendar };
