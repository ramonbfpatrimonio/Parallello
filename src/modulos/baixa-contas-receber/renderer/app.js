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
function desenharTiposDoc() {
  const s = $('#tipoDoc'), v = s.value;
  s.replaceChildren(el('option', { value: '' }, '<Todos>'), ...estado.tiposDoc.map((t) => el('option', { value: t.codigo }, [t.codigo, t.nome || t.sigla || '(sem descrição)'].join(' - ') + (t.sigla && t.sigla !== t.nome ? ` (${t.sigla})` : ''))));
  s.value = estado.tiposDoc.some((t) => t.codigo === v) ? v : '';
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
  const filtros = { de: isoParaBr($('#venceDe').value), ate: isoParaBr($('#venceAte').value), tipoDoc: $('#tipoDoc').value, busca: $('#busca').value.trim() };
  const r = await comEspera(() => bx.api('localizar', { banco: bancoAtual(), filtros }), 'Localizando os títulos...');
  if (!r) return;
  estado.localizados = r;
  desenharLocalizados();
  if (r.length >= 3000) toast('Vieram os 3.000 primeiros títulos. Diminua o período para ver todos.', 'erro');
}

const COLS = ['Código', 'Nome', 'Tipo', 'Documento', 'Emissão', 'Vencimento', 'Valor', 'Desconto', 'Multa', 'Juros', 'Total', 'Saldo', 'Observação'];
const COLS_BAIXA = ['Código', 'Nome', 'Tipo', 'Documento', 'Emissão', 'Vencimento', 'Valor baixado', 'Desconto', 'Multa', 'Juros', 'Retenção', 'Total recebido', 'Saldo', 'Observação'];
function desenharLocalizados() {
  const lista = estado.localizados.filter((t) => !estado.naBaixa.has(t.documento));
  const dr = dataRec();
  const corpo = lista.map((t) => {
    const e = encargos(t, dr, false);   // em cima: sem abatimento
    return el('tr', { class: 'clicavel', title: 'Clique para passar para a grade de baixa', onclick: () => passar([t]) },
      el('td', { class: 'cod' }, t.codigo), el('td', { class: 'nome' }, t.nome), el('td', null, t.tipo), el('td', null, t.documento), el('td', null, t.emissao),
      el('td', { class: e.dias > 0 ? 'atraso' : '' }, t.vencimento), el('td', { class: 'n' }, fmt(t.valor)), el('td', { class: 'n' }, fmt(0)),
      el('td', { class: 'n' }, fmt(e.multa)), el('td', { class: 'n' }, fmt(e.juros)), el('td', { class: 'n' }, fmt(t.valor + e.multa + e.juros)),
      el('td', { class: 'n' }, fmt(t.valor)), el('td', null, t.observacao));
  });
  $('#gradeLocalizados').replaceChildren(el('table', null, el('thead', null, el('tr', null, ...COLS.map((c) => el('th', null, c)))),
    el('tbody', null, corpo.length ? corpo : el('tr', null, el('td', { colspan: COLS.length, class: 'vazio' },
      estado.localizados.length ? 'Todos os títulos localizados estão na grade de baixa.' : 'Escolha os filtros e clique em Localizar.')))));
  $('#totLocalizados').textContent = fmt(lista.reduce((a, t) => a + t.valor, 0));
  $('#qtdLocalizados').textContent = lista.length;
}

// ---------- grade de baixa ----------
function novoItem(t) {
  const e = encargos(t, dataRec());
  return { t, principal: t.valor, desconto: 0, multa: e.multa, juros: e.juros, retencoes: [], cheque: '', observacao: '', marcado: false, encargosManuais: false };
}
/** retenção = valor que o cliente não paga e retém (ISS, IR...): sai do total recebido */
const retItem = (x) => r2(x.retencoes.reduce((a, r) => a + r.valor, 0));
const totalItem = (x) => r2(x.principal - x.desconto + x.multa + x.juros - retItem(x));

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
  for (const t of lista) if (!estado.naBaixa.has(t.documento)) estado.naBaixa.set(t.documento, novoItem(t));
  desenharTudo();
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
    return el('tr', { class: x.marcado ? 'marcado' : '' },
      el('td', null, ck), el('td', { class: 'n' }, dr || '-'), el('td', { class: 'n' }, db || '-'),
      el('td', { class: 'cod' }, x.t.codigo),
      el('td', { class: 'nome clicavel', title: 'Clique para voltar o título para cima', onclick: () => voltar([x.t.documento]) }, x.t.nome),
      el('td', null, x.t.tipo), el('td', null, x.t.documento), el('td', null, x.t.emissao), el('td', null, x.t.vencimento),
      el('td', null, campoNum(x, 'principal', saldo > 0 ? `Baixa parcial: fica ${fmt(saldo)} em aberto` : 'Valor do título (diminua para baixar só uma parte)')),
      el('td', null, campoNum(x, 'desconto', 'Desconto')),
      el('td', null, campoNum(x, 'multa', 'Multa')), el('td', null, campoNum(x, 'juros', x.encargosManuais ? 'Juros (mudado à mão)' : 'Juros (calculado pelo ERP)')),
      el('td', null, el('button', { class: `btn-ret${retItem(x) > 0 ? ' tem' : ''}`, title: x.retencoes.length ? x.retencoes.map((r) => `${r.tipo}: ${fmt(r.valor)}`).join(' · ') + ' (clique para mudar)' : 'Clique para incluir retenção', onclick: () => editarRetencoes(x) }, fmt(retItem(x)))),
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
  const empresa = $('#empresa').selectedOptions[0]?.textContent || '';
  const tot = itens.reduce((a, x) => a + totalItem(x), 0);
  const parciais = itens.filter((x) => x.principal < x.t.valor - 0.005).length;
  const retTot = r2(itens.reduce((a, x) => a + retItem(x), 0));
  const ok = await confirmar(`Baixar ${itens.length} título(s) da ${empresa} no ERP, total R$ ${fmt(tot)}?\n\n`
    + `Recebimento em ${dr} · baixa em ${db}\nTipo de recebimento: ${forma.codigo} - ${forma.nome}${forma.conta ? ` (entra na conta ${forma.conta} do caixa/banco)` : ' (sem lançamento no caixa/banco)'}\n`
    + `${retTot > 0 ? `Retenções: R$ ${fmt(retTot)} (não entram no caixa)\n` : ''}`
    + `Baixado por: ${estado.usuario}\n${parciais ? `\n${parciais} baixa(s) parcial(is): o saldo continua no Contas a Receber.\n` : ''}`
    + '\nOs títulos saem do Contas a Receber e vão para o Contas Recebidas, com a baixa e o lançamento no caixa como o ERP faz. Se um título der erro, nada é gravado.', 'Baixar');
  if (!ok) return;
  const r = await comEspera(() => bx.api('baixar', {
    banco: bancoAtual(), tipoRecebimento: forma.codigo,
    itens: itens.map((x) => ({ documento: x.t.documento, dataRecebimento: dr, dataBaixa: db, principal: x.principal, desconto: x.desconto, multa: x.multa, juros: x.juros, retencoes: x.retencoes, cheque: x.cheque, observacao: x.observacao })),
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
  const forma = $('#forma').value, tipoDoc = $('#tipoDoc').value;
  await carregarEmpresa();   // tipos de documento, de recebimento e de retenção
  if (estado.tiposDoc.some((t) => t.codigo === tipoDoc)) $('#tipoDoc').value = tipoDoc;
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
$('#dataRec').value = hojeIso(); $('#dataBaixa').value = hojeIso();
desenharTudo();
void iniciar();
