'use strict';
/* global bx */
// Tela "Baixar Contas a Receber por Tipo de Documento" (programa separado da cobrança).
// Em cima: títulos em aberto localizados pelos filtros. Clicar passa para a grade de baixa.
// Embaixo: o que vai ser baixado, com desconto, multa, juros, valor (parcial) editáveis.

const $ = (s) => document.querySelector(s);
const el = (tag, attrs, ...filhos) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) e.append(f instanceof Node ? f : String(f));
  return e;
};
const r2 = (v) => Math.round(v * 100) / 100;
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lerNum = (t) => { const s = String(t ?? '').trim().replace(/\./g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) ? n : NaN; };
const isoParaBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const brParaDate = (br) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || ''); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
const hojeIso = (dias = 0) => { const d = new Date(); d.setDate(d.getDate() + dias); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Igual ao ERP: multa = ValorMulta se pago depois do vencimento; juros = (valor + multa) × Juros_Dia% × dias de atraso
 *  (conferido na Baixa de Documento do ERP: 006719-A/B, (88,31 + 1,77) × 0,2% × 27 dias = 4,86). */
function encargos(t, dataRecBr, abater = true) {
  const venc = brParaDate(t.vencimento), pago = brParaDate(dataRecBr);
  if (!venc || !pago) return { juros: 0, multa: 0, dias: 0 };
  const dias = Math.round((pago - venc) / 86400000);
  if (dias <= 0) return { juros: 0, multa: 0, dias: 0 };
  const multa = r2(Number(t.multa) || 0);
  // "Abater a multa" / "Abater os juros" (quadro Pagamento) valem só para a grade de BAIXA (a de baixo).
  // A grade de cima (localizados) sempre mostra multa e juros como o ERP calcula: abater = false.
  const semJuros = abater && $('#semJuros').checked, semMulta = abater && $('#semMulta').checked;
  const juros = semJuros ? 0 : r2((t.valor + multa) * (Number(t.taxaJuros) / 100) * dias);
  return { dias, juros, multa: semMulta ? 0 : multa };
}

const estado = { empresas: [], usuario: '', localizados: [], naBaixa: new Map(), formas: [], tiposDoc: [], tiposRet: [], avisoRet: '' };

// ---------- avisos ----------
let tToast = 0;
function toast(msg, tipo = 'ok') {
  const t = $('#toast'); t.textContent = msg; t.className = `toast ${tipo}`; t.hidden = false;
  clearTimeout(tToast); tToast = setTimeout(() => { t.hidden = true; }, tipo === 'erro' ? 9000 : 5000);
}
async function comEspera(fn, txt = 'Aguarde...') {
  $('#esperaTxt').textContent = txt; $('#espera').hidden = false;
  try { return await fn(); } catch (e) { toast(e.message || String(e), 'erro'); return null; } finally { $('#espera').hidden = true; }
}
function modal(titulo, largura = '640px') {
  const fundo = el('div', { class: 'modal-fundo' });
  const corpo = el('div', { class: 'modal-corpo' }), rodape = el('div', { class: 'modal-rodape' });
  const caixa = el('div', { class: 'modal', style: `width:min(${largura}, 96vw)` }, el('div', { class: 'modal-titulo' }, titulo, el('button', { class: 'x', title: 'Fechar', onclick: () => fechar() }, '✕')), corpo, rodape);
  fundo.append(caixa); document.body.append(fundo);
  const fechar = () => fundo.remove();
  return { corpo, rodape, fechar };
}
/** Menu de contexto (botão direito) dos títulos. */
function menuContexto(ev, itens) {
  ev.preventDefault();
  document.querySelector('.menu-ctx')?.remove();
  const m = el('div', { class: 'menu-ctx' }, ...itens.map(([txt, fn]) => el('div', { class: 'menu-ctx-item', onclick: () => { m.remove(); fn(); } }, txt)));
  document.body.append(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.min(ev.clientX, innerWidth - w - 4)}px`; m.style.top = `${Math.min(ev.clientY, innerHeight - h - 4)}px`;
  const fora = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', fora, true); } };
  setTimeout(() => document.addEventListener('mousedown', fora, true), 0);
}
const temMenu = (t) => t.recAnterior > 0 || t.credito > 0;
const menuTitulo = (ev, t) => menuContexto(ev, [
  ...(t.recAnterior > 0 ? [['Exibir recebimentos', () => exibirRecebimentos(t)]] : []),
  ...(t.credito > 0 ? [['Exibir créditos do cliente', () => exibirCreditos(t)]] : [])]);
/** Movimentos do crédito (adiantamentos) do cliente, com o saldo. */
async function exibirCreditos(t) {
  const r = await comEspera(() => bx.api('creditos', { banco: bancoAtual(), codigo: t.codigo }), 'Lendo os créditos...');
  if (!r) return;
  const m = modal(`Créditos do cliente · ${t.codigo} · ${t.nome}`, '760px');
  m.corpo.append(r.lista.length ? el('div', { class: 'grade grade-rec' }, el('table', null,
    el('thead', null, el('tr', null, el('th', null, 'Data'), el('th', null, 'D/C'), el('th', null, 'Origem'), el('th', { class: 'n' }, 'Valor'), el('th', null, 'Histórico'), el('th', null, 'Documento'))),
    el('tbody', null, ...r.lista.map((x) => el('tr', null, el('td', null, x.data), el('td', null, x.tipo),
      el('td', null, x.origem === 'C' ? 'Adiantamento' : x.origem === 'R' ? 'Recebimento' : x.origem), el('td', { class: 'n' }, fmt(x.valor)), el('td', null, x.historico), el('td', null, x.documento))),
    el('tr', { class: 'rec-total' }, el('td', { colspan: 3 }, `Crédito disponível (conta ${r.conta})`), el('td', { class: 'n' }, fmt(r.saldo)), el('td', { colspan: 2 }, '')))))
    : el('p', { class: 'cinza' }, 'Nenhum movimento de crédito para este cliente.'));
  m.rodape.append(el('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
/** Recebimentos lançados no ERP para o título e ainda não baixados. */
async function exibirRecebimentos(t) {
  const l = await comEspera(() => bx.api('recebimentos', { banco: bancoAtual(), codigo: t.codigo, documento: t.documento }), 'Lendo os recebimentos...');
  if (!l) return;
  const m = modal(`Recebimentos · ${t.documento} · ${t.nome}`, '600px');
  const tot = r2(l.reduce((a, x) => a + x.valor, 0));
  m.corpo.append(l.length ? el('div', { class: 'grade grade-rec' }, el('table', null,
    el('thead', null, el('tr', null, el('th', null, 'Nº'), el('th', null, 'Pagamento'), el('th', null, 'Recebimento'), el('th', null, 'Tipo'), el('th', { class: 'n' }, 'Valor'))),
    el('tbody', null, ...l.map((x, i) => el('tr', null, el('td', null, i + 1), el('td', null, x.pagamento), el('td', null, x.recebimento),
      el('td', null, x.nomeTipo ? `${x.tipo}-${x.nomeTipo}` : x.tipo), el('td', { class: 'n' }, fmt(x.valor)))),
    el('tr', { class: 'rec-total' }, el('td', { colspan: 4 }, 'Total'), el('td', { class: 'n' }, fmt(tot))))))
    : el('p', { class: 'cinza' }, 'Nenhum recebimento lançado para este título (pendente de baixa).'));
  m.rodape.append(el('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
function confirmar(texto, botao = 'Confirmar') {
  return new Promise((ok) => {
    const m = modal('Confirmar', '560px');
    m.corpo.append(el('div', { class: 'texto-confirmar' }, texto));
    m.rodape.append(el('button', { class: 'btn', onclick: () => { m.fechar(); ok(false); } }, 'Cancelar'),
      el('button', { class: 'btn btn-primario', onclick: () => { m.fechar(); ok(true); } }, botao));
  });
}

// ---------- empresa, tipos de documento e tipos de recebimento ----------
const bancoAtual = () => $('#empresa').value;
async function carregarEmpresa() {
  estado.bancoAnterior = bancoAtual();
  estado.formas = []; estado.tiposDoc = []; estado.tiposRet = [];
  desenharFormas(); desenharTiposDoc(); desenharTiposRet();
  if (!bancoAtual()) return;
  const d = await comEspera(() => bx.api('dadosEmpresa', bancoAtual()), 'Lendo os tipos da empresa...');
  if (!d) return;
  estado.formas = d.formas; estado.tiposDoc = d.tiposDoc; estado.tiposRet = d.retencoes || []; estado.avisoRet = d.avisoRetencoes || '';
  estado.periodo = d.periodo || null;
  desenharFormas(d.avisoFormas); desenharTiposDoc(); desenharTiposRet(); desenharPeriodo();
}
// ---------- período aberto do ERP (DataFecha a DataAberta): nada para trás nem para frente ----------
const isoBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
function foraDoPeriodo(iso) { const p = estado.periodo; return !!(iso && p && ((p.de && iso < p.de) || (p.ate && iso > p.ate))); }
function desenharPeriodo() {
  // só ajusta os limites do calendário; os avisos (período do ERP e data da baixa antes do pagamento)
  // aparecem apenas quando clicar em Baixar
  const p = estado.periodo, ate = (p && p.ate) || '';
  $('#dataRec').min = (p && p.de) || ''; $('#dataRec').max = ate && ate < hojeIso() ? ate : hojeIso();
  const rec = $('#dataRec').value, ini = (p && p.de) || '';
  $('#dataBaixa').min = rec && rec > ini ? rec : ini; $('#dataBaixa').max = ate;
  $('#periodoErp').hidden = true; $('#avisoBaixa').hidden = true;
  $('#dataRec').classList.remove('falta'); $('#dataBaixa').classList.remove('falta');
}
/**
 * Seleção múltipla: botão que abre uma lista com caixas de marcar.
 * Nada marcado = <Todos>. Lembra a escolha neste computador (chave).
 */
function multiSelecao(alvo, { chave, vazio = '<Todos>', aoMudar }) {
  const caixa = $(alvo); let opcoes = [], marcados = new Set(), aberta = false;
  try { marcados = new Set(JSON.parse(localStorage.getItem(chave) || '[]')); } catch { /* sem armazenamento */ }
  const botao = el('button', { type: 'button', onclick: (ev) => { ev.stopPropagation(); aberta ? fechar() : abrir(); } });
  const lista = el('div', { class: 'lista', hidden: true, onclick: (ev) => ev.stopPropagation() });
  caixa.replaceChildren(botao, lista);
  const gravar = () => { try { localStorage.setItem(chave, JSON.stringify([...marcados])); } catch { /* */ } };
  function texto() {
    const sel = opcoes.filter((o) => marcados.has(o.valor));
    botao.classList.toggle('ativo', sel.length > 0);
    botao.textContent = !sel.length ? vazio : sel.length === 1 ? sel[0].nome : `${sel.length} selecionados: ${sel.map((o) => o.curto || o.valor).join(', ')}`;
    botao.title = sel.length ? sel.map((o) => o.nome).join('\n') : vazio;
  }
  function desenharLista() {
    lista.replaceChildren(
      el('div', { class: 'acoes' }, el('button', { type: 'button', onclick: () => { marcados = new Set(opcoes.map((o) => o.valor)); mudou(); } }, 'Marcar todos'),
        el('button', { type: 'button', onclick: () => { marcados.clear(); mudou(); } }, 'Limpar (todos)')),
      ...opcoes.map((o) => el('label', null, el('input', { type: 'checkbox', checked: marcados.has(o.valor), onchange: (ev) => { if (ev.target.checked) marcados.add(o.valor); else marcados.delete(o.valor); mudou(false); } }), o.nome)));
  }
  function mudou(redesenhar = true) { gravar(); texto(); if (redesenhar) desenharLista(); if (aoMudar) aoMudar(); }
  function abrir() { document.dispatchEvent(new Event('fechar-multi')); desenharLista(); lista.hidden = false; aberta = true; }
  function fechar() { lista.hidden = true; aberta = false; }
  document.addEventListener('click', fechar);
  document.addEventListener('fechar-multi', fechar);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fechar(); });
  return {
    definirOpcoes(l) { opcoes = l; marcados = new Set([...marcados].filter((v) => opcoes.some((o) => o.valor === v))); gravar(); texto(); if (aberta) desenharLista(); },
    valores: () => opcoes.filter((o) => marcados.has(o.valor)).map((o) => o.valor),
    definir(v) { marcados = new Set(v); gravar(); texto(); },
  };
}
const multiTipoDoc = multiSelecao('#tipoDoc', { chave: 'bcr.tiposDoc' });
/** situação da carga: A = acertada, L = liberada, '' = sem status (carga em aberto / sem carga) */
const multiCarga = multiSelecao('#filtroCarga', { chave: 'bcr.filtroCarga', vazio: '<Todas>', aoMudar: () => void aoMudarFiltroCarga() });
multiCarga.definirOpcoes([{ valor: 'L', nome: 'L - Liberada', curto: 'Liberada' }, { valor: 'A', nome: 'A - Acertada', curto: 'Acertada' }, { valor: 'SEM', nome: 'Sem status (em branco)', curto: 'Sem status' }]);
const filtroCargaAtivo = () => multiCarga.valores().length > 0;
function passaFiltroCarga(t) {
  const v = multiCarga.valores(); if (!v.length) return true;
  const s = String(t.situacaoCarga || '').trim().toUpperCase();
  return v.includes(s || 'SEM');
}
async function buscarCargasSeFaltar() {
  if (estado.comCarga || !estado.localizados.length) return;
  const r = await comEspera(() => bx.api('cargas', { banco: bancoAtual(), titulos: estado.localizados.map((t) => ({ documento: t.documento, codigo: t.codigo })) }), 'Buscando as cargas...');
  if (r) { for (const t of estado.localizados) { const c = r[t.documento]; t.carga = c ? c.carga : ''; t.situacaoCarga = c ? c.situacao : ''; } estado.comCarga = true; }
}
async function aoMudarFiltroCarga() { if (filtroCargaAtivo()) await buscarCargasSeFaltar(); desenharLocalizados(); }

function desenharTiposDoc() {
  multiTipoDoc.definirOpcoes(estado.tiposDoc.map((t) => ({ valor: t.codigo, curto: t.sigla || t.codigo,
    nome: [t.codigo, t.nome || t.sigla || '(sem descrição)'].join(' - ') + (t.sigla && t.sigla !== t.nome ? ` (${t.sigla})` : '') })));
}
const nomeRet = (t) => `${t.codigo} - ${t.nome}`;
function opcoesRet(sel, valor) {
  sel.replaceChildren(el('option', { value: '' }, estado.tiposRet.length ? '— tipo —' : '(nenhum tipo)'), ...estado.tiposRet.map((t) => el('option', { value: t.codigo }, nomeRet(t))));
  sel.value = estado.tiposRet.some((t) => t.codigo === valor) ? valor : '';
}
function desenharTiposRet() {
  const s = $('#rRetTipo'); opcoesRet(s, s.value);
  s.title = estado.avisoRet || 'Tipo de retenção (cadastro Tipos de Retenções do ERP)';
}
function desenharFormas(aviso = '') {
  const s = $('#forma'), v = s.value;
  s.replaceChildren(el('option', { value: '' }, '— escolha o tipo de recebimento —'),
    ...estado.formas.map((f) => el('option', { value: f.codigo }, `${f.codigo} - ${f.nome}${f.conta ? ` (conta ${f.conta}${f.grupo ? '' : ' · SEM GRUPO'})` : ' (sem caixa/banco)'}`)));
  s.value = estado.formas.some((f) => f.codigo === v) ? v : '';
  s.classList.toggle('falta', !s.value);
  $('#avisoForma').hidden = !aviso; $('#avisoForma').textContent = aviso ? `Tipos de recebimento do ERP: ${aviso}` : '';
  atualizarBotao();
}

// ---------- datas do pagamento ----------
const dataRec = () => isoParaBr($('#dataRec').value);
const dataBaixa = () => ($('#baixaIgual').checked ? dataRec() : isoParaBr($('#dataBaixa').value));

// ---------- localizar ----------
async function localizar() {
  if (!bancoAtual()) { toast('Nenhuma empresa: cadastre a conexão no Parallello (Ctrl+Shift+B na tela inicial).', 'erro'); return; }
  const filtros = { de: isoParaBr($('#venceDe').value), ate: isoParaBr($('#venceAte').value), tiposDoc: multiTipoDoc.valores(), busca: $('#busca').value.trim(), verCarga: verCarga() || filtroCargaAtivo() };
  const r = await comEspera(() => bx.api('localizar', { banco: bancoAtual(), filtros }), 'Localizando os títulos...');
  if (!r) return;
  estado.localizados = r; estado.comCarga = filtros.verCarga;
  desenharLocalizados();
  if (r.length >= 3000) toast('Vieram os 3.000 primeiros títulos. Diminua o período para ver todos.', 'erro');
}

const COLS_TODAS = ['Código', 'Nome', 'Tipo', 'Documento', 'Carga', 'Sit. carga', 'Emissão', 'Vencimento', 'Valor', 'Desconto', 'Multa', 'Juros', 'Total', 'Saldo', 'Observação'];
const COLS_BAIXA = ['Código', 'Nome', 'Tipo', 'Documento', 'Emissão', 'Vencimento', 'Valor baixado', 'Desconto', 'Multa', 'Juros', 'Retenção', 'Rec. anterior', 'Crédito', 'Total recebido', 'Saldo', 'Observação'];
/** Situação da carga do pedido do título: A = acertada, L = liberada (ainda não acertada). */
function situacaoCarga(s) {
  const nomes = { A: 'Acertada', L: 'Liberada' };
  return el('td', { class: s === 'A' ? 'cg-a' : s === 'L' ? 'cg-l' : '', title: nomes[s] ? `Carga ${nomes[s].toLowerCase()}` : (s ? `Situação ${s}` : 'Sem carga') }, s ? `${s} - ${nomes[s] || s}` : '');
}
const verCarga = () => $('#verCarga').checked;
const mostraCarga = () => verCarga() || filtroCargaAtivo();
// ordenação da grade de cima: clique no cabeçalho (de novo inverte)
const ordemLoc = { col: '', asc: true };
const dataNum = (br) => { const d = brParaDate(br); return d ? d.getTime() : 0; };
function valorOrdem(col, t, e) {
  switch (col) {
    case 'Código': return Number(t.codigo) || 0;
    case 'Nome': return t.nome || '';
    case 'Tipo': return t.tipo || '';
    case 'Documento': return t.documento || '';
    case 'Carga': return t.carga || '';
    case 'Sit. carga': return t.situacaoCarga || '';
    case 'Emissão': return dataNum(t.emissao);
    case 'Vencimento': return dataNum(t.vencimento);
    case 'Valor': case 'Saldo': return t.valor;
    case 'Multa': return e.multa;
    case 'Juros': return e.juros;
    case 'Total': return t.valor + e.multa + e.juros;
    case 'Observação': return t.observacao || '';
    default: return 0;
  }
}
function ordenarPor(col) {
  if (ordemLoc.col === col) ordemLoc.asc = !ordemLoc.asc; else { ordemLoc.col = col; ordemLoc.asc = true; }
  desenharLocalizados();
}
function desenharLocalizados() {
  const COLS = mostraCarga() ? COLS_TODAS : COLS_TODAS.filter((c) => c !== 'Carga' && c !== 'Sit. carga');
  if (ordemLoc.col && !COLS.includes(ordemLoc.col)) ordemLoc.col = '';
  let lista = estado.localizados.filter((t) => !estado.naBaixa.has(t.documento) && passaFiltroCarga(t));
  const dr = dataRec();
  if (ordemLoc.col && ordemLoc.col !== 'Desconto') {
    const k = lista.map((t) => ({ t, v: valorOrdem(ordemLoc.col, t, encargos(t, dr, false)) }));
    k.sort((a, b) => { const r = typeof a.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'pt-BR', { numeric: true }); return ordemLoc.asc ? r : -r; });
    lista = k.map((x) => x.t);
  }
  const corpo = lista.map((t) => {
    const e = encargos(t, dr, false);   // em cima: sem abatimento
    return el('tr', { class: 'clicavel', title: temMenu(t) ? 'Clique para passar para a grade de baixa · botão direito: recebimentos / créditos' : 'Clique para passar para a grade de baixa', onclick: () => passar([t]), oncontextmenu: temMenu(t) ? (ev) => menuTitulo(ev, t) : null },
      el('td', { class: 'cod' }, t.codigo), el('td', { class: 'nome' }, t.nome), el('td', null, t.tipo), el('td', null, t.documento), ...(mostraCarga() ? [el('td', null, t.carga || ''), situacaoCarga(t.situacaoCarga)] : []), el('td', null, t.emissao),
      el('td', { class: e.dias > 0 ? 'atraso' : '' }, t.vencimento), el('td', { class: 'n' }, fmt(t.valor)), el('td', { class: 'n' }, fmt(0)),
      el('td', { class: 'n' }, fmt(e.multa)), el('td', { class: 'n' }, fmt(e.juros)), el('td', { class: 'n' }, fmt(t.valor + e.multa + e.juros)),
      el('td', { class: 'n' }, fmt(t.valor)), el('td', null, t.recAnterior > 0 ? el('span', { class: 'tag-rec', title: 'Recebimento lançado no ERP e ainda não baixado' }, `Rec. anterior ${fmt(t.recAnterior)}`) : '',
        t.credito > 0 ? el('span', { class: 'tag-cred', title: 'Crédito do cliente (adiantamento) ainda não usado' }, `Crédito ${fmt(t.credito)}`) : '', t.observacao));
  });
  $('#gradeLocalizados').replaceChildren(el('table', null, el('thead', null, el('tr', null, ...COLS.map((c) => el('th', { class: 'ordena', title: 'Clique para ordenar (de novo inverte)', onclick: () => ordenarPor(c) }, c + (ordemLoc.col === c ? (ordemLoc.asc ? ' ▲' : ' ▼') : ''))))),
    el('tbody', null, corpo.length ? corpo : el('tr', null, el('td', { colspan: COLS.length, class: 'vazio' },
      estado.localizados.length ? (filtroCargaAtivo() ? 'Nenhum título com a carga nessa situação.' : 'Todos os títulos localizados estão na grade de baixa.') : 'Escolha os filtros e clique em Localizar.')))));
  $('#totLocalizados').textContent = fmt(lista.reduce((a, t) => a + t.valor, 0));
  $('#qtdLocalizados').textContent = lista.length;
}

// ---------- grade de baixa ----------
function novoItem(t) {
  const e = encargos(t, dataRec());
  return { t, principal: t.valor, desconto: 0, multa: e.multa, juros: e.juros, retencoes: [], cheque: '', observacao: '', marcado: false, encargosManuais: false,
    recAnterior: r2(Number(t.recAnterior) || 0), credito: 0, restante: null };
}
/** retenção = valor que o cliente não paga e retém (ISS, IR...): sai do total recebido */
const retItem = (x) => r2(x.retencoes.reduce((a, r) => a + r.valor, 0));
const totalItem = (x) => r2(x.principal - x.desconto + x.multa + x.juros - retItem(x));

/** Recebimento anterior (lançado no ERP e ainda não baixado): o título só baixa inteiro e com o restante informado
 *  fechando o total — anterior + restante = total recebido, como na Baixa de Documento do ERP (99 - Rec. Anterior). */
/** crédito do cliente (adiantamento) que este título ainda pode usar: o saldo menos o que outros títulos do mesmo cliente já usam */
const creditoDisp = (x) => r2((Number(x.t.credito) || 0) - [...estado.naBaixa.values()].filter((y) => y !== x && y.t.codigo === x.t.codigo).reduce((a, y) => a + (y.credito || 0), 0));
const precisaRestante = (x) => x.recAnterior > 0 || x.credito > 0;
const recOk = (x) => !precisaRestante(x) || (x.restante !== null && (!x.recAnterior || x.principal >= x.t.valor - 0.005)
  && x.credito <= creditoDisp(x) + 0.005 && Math.abs(r2(x.recAnterior + x.credito + x.restante) - totalItem(x)) <= 0.005);
/** Janela dos recebimentos do título: recebimento anterior (99) e/ou crédito do cliente (06) + o restante. */
function editarRecAnterior(x) {
  if (x.recAnterior > 0 && x.principal < x.t.valor - 0.005) { x.principal = x.t.valor; desenharBaixa(); atualizarTotais(); }   // com recebimento anterior baixa inteiro
  const temCred = (Number(x.t.credito) || 0) > 0;
  const m = modal(`${x.recAnterior > 0 ? 'Recebimento anterior' : 'Crédito do cliente'} · ${x.t.documento} · ${x.t.nome}`, '540px');
  const disp = creditoDisp(x);
  let total = totalItem(x);
  // já vem com o crédito disponível (até o que falta do título); se for usar só uma parte, é só editar
  let credito = x.creditoDefinido ? (x.credito || 0) : (temCred ? Math.max(0, r2(Math.min(disp, total - x.recAnterior))) : 0);
  const falta = () => r2(total - x.recAnterior - credito);
  const linha = (rotulo, valor, cls = '') => el('div', { class: `rec-linha ${cls}` }, el('span', null, rotulo), el('b', null, fmt(valor)));
  const oTotal = el('b', null, fmt(total)), oFalta = el('b', null, fmt(falta()));
  const atualizar = () => { total = totalItem(x); oTotal.textContent = fmt(total); oFalta.textContent = fmt(falta()); conferir(); };
  // multa e juros editáveis aqui (como na grade de baixa): mudam o total e o que falta
  const editavel = (rotulo, chave) => {
    const i = el('input', { class: 'num', value: fmt(x[chave]), style: 'width:140px' });
    i.addEventListener('change', () => {
      const v = lerNum(i.value);
      if (!Number.isFinite(v) || v < 0) { toast('Valor inválido.', 'erro'); i.value = fmt(x[chave]); return; }
      x[chave] = r2(v); x.encargosManuais = true; i.value = fmt(x[chave]);
      atualizar(); desenharBaixa(); atualizarTotais();
    });
    return el('div', { class: 'rec-linha' }, el('span', null, rotulo), i);
  };
  // crédito do cliente: usa tudo ou só uma parte (até o disponível e até o que falta)
  const iCred = el('input', { class: 'num', value: fmt(credito), style: 'width:140px' });
  iCred.addEventListener('change', () => {
    const v = lerNum(iCred.value);
    const max = Math.min(disp, r2(total - x.recAnterior));
    if (!Number.isFinite(v) || v < 0) { toast('Valor inválido.', 'erro'); iCred.value = fmt(credito); return; }
    if (v > max + 0.005) { toast(`O crédito usado vai até R$ ${fmt(max)} (${disp < r2(total - x.recAnterior) ? 'disponível do cliente' : 'o que falta do título'}).`, 'erro'); iCred.value = fmt(credito); return; }
    credito = r2(v); iCred.value = fmt(credito); atualizar();
  });
  const inp = el('input', { class: 'num', value: x.restante === null ? '' : fmt(x.restante), placeholder: '0,00', style: 'width:140px' });
  const status = el('div', { class: 'rec-status' });
  const ok = el('button', { class: 'btn btn-primario' }, 'OK');
  const conferir = () => {
    if (!x.recAnterior && !(credito > 0)) { status.className = 'rec-status'; status.textContent = 'Sem crédito usado: baixa normal, o total entra no tipo de recebimento escolhido.'; ok.disabled = false; return 'normal'; }
    const v = lerNum(inp.value);
    if (!String(inp.value).trim() || !Number.isFinite(v) || v < 0) { status.className = 'rec-status'; status.textContent = `Informe o restante: falta R$ ${fmt(falta())}.`; ok.disabled = true; return null; }
    const partes = [x.recAnterior, credito, v].filter((n, k) => k === 2 || n > 0);
    const soma = r2(x.recAnterior + credito + v), dif = r2(total - soma);
    const conta = `${partes.map(fmt).join(' + ')} = ${fmt(soma)}`;
    if (Math.abs(dif) <= 0.005) { status.className = 'rec-status fecha'; status.textContent = `Fecha: ${conta}`; ok.disabled = false; return r2(v); }
    status.className = 'rec-status nao'; status.textContent = `Não fecha: ${conta} · ${dif > 0 ? `faltam R$ ${fmt(dif)}` : `sobram R$ ${fmt(-dif)}`}`;
    ok.disabled = true; return null;
  };
  inp.addEventListener('input', conferir);
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ok.disabled) ok.click(); });
  ok.addEventListener('click', () => {
    const v = conferir(); if (v === null) return;
    x.credito = credito; x.creditoDefinido = true; x.restante = v === 'normal' ? null : v;
    m.fechar(); desenharBaixa(); atualizarTotais();
  });
  const textos = [];
  if (x.recAnterior > 0) textos.push(`Este título tem ${x.t.qtdRecAnterior > 1 ? `${x.t.qtdRecAnterior} recebimentos lançados no ERP que ainda não foram baixados. Eles entram` : 'um recebimento lançado no ERP que ainda não foi baixado. Ele entra'} na baixa como 99 - Rec. Anterior e não ${x.t.qtdRecAnterior > 1 ? 'movimentam' : 'movimenta'} a conta de novo.`);
  if (temCred) textos.push(`O cliente tem crédito (adiantamento) de R$ ${fmt(x.t.credito)}${disp < x.t.credito - 0.005 ? `, R$ ${fmt(disp)} livre para este título (o resto está em outros títulos desta baixa)` : ''}. Já vem com o crédito; para usar só uma parte, mude o valor. Entra como 06 - Credito e não movimenta a conta de novo.`);
  textos.push('Só o restante entra no caixa/banco.');
  m.corpo.append(
    el('p', { class: 'cinza' }, textos.join(' ')),
    linha('Valor do título', x.principal), linha('Desconto', x.desconto ? -x.desconto : 0), editavel('Multa', 'multa'), editavel('Juros', 'juros'), linha('Retenção', retItem(x) ? -retItem(x) : 0),
    el('div', { class: 'rec-linha forte' }, el('span', null, 'Total a receber'), oTotal),
    x.recAnterior > 0 ? linha('Recebimento anterior (99 - Rec. Anterior)', -x.recAnterior, 'rec') : '',
    temCred ? el('div', { class: 'rec-linha cred' }, el('span', null, `Crédito do cliente usado (06 - Credito) · disponível ${fmt(disp)}`), el('span', { class: 'rec-cred' }, iCred)) : '',
    el('div', { class: 'rec-linha forte' }, el('span', null, 'Falta receber'), oFalta),
    el('div', { class: 'rec-linha entrada' }, el('span', null, 'Restante recebido agora'), inp), status);
  m.rodape.append(el('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), ok);
  conferir(); setTimeout(() => (temCred && !x.recAnterior ? iCred : inp).focus(), 0);
}

/** Janela das retenções de um título (uma linha por tipo, como na Baixa de Documento do ERP). */
function editarRetencoes(x) {
  if (!estado.tiposRet.length) { toast(estado.avisoRet || 'Nenhum tipo de retenção cadastrado no ERP desta empresa.', 'erro'); return; }
  const m = modal(`Retenções · ${x.t.documento} · ${x.t.nome}`, '560px');
  const linhas = x.retencoes.map((r) => ({ ...r }));
  if (!linhas.length) linhas.push({ tipo: '', valor: 0 });
  const total = el('output');
  const lista = el('div');
  const desenhar = () => {
    lista.replaceChildren(...linhas.map((r, i) => {
      const sel = el('select', { style: 'min-width:220px' }); opcoesRet(sel, r.tipo);
      sel.addEventListener('change', () => { r.tipo = sel.value; });
      const v = el('input', { class: 'num', value: fmt(r.valor), style: 'width:120px' });
      v.addEventListener('change', () => { const n = lerNum(v.value); r.valor = Number.isFinite(n) && n >= 0 ? r2(n) : 0; v.value = fmt(r.valor); somar(); });
      return el('div', { class: 'cfg-emp' }, sel, v, el('button', { class: 'btn', onclick: () => { linhas.splice(i, 1); desenhar(); } }, 'Tirar'));
    }));
    somar();
  };
  const somar = () => { total.textContent = fmt(linhas.reduce((a, r) => a + r.valor, 0)); };
  m.corpo.append(el('p', { class: 'cinza' }, `A receber: R$ ${fmt(x.principal - x.desconto + x.multa + x.juros)}. A retenção sai do total recebido e fica gravada no título baixado.`),
    el('div', { class: 'cfg-emp cinza' }, el('span', { style: 'width:220px' }, 'Retenção'), el('span', null, 'Valor')), lista,
    el('div', { class: 'cfg-botoes' }, el('button', { class: 'btn', onclick: () => { linhas.push({ tipo: '', valor: 0 }); desenhar(); } }, 'Incluir retenção'),
      el('label', { style: 'margin-left:auto;display:flex;gap:6px;align-items:center' }, 'Total retido:', total)));
  m.rodape.append(el('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), el('button', { class: 'btn btn-primario', onclick: () => {
    const ok = linhas.filter((r) => r.valor > 0);
    if (ok.some((r) => !r.tipo)) { toast('Escolha o tipo de cada retenção.', 'erro'); return; }
    const soma = r2(ok.reduce((a, r) => a + r.valor, 0));
    if (soma > r2(x.principal - x.desconto + x.multa + x.juros) + 0.001) { toast('A retenção é maior que o valor a receber.', 'erro'); return; }
    x.retencoes = ok.map((r) => ({ tipo: r.tipo, valor: r.valor }));
    m.fechar(); desenharBaixa(); atualizarTotais();
  } }, 'OK'));
  desenhar();
}
function passar(lista) {
  const novos = [];
  for (const t of lista) if (!estado.naBaixa.has(t.documento)) { const x = novoItem(t); estado.naBaixa.set(t.documento, x); novos.push(x); }
  desenharTudo();
  // crédito do cliente (adiantamento): já entra usado, como o recebimento anterior; para não usar ou usar parte, muda na janela
  for (const x of novos) if (x.t.credito > 0) { x.credito = Math.max(0, r2(Math.min(creditoDisp(x), totalItem(x) - x.recAnterior))); x.creditoDefinido = true; }
  desenharTudo();
  const comRec = novos.filter((x) => x.recAnterior > 0), comCred = novos.filter((x) => x.credito > 0);
  if (comRec.length || comCred.length) toast(`${[comRec.length ? `${comRec.length} com recebimento anterior` : '', comCred.length ? `${comCred.length} com crédito do cliente` : ''].filter(Boolean).join(' e ')}: clique no valor em vermelho e informe o restante.`, 'erro');
}
function voltar(docs) { for (const d of docs) estado.naBaixa.delete(d); desenharTudo(); }
function recalcularEncargos(forcar = false) {
  const dr = dataRec();
  for (const x of estado.naBaixa.values()) {
    if (x.encargosManuais && !forcar) continue;
    const e = encargos(x.t, dr); x.multa = e.multa; x.juros = e.juros; if (forcar) x.encargosManuais = false;
  }
}

function campoNum(x, chave, titulo) {
  const i = el('input', { class: 'num', value: fmt(x[chave]), title: titulo });
  i.addEventListener('change', () => {
    const v = lerNum(i.value);
    if (!Number.isFinite(v) || v < 0) { toast('Valor inválido.', 'erro'); i.value = fmt(x[chave]); return; }
    if (chave === 'principal' && x.recAnterior > 0 && v < x.t.valor - 0.005) { toast(`O título ${x.t.documento} tem recebimento anterior: baixa inteiro (não dá baixa parcial).`, 'erro'); i.value = fmt(x[chave]); return; }
    if (chave === 'principal' && (v <= 0 || v > x.t.valor + 0.001)) { toast(`O valor baixado tem que ser maior que zero e até ${fmt(x.t.valor)} (o que falta do título).`, 'erro'); i.value = fmt(x[chave]); return; }
    x[chave] = r2(v);
    if (chave === 'multa' || chave === 'juros') x.encargosManuais = true;
    desenharBaixa(); atualizarTotais();
  });
  i.addEventListener('click', (ev) => ev.stopPropagation());
  return i;
}
function desenharBaixa() {
  const itens = [...estado.naBaixa.values()];
  const todos = el('input', { type: 'checkbox', title: 'Marcar todos' });
  todos.checked = itens.length > 0 && itens.every((x) => x.marcado);
  todos.addEventListener('change', () => { for (const x of itens) x.marcado = todos.checked; desenharBaixa(); });
  const dr = dataRec(), db = dataBaixa();
  const corpo = itens.map((x) => {
    const ck = el('input', { type: 'checkbox' }); ck.checked = x.marcado;
    ck.addEventListener('change', () => { x.marcado = ck.checked; });
    const saldo = r2(x.t.valor - x.principal);
    const rec = !x.recAnterior ? '' : el('button', { class: `btn-rec ${recOk(x) ? 'ok' : 'falta'}`,
      title: recOk(x) ? `Recebimento anterior ${fmt(x.recAnterior)} + restante ${fmt(x.restante)} = ${fmt(totalItem(x))} (clique para mudar)` : 'Recebimento lançado no ERP e não baixado: clique e informe o restante',
      onclick: () => editarRecAnterior(x) }, recOk(x) ? fmt(x.recAnterior) : `${fmt(x.recAnterior)} !`);
    return el('tr', { class: `${x.marcado ? 'marcado' : ''}${recOk(x) ? '' : ' rec-pend'}`, oncontextmenu: temMenu(x.t) ? (ev) => menuTitulo(ev, x.t) : null },
      el('td', null, ck), el('td', { class: 'n' }, dr || '-'), el('td', { class: 'n' }, db || '-'),
      el('td', { class: 'cod' }, x.t.codigo),
      el('td', { class: 'nome clicavel', title: 'Clique para voltar o título para cima', onclick: () => voltar([x.t.documento]) }, x.t.nome),
      el('td', null, x.t.tipo), el('td', null, x.t.documento), el('td', null, x.t.emissao), el('td', null, x.t.vencimento),
      el('td', null, campoNum(x, 'principal', saldo > 0 ? `Baixa parcial: fica ${fmt(saldo)} em aberto` : 'Valor do título (diminua para baixar só uma parte)')),
      el('td', null, campoNum(x, 'desconto', 'Desconto')),
      el('td', null, campoNum(x, 'multa', 'Multa')), el('td', null, campoNum(x, 'juros', x.encargosManuais ? 'Juros (mudado à mão)' : 'Juros (calculado pelo ERP)')),
      el('td', null, el('button', { class: `btn-ret${retItem(x) > 0 ? ' tem' : ''}`, title: x.retencoes.length ? x.retencoes.map((r) => `${r.tipo}: ${fmt(r.valor)}`).join(' · ') + ' (clique para mudar)' : 'Clique para incluir retenção', onclick: () => editarRetencoes(x) }, fmt(retItem(x)))),
      el('td', null, rec),
      el('td', null, !(x.t.credito > 0) ? '' : el('button', { class: `btn-rec ${x.credito > 0 ? (recOk(x) ? 'ok' : 'falta') : 'disp'}`,
        title: x.credito > 0 ? `Crédito do cliente usado ${fmt(x.credito)} (clique para mudar)` : `Cliente com crédito (adiantamento) de ${fmt(x.t.credito)}: clique para usar`,
        onclick: () => editarRecAnterior(x) }, x.credito > 0 && !recOk(x) ? `${fmt(x.credito)} !` : fmt(x.credito || 0))),
      el('td', { class: 'n forte' }, fmt(totalItem(x))), el('td', { class: `n${saldo > 0 ? ' parcial' : ''}` }, fmt(saldo)),
      el('td', null, [x.cheque ? `Cheque ${x.cheque}` : '', x.observacao || x.t.observacao].filter(Boolean).join(' · ')));
  });
  $('#gradeBaixa').replaceChildren(el('table', null,
    el('thead', null, el('tr', null, el('th', null, todos), el('th', null, 'Recebido em'), el('th', null, 'Baixa em'), ...COLS_BAIXA.map((c) => el('th', null, c)))),
    el('tbody', null, corpo.length ? corpo : el('tr', null, el('td', { colspan: COLS_BAIXA.length + 3, class: 'vazio' }, 'Clique nos títulos de cima para passar para a baixa.')))));
}
function atualizarTotais() {
  const itens = [...estado.naBaixa.values()];
  const tot = itens.reduce((a, x) => a + totalItem(x), 0);
  $('#totSelecionados').textContent = fmt(itens.reduce((a, x) => a + x.principal, 0));
  $('#qtdSelecionados').textContent = itens.length;
  $('#totBaixa').textContent = fmt(tot);
  $('#qtdBaixa').textContent = itens.length;
  atualizarBotao();
}
function atualizarBotao() {
  const n = estado.naBaixa.size;
  const b = $('#btnBaixar');
  b.disabled = !n;
  b.textContent = n ? `Baixar ${n} título(s)` : 'Baixar';
}
function desenharTudo() { desenharLocalizados(); desenharBaixa(); atualizarTotais(); }

// ---------- redefinir baixas ----------
function redefinir(campo) {
  const itens = [...estado.naBaixa.values()];
  if (!itens.length) { toast('A grade de baixa está vazia.', 'erro'); return; }
  const alvo = itens.some((x) => x.marcado) ? itens.filter((x) => x.marcado) : itens;
  if (campo === 'retencao') {
    const tipo = $('#rRetTipo').value, v = lerNum($('#rRetValor').value);
    if (!Number.isFinite(v) || v < 0) { toast('Valor retido inválido.', 'erro'); return; }
    if (v > 0 && !tipo) { toast('Escolha o tipo de retenção.', 'erro'); return; }
    for (const x of alvo) if (v > r2(x.principal - x.desconto + x.multa + x.juros) + 0.001) { toast(`A retenção é maior que o valor a receber do título ${x.t.documento}.`, 'erro'); return; }
    for (const x of alvo) x.retencoes = v > 0 ? [{ tipo, valor: r2(v) }] : [];
    toast(v > 0 ? `Retenção redefinida em ${alvo.length} título(s).` : `Retenção tirada de ${alvo.length} título(s).`);
    desenharBaixa(); atualizarTotais(); return;
  }
  if (campo === 'cheque' || campo === 'observacao') {
    const v = (campo === 'cheque' ? $('#rCheque') : $('#rObs')).value.trim();
    for (const x of alvo) x[campo] = v;
  } else {
    const v = lerNum($(`#r${campo[0].toUpperCase()}${campo.slice(1)}`).value);
    if (!Number.isFinite(v) || v < 0) { toast('Valor inválido.', 'erro'); return; }
    for (const x of alvo) {
      if (campo === 'desconto' && v > x.principal) { toast(`O desconto é maior que o valor do título ${x.t.documento}.`, 'erro'); return; }
    }
    for (const x of alvo) { x[campo] = r2(v); if (campo !== 'desconto') x.encargosManuais = true; }
  }
  toast(`${campo === 'observacao' ? 'Observação' : campo === 'cheque' ? 'Nº do cheque' : campo[0].toUpperCase() + campo.slice(1)} redefinido em ${alvo.length} título(s).`);
  desenharBaixa(); atualizarTotais();
}

// ---------- baixar ----------
async function baixar() {
  const itens = [...estado.naBaixa.values()];
  if (!itens.length) return;
  const forma = estado.formas.find((f) => f.codigo === $('#forma').value);
  if (!forma) { $('#forma').classList.add('falta'); $('#forma').focus(); toast('Escolha o tipo de recebimento no quadro Pagamento.', 'erro'); return; }
  const dr = dataRec(), db = dataBaixa();
  if (!dr) { toast('Informe a data do recebimento.', 'erro'); return; }
  if (!db) { toast('Informe a data da baixa.', 'erro'); return; }
  if (brParaDate(db) < brParaDate(dr)) { desenharPeriodo(); toast(`Data da baixa inferior à data do pagamento (baixa ${db}, pagamento ${dr}).`, 'erro'); $('#dataBaixa').focus(); return; }
  const pe = estado.periodo;
  if (pe && (pe.de || pe.ate)) {
    const isoDe = (br) => br.split('/').reverse().join('-');
    if (foraDoPeriodo(isoDe(dr)) || foraDoPeriodo(isoDe(db))) { desenharPeriodo(); toast(`As datas precisam estar no período aberto do ERP: ${isoBr(pe.de) || '...'} a ${isoBr(pe.ate) || '...'}.`, 'erro'); return; }
  }
  const semRestante = itens.filter((x) => !recOk(x));
  if (semRestante.length) {
    const y = semRestante[0];
    toast(`O título ${y.t.documento} ${y.recAnterior > 0 ? `tem recebimento anterior de R$ ${fmt(y.recAnterior)}` : `usa crédito do cliente de R$ ${fmt(y.credito)}`}: informe o restante que fecha o total.${semRestante.length > 1 ? ` (${semRestante.length} títulos assim)` : ''}`, 'erro');
    editarRecAnterior(semRestante[0]); return;
  }
  const empresa = $('#empresa').selectedOptions[0]?.textContent || '';
  const tot = itens.reduce((a, x) => a + totalItem(x), 0);
  const recTot = r2(itens.reduce((a, x) => a + x.recAnterior, 0));
  const credTot = r2(itens.reduce((a, x) => a + (x.credito || 0), 0));
  const parciais = itens.filter((x) => x.principal < x.t.valor - 0.005).length;
  const retTot = r2(itens.reduce((a, x) => a + retItem(x), 0));
  const ok = await confirmar(`Baixar ${itens.length} título(s) da ${empresa} no ERP, total R$ ${fmt(tot)}?\n\n`
    + `Recebimento em ${dr} · baixa em ${db}\nTipo de recebimento: ${forma.codigo} - ${forma.nome}${forma.conta ? ` (entra na conta ${forma.conta} do caixa/banco)` : ' (sem lançamento no caixa/banco)'}\n`
    + `${retTot > 0 ? `Retenções: R$ ${fmt(retTot)} (não entram no caixa)\n` : ''}`
    + `${recTot > 0 ? `Recebimento anterior: R$ ${fmt(recTot)} (99 - Rec. Anterior, já entrou no caixa; só o restante entra agora)\n` : ''}`
    + `${credTot > 0 ? `Crédito do cliente usado: R$ ${fmt(credTot)} (06 - Credito, já entrou no caixa)\n` : ''}`
    + `${recTot + credTot > 0 ? `Entra agora no caixa/banco: R$ ${fmt(r2(tot - recTot - credTot))}\n` : ''}`
    + `Baixado por: ${estado.usuario}\n${parciais ? `\n${parciais} baixa(s) parcial(is): o saldo continua no Contas a Receber.\n` : ''}`
    + '\nOs títulos saem do Contas a Receber e vão para o Contas Recebidas, com a baixa e o lançamento no caixa como o ERP faz. Se um título der erro, nada é gravado.', 'Baixar');
  if (!ok) return;
  const r = await comEspera(() => bx.api('baixar', {
    banco: bancoAtual(), tipoRecebimento: forma.codigo,
    itens: itens.map((x) => ({ documento: x.t.documento, dataRecebimento: dr, dataBaixa: db, principal: x.principal, desconto: x.desconto, multa: x.multa, juros: x.juros, retencoes: x.retencoes, cheque: x.cheque, observacao: x.observacao,
      recAnterior: x.recAnterior || null, credito: x.credito || 0, restante: precisaRestante(x) ? x.restante : null })),
  }), 'Baixando no ERP...');
  if (!r) return;
  toast(r.mensagem, 'ok');
  estado.naBaixa.clear();
  await localizar();
  desenharTudo();
}

// ---------- atualizar dados (sem fechar o programa) ----------
async function atualizarDados() {
  if (!bancoAtual()) { await iniciar(); return; }
  await comEspera(() => bx.api('recarregar'));
  const forma = $('#forma').value;
  await carregarEmpresa();   // tipos de documento, de recebimento e de retenção
  if (estado.formas.some((f) => f.codigo === forma)) { $('#forma').value = forma; avisoGrupo(); }
  if (estado.localizados.length || estado.naBaixa.size) {
    await localizar();
    // títulos da grade de baixa: pega os dados novos; os que saíram do Contas a Receber (já baixados) voltam
    const porDoc = new Map(estado.localizados.map((t) => [t.documento, t]));
    const sairam = [];
    for (const [doc, x] of estado.naBaixa) {
      const t = porDoc.get(doc);
      if (t) x.t = t; else { estado.naBaixa.delete(doc); sairam.push(doc); }
    }
    desenharTudo();
    if (sairam.length) toast(`${sairam.length} título(s) saíram da grade de baixa: não estão mais em aberto nos filtros (${sairam.slice(0, 5).join(', ')}${sairam.length > 5 ? '...' : ''}).`, 'erro');
    else toast('Dados atualizados do ERP.');
  } else toast('Dados atualizados do ERP.');
}

// ---------- configurações ----------
async function abrirConfig() {
  // No Parallello as empresas são as conexões do Parallello; aqui só fica quem baixa neste computador.
  const e = await comEspera(() => bx.api('estado'));
  if (!e) return;
  const m = modal('Configurações', '640px');
  const linha = (rot, campo) => el('label', { class: 'cfg-linha' }, el('span', null, rot), campo);
  const usuario = el('input', { value: e.usuario || '', maxlength: 30 });
  m.corpo.append(
    el('h3', null, 'Empresas'),
    el('p', { class: 'cinza' }, e.empresas.length
      ? `Cada conexão do Parallello é uma empresa (${e.empresas.map((x) => x.nome).join(', ')}).`
      : 'Nenhuma conexão cadastrada no Parallello.'),
    el('p', { class: 'cinza' }, 'Para incluir ou alterar, use a Configuração do Parallello: Ctrl+Shift+B na tela inicial > Conexão com o banco.'),
    el('h3', null, 'Quem baixa neste computador'),
    el('p', { class: 'cinza' }, 'Vai para o "Baixado por" do Contas Recebidas no ERP. Em branco, vale o usuário do Parallello.'),
    linha('Nome', usuario),
    el('div', { class: 'cfg-botoes' }, el('button', { class: 'btn btn-primario', onclick: async () => { const v = await comEspera(() => bx.api('salvarUsuario', usuario.value)); if (v) { estado.usuario = v; $('#usuario').textContent = v; usuario.value = v; toast('Nome salvo.'); } } }, 'Salvar nome')),
    el('p', { class: 'cinza' }, el('a', { href: '#', onclick: (ev) => { ev.preventDefault(); void bx.api('abrirPastaDados'); } }, 'Abrir a pasta de dados (histórico de baixas)')));
  m.rodape.append(el('button', { class: 'btn btn-primario', onclick: () => { m.fechar(); void bx.api('sairConfig'); } }, 'Fechar'));
}

async function abrirHistorico() {
  const l = await comEspera(() => bx.api('historico'));
  if (!l) return;
  const m = modal('Histórico de baixas feitas neste computador', '1100px');
  const linhas = l.flatMap((h) => h.baixas.map((b) => el('tr', null,
    el('td', null, new Date(h.quando).toLocaleString('pt-BR')), el('td', null, h.usuario), el('td', null, h.empresa), el('td', null, b.documento), el('td', null, b.cliente),
    el('td', null, b.recebimento), el('td', null, b.baixa), el('td', null, h.tipoRecebimento), el('td', { class: 'n' }, fmt(b.retencao || 0)), el('td', { class: 'n' }, fmt(b.total)),
    el('td', null, b.parcial ? 'parcial' : ''), el('td', null, b.nroBaixa), el('td', null, b.lancamento))));
  m.corpo.append(el('div', { class: 'grade', style: 'max-height:60vh' }, el('table', null,
    el('thead', null, el('tr', null, ...['Quando', 'Quem', 'Empresa', 'Documento', 'Cliente', 'Recebido em', 'Baixa em', 'Tipo de recebimento', 'Retenção', 'Total recebido', '', 'Nº baixa', 'Lançamento'].map((c) => el('th', null, c)))),
    el('tbody', null, linhas.length ? linhas : el('tr', null, el('td', { colspan: 13, class: 'vazio' }, 'Nenhuma baixa feita por este programa neste computador.'))))));
  m.rodape.append(el('button', { class: 'btn btn-primario', onclick: () => { m.fechar(); void bx.api('sairConfig'); } }, 'Fechar'));
}

// ---------- início ----------
async function iniciar() {
  const e = await comEspera(() => bx.api('estado'), 'Abrindo...');
  if (!e) return;
  $('#versao').textContent = `versão ${e.versao}`;
  estado.empresas = e.empresas; estado.usuario = e.usuario;
  $('#usuario').textContent = e.usuario || '-';
  const s = $('#empresa'), v = s.value;
  s.replaceChildren(...e.empresas.map((x) => el('option', { value: x.banco }, x.nome)));
  if (e.empresas.some((x) => x.banco === v)) s.value = v;
  if (!e.empresas.length) { toast('Nenhuma conexão cadastrada no Parallello. Cadastre em Ctrl+Shift+B na tela inicial (Conexão com o banco).', 'erro'); return; }
  await carregarEmpresa();
}

$('#empresa').addEventListener('change', async () => {
  if (estado.naBaixa.size && !(await confirmar(`A grade de baixa tem ${estado.naBaixa.size} título(s). Ao trocar de empresa, eles voltam e não são baixados agora. Trocar?`, 'Trocar'))) {
    $('#empresa').value = estado.bancoAnterior; return;
  }
  estado.naBaixa.clear(); estado.localizados = []; desenharTudo();
  await carregarEmpresa();
});
$('#btnLocalizar').addEventListener('click', () => void localizar());
$('#busca').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') void localizar(); });
$('#btnPassarTodos').addEventListener('click', () => passar(estado.localizados));
$('#btnVoltarTodos').addEventListener('click', () => voltar([...estado.naBaixa.keys()]));
// ---------- campos de data em branco (sem o "dd/mm/aaaa" do Windows) ----------
// Viram campo de texto: digita só os números (10122026) e as barras entram sozinhas; o botão 📅 abre o calendário.
// Por dentro continuam respondendo .value em aaaa-mm-dd, como o campo de data normal.
function campoDataEmBranco(el) {
  const base = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const paraIso = (br) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || ''); if (!m) return ''; const d = new Date(+m[3], +m[2] - 1, +m[1]); return d.getDate() === +m[1] && d.getMonth() === +m[2] - 1 ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const paraBr = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  el.type = 'text'; el.placeholder = ''; el.inputMode = 'numeric'; el.maxLength = 10; el.autocomplete = 'off'; el.classList.add('campo-data');
  Object.defineProperty(el, 'value', { configurable: true, get() { return paraIso(base.get.call(el)); }, set(v) { base.set.call(el, paraBr(v) || (/^\d{2}\/\d{2}\/\d{4}$/.test(v || '') ? v : '')); } });
  let ultimo = el.value;
  const avisar = () => { if (el.value !== ultimo) { ultimo = el.value; el.dispatchEvent(new Event('change')); } };
  el.addEventListener('input', () => {
    const dig = base.get.call(el).replace(/\D/g, '').slice(0, 8);
    base.set.call(el, [dig.slice(0, 2), dig.slice(2, 4), dig.slice(4, 8)].filter(Boolean).join('/'));
    el.classList.toggle('data-ruim', dig.length === 8 && !el.value);
    if (dig.length === 8 && el.value) avisar();
  }, true);
  el.addEventListener('change', (ev) => { if (!ev.isTrusted) return; ev.stopImmediatePropagation(); avisar(); }, true);
  el.addEventListener('blur', avisar);
  // calendário
  const cal = document.createElement('input'); cal.type = 'date'; cal.tabIndex = -1; cal.className = 'cal-oculto';
  const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn-cal'; bt.title = 'Abrir o calendário'; bt.textContent = '📅'; bt.tabIndex = -1;
  bt.onclick = () => { if (el.disabled) return; cal.value = el.value; cal.min = el.min || ''; cal.max = el.max || ''; try { cal.showPicker(); } catch { cal.focus(); } };
  cal.addEventListener('change', () => { el.value = cal.value; avisar(); });
  new MutationObserver(() => { bt.disabled = el.disabled; }).observe(el, { attributes: true, attributeFilter: ['disabled'] });
  bt.disabled = el.disabled;
  el.after(bt, cal);
}
['#venceDe', '#venceAte', '#dataRec', '#dataBaixa'].forEach((s) => campoDataEmBranco($(s)));

$('#dataRec').addEventListener('change', () => { if ($('#baixaIgual').checked) $('#dataBaixa').value = $('#dataRec').value; recalcularEncargos(); desenharTudo(); desenharPeriodo(); });
$('#dataBaixa').addEventListener('change', () => { desenharBaixa(); desenharPeriodo(); });
$('#baixaIgual').addEventListener('change', () => { $('#dataBaixa').disabled = $('#baixaIgual').checked; if ($('#baixaIgual').checked) $('#dataBaixa').value = $('#dataRec').value; desenharBaixa(); desenharPeriodo(); });
function avisoGrupo() {
  const f = estado.formas.find((x) => x.codigo === $('#forma').value);
  const falta = !!(f && f.conta && !f.grupo);
  $('#forma').classList.toggle('falta', !$('#forma').value || falta);
  if (falta) toast(`O tipo ${f.codigo} - ${f.nome} está sem o Grupo do caixa/banco no cadastro Tipos de Recebimento do ERP. Preencha o grupo no ERP antes de baixar com ele.`, 'erro');
}
$('#forma').addEventListener('change', avisoGrupo);
$('#semMulta').addEventListener('change', () => {
  const dr = dataRec();
  for (const x of estado.naBaixa.values()) x.multa = encargos(x.t, dr).multa;
  desenharBaixa(); atualizarTotais();
  toast($('#semMulta').checked ? 'Multa abatida nos títulos da grade de baixa.' : 'Multa voltou a ser cobrada na grade de baixa.');
});
$('#semJuros').addEventListener('change', () => {
  const dr = dataRec();
  for (const x of estado.naBaixa.values()) { x.juros = encargos(x.t, dr).juros; x.encargosManuais = false; }
  desenharBaixa(); atualizarTotais();
  toast($('#semJuros').checked ? 'Juros abatidos nos títulos da grade de baixa.' : 'Juros voltaram a ser cobrados na grade de baixa.');
});
$('#btnRecalcular').addEventListener('click', () => { recalcularEncargos(true); desenharBaixa(); atualizarTotais(); toast('Multa e juros recalculados pela data do recebimento.'); });
document.querySelectorAll('[data-redef]').forEach((b) => b.addEventListener('click', () => redefinir(b.dataset.redef)));
$('#btnBaixar').addEventListener('click', () => void baixar());
// Configurações ficam escondidas: abrem com Ctrl+Shift+B e pedem senha
async function pedirSenhaConfig() {
  if (document.querySelector('.modal-fundo')) return;   // já tem uma janela aberta
  const definida = await comEspera(() => bx.api('senhaConfigDefinida'));
  if (definida === null) return;
  const m = modal(definida ? 'Configurações' : 'Criar a senha das configurações', '420px');
  const s1 = el('input', { type: 'password', style: 'width:100%', autocomplete: 'new-password' });
  const s2 = el('input', { type: 'password', style: 'width:100%', autocomplete: 'new-password' });
  const msg = el('p', { class: 'erro-senha' });
  const entrar = async () => {
    msg.textContent = '';
    try {
      if (definida) await bx.api('entrarConfig', s1.value); // no Parallello: a senha master
      else {
        if (s1.value !== s2.value) { msg.textContent = 'As duas senhas não são iguais.'; return; }
        await bx.api('definirSenhaConfig', s1.value);
      }
    } catch (e) { msg.textContent = e.message || String(e); s1.select(); return; }
    m.fechar(); void abrirConfig();
  };
  for (const i of [s1, s2]) i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') void entrar(); });
  if (definida) m.corpo.append(el('label', { class: 'cfg-linha' }, el('span', null, 'Senha'), s1), msg);
  else m.corpo.append(el('p', { class: 'cinza' }, 'Crie a senha que vai proteger as configurações (conexão e empresas). Guarde bem: ela será pedida sempre que apertar Ctrl+Shift+B.'),
    el('label', { class: 'cfg-linha' }, el('span', null, 'Nova senha'), s1), el('label', { class: 'cfg-linha' }, el('span', null, 'Repita a senha'), s2), msg);
  m.rodape.append(el('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), el('button', { class: 'btn btn-primario', onclick: () => void entrar() }, definida ? 'Entrar' : 'Criar senha e abrir'));
  s1.focus();
}
document.addEventListener('keydown', (ev) => {
  if (ev.ctrlKey && ev.shiftKey && (ev.key === 'B' || ev.key === 'b' || ev.code === 'KeyB')) { ev.preventDefault(); void pedirSenhaConfig(); }
});
$('#btnHistorico').addEventListener('click', () => void abrirHistorico());
$('#btnAtualizar').addEventListener('click', () => void atualizarDados());
document.addEventListener('keydown', (ev) => { if (ev.key === 'F5') { ev.preventDefault(); void atualizarDados(); } });
// "trocar" muda só quem está baixando (não abre as configurações)
function trocarUsuario() {
  const m = modal('Quem está baixando', '420px');
  const nome = el('input', { value: estado.usuario || '', maxlength: 30, style: 'width:100%' });
  const salvar = async () => { const v = await comEspera(() => bx.api('salvarUsuario', nome.value)); if (v) { estado.usuario = v; $('#usuario').textContent = v; toast('Nome salvo.'); m.fechar(); } };
  nome.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') void salvar(); });
  m.corpo.append(el('p', { class: 'cinza' }, 'Vai para o "Baixado por" do Contas Recebidas no ERP.'), el('label', { class: 'cfg-linha' }, el('span', null, 'Nome'), nome));
  m.rodape.append(el('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), el('button', { class: 'btn btn-primario', onclick: () => void salvar() }, 'Salvar'));
  nome.focus(); nome.select();
}
$('#trocarUsuario').addEventListener('click', (ev) => { ev.preventDefault(); trocarUsuario(); });

$('#venceDe').value = hojeIso(-30); $('#venceAte').value = hojeIso();
// flag "Exibir situação da carga": fica lembrada neste computador
try { $('#verCarga').checked = localStorage.getItem('bcr.verCarga') === '1'; } catch { /* sem armazenamento */ }
$('#verCarga').addEventListener('change', async () => {
  try { localStorage.setItem('bcr.verCarga', verCarga() ? '1' : '0'); } catch { /* */ }
  if (verCarga()) await buscarCargasSeFaltar();   // marcou depois de localizar: busca só as cargas
  desenharLocalizados();
});
$('#dataRec').value = hojeIso(); $('#dataBaixa').value = hojeIso();
desenharTudo();
void iniciar();
