// ============================================================
// TELAS DO PAINEL DO SUPERVISOR
// #painel · #resumo · #clientes · #visitas · #margem · #vendedor-<cod> · #cliente-<cod> · #fabricante-<cod> · #metas · #config
// ============================================================
'use strict';
{
const $ = (id) => document.getElementById(id);
const C = $('conteudo');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const rs = (v) => (v === null || v === undefined ? '—' : 'R$ ' + nf(v));
const rsc = (v) => { if (v === null || v === undefined) return '—'; const n = Math.abs(v); const s = v < 0 ? '−' : ''; return n >= 1e6 ? `${s}R$ ${nf(n / 1e6, 2)} mi` : n >= 1e4 ? `${s}R$ ${nf(n / 1e3, 1)} mil` : `${s}R$ ${nf(n)}`; };
const pc = (v, d = 1) => (v === null || v === undefined ? '—' : nf(v * 100, d) + '%');
const var_ = (v) => (v === null || v === undefined ? '—' : (v >= 0 ? '+' : '−') + nf(Math.abs(v) * 100, 1) + '%');
const dt = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '—');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_L = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const chipStatus = (s, r) => `<span class="chip ${s === 'No ritmo' ? 'ok' : s === 'Atenção' ? 'at' : s === 'Crítico' ? 'cr' : ''}">${r === null || r === undefined ? 'sem meta' : nf(r * 100, 1) + '% ' + s}</span>`;
const linkFab = (cod, nome, vend) => `<a href="#fabricante-${encodeURIComponent(cod)}${vend ? '~' + encodeURIComponent(vend) : ''}" title="Ver os produtos vendidos">${esc(nome)}</a>`;
const chipMeta = (o) => (o && o.meta ? `<span class="chip ${o.statusMeta === 'No ritmo' ? 'ok' : o.statusMeta === 'Atenção' ? 'at' : 'cr'}" title="Ritmo contra o esperado até hoje">${pc(o.pctMeta, 0)} da meta</span>` : '<span class="mut peq">sem meta</span>');
const codV = (v) => `<span class="cod-v">${esc(v.codigo || v.cod)}</span>`;
const cor = (bom) => (bom === null ? '' : bom ? 'azul' : 'lar');

let E = { hoje: null, equipes: {}, modo: 'demo' };
let PERS = false;
let LISTAS = {};   // listas do painel abertas por clique (data-lista)   // true quando o período não é o mês corrente da data final (De diferente do dia 1º)
const noP = () => (PERS ? 'no período' : 'no mês');
const brD = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
const primeiroDoMes = (d) => d.slice(0, 8) + '01';
const isoD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// base escolhida no cabeçalho (só aparece com 2 ou mais conexões): vai em todo pedido de dados
const comBaseSel = (rota) => {
  if (/^(config|filtros|conexoes|login|sair|eu|regioes)\b/.test(rota)) return rota;
  const add = (k, v) => { if (v && !new RegExp(`[?&]${k}=`).test(rota)) rota += (rota.includes('?') ? '&' : '?') + k + '=' + encodeURIComponent(v); };
  const s = $('selBase'); if (s && !$('flBase').hidden) add('base', s.value);
  const g = $('selReg'); if (g && !$('flReg').hidden) add('regiao', g.value);   // região vale para todas as telas (nas metas, escolhe quais vendedores aparecem)
  const k = $('selCat'); if (k && !$('flCat').hidden) add('catcli', k.value);   // categoria do cliente: filtra os clientes em todas as telas
  return rota; };
let cfgBase = '1';   // base que a tela de Configurações está mexendo
const qb = () => '?base=' + encodeURIComponent(cfgBase);
// código de produto/fabricante das bases extras vem com "@id" (para não misturar): na tela mostra só o código do ATIVO
const codM = (c) => String(c ?? '').replace(/@\d+$/, '');
async function api(rota, corpo) {
  rota = comBaseSel(rota);
  const r = await fetch('/api/' + rota, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {});
  let j = null; try { j = await r.json(); } catch { /* sem corpo */ }
  if (r.status === 401 && rota !== 'login') mostrarLogin();
  if (!r.ok) throw new Error((j && j.erro) || 'Erro ' + r.status);
  return j;
}
const filtros = () => {
  // com Ciclo de venda escolhido, a venda é sempre do ciclo: do 1º dia até a Data base (o Resumo do dia continua sendo de hoje)
  if ($('selCiclo') && $('selCiclo').value && location.hash !== '#resumo' && $('selDataBase').value) { $('selDe').value = $('selCiclo').value + '-01'; $('selData').value = $('selDataBase').value; }
  const ate = $('selData').value || E.hoje, de = $('selDe').value || primeiroDoMes(ate);
  return `data=${encodeURIComponent(ate)}&de=${encodeURIComponent(de > ate ? primeiroDoMes(ate) : de)}${$('selEquipe').value ? '&equipe=' + encodeURIComponent($('selEquipe').value) : ''}${$('selCiclo') && $('selCiclo').value ? '&ciclo=' + encodeURIComponent($('selCiclo').value) : ''}`; };
const nomeRegiao = () => { const g = $('selReg'); if (!g || !g.value) return ''; return g.value === '@interior' ? 'Interior' : g.selectedOptions[0] ? g.selectedOptions[0].dataset.nome || g.selectedOptions[0].textContent : ''; };
const nomeEquipe = () => ($('selEquipe').value ? E.equipes[$('selEquipe').value] || 'Equipe ' + $('selEquipe').value : 'Todas as equipes') + (nomeRegiao() ? ' · ' + nomeRegiao() : '');
const mesTxt = (d) => { const x = d || $('selData').value || E.hoje; return MESES_L[Number(x.slice(5, 7)) - 1] + ' de ' + x.slice(0, 4); };
/** texto do período escolhido: "dezembro de 2026" ou "16/11/2026 a 11/12/2026" */
const periodoTxt = () => { const ate = $('selData').value || E.hoje, de = $('selDe').value || primeiroDoMes(ate); return de === primeiroDoMes(ate) ? mesTxt(ate) : `${brD(de)} a ${brD(ate)}`; };
function aviso(modo) {
  $('aviso').innerHTML = modo === 'demo' ? '<div class="aviso">Dados de <b>demonstração</b>. <a href="#config">Conectar ao ATIVO</a> para ver os números reais.</div>' : '';
}
function falha(e) { C.innerHTML = `<section class="card" style="max-width:760px;margin:24px auto;width:100%"><h2 style="margin-bottom:10px">Não consegui carregar os dados</h2><div class="erro">${esc(e.message)}</div><p class="mut peq">Este erro também ficou anotado no arquivo erros.log. Mande um print desta tela.</p><p><a href="#config">Conectar de novo</a></p></section>`; }

// ============================================================ PAINEL
async function telaPainel(novo) {
  $('titulo').textContent = `${nomeEquipe()} · ${periodoTxt()}`;
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let p;
  try { p = await api(`painel?${filtros()}${novo ? '&novo=1' : ''}`); } catch (e) { return falha(e); }
  aviso(p.modo);
  LISTAS = { umFab: p.mix.listaUmFab, corte: p.corte.lista, bon: p.bonificacao.lista, dev: p.devolucao.lista };
  const eq = p.equipe, per = p.periodo;
  PERS = !!(per.personalizado || per.cicloDiferente);   // ciclo da meta diferente do mês das datas: mostra como período fechado
  const fechado = !PERS && per.nPassados >= per.nMes;   // mês que já terminou (ex.: Mês passado)
  const metaTxt = fechado ? (eq.meta ? `${pc(eq.pctMeta)} da meta: fechou o mês com ${rsc(eq.realizado)}, ${eq.realizado < eq.meta ? rsc(eq.meta - eq.realizado) + ' abaixo da meta' : rsc(eq.realizado - eq.meta) + ' acima da meta'}.` : `Fechou o mês com ${rsc(eq.realizado)} (sem meta cadastrada).`)
    : eq.meta ? `${pc(eq.ritmo)} do ritmo: no passo atual fecha o mês com ${rsc(eq.projecao)}, ${eq.faltaProjecao > 0 ? rsc(eq.faltaProjecao) + ' abaixo da meta' : rsc(-eq.faltaProjecao) + ' acima da meta'}.` : `Sem meta cadastrada para o mês. Projeção de fechamento: ${rsc(eq.projecao)}.`;
  const ABAS = [['geral', 'Visão geral'], ['vendas', 'Ritmo e metas'], ['clientes', 'Carteira e clientes'], ['produtos', 'Produtos e fabricantes'], ['vendfab', 'Vendedor × fabricante'], ['financeiro', 'Margem e financeiro']];
  const abas = Object.fromEntries(ABAS.map(([k]) => [k, []]));
  let ab = 'geral';
  const h = { push: (x) => abas[ab].push(x) };

  if (p.modo === 'erp' && !eq.pedidos) h.push(`<div class="erro">Não encontrei nenhuma venda faturada em ${periodoTxt()}${nomeEquipe() !== 'Todas as equipes' ? ' para ' + esc(nomeEquipe()) : ''}. ${E.ultimaVenda ? `A última venda faturada que encontrei no banco é de <b>${brD(E.ultimaVenda)}</b>. ` : ''}Troque o período no topo.</div>`);
  // ---- ritmo
  if (PERS) h.push(`<section class="card ritmo"><div class="frase"><span class="mut peq">Período de ${brD(per.ini)} a ${brD(per.ate)} · ${per.nPassados} dias úteis</span>
    <h2>${eq.meta ? `A equipe fez ${pc(eq.pctMeta)} da meta do ciclo: ${rsc(eq.realizado)} de ${rsc(eq.meta)}${eq.meta > eq.realizado ? `, faltaram ${rsc(eq.meta - eq.realizado)}` : `, ${rsc(eq.realizado - eq.meta)} acima`}.` : `Vendeu ${rsc(eq.realizado)} no período. Sem meta cadastrada para comparar.`}</h2>
    <span class="mut">Média de ${rsc(eq.mediaDia)} por dia útil. A meta é a do ciclo ${mesTxt((per.ciclo || p.hoje.slice(0, 7)) + '-01')} (campo "Ciclo de venda") e não muda com as datas: o realizado conta só o período escolhido.</span></div>
    <div class="barra"><div class="entre"><span>Realizado ${rsc(eq.realizado)}${eq.meta ? ' · ' + pc(eq.pctMeta) + ' da meta' : ''}</span><span>${eq.meta ? 'Meta do ciclo ' + rsc(eq.meta) : ''}</span></div>
    <div class="trilho"><i style="width:${Math.min(100, (eq.pctMeta || 0) * 100)}%"></i></div>
    <div class="entre"><span>${var_(eq.vsAnterior)} vs. período anterior de mesmo tamanho</span><span></span></div></div></section>`);
  else h.push(`<section class="card ritmo"><div class="frase"><span class="mut peq">Dia útil ${per.nPassados} de ${per.nMes}</span>
    <h2>${eq.meta ? (fechado ? 'A equipe fez ' : 'A equipe está em ') + metaTxt : metaTxt}</h2>
    ${fechado ? '' : eq.meta ? `<span class="mut">Para bater a meta, precisa vender <b style="color:var(--ink)">${rsc(eq.necessarioDia)} por dia útil</b> até o fim do mês; hoje a média é ${rsc(eq.mediaDia)}.</span>` : '<span class="mut"><a href="#metas">Cadastre as metas</a> para ver ritmo e projeção contra a meta.</span>'}</div>
    <div class="barra"><div class="entre"><span>Realizado ${rsc(eq.realizado)}${eq.meta ? ' · ' + pc(eq.pctMeta) + ' da meta' : ''}</span><span>${eq.meta ? 'Meta ' + rsc(eq.meta) : ''}</span></div>
    <div class="trilho"><i style="width:${Math.min(100, (eq.pctMeta || 0) * 100)}%"></i><b style="left:${per.pct * 100}%"></b></div>
    <div class="entre"><span>Esperado até hoje: ${pc(per.pct)} (marca amarela)</span><span>Projeção: ${eq.meta ? pc(eq.pctProjecao) : rsc(eq.projecao)}</span></div></div></section>`);

  // ---- indicadores
  const k = (r, v, d, cls = '') => `<div class="card kpi"><span class="r">${r}</span><span class="v">${v}</span><span class="d ${cls}">${d}</span></div>`;
  h.push(`<section class="grid g-kpi">
    ${k(`Faturamento ${noP()}`, rsc(eq.realizado), `${var_(eq.vsAnterior)} vs. ${PERS ? 'período anterior de mesmo tamanho' : 'mesmo período do mês anterior'}`, cor(eq.vsAnterior === null ? null : eq.vsAnterior >= 0))}
    ${PERS ? k('Meta do ciclo', eq.meta ? rsc(eq.meta) : '—', eq.meta ? `${pc(eq.pctMeta)} atingido` : 'sem meta', cor(eq.meta ? eq.pctMeta >= 1 : null))
      : k('Projeção de fechamento', rsc(eq.projecao), eq.meta ? `${pc(eq.pctProjecao)} da meta` : 'sem meta', cor(eq.meta ? eq.pctProjecao >= 1 : null))}
    ${k('Positivação da carteira', pc(eq.positivacao), `${nf(eq.positivados)} de ${nf(eq.carteira)} clientes${eq.metas.posit ? ' · meta ' + pc(eq.metas.posit, 0) : ''}`)}
    ${k('Ticket médio', rsc(eq.ticket), `${var_(eq.vsTicketAnterior)} vs. ${PERS ? 'período anterior' : 'mês anterior'} · ${nf(eq.pedidos)} pedidos`, cor(eq.vsTicketAnterior === null ? null : eq.vsTicketAnterior >= 0))}
    ${k('Mix médio por pedido', nf(eq.mix, 1) + ' itens', eq.metas.mix ? 'meta ' + nf(eq.metas.mix, 1) : '', cor(eq.metas.mix ? eq.mix >= eq.metas.mix : null))}
    ${k('Margem bruta', pc(eq.margem), eq.metas.margem ? 'meta ' + pc(eq.metas.margem) : '', cor(eq.metas.margem ? eq.margem >= eq.metas.margem : null))}
    ${k('Desconto médio', pc(eq.desconto), `${p.preco.pedidosAcimaPolitica} pedidos acima da política`)}
    ${k('Carteira a faturar', rsc(p.aFaturar.valor), `${nf(p.aFaturar.pedidos)} pedidos em aberto`)}
    <a class="card kpi kpi-link" href="#secBonDev"><span class="r">Bonificação ${noP()}</span><span class="v">${rsc(p.bonificacao.valor)}</span><span class="d">${pc(p.bonificacao.pct)} sobre a venda · ${nf(p.bonificacao.pedidos)} pedidos</span></a>
    <a class="card kpi kpi-link" href="#secBonDev"><span class="r">Devoluções ${noP()}</span><span class="v ${p.devolucao.valor ? 'verm' : ''}">${rsc(p.devolucao.valor)}</span><span class="d">${pc(p.devolucao.pct)} da venda · ${nf(p.devolucao.pedidos)} pedidos</span></a>
  </section>`);

  // ---- alertas + gráfico
  const tags = { urgente: 'Urgente', atencao: 'Atenção', estoque: 'Estoque', financeiro: 'Financeiro', campo: 'Campo' };
  h.push(`<section class="linha"><div class="card"><div class="cab"><h2>O que precisa de você hoje</h2><span class="mut peq">${p.alertas.length} pontos</span></div>
    <div class="alertas">${p.alertas.map((a, i) => `<div class="alerta ${a.nivel}${a.lista && a.lista.linhas.length ? ' clicavel' : ''}" data-alerta="${i}" ${a.lista && a.lista.linhas.length ? 'role="button" tabindex="0" title="Clique para ver a lista"' : ''}><span class="tag">${tags[a.nivel] || ''}</span><div><b>${esc(a.titulo)}</b><span class="det">${esc(a.detalhe)}</span>${a.lista && a.lista.linhas.length ? '<span class="ver">ver lista ›</span>' : ''}</div></div>`).join('') || '<div class="vazio">Nada pendente.</div>'}</div></div>
    <div class="card largo"><div class="cab"><h2>Realizado acumulado contra a meta do ciclo</h2><div class="leg"><span><i style="background:var(--blue)"></i>Realizado</span><span><i style="border:2px dashed var(--blue);background:#fff"></i>Projeção</span><span><i style="background:#8A93A0;height:3px"></i>Meta linear</span><button class="tog-graf" data-tog-acum title="Exibir ou ocultar o gráfico">${acumOculto() ? 'Exibir gráfico' : 'Ocultar gráfico'}</button></div></div>
    <div class="graf-acum"${acumOculto() ? ' hidden' : ''}>${graficoAcumulado(p)}</div>
    <div class="n3" style="border-top:1px solid var(--line);padding-top:10px;margin:8px 0 0"><div><span class="r">Melhor dia</span><span class="v" style="font-size:16px">${p.melhorDia ? rsc(p.melhorDia.v) + ' · ' + dt(p.melhorDia.d) : '—'}</span></div>
    <div><span class="r">Televendas / campo</span><span class="v" style="font-size:16px">${pc(p.canais.tele / ((p.canais.tele + p.canais.campo) || 1), 0)} / ${pc(p.canais.campo / ((p.canais.tele + p.canais.campo) || 1), 0)}</span></div>
    <div><span class="r">${PERS ? 'Média por dia útil' : 'Necessário por dia'}</span><span class="v lar" style="font-size:16px">${PERS ? rsc(eq.mediaDia) : eq.meta ? rsc(eq.necessarioDia) : '—'}</span></div></div></div></section>`);

  // ---- ranking
  if (nomeCategoriaCli()) h.push(`<div class="aviso-reg">Categoria do cliente <b>${esc(nomeCategoriaCli())}</b>: vendas, clientes e positivação contam só os clientes dessa categoria. A meta continua sendo a do vendedor inteiro.</div>`);
  if (nomeRegiao()) h.push(`<div class="aviso-reg">Região <b>${esc(nomeRegiao())}</b>: o painel mostra os <b>vendedores que atendem a região</b>, com a venda inteira de cada um e a meta do ciclo. Nas telas de clientes, mapa e maiores, a região filtra os clientes da cidade.</div>`);
  h.push(`<section class="card"><div class="cab"><h2>Equipe: quem está no ritmo e quem precisa de apoio</h2><span class="mut peq">Ritmo = % da meta do ciclo ${mesTxt((per.ciclo || p.hoje.slice(0, 7)) + '-01')} ÷ % do ciclo decorrido (${pc(per.pctCiclo ?? per.pct)})${PERS ? ' · meta = a do ciclo inteiro; realizado = só o período escolhido' : ''} · clique no nome para o detalhe</span></div>
    <div class="rolagem"><table class="t" style="min-width:1150px"><thead><tr><th>Vendedor</th><th class="num">Meta do ciclo</th><th class="num">Realizado</th><th>% da meta</th><th class="num">${PERS ? 'Média/dia útil' : 'Projeção'}</th><th>Ritmo</th><th class="num">Positivação</th><th class="num">Ticket</th><th class="num">Mix</th><th class="num">Margem</th><th class="num">Desconto</th><th class="num">${PERS ? 'Comissão' : 'Comissão proj.'}</th><th class="num">Roteiro hoje</th></tr></thead><tbody>
    ${p.vendedores.map((v) => `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th><td class="num">${nf(v.meta)}</td><td class="num">${nf(v.realizado)}</td>
      <td><div class="mini"><div class="tr"><i style="width:${Math.min(100, (v.pctMeta || 0) * 100)}%"></i></div><span>${pc(v.pctMeta)}</span></div></td><td class="num">${PERS ? nf(v.realizado / (per.nPassados || 1)) : nf(v.projecao)}</td><td>${chipStatus(v.status, v.ritmo)}</td>
      <td class="num"><a href="#vendedor-${encodeURIComponent(v.cod)}" data-cart="1" title="Ver a carteira de clientes">${nf(v.positivados)}/${nf(v.carteira)}</a> · ${pc(v.positivacao)}</td><td class="num">${nf(v.ticket)}</td><td class="num">${nf(v.mix, 1)}</td><td class="num ${v.metas.margem && v.margem * 100 < v.metas.margem ? 'lar' : ''}">${pc(v.margem)}</td>
      <td class="num ${v.pedidosAcimaPolitica ? 'verm b' : ''}">${pc(v.desconto)}</td><td class="num">${nf(v.comissaoProjetada)}</td><td class="num">${v.roteiroHoje ? v.roteiroHojeComPedido + '/' + v.roteiroHoje : '—'}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Equipe · ${nf(p.vendedores.length)} ${p.vendedores.length === 1 ? 'vendedor' : 'vendedores'}</td><td class="num">${nf(eq.meta)}</td><td class="num">${nf(eq.realizado)}</td><td>${pc(eq.pctMeta)}</td><td class="num">${PERS ? nf(eq.realizado / (per.nPassados || 1)) : nf(eq.projecao)}</td><td>${pc(eq.ritmo)}</td><td class="num">${nf(eq.positivados)}/${nf(eq.carteira)} · ${pc(eq.positivacao)}</td><td class="num">${nf(eq.ticket)}</td><td class="num">${nf(eq.mix, 1)}</td><td class="num">${pc(eq.margem)}</td><td class="num">${pc(eq.desconto)}</td><td class="num">${nf(p.financeiro.comissaoProjetada)}</td><td class="num"></td></tr></tfoot></table></div>
    <p class="mut peq" style="margin:8px 0 0">Valores em R$. Desconto em vermelho: vendedor com pedidos acima do desconto máximo da operação. Roteiro hoje: clientes do roteiro do dia com pedido / total.</p></section>`);

  ab = 'vendas';
  h.push(secaoRitmoDiario(p));
  // ---- histórico
  h.push(historico(p));
  h.push(secaoComparativo(p));

  // ---- metas por indicador
  h.push(`<section class="card"><div class="cab"><h2>Metas de cada vendedor, além do faturamento</h2><span class="mut peq">azul: atingido ou no caminho · laranja: abaixo</span></div>
    <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Vendedor</th><th>Positivação</th><th>Mix</th><th>Clientes novos</th><th>Reativados</th><th>Margem</th></tr></thead><tbody>
    ${p.vendedores.map((v) => { const m = v.metas || {}; const c = (ok) => (ok === null ? '' : ok ? 'azul b' : 'lar b');
      return `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th>
      <td class="${c(m.posit ? v.positivacao * 100 >= m.posit * per.pct : null)}">${pc(v.positivacao)}${m.posit ? ' · meta ' + nf(m.posit) + '%' : ''}</td>
      <td class="${c(m.mix ? v.mix >= m.mix : null)}">${nf(v.mix, 1)}${m.mix ? ' · meta ' + nf(m.mix, 1) : ''}</td>
      <td class="${c(m.novos ? v.novos >= m.novos * per.pct : null)}">${v.novos}${m.novos ? ' de ' + m.novos : ''}</td><td>${v.reativados}</td>
      <td class="${c(m.margem ? v.margem * 100 >= m.margem : null)}">${pc(v.margem)}${m.margem ? ' · meta ' + nf(m.margem, 1) + '%' : ''}</td></tr>`; }).join('')}
    </tbody></table></div><p class="mut peq" style="margin:8px 0 0">${PERS ? 'Metas de positivação e mix: as do mês da data final; clientes novos: proporcional ao período.' : `Positivação e clientes novos são comparados com o esperado até hoje (${pc(per.pct)} da meta do mês).`}</p></section>`);

  ab = 'clientes';
  h.push(secaoMix(p));
  // ---- carteira, categorias, funil
  const maxSem = Math.max(1, ...p.carteira.semCompra.map((f) => f.clientes));
  const tons = ['#7C9BE8', '#F0B27E', '#D9681E', '#A9480F', '#6B2E08'];
  h.push(`<section class="grid g-auto">
    <div class="card"><h2 style="margin-bottom:12px">Carteira de clientes</h2>
      <p style="margin:-6px 0 10px"><a href="#clientes" data-ircli="todos">Ver todos os clientes: positivados, parados e inativos ›</a></p>
      <div class="n3"><div><span class="v">${nf(p.carteira.total)}</span><span class="r">clientes na carteira</span></div><div><span class="v azul">${nf(p.carteira.positivados)}</span><span class="r">compraram ${noP()}</span></div><div><span class="v">${nf(p.carteira.novos)}</span><span class="r">novos · ${nf(p.carteira.reativados)} reativados</span></div></div>
      <div class="b" style="margin-bottom:8px">Dias desde a última compra</div>
      ${p.carteira.semCompra.map((f, i) => `<div class="hb"><span>${f.faixa}</span><div class="tr"><i style="width:${f.clientes / maxSem * 100}%;background:${tons[i]}"></i></div><b>${nf(f.clientes)}</b></div>`).join('')}
      <p class="mut peq" style="margin:6px 0 0">${p.carteira.abParados} clientes curva A e B sem comprar há mais de 30 dias (compravam ${rsc(p.carteira.abParadosValor)} por mês).</p></div>
    <div class="card"><h2 style="margin-bottom:4px">Vendas por categoria</h2><p class="mut peq" style="margin:0 0 12px">${p.categorias.some((c) => c.meta) ? 'Realizado contra a meta esperada até hoje · linha = 100%' : 'Participação no faturamento (cadastre metas por categoria para comparar)'}</p>
      ${p.categorias.map((c) => { const w = c.meta ? Math.min(100, (c.pctEsperado || 0) / 1.2 * 100) : (c.participacao || 0) * 100;
        const cl = c.meta ? (c.pctEsperado >= 1 ? 'var(--blue)' : c.pctEsperado >= 0.9 ? '#F0B27E' : 'var(--orange)') : 'var(--blue)';
        return `<div class="hb"><span>${esc(c.nome)}</span><div class="tr"><i style="width:${w}%;background:${cl}"></i>${c.meta ? '<b style="left:83.3%"></b>' : ''}</div><span>${c.meta ? '<b>' + pc(c.pctEsperado, 0) + '</b> · ' : ''}${rsc(c.realizado)}</span></div>`; }).join('') || '<div class="vazio">Sem vendas no período.</div>'}</div>
    <div class="card"><h2 style="margin-bottom:12px">Pedidos em aberto</h2>
      ${p.situacoes.map((s) => `<div class="par"><span>${esc(s.nome)}</span><b class="${s.bloqueio ? 'verm' : ''}">${nf(s.pedidos)} · ${rsc(s.valor)}</b></div>`).join('') || '<div class="vazio">Nenhum pedido em aberto.</div>'}
      <div class="par" style="border-top:1px solid var(--line);margin-top:4px;padding-top:8px"><span>Total a faturar</span><b>${nf(p.aFaturar.pedidos)} · ${rsc(p.aFaturar.valor)}</b></div>
      ${p.faltaEstoque.length ? `<div class="b" style="margin:12px 0 6px">Faltando no estoque para pedidos em aberto</div>${p.faltaEstoque.slice(0, 6).map((f) => `<div class="par"><span>${esc(f.nome)}</span><b>${nf(f.pedidos)} ped. · pedido ${nf(f.quant)} / tem ${nf(f.disponivel)}</b></div>`).join('')}` : ''}</div>
  </section>`);

  ab = 'produtos';
  h.push(secaoCorte(p));
  ab = 'financeiro';
  h.push(secaoBonDev(p));
  // ---- clientes comprando menos
  ab = 'clientes';
  h.push(`<section class="card"><div class="cab"><h2>Clientes importantes comprando menos</h2><span class="mut peq">Curva A e B ${PERS ? 'comprando no período' : 'com projeção do mês'} mais de 20% abaixo da média dos 3 meses anteriores</span></div>
    ${p.clientesQueda.length ? `<div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Cliente</th><th>Bairro</th><th>Curva</th><th class="num">Média 3 meses</th><th class="num">${PERS ? 'No período' : 'Projeção do mês'}</th><th class="num">Variação</th><th>Último pedido</th><th>Vendedor</th></tr></thead><tbody>
    ${p.clientesQueda.map((c) => `<tr><th><a href="#cliente-${encodeURIComponent(c.cod)}">${esc(c.nome)}</a></th><td>${esc(c.bairro)}</td><td>${c.curva}</td><td class="num">${rs(c.media3)}</td><td class="num">${rs(c.projecao)}</td><td class="num ${c.variacao < -0.35 ? 'verm' : 'lar'} b">${var_(c.variacao)}</td><td>${c.diasUltimo !== null ? 'há ' + c.diasUltimo + ' dias' : '—'}</td><td>${esc(c.vendedor)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="vazio">Nenhum cliente importante em queda.</div>'}</section>`);

  // ---- fabricantes
  ab = 'produtos';
  h.push(secaoFabricantes(p));

  // ---- produtos
  const linhaP = (x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante)}</td><td>${esc(x.categoria)}</td><td>${x.curva}</td><td class="num">${rs(x.vendido)}</td><td class="num ${x.variacao === null ? '' : x.variacao >= 0 ? 'azul' : 'verm'} b">${var_(x.variacao)}</td><td class="num">${nf(x.clientes)}</td><td class="num">${x.estoque === null ? '—' : fEst(x) + (x.cobertura === null ? '' : ` <span class="mut peq">· ${nf(x.cobertura, 0)} dias</span>`)}</td><td><span class="chip ${x.situacao === 'Ok' ? 'ok' : x.situacao === 'Ruptura' ? 'cr' : 'at'}">${x.situacao}</span></td></tr>`;
  const cabP = `<thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th>Categoria</th><th>Curva</th><th class="num">Vendido ${noP()}</th><th class="num">vs. média 3m</th><th class="num">Clientes</th><th class="num">Estoque</th><th>Situação</th></tr></thead>`;
  h.push(`<section class="card"><div class="cab"><h2>Produtos: o que puxa a venda e o que está caindo</h2><span class="mut peq">${p.produtos.curvaA} produtos fazem 80% da venda (curva A) · estoque em dias de venda</span></div>
    <div class="rolagem"><table class="t" style="min-width:1000px">${cabP}<tbody>${p.produtos.top.map(linhaP).join('')}</tbody></table></div>
    ${p.produtos.caindo.length ? `<div class="b" style="margin:16px 0 6px">Caindo mais de 15%</div><div class="rolagem"><table class="t" style="min-width:1000px">${cabP}<tbody>${p.produtos.caindo.map(linhaP).join('')}</tbody></table></div>` : ''}
    ${p.produtos.ruptura.length ? `<div class="b" style="margin:16px 0 6px">Curva A e B em ruptura ou com menos de 7 dias de estoque</div><div class="rolagem"><table class="t" style="min-width:1000px">${cabP}<tbody>${p.produtos.ruptura.map(linhaP).join('')}</tbody></table></div>` : ''}</section>`);

  // ---- preço, prazo, financeiro, comissão
  const pr = p.preco, fi = p.financeiro;
  ab = 'financeiro';
  const comOrd = p.vendedores.slice().sort((a, b) => b.comissaoProjetada - a.comissaoProjetada);
  h.push(`<section class="grid g-auto">
    <div class="card"><h2 style="margin-bottom:12px">Preço e margem</h2>
      <div class="n2"><div><span class="v">${nf(pr.pedidosAcimaPolitica)}</span><span class="r">pedidos com desconto acima da política · ${rsc(pr.descontoAlemPolitica)} a mais</span></div><div><span class="v">${nf(pr.pedidosAbaixoMargem)}</span><span class="r">pedidos abaixo da margem mínima · ${rsc(pr.valorAbaixoMargem)}</span></div></div>
      <div class="par"><span>Itens vendidos abaixo do preço mínimo</span><b>${nf(pr.itensAbaixoMinimo)} em ${nf(pr.pedidosAbaixoMinimo)} pedidos</b></div>
      <div class="par"><span>Diferença para o preço mínimo</span><b>${rsc(pr.valorAbaixoMinimo)}</b></div>
      <div class="b" style="margin:12px 0 6px">Desconto médio por vendedor</div>
      ${p.vendedores.slice().sort((a, b) => b.desconto - a.desconto).map((v) => `<div class="hb"><span>${esc(v.guerra)}</span><div class="tr"><i style="width:${Math.min(100, (v.desconto || 0) * 1000)}%;background:${v.pedidosAcimaPolitica ? '#A9480F' : 'var(--blueM)'}"></i></div><b>${pc(v.desconto)}</b></div>`).join('')}</div>
    <div class="card"><h2 style="margin-bottom:12px">Prazo e condições</h2>
      <div class="n2"><div><span class="v">${nf(eq.prazo, 0)} dias</span><span class="r">prazo médio ponderado pelo valor</span></div><div><span class="v">${nf(pr.pedidosForaPrazo)}</span><span class="r">pedidos com prazo acima do padrão do cliente · ${rsc(pr.valorForaPrazo)}</span></div></div>
      <div class="b" style="margin-bottom:6px">Condições usadas ${noP()}</div>
      ${pr.condicoes.map((c) => `<div class="hb"><span>${esc(c.nome)}</span><div class="tr"><i style="width:${(c.participacao || 0) * 100}%"></i></div><b>${pc(c.participacao, 0)}</b></div>`).join('')}</div>
    <div class="card"><h2 style="margin-bottom:12px">Financeiro da carteira</h2>
      <div class="n2"><div><span class="v">${pc(fi.inadimplencia)}</span><span class="r">vencido sobre o em aberto · ${rsc(fi.vencido)}</span></div><div><span class="v">${rsc(fi.vencido30)}</span><span class="r">vencidos há mais de 30 dias</span></div>
      <div><span class="v">${pc(fi.pctDevolucao)}</span><span class="r">devoluções · ${rsc(fi.devolucoes)} ${noP()}</span></div><div><span class="v">${rsc(fi.emAberto)}</span><span class="r">títulos em aberto</span></div></div>
      ${fi.motivos.length ? '<div class="b" style="margin-bottom:6px">Motivos das devoluções</div>' + fi.motivos.map((m) => `<div class="hb"><span>${esc(m.nome)}</span><div class="tr"><i style="width:${m.valor / (fi.devolucoes || 1) * 100}%;background:#A9480F"></i></div><b>${pc(m.valor / (fi.devolucoes || 1), 0)}</b></div>`).join('') : ''}</div>
    <div class="card"><h2 style="margin-bottom:12px">${PERS ? 'Comissão no período' : 'Comissão projetada'}</h2>
      <div class="n2"><div><span class="v">${rsc(fi.comissaoProjetada)}</span><span class="r">equipe, no ritmo atual</span></div><div><span class="v">${pc(fi.comissaoProjetada / (eq.projecao || 1), 2)}</span><span class="r">da venda projetada</span></div></div>
      ${comOrd.map((v) => `<div class="par"><span>${esc(v.guerra)}</span><b>${rsc(v.comissaoProjetada)}</b></div>`).join('')}
      <p class="mut peq" style="margin:6px 0 0">Calculada pelo % de comissão de cada item vendido (PerComis).</p></div>
  </section>`);
  abas.vendfab.push('<section class="card" id="vfCard"><div class="carregando">Lendo os dados…</div></section>');
  const rodape = `<p class="mut peq rodape">${p.modo === 'demo' ? 'Dados de demonstração.' : 'Lido do ERP'} · ${E.hoje === p.hoje ? 'hoje' : dt(p.hoje)} · dias úteis do mês: ${per.nMes}</p>`;
  const badge = { geral: p.alertas.filter((a) => a.nivel === 'urgente').length, produtos: p.produtos.ruptura.length, clientes: p.clientesQueda.length };
  let atual = sessionStorage.getItem('abaPainel'); if (!abas[atual]) atual = 'geral';
  C.innerHTML = `<nav class="abas" role="tablist" aria-label="Partes do painel">${ABAS.map(([k, t]) => `<button role="tab" class="aba-bt${k === atual ? ' ativa' : ''}" data-aba="${k}" aria-selected="${k === atual}">${t}${badge[k] ? `<span class="bdg">${badge[k]}</span>` : ''}</button>`).join('')}</nav>
    ${ABAS.map(([k]) => `<div class="aba" data-pane="${k}"${k === atual ? '' : ' hidden'}>${abas[k].join('')}</div>`).join('')}${rodape}`;
  const irAba = (k) => { atual = k; sessionStorage.setItem('abaPainel', k); if (k === 'vendfab') desenharVendFab();
    C.querySelectorAll('.aba-bt').forEach((b) => { const on = b.dataset.aba === k; b.classList.toggle('ativa', on); b.setAttribute('aria-selected', on); });
    C.querySelectorAll('.aba').forEach((d) => { d.hidden = d.dataset.pane !== k; }); };
  C.querySelectorAll('.aba-bt').forEach((b) => { b.onclick = () => { irAba(b.dataset.aba); window.scrollTo({ top: 0, behavior: 'smooth' }); }; });
  if (atual === 'vendfab') desenharVendFab();
  C.querySelectorAll('[data-ircli]').forEach((a2) => a2.addEventListener('click', () => { sessionStorage.setItem('cliFiltro', a2.dataset.ircli); sessionStorage.setItem('cliVend', ''); }));
  C.querySelectorAll('[data-cart]').forEach((a2) => a2.addEventListener('click', () => sessionStorage.setItem('abrirCarteira', '1')));
  C.querySelectorAll('a.kpi-link').forEach((a) => { a.onclick = (ev) => { ev.preventDefault(); irAba('financeiro'); $('secBonDev').scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  C.querySelectorAll('[data-lista]').forEach((el) => { el.onclick = () => { const [t, f] = el.dataset.lista.split('|'); const l = LISTAS[t]; if (!l) return;
    abrirLista(el.dataset.titulo || 'Lista', f ? { ...l, linhas: l.linhas.filter((r) => r.some((c) => c && c.h === '#vendedor-' + encodeURIComponent(f))) } : l); }; });
  C.querySelectorAll('[data-alerta]').forEach((el) => {
    const a = p.alertas[Number(el.dataset.alerta)];
    if (!a || !a.lista || !a.lista.linhas.length) return;
    el.onclick = () => abrirLista(a.titulo, a.lista);
    el.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrirLista(a.titulo, a.lista); } };
  });
}

/** Janela com a lista de um alerta: colunas + linhas (célula: texto, ou { t, h: link, n: número }). */
function abrirLista(titulo, lista) {
  fecharLista();
  const cel = (c) => { const o = typeof c === 'object' && c !== null ? c : { t: c }; const txt = esc(o.t ?? '');
    return `<td class="${o.n ? 'num' : ''}">${o.h ? `<a href="${o.h}">${txt}</a>` : txt}</td>`; };
  const cab = lista.colunas.map((c) => (typeof c === 'object' ? `<th class="${c.n ? 'num' : ''}">${esc(c.t)}</th>` : `<th>${esc(c)}</th>`)).join('');
  const fundo = document.createElement('div');
  fundo.className = 'modal-fundo'; fundo.id = 'modalLista';
  fundo.innerHTML = `<div class="modal" role="dialog" aria-label="${esc(titulo)}"><div class="modal-cab"><h2>${esc(titulo)}</h2><span class="mut peq">${lista.linhas.length} ${lista.linhas.length === 1 ? 'item' : 'itens'}</span>
    <input type="search" class="filtro" placeholder="Procurar na lista…" aria-label="Procurar na lista"><button class="x" title="Fechar (Esc)">✕</button></div>
    <div class="modal-corpo rolagem"><table class="t"><thead><tr>${cab}</tr></thead><tbody>${lista.linhas.map((l) => `<tr>${l.map(cel).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  document.body.append(fundo);
  fundo.querySelector('.x').onclick = fecharLista;
  fundo.onclick = (ev) => { if (ev.target === fundo) fecharLista(); };
  fundo.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => fecharLista()));
  const f = fundo.querySelector('.filtro');
  f.oninput = () => { const q = f.value.trim().toLowerCase(); fundo.querySelectorAll('tbody tr').forEach((tr) => { tr.hidden = q && !tr.textContent.toLowerCase().includes(q); }); };
  f.focus();
}
function fecharLista() { const m = $('modalLista'); if (m) m.remove(); }
/** Janela com conteúdo livre (mesmo visual da lista). */
function abrirJanela(titulo, sub, html) {
  fecharLista();
  const fundo = document.createElement('div'); fundo.className = 'modal-fundo'; fundo.id = 'modalLista';
  fundo.innerHTML = `<div class="modal" role="dialog" aria-label="${esc(titulo)}"><div class="modal-cab"><h2>${esc(titulo)}</h2><span class="mut peq">${sub || ''}</span><button class="x" title="Fechar (Esc)" style="margin-left:auto">✕</button></div>
    <div class="modal-corpo rolagem" style="padding:16px 20px">${html}</div></div>`;
  document.body.append(fundo);
  fundo.querySelector('.x').onclick = fecharLista;
  fundo.onclick = (ev) => { if (ev.target === fundo) fecharLista(); };
  fundo.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', () => fecharLista()));
  return fundo;
}
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fecharLista(); });
document.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('a[role="button"]')) { ev.preventDefault(); ev.target.click(); } });

function graficoAcumulado(p) {
  const W = 760, H = 300, L = 56, R = 740, T = 14, B = 270;
  const per = p.periodo, eq0 = p.equipe;
  // período escolhido: a meta é a do ciclo inteiro, então não entra no gráfico do período (só no cartão e na tabela)
  const eq = per.personalizado || per.cicloDiferente ? { ...eq0, meta: null } : eq0;
  const max = Math.max(eq.meta || 0, eq.projecao || 0, ...p.acumulado.map((a) => a.v), 1) * 1.05;
  const x = (i) => L + (R - L) * i / per.nMes, y = (v) => B - (B - T) * v / max;
  const pts = [[x(0), y(0)], ...p.acumulado.map((a, i) => [x(i + 1), y(a.v)])];
  const ult = pts[pts.length - 1];
  const passo = max > 4e6 ? 1e6 : max > 1e6 ? 5e5 : max > 2e5 ? 1e5 : 2e4;
  const linhas = []; for (let v = passo; v < max; v += passo) linhas.push(v);
  const marcas = [1, Math.ceil(per.nMes / 4), Math.ceil(per.nMes / 2), Math.ceil(per.nMes * 3 / 4), per.nMes];
  const lbl = (v) => (v >= 1e6 ? nf(v / 1e6, v % 1e6 ? 1 : 0) + ' mi' : nf(v / 1e3) + ' mil');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Realizado acumulado de ${rsc(eq.realizado)} no dia útil ${per.nPassados}; projeção ${rsc(eq.projecao)}${eq.meta ? '; meta ' + rsc(eq.meta) : ''}.">
    <g font-size="11" fill="#5B6472">${linhas.map((v) => `<line x1="${L}" y1="${y(v)}" x2="${R}" y2="${y(v)}" stroke="#EEF0F2"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${lbl(v)}</text>`).join('')}
    <line x1="${L}" y1="${B}" x2="${R}" y2="${B}" stroke="#C9CED6"/>${marcas.map((d) => `<text x="${x(d)}" y="${B + 16}" text-anchor="middle">${d}</text>`).join('')}<text x="${(L + R) / 2}" y="${H - 2}" text-anchor="middle">dias úteis</text></g>
    ${eq.meta ? `<line x1="${x(0)}" y1="${y(0)}" x2="${x(per.nMes)}" y2="${y(eq.meta)}" stroke="#8A93A0" stroke-width="2"/>` : ''}
    <polyline points="${pts.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#0E7C85" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="${ult[0]}" y1="${ult[1]}" x2="${x(per.nMes)}" y2="${y(eq.projecao)}" stroke="#0E7C85" stroke-width="3" stroke-dasharray="8 6"/>
    <circle cx="${ult[0]}" cy="${ult[1]}" r="6" fill="#0E7C85" stroke="#fff" stroke-width="2"/>
    <g font-size="12" font-weight="600"><text x="${ult[0] + 10}" y="${ult[1] + 18}" fill="#0B646B">Hoje: ${rsc(eq.realizado)}</text>
    <text x="${R - 4}" y="${y(eq.projecao) + (eq.meta && eq.projecao > eq.meta ? -8 : 18)}" text-anchor="end" fill="#0B646B">Projeção ${rsc(eq.projecao)}</text>
    ${eq.meta ? `<text x="${R - 4}" y="${y(eq.meta) + (eq.projecao > eq.meta ? 18 : -8)}" text-anchor="end" fill="#3A4352">Meta ${rsc(eq.meta)}</text>` : ''}</g></svg>`;
}

function historico(p) {
  const hs = p.historico, ra = p.resumoAno;
  const max = Math.max(1, ...hs.map((x) => Math.max(x.valor, x.anterior, x.meta || 0))) * 1.05;
  const n = hs.length, gc = `grid-template-columns:repeat(${n},minmax(0,1fr))`;
  return `<section class="card"><div class="cab"><h2>Últimos 12 meses${ra.crescimento !== null ? `: ${ra.crescimento >= 0 ? 'crescendo' : 'caindo'} ${pc(Math.abs(ra.crescimento))} sobre o ano anterior` : ''}</h2>
    <div class="leg"><span><i style="background:var(--blue)"></i>${hs[n - 1].mes.slice(0, 4)}</span><span><i style="background:#BFE6E9"></i>ano anterior</span><span><i style="border:2px dashed var(--blue);background:#fff"></i>mês atual projetado</span><span><i style="background:var(--ink);height:2px"></i>meta</span></div></div>
    <div class="linha" style="align-items:flex-end"><div style="flex:3 1 600px"><div class="cols" style="${gc}">
    ${hs.map((x) => `<div class="col"><i class="ant" style="height:${x.anterior / max * 100}%" title="${MESES[Number(x.mes.slice(5)) - 1]} ano anterior: ${rsc(x.anterior)}"></i><i class="${x.projetado ? 'proj' : ''}" style="height:${x.valor / max * 100}%" title="${MESES[Number(x.mes.slice(5)) - 1]}: ${rsc(x.valor)}"></i>${x.meta ? `<b style="bottom:${x.meta / max * 100}%"></b>` : ''}</div>`).join('')}
    </div><div class="rot" style="${gc}">${hs.map((x) => `<span>${MESES[Number(x.mes.slice(5)) - 1]}</span>`).join('')}</div></div>
    <div style="flex:1 1 220px;display:flex;flex-direction:column;gap:12px">
      <div><span class="mut peq">Acumulado do ano (mês atual projetado)</span><div class="b" style="font-size:22px">${rsc(ra.acumulado)}</div>${ra.meta ? `<span class="peq b ${ra.acumulado >= ra.meta ? 'azul' : 'lar'}">${pc(ra.acumulado / ra.meta)} da meta anual de ${rsc(ra.meta)}</span>` : ''}</div>
      <div><span class="mut peq">Sobre o ano anterior</span><div class="b ${ra.crescimento >= 0 ? 'azul' : 'verm'}" style="font-size:22px">${var_(ra.crescimento)}</div></div>
      ${ra.mesesComMeta ? `<div><span class="mut peq">Meses com meta batida</span><div class="b" style="font-size:22px">${ra.mesesBatidos} de ${ra.mesesComMeta}</div></div>` : ''}
    </div></div></section>`;
}

function secaoFabricantes(p) {
  const fs = p.fabricantes.filter((f) => f.realizado > 0 || f.media3 > 0 || f.meta);
  const temMetaF = fs.some((f) => f.meta);
  if (!fs.length) return '';
  const mx = Math.max(1, ...fs.map((f) => f.realizado));
  const tabela = `<div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Fabricante</th><th class="num">Vendido ${noP()}</th><th>Participação</th><th class="num">Projeção</th><th class="num">vs. média 3m</th><th class="num">Clientes</th><th class="num">Cobertura</th><th class="num">Produtos</th><th class="num">Margem</th>${temMetaF ? '<th class="num">Meta</th><th>Atingido</th>' : ''}</tr></thead><tbody>
    ${fs.slice(0, 15).map((f) => `<tr><th>${linkFab(f.cod, f.nome)}</th><td class="num">${rs(f.realizado)}</td><td><div class="mini"><div class="tr"><i style="width:${f.realizado / mx * 100}%"></i></div><span>${pc(f.participacao)}</span></div></td>
      <td class="num">${rs(f.projecao)}</td><td class="num b ${f.variacao === null ? '' : f.variacao >= 0 ? 'azul' : f.variacao < -0.15 ? 'verm' : 'lar'}">${var_(f.variacao)}</td>
      <td class="num">${nf(f.clientes)}</td><td class="num">${pc(f.cobertura, 0)}</td><td class="num">${nf(f.skus)}</td><td class="num">${pc(f.margem)}</td>${temMetaF ? `<td class="num">${f.meta ? rs(f.meta) : '—'}</td><td>${chipMeta(f)}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>`;
  const m = p.matrizFab;
  // célula: participação do fabricante nas vendas do vendedor; laranja/vermelho quando bem abaixo da equipe
  const cel = (c, eq, fab, vend) => {
    const dif = c.participacao - eq;
    const cls = !c.valor ? 'cr' : dif < -0.05 ? 'cr' : dif < -0.02 ? 'at' : dif > 0.03 ? 'ok' : '';
    return `<td class="num"><a class="celula" href="#fabricante-${encodeURIComponent(fab)}~${encodeURIComponent(vend)}" title="${rs(c.valor)} · ${nf(c.clientes)} clientes (${pc(c.cobertura, 0)} dos positivados dele) · clique para ver os produtos"><span class="chip ${cls}">${pc(c.participacao, 0)}</span><div class="peq mut">${rsc(c.valor)}</div>${c.meta ? `<div class="peq ${c.statusMeta === 'No ritmo' ? 'azul' : c.statusMeta === 'Atenção' ? 'lar' : 'verm'} b">${pc(c.pctMeta, 0)} da meta</div>` : ''}</a></td>`;
  };
  const matriz = m.linhas.length ? `<div class="rolagem"><table class="t" style="min-width:${260 + m.fabricantes.length * 105}px"><thead><tr><th>Vendedor</th>${m.fabricantes.map((f) => `<th class="num">${linkFab(f.cod, f.nome)}</th>`).join('')}<th class="num">Outros</th><th class="num">Total</th></tr></thead><tbody>
    ${m.linhas.map((l) => `<tr><th><a href="#vendedor-${encodeURIComponent(l.cod)}">${esc(l.nome)}</a> ${codV(l)}</th>${l.celulas.map((c, i) => cel(c, m.fabricantes[i].participacao, m.fabricantes[i].cod, l.cod)).join('')}<td class="num">${rsc(l.outros)}</td><td class="num b">${rsc(l.total)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Equipe</td>${m.fabricantes.map((f) => `<td class="num">${pc(f.participacao, 0)}</td>`).join('')}<td></td><td></td></tr></tfoot></table></div>` : '';
  const mpz = p.metasProduto || [];
  const secProd = mpz.length ? secaoMetasProduto(p) : '';
  return secProd + `<section class="card"><div class="cab"><h2>Vendas por fabricante</h2><span class="mut peq">Cobertura = clientes que compraram o fabricante ÷ clientes positivados no mês</span></div>${tabela}</section>
  <section class="card"><div class="cab"><h2>Cada vendedor por fabricante</h2><span class="mut peq">% das vendas do vendedor em cada fabricante · vermelho: bem abaixo da equipe · azul: acima · clique para ver os produtos</span></div>${matriz}</section>`;
}

function secaoMetasProduto(p) {
  const nomeV = new Map(p.vendedores.map((v) => [v.cod, v.guerra]));
  const cel = (r, m, pctv, fmt) => (m ? `<td class="num">${fmt(r)} <span class="mut">/ ${fmt(m)}</span><div class="mini"><div class="tr"><i style="width:${Math.min(100, (pctv || 0) * 100)}%;background:${(pctv || 0) >= (p.periodo.pctCiclo ?? p.periodo.pct) ? 'var(--blue)' : 'var(--orange)'}"></i></div><span>${pc(pctv, 0)}</span></div></td>` : `<td class="num mut">${fmt(r)}</td>`);
  return `<section class="card"><div class="cab"><h2>Metas de produto</h2><span class="mut peq">Realizado / meta do ciclo · azul: no ritmo (${pc(p.periodo.pctCiclo ?? p.periodo.pct, 0)} esperado até hoje) · laranja: abaixo</span></div>
    <div class="rolagem"><table class="t" style="min-width:1100px"><thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th class="num">Quantidade</th><th class="num">Valor</th><th class="num">Clientes</th><th>Situação</th><th>Quem vendeu</th></tr></thead><tbody>
    ${p.metasProduto.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante)}</td>
      ${cel(x.qtd, x.metaQtd, x.pctQtd, (v) => nf(v))}${cel(x.valor, x.metaVal, x.pctVal, (v) => rsc(v))}${cel(x.clientes, x.metaClientes, x.pctClientes, (v) => nf(v))}
      <td>${chipStatus(x.status, x.ritmo)}</td><td class="peq">${x.porVendedor.sort((a, b) => b.valor - a.valor).slice(0, 4).map((v) => `${esc(nomeV.get(v.cod) || v.cod)} ${nf(v.qtd)}`).join(' · ') || '—'}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}

// ============================================================ CLIENTES (geral e por vendedor)
const SIT_CLI = { positivado: ['Positivado', 'ok'], semCompraPeriodo: ['Ainda não comprou', ''], parado: ['Parado 31–90 dias', 'at'], inativo: ['Inativo +90 dias', 'cr'], nunca: ['Nunca comprou', 'cr'] };
const FILTROS_CLI = [['todos', 'Todos'], ['positivado', 'Positivados'], ['nao', 'Não compraram'], ['parado', 'Parados 31–90 dias'], ['inativo', 'Inativos +90 dias'], ['nunca', 'Nunca compraram'], ['recompra', 'Recompra atrasada'], ['recuperado', 'Recuperados'], ['perdido', 'Perdidos no período'], ['vencido', 'Com vencido']];
const passaSit = (x, f) => (f === 'todos' ? true : f === 'nao' ? x.situacao !== 'positivado' : f === 'vencido' ? x.vencido > 0 : f === 'recompra' ? x.recompraAtrasada : f === 'recuperado' ? x.recuperado : f === 'perdido' ? x.perdido : x.situacao === f);

async function telaClientes() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`clientes?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  PERS = !!r.periodo.personalizado;
  $('titulo').textContent = `Clientes · ${nomeEquipe()} · ${periodoTxt()}`;
  const g = r.geral;
  const st = { filtro: sessionStorage.getItem('cliFiltro') || 'todos', vend: sessionStorage.getItem('cliVend') || '', busca: '', ord: 'noPeriodo', dir: -1 };
  if (st.vend && !r.porVendedor.some((v) => v.cod === st.vend)) st.vend = '';
  const kpi = (f, rot, n, sub, cls = '') => `<button class="card kpi kpi-btn${st.filtro === f && !st.vend ? ' ativo' : ''}" data-kf="${f}"><span class="r">${rot}</span><span class="v ${cls}">${nf(n)}</span><span class="d">${sub}</span></button>`;
  const num = (n, f, v) => (n ? `<a role="button" tabindex="0" data-f="${f}" data-v="${esc(v)}">${nf(n)}</a>` : '<span class="mut">0</span>');
  C.innerHTML = `<section class="grid g-kpi">
      ${kpi('todos', 'Carteira da equipe', g.carteira, 'clientes vinculados aos vendedores')}
      ${kpi('positivado', `Positivados ${noP()}`, g.positivados, `${pc(g.positivacao)} da carteira · ${rsc(g.valor)}`, 'azul')}
      ${kpi('nao', `Não compraram ${noP()}`, g.naoCompraram, 'inclui parados e inativos')}
      ${kpi('parado', 'Parados', g.parados, 'última compra há 31 a 90 dias', 'lar')}
      ${kpi('inativo', 'Inativos', g.inativos, 'sem comprar há mais de 90 dias', 'verm')}
      ${kpi('nunca', 'Nunca compraram', g.nunca, 'sem compra registrada', 'verm')}
      ${kpi('recompra', 'Recompra atrasada', g.recompraAtrasada, 'passaram do intervalo normal de compra', 'lar')}
      ${kpi('recuperado', `Recuperados ${noP()}`, g.recuperados, 'voltaram depois de +90 dias parados', 'azul')}
      ${kpi('perdido', `Perdidos ${noP()}`, g.perdidos, 'passaram de 90 dias sem comprar agora', 'verm')}
    </section>
    <section class="card"><div class="cab"><h2>Por vendedor</h2><span class="mut peq">Clique num número para ver os clientes${r.foraCarteira ? ` · ${nf(r.foraCarteira)} clientes compraram mas não estão na carteira de nenhum vendedor` : ''}</span></div>
      <div class="rolagem"><table class="t" style="min-width:1100px"><thead><tr><th>Vendedor</th><th class="num">Carteira</th><th class="num">Positivados</th><th>Positivação</th><th class="num">Não compraram</th><th class="num">Parados</th><th class="num">Inativos</th><th class="num">Nunca</th><th class="num">Recuperados</th><th class="num">Perdidos</th><th class="num">Vendido ${noP()}</th></tr></thead><tbody>
      ${r.porVendedor.map((v) => `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th><td class="num">${num(v.carteira, 'todos', v.cod)}</td><td class="num">${num(v.positivados, 'positivado', v.cod)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${(v.positivacao || 0) * 100}%"></i></div><span>${pc(v.positivacao)}</span></div></td>
        <td class="num">${num(v.naoCompraram, 'nao', v.cod)}</td><td class="num">${num(v.parados, 'parado', v.cod)}</td><td class="num">${num(v.inativos, 'inativo', v.cod)}</td><td class="num">${num(v.nunca, 'nunca', v.cod)}</td><td class="num">${num(v.recuperados, 'recuperado', v.cod)}</td><td class="num">${num(v.perdidos, 'perdido', v.cod)}</td><td class="num">${rs(v.valor)}</td></tr>`).join('') || '<tr><td colspan="11" class="vazio">Nenhum vendedor com carteira.</td></tr>'}
      </tbody><tfoot><tr><td>Equipe</td><td class="num">${nf(g.carteira)}</td><td class="num">${nf(g.positivados)}</td><td>${pc(g.positivacao)}</td><td class="num">${nf(g.naoCompraram)}</td><td class="num">${nf(g.parados)}</td><td class="num">${nf(g.inativos)}</td><td class="num">${nf(g.nunca)}</td><td class="num">${nf(g.recuperados)}</td><td class="num">${nf(g.perdidos)}</td><td class="num">${rs(g.valor)}</td></tr></tfoot></table></div></section>
    <section class="card" id="listaCli"></section>`;

  const COLS = [['cod', 'Código'], ['nome', 'Cliente'], ['bairro', 'Bairro'], ['vendedorNome', 'Vendedor'], ['curva', 'Curva'], ['dias', 'Última compra', 1], ['noPeriodo', `Comprou ${noP()}`, 1], ['pedidos', 'Pedidos', 1], ['media3', 'Média mensal', 1], ['vencido', 'Vencido', 1], ['situacao', 'Situação']];
  const desenharLista = () => {
    const el = $('listaCli');
    const base0 = r.linhas.filter((x) => (!st.vend || x.vendedor === st.vend) && (!st.busca || `${x.cod} ${x.nome} ${x.razao} ${x.bairro} ${x.vendedorNome}`.toLowerCase().includes(st.busca)));
    const vis = base0.filter((x) => passaSit(x, st.filtro)).sort((a, b) => { const A = a[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15), B = b[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15); return (A > B ? 1 : A < B ? -1 : 0) * st.dir; });
    const MAX = 600;
    el.innerHTML = `<div class="cab"><h2>Clientes${st.vend ? ' de ' + esc((r.porVendedor.find((v) => v.cod === st.vend) || {}).nome || st.vend) : ' da equipe'}</h2><span class="mut peq">${nf(vis.length)} na lista · ${rsc(vis.reduce((a, x) => a + x.noPeriodo, 0))} ${noP()}</span></div>
      <div class="filtros-cart">${FILTROS_CLI.map(([k, t]) => `<button class="chip-f${st.filtro === k ? ' ativo' : ''}" data-fc="${k}">${t} <b>${nf(base0.filter((x) => passaSit(x, k)).length)}</b></button>`).join('')}
        <select id="cliVend" aria-label="Vendedor"><option value="">Todos os vendedores</option>${r.porVendedor.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.vend ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select>
        <input type="search" id="buscaCli" placeholder="Procurar cliente, código, bairro…" value="${esc(st.busca)}" aria-label="Procurar cliente"></div>
      <div class="rolagem" style="max-height:72vh"><table class="t" style="min-width:1250px"><thead><tr>${COLS.map(([k, t, n]) => `<th class="${n ? 'num' : ''} ordena" data-ord="${k}">${t}${st.ord === k ? (st.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead><tbody>
      ${vis.slice(0, MAX).map((x) => { const sc = SIT_CLI[x.situacao] || ['', '']; return `<tr><td class="cod">${esc(codM(x.cod))}</td><th><a href="#cliente-${encodeURIComponent(x.cod)}">${esc(x.nome)}</a>${x.bloqueado ? ' <span class="chip cr">bloqueado</span>' : ''}${x.novo ? ' <span class="chip ok">novo</span>' : ''}${x.recuperado ? ' <span class="chip ok">recuperado</span>' : ''}${x.perdido ? ' <span class="chip cr">perdido agora</span>' : ''}${x.recompraAtrasada ? ` <span class="chip at" title="Compra a cada ${x.intervalo} dias">recompra atrasada</span>` : ''}</th>
        <td>${esc(x.bairro)}</td><td><a href="#vendedor-${encodeURIComponent(x.vendedor)}">${esc(x.vendedorNome)}</a> <span class="cod-v">${esc(x.vendedorCodigo)}</span></td><td>${x.curva}</td>
        <td class="num ${x.dias === null ? 'mut' : x.dias > 90 ? 'verm b' : x.dias > 30 ? 'lar b' : ''}">${x.ultimo ? `${dt(x.ultimo)}/${x.ultimo.slice(2, 4)} · ${x.dias}d` : 'nunca'}</td>
        <td class="num ${x.noPeriodo ? 'b' : 'mut'}">${x.noPeriodo ? rs(x.noPeriodo) : '—'}</td><td class="num">${x.pedidos || '—'}</td><td class="num">${x.media3 ? rs(x.media3) : '—'}</td>
        <td class="num ${x.vencido ? 'verm b' : ''}">${x.vencido ? rs(x.vencido) : '—'}</td><td><span class="chip ${sc[1]}">${sc[0]}</span></td></tr>`; }).join('') || '<tr><td colspan="11" class="vazio">Nenhum cliente nesse filtro.</td></tr>'}
      </tbody></table></div>${vis.length > MAX ? `<p class="mut peq">Mostrando os primeiros ${MAX} de ${nf(vis.length)}. Use a busca ou escolha um vendedor para ver os outros.</p>` : ''}`;
    el.querySelectorAll('[data-fc]').forEach((b) => { b.onclick = () => { st.filtro = b.dataset.fc; sessionStorage.setItem('cliFiltro', st.filtro); desenharLista(); }; });
    el.querySelectorAll('[data-ord]').forEach((th) => { th.onclick = () => { if (st.ord === th.dataset.ord) st.dir = -st.dir; else { st.ord = th.dataset.ord; st.dir = ['cod', 'nome', 'bairro', 'vendedorNome', 'curva', 'situacao'].includes(st.ord) ? 1 : st.ord === 'dias' ? -1 : -1; } desenharLista(); }; });
    el.querySelector('#cliVend').onchange = (ev) => { st.vend = ev.target.value; sessionStorage.setItem('cliVend', st.vend); desenharLista(); };
    const bi = el.querySelector('#buscaCli'); bi.oninput = () => { st.busca = bi.value.trim().toLowerCase(); const pos = bi.selectionStart; desenharLista(); const n2 = el.querySelector('#buscaCli'); n2.focus(); n2.setSelectionRange(pos, pos); };
  };
  const irLista = () => $('listaCli').scrollIntoView({ behavior: 'smooth', block: 'start' });
  C.querySelectorAll('[data-kf]').forEach((b) => { b.onclick = () => { st.filtro = b.dataset.kf; st.vend = ''; sessionStorage.setItem('cliFiltro', st.filtro); sessionStorage.setItem('cliVend', ''); C.querySelectorAll('[data-kf]').forEach((x) => x.classList.toggle('ativo', x === b)); desenharLista(); irLista(); }; });
  C.querySelectorAll('[data-f]').forEach((a2) => { a2.onclick = () => { st.filtro = a2.dataset.f; st.vend = a2.dataset.v; sessionStorage.setItem('cliFiltro', st.filtro); sessionStorage.setItem('cliVend', st.vend); C.querySelectorAll('[data-kf]').forEach((x) => x.classList.remove('ativo')); desenharLista(); irLista(); }; });
  desenharLista();
  const pend = sessionStorage.getItem('cliIrLista'); if (pend) { sessionStorage.removeItem('cliIrLista'); setTimeout(irLista, 50); }
}

// ============================================================ FABRICANTE
async function telaFabricante(cod, vend) {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let f; try { f = await api(`fabricante/${encodeURIComponent(cod)}?${filtros()}${vend ? '&vendedor=' + encodeURIComponent(vend) : ''}`); } catch (e) { return falha(e); }
  aviso(f.modo);
  const r = f.resumo;
  PERS = !!(f.periodo && f.periodo.personalizado);
  $('titulo').textContent = `${f.vendedor ? `${f.nome} · ${f.vendedor.nome}` : f.nome} · ${periodoTxt()}`;
  const k = (rot, val, d, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v">${val}</span><span class="d ${cls}">${d}</span></div>`;
  const prodLinha = (x) => `<tr class="${x.vendido ? '' : 'apagado'}"><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${esc(x.categoria || '')}</td><td>${x.curva}</td><td class="num">${rs(x.vendido)}</td><td class="num">${pc(x.participacao)}</td>
    <td class="num">${nf(x.quantidade)}</td><td class="num">${x.precoMedio ? 'R$ ' + nf(x.precoMedio, 2) : '—'}</td><td class="num">${nf(x.clientes)}</td>
    <td class="num b ${x.variacao === null ? '' : x.variacao >= 0 ? 'azul' : x.variacao < -0.15 ? 'verm' : 'lar'}">${x.vendido ? var_(x.variacao) : 'parou'}</td><td class="num">${pc(x.margem)}</td>
    <td class="num">${x.estoque === null ? '—' : fEst(x) + (x.cobertura === null ? '' : ` <span class="mut peq">· ${nf(x.cobertura, 0)} dias</span>`)}</td><td><span class="chip ${x.situacao === 'Ok' ? 'ok' : x.situacao === 'Ruptura' ? 'cr' : 'at'}">${x.situacao}</span></td></tr>`;
  C.innerHTML = `<p style="margin:0"><a href="#painel">‹ Voltar ao painel</a>${f.vendedor ? ` · <a href="#vendedor-${encodeURIComponent(f.vendedor.cod)}">‹ Voltar para ${esc(f.vendedor.nome)}</a> · <a href="#fabricante-${encodeURIComponent(f.cod)}">Ver ${esc(f.nome)} da equipe toda</a>` : ''}</p>
  <section class="grid g-kpi">
    ${k(`Vendido ${noP()}`, rsc(r.vendido), `${pc(r.participacao)} das vendas ${f.vendedor ? 'dele' : 'da equipe'}`)}
    ${k(PERS ? 'Comparado à média' : 'Projeção do mês', rsc(r.projecao), `${var_(r.variacao)} vs. média dos 3 meses ${PERS ? 'no mesmo número de dias' : ''} (${rsc(r.media3)})`, r.variacao === null ? '' : r.variacao >= 0 ? 'azul' : 'lar')}
    ${k('Clientes que compraram', nf(r.clientes), `${pc(r.cobertura, 0)} dos clientes positivados`)}
    ${k('Produtos vendidos', nf(r.produtosVendidos), `${nf(r.pedidos)} pedidos`)}
    ${k('Margem', pc(r.margem), '')}
    ${r.meta ? k(f.vendedor ? 'Meta dele' : 'Meta da equipe', rs(r.meta), chipMeta(r)) : ''}
  </section>
  <section class="card"><div class="cab"><h2>Produtos ${esc(f.nome)}${f.vendedor ? ' vendidos por ' + esc(f.vendedor.nome) : ''}</h2><span class="mut peq">Vendidos ${noP()} ou nos 3 meses anteriores · em cinza: não venderam ${noP()}</span></div>
    <div class="rolagem"><table class="t" style="min-width:1100px"><thead><tr><th>Código</th><th>Descrição</th><th>Categoria</th><th>Curva</th><th class="num">Vendido</th><th class="num">% do fabricante</th><th class="num">Quantidade</th><th class="num">Preço médio</th><th class="num">Clientes</th><th class="num">vs. média 3m</th><th class="num">Margem</th><th class="num">Estoque</th><th>Situação</th></tr></thead>
    <tbody>${f.produtos.map(prodLinha).join('')}</tbody></table></div></section>
  <section class="linha">
    ${f.vendedores.length ? `<div class="card largo"><h2 style="margin-bottom:12px">Quem vendeu ${esc(f.nome)}</h2>
      <div class="rolagem"><table class="t" style="min-width:560px"><thead><tr><th>Vendedor</th><th class="num">Vendido</th><th class="num">% do fabricante</th><th class="num">Peso nas vendas dele</th><th class="num">Clientes</th><th class="num">Produtos</th></tr></thead><tbody>
      ${f.vendedores.map((x) => `<tr><th><a href="#fabricante-${encodeURIComponent(f.cod)}~${encodeURIComponent(x.cod)}">${esc(x.nome)}</a> ${codV(x)}</th><td class="num">${rs(x.vendido)}</td><td class="num">${pc(x.participacao)}</td><td class="num">${pc(x.pesoNoVendedor)}</td><td class="num">${nf(x.clientes)}</td><td class="num">${nf(x.produtos)}</td></tr>`).join('')}
      </tbody></table></div><p class="mut peq" style="margin:8px 0 0">Clique no vendedor para ver os produtos ${esc(f.nome)} que ele vendeu.</p></div>` : ''}
    <div class="card largo"><h2 style="margin-bottom:12px">Clientes que mais compraram</h2>
      <div class="rolagem"><table class="t" style="min-width:520px"><thead><tr><th>Cliente</th><th>Bairro</th><th class="num">Comprou</th><th class="num">Produtos</th>${f.vendedor ? '' : '<th>Vendedor</th>'}</tr></thead><tbody>
      ${f.clientes.map((x) => `<tr><th><a href="#cliente-${encodeURIComponent(x.cod)}">${esc(x.nome)}</a></th><td>${esc(x.bairro || '')}</td><td class="num">${rs(x.vendido)}</td><td class="num">${nf(x.produtos)}</td>${f.vendedor ? '' : `<td>${esc(x.vendedor)}</td>`}</tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhuma compra no mês.</td></tr>'}
      </tbody></table></div></div>
  </section>`;
}

// ============================================================ VENDEDOR
async function telaVendedor(cod) {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let v; try { v = await api(`vendedor/${encodeURIComponent(cod)}?${filtros()}`); } catch (e) { return falha(e); }
  aviso(v.modo);
  $('titulo').textContent = v.nome;
  const eq = v.equipe, per = v.periodo, m = v.metas || {};
  PERS = !!(per.personalizado || per.cicloDiferente);
  $('titulo').textContent = `${v.nome} (${v.codigo || v.cod}) · ${periodoTxt()}`;
  const k = (r, val, d, cls = '') => `<div class="card kpi"><span class="r">${r}</span><span class="v">${val}</span><span class="d ${cls}">${d}</span></div>`;
  const cats = v.categorias;
  const piores = cats.filter((c) => c.equipe - c.participacao > 0.02).sort((a, b) => (b.equipe - b.participacao) - (a.equipe - a.participacao));
  const pauta = [];
  if (v.semCompraTotal) pauta.push(['Recuperar os maiores parados', `Os 8 maiores clientes da carteira que ainda não compraram ${noP()} compravam ${rsc(v.semCompraValor)} por mês.`]);
  if (piores.length) pauta.push([`Levar ${piores.slice(0, 2).map((c) => c.nome.toLowerCase()).join(' e ')}`, piores.slice(0, 2).map((c) => `${c.nome}: ${pc(c.participacao, 0)} das vendas dele, contra ${pc(c.equipe, 0)} da equipe`).join('; ') + '.']);
  const opF = (v.fabricantes || []).filter((f) => f.oportunidade > 0).sort((a, b) => b.oportunidade - a.oportunidade);
  if (opF.length) pauta.push([`Puxar ${opF.slice(0, 2).map((f) => f.nome).join(' e ')}`, opF.slice(0, 2).map((f) => `${f.nome}: ${pc(f.participacao, 0)} das vendas dele, contra ${pc(f.equipe, 0)} da equipe (${rsc(f.oportunidade)} a mais no mês)`).join('; ') + '.']);
  const opP = (v.produtosFaltando || []).slice(0, 3);
  if (opP.length) pauta.push(['Positivar produtos da curva A', opP.map((x) => `${x.nome} (+${x.clientesAMais} clientes)`).join(', ') + '.']);
  if (v.pedidosAcimaPolitica) pauta.push(['Segurar o desconto', `${v.pedidosAcimaPolitica} pedidos acima do desconto máximo da operação (${rsc(v.descontoAlemPolitica)} a mais).`]);
  if (m.mix && v.mix < m.mix) pauta.push(['Aumentar o mix', `${nf(v.mix, 1)} itens por pedido contra meta de ${nf(m.mix, 1)}.`]);
  if (v.roteiroHoje) pauta.push(['Roteiro de hoje', `${v.roteiroHojeComPedido} de ${v.roteiroHoje} clientes do roteiro já com pedido.`]);
  C.innerHTML = `<p style="margin:0;display:flex;gap:14px;flex-wrap:wrap"><a href="#painel">‹ Voltar ao painel da equipe</a>${E.usuario && E.usuario.perfil === 'gerente' ? '<a role="button" tabindex="0" id="bTirarVend" class="verm" style="margin-left:auto;order:9" title="Para quem já saiu da empresa: some das listas do painel (dá para voltar em Configurações)">Saiu da empresa? Tirar da lista</a>' : ''}<a role="button" tabindex="0" id="irCarteira">Ver a carteira de clientes (${nf(v.carteiraLista)}) ›</a></p>
  <section class="card ritmo"><div class="frase"><span class="mut peq">${esc(v.nome)} · ${nf(v.carteiraLista)} clientes na carteira · ${PERS ? `período de ${brD(per.ini)} a ${brD(per.ate)} · ${per.nPassados} dias úteis` : `dia útil ${per.nPassados} de ${per.nMes}`}</span>
    <h2>${PERS ? (v.meta ? `Fez ${pc(v.pctMeta)} da meta do ciclo: ${rsc(v.realizado)} de ${rsc(v.meta)}. Média de ${rsc(v.mediaDia)} por dia útil.` : `Vendeu ${rsc(v.realizado)} no período (sem meta cadastrada).`) : v.meta ? `No passo atual fecha com ${rsc(v.projecao)} (${pc(v.pctProjecao)} da meta). Precisa de ${rsc(v.necessarioDia)} por dia útil; hoje faz ${rsc(v.mediaDia)}.` : `Projeção de fechamento: ${rsc(v.projecao)} (sem meta cadastrada).`}</h2>
    <div>${chipStatus(v.status, v.ritmo)}</div></div>
    <div class="barra"><div class="entre"><span>Realizado ${rsc(v.realizado)}${v.meta ? ' · ' + pc(v.pctMeta) : ''}</span><span>${v.meta ? (PERS ? 'Meta do ciclo ' : 'Meta ') + rsc(v.meta) : ''}</span></div>
    <div class="trilho"><i style="width:${Math.min(100, (v.pctMeta || 0) * 100)}%"></i>${PERS ? '' : `<b style="left:${per.pct * 100}%"></b>`}</div><div class="entre"><span>${PERS ? '' : `Esperado até hoje: ${pc(per.pct)}`}</span></div></div></section>
  <section class="grid g-kpi">
    ${k('Positivação', pc(v.positivacao), `${nf(v.positivados)} de ${nf(v.carteiraLista)} · equipe ${pc(eq.positivacao)}`, cor(v.positivacao >= eq.positivacao))}
    ${k('Ticket médio', rsc(v.ticket), `equipe ${rsc(eq.ticket)} · ${nf(v.qtdPedidos)} pedidos`, cor(v.ticket >= eq.ticket))}
    ${k('Mix por pedido', nf(v.mix, 1) + ' itens', `${m.mix ? 'meta ' + nf(m.mix, 1) + ' · ' : ''}equipe ${nf(eq.mix, 1)}`, cor(v.mix >= (m.mix || eq.mix)))}
    ${k('Margem', pc(v.margem), `${m.margem ? 'meta ' + nf(m.margem, 1) + '% · ' : ''}equipe ${pc(eq.margem)}`, cor(v.margem >= (m.margem ? m.margem / 100 : eq.margem)))}
    ${k('Desconto médio', pc(v.desconto), `${v.pedidosAcimaPolitica} pedidos acima da política`, v.pedidosAcimaPolitica ? 'verm' : '')}
    ${k('Prazo médio', nf(v.prazo, 0) + ' dias', 'ponderado pelo valor')}
    ${PERS ? k('Comissão no período', rsc(v.comissao), '') : k('Comissão projetada', rsc(v.comissaoProjetada), `até hoje ${rsc(v.comissao)}`)}
    ${k('Títulos vencidos', rsc(v.financeiro.vencido), `em aberto ${rsc(v.financeiro.emAberto)}`, v.financeiro.vencido ? 'lar' : '')}
  </section>
  ${pauta.length ? `<section class="card" style="border:2px solid var(--ink)"><h2 style="margin-bottom:12px">Roteiro para a conversa com ${esc(v.guerra)}</h2><div class="pauta">${pauta.map(([t, d], i) => `<div><b>${i + 1}. ${esc(t)}</b><span class="mut">${esc(d)}</span></div>`).join('')}</div></section>` : ''}
  <section class="linha empilha"><div class="card largo"><div class="cab"><h2>Clientes da carteira que ainda não compraram ${noP()}</h2><span class="mut peq">${nf(v.semCompraTotal)} clientes · os maiores pela média de compra</span></div>
    <div class="rolagem"><table class="t" style="min-width:620px"><thead><tr><th>Cliente</th><th>Bairro</th><th>Última compra</th><th class="num">Média mensal</th><th>Roteiro hoje</th></tr></thead><tbody>
    ${v.semCompra.map((c) => `<tr><th><a href="#cliente-${encodeURIComponent(c.cod)}">${esc(c.nome)}</a></th><td>${esc(c.bairro)}</td><td class="${c.dias > 60 ? 'verm b' : c.dias > 30 ? 'lar b' : ''}">${c.dias !== null ? 'há ' + c.dias + ' dias' : 'nunca'}</td><td class="num">${rs(c.media3)}</td><td>${c.roteiroHoje ? 'sim' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Todos já compraram.</td></tr>'}
    </tbody></table></div></div>
    <div class="card"><h2 style="margin-bottom:4px">Venda por categoria</h2><p class="mut peq" style="margin:0 0 10px">Participação nas vendas · azul = ${esc(v.guerra)}, cinza = equipe</p>
    ${cats.map((c) => `<div style="margin-bottom:9px"><div class="par" style="padding:0 0 3px"><span>${esc(c.nome)}</span><b class="${c.equipe - c.participacao > 0.02 ? 'verm' : ''}">${pc(c.participacao, 0)} · equipe ${pc(c.equipe, 0)}</b></div><div class="mini"><div class="tr" style="height:8px"><i style="height:8px;width:${c.participacao * 100}%"></i></div></div><div style="height:4px;width:${c.equipe * 100}%;background:#A8B0BC;border-radius:2px;margin-top:3px"></div></div>`).join('')}
    <div class="b" style="margin:14px 0 6px">Últimos 6 meses${v.seisMeses.some((s) => s.pct !== null) ? ' (% da meta)' : ''}</div>
    <div class="cols" style="grid-template-columns:repeat(6,minmax(0,1fr));height:120px;padding-top:8px">${(() => { const mx = Math.max(1, ...v.seisMeses.map((s) => s.pct !== null ? s.pct : s.valor)) * 1.05; return v.seisMeses.map((s) => `<div class="col"><i class="${s.projetado ? 'proj' : ''}" style="height:${(s.pct !== null ? s.pct : s.valor) / mx * 100}%;background:${s.projetado ? '#fff' : 'var(--blueM)'}"></i></div>`).join(''); })()}</div>
    <div class="rot" style="grid-template-columns:repeat(6,minmax(0,1fr))">${v.seisMeses.map((s) => `<span>${MESES[Number(s.mes.slice(5)) - 1]} ${s.pct !== null ? pc(s.pct, 0) : rsc(s.valor)}</span>`).join('')}</div></div></section>
  <section class="card" id="secCarteira"></section>
  ${secaoFabVendedor(v)}
  ${secaoMetasProdVendedor(v)}
  ${secaoProdVendedor(v)}
  <section class="linha"><div class="card largo"><h2 style="margin-bottom:12px">Pedidos recentes</h2>
    <div class="rolagem"><table class="t" style="min-width:620px"><thead><tr><th>Pedido</th><th>Cliente</th><th>Data</th><th class="num">Valor</th><th class="num">Desconto</th><th>Situação</th></tr></thead><tbody>
    ${v.pedidos.map((x) => `<tr><th>${esc(x.n)}</th><td><a href="#cliente-${encodeURIComponent(x.cliente)}">${esc(x.nome)}</a></td><td>${dt(x.data)}</td><td class="num">${rs(x.valor)}</td><td class="num">${pc(x.desconto)}</td><td><span class="chip ${chipSit(x.situacao)}">${esc(x.situacao)}${x.nf ? ` <span class="mut">NF ${esc(x.nf)}</span>` : ''}</span></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Sem pedidos no mês.</td></tr>'}
    </tbody></table></div></div>
    <div class="card"><h2 style="margin-bottom:12px">Roteiro de hoje</h2>${v.roteiroHojeLista.length ? v.roteiroHojeLista.map((c) => `<div class="par"><span>${esc(c.seq)}. <a href="#cliente-${encodeURIComponent(c.cod)}">${esc(c.nome)}</a></span></div>`).join('') : '<div class="vazio">Nenhum cliente no roteiro de hoje.</div>'}
    <div class="b" style="margin:14px 0 6px">Clientes novos e reativados ${noP()}</div><div class="par"><span>Novos</span><b>${v.novos}${m.novos ? ' de ' + m.novos : ''}</b></div><div class="par"><span>Reativados (90+ dias parados)</span><b>${v.reativados}</b></div></div></section>`;
  desenharCarteira(v);
  $('irCarteira').onclick = () => $('secCarteira').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if ($('bTirarVend')) $('bTirarVend').onclick = async () => {
    if (!confirm(`Tirar ${v.nome} da lista de vendedores?\n\nEle some do painel, das metas e dos rankings em todas as bases. As vendas que ele fez continuam no total da equipe. Para voltar: Configurações → Vendedores na lista.`)) return;
    try { await api('equipe/ocultos', { cod: v.cod, ocultar: true }); location.hash = '#painel'; } catch (e) { alert(e.message); }
  };
  if (sessionStorage.getItem('abrirCarteira') === '1') { sessionStorage.removeItem('abrirCarteira'); setTimeout(() => $('secCarteira').scrollIntoView({ block: 'start' }), 50); }
  // plano de ação deste vendedor
  C.insertAdjacentHTML('beforeend', '<section class="card" id="vdAcoes"><div class="carregando">Lendo o plano de ação…</div></section>');
  const carregarAcoes = async () => {
    let ra; try { ra = await api(`acoes?vendedor=${encodeURIComponent(v.cod)}&${filtros()}`); } catch (e) { $('vdAcoes').innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
    const abertas = ra.acoes.filter((a) => a.status === 'aberta');
    $('vdAcoes').innerHTML = `<div class="cab"><h2>Plano de ação com ${esc(v.nome.split(' ')[0])}</h2><span class="mut peq">${abertas.length} em aberto${abertas.some((a) => a.vencida) ? ` · <span class="verm b">${abertas.filter((a) => a.vencida).length} vencidas</span>` : ''}</span><button id="vdNovaAcao">+ Nova ação</button></div>
      <div id="vdFormAcao"></div><div class="acoes">${ra.acoes.slice(0, 12).map(cardAcao).join('') || '<div class="vazio">Nada combinado ainda.</div>'}</div>`;
    ligarAcoes($('vdAcoes'), ra.acoes, carregarAcoes);
    $('vdNovaAcao').onclick = () => formAcao($('vdFormAcao'), ra, v.cod, carregarAcoes);
  };
  carregarAcoes();
}

function secaoFabVendedor(v) {
  if (!v.fabricantes || !v.fabricantes.length) return '';
  const oport = v.fabricantes.filter((f) => f.oportunidade > 0).sort((a, b) => b.oportunidade - a.oportunidade);
  return `<section class="card"><div class="cab"><h2>Fabricantes: ${esc(v.guerra)} × equipe</h2><span class="mut peq">${oport.length ? `Se vendesse na proporção da equipe: ${oport.slice(0, 3).map((f) => `${esc(f.nome)} +${rsc(f.oportunidade)}`).join(' · ')}` : 'Na proporção da equipe em todos os fabricantes'}</span></div>
    <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Fabricante</th><th class="num">Vendido</th><th class="num">% dele</th><th class="num">% equipe</th><th class="num">Diferença</th><th class="num">Clientes</th><th class="num">Cobertura dele</th><th class="num">Cobertura equipe</th><th class="num">vs. média 3m dele</th><th class="num">Oportunidade</th><th class="num">Meta dele</th><th>Atingido</th></tr></thead><tbody>
    ${v.fabricantes.map((f) => { const d = f.participacao - f.equipe; return `<tr><th>${linkFab(f.cod, f.nome, v.cod)}</th><td class="num">${rs(f.realizado)}</td><td class="num">${pc(f.participacao)}</td><td class="num">${pc(f.equipe)}</td>
      <td class="num b ${d < -0.02 ? 'verm' : d > 0.02 ? 'azul' : ''}">${d >= 0 ? '+' : '−'}${nf(Math.abs(d) * 100, 1)} p.p.</td><td class="num">${nf(f.clientes)}</td>
      <td class="num ${f.cobertura < f.coberturaEquipe - 0.05 ? 'lar b' : ''}">${pc(f.cobertura, 0)}</td><td class="num">${pc(f.coberturaEquipe, 0)}</td>
      <td class="num ${f.variacao === null ? '' : f.variacao >= 0 ? 'azul' : f.variacao < -0.15 ? 'verm b' : 'lar'}">${var_(f.variacao)}</td><td class="num">${f.oportunidade > 0 ? rs(f.oportunidade) : '—'}</td><td class="num">${f.meta ? rs(f.meta) : '—'}</td><td>${chipMeta(f)}</td></tr>`; }).join('')}
    </tbody></table></div></section>`;
}
function desenharCarteira(v) {
  const el = $('secCarteira'); if (!el) return;
  const l = v.carteira || [];
  const st = { filtro: sessionStorage.getItem('filtroCarteira') || 'todos', busca: '', ord: 'noPeriodo', dir: -1 };
  const FILTROS = [['todos', 'Todos'], ['compraram', `Compraram ${noP()}`], ['nao', `Não compraram ${noP()}`], ['vencido', 'Com título vencido'], ['roteiro', 'Roteiro de hoje'], ['bloq', 'Bloqueados']];
  const passa = (x) => (st.filtro === 'compraram' ? x.noPeriodo > 0 : st.filtro === 'nao' ? !x.noPeriodo : st.filtro === 'vencido' ? x.vencido > 0 : st.filtro === 'roteiro' ? !!x.roteiroHoje : st.filtro === 'bloq' ? x.bloqueado : true)
    && (!st.busca || `${x.cod} ${x.nome} ${x.razao} ${x.bairro}`.toLowerCase().includes(st.busca));
  const COLS = [['cod', 'Código'], ['nome', 'Cliente'], ['bairro', 'Bairro'], ['curva', 'Curva'], ['dias', 'Última compra', 1], ['noPeriodo', `Comprou ${noP()}`, 1], ['pedidos', 'Pedidos', 1], ['media3', 'Média mensal', 1], ['emAberto', 'Em aberto', 1], ['vencido', 'Vencido', 1], ['sit', 'Situação']];
  const desenhar = () => {
    const vis = l.filter(passa).sort((a, b) => { const A = a[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15), B = b[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15); return (A > B ? 1 : A < B ? -1 : 0) * st.dir; });
    const cont = (f) => l.filter((x) => (f === 'compraram' ? x.noPeriodo > 0 : f === 'nao' ? !x.noPeriodo : f === 'vencido' ? x.vencido > 0 : f === 'roteiro' ? !!x.roteiroHoje : f === 'bloq' ? x.bloqueado : true)).length;
    el.innerHTML = `<div class="cab"><h2>Carteira de clientes de ${esc(v.guerra)}</h2><span class="mut peq">${nf(l.length)} clientes vinculados · ${nf(vis.length)} na lista · somado na lista: ${rsc(vis.reduce((a, x) => a + x.noPeriodo, 0))} ${noP()}</span></div>
      <div class="filtros-cart">${FILTROS.map(([k, t]) => `<button class="chip-f${st.filtro === k ? ' ativo' : ''}" data-fc="${k}">${t} <b>${nf(cont(k))}</b></button>`).join('')}
        <input type="search" id="buscaCart" placeholder="Procurar cliente, código ou bairro…" value="${esc(st.busca)}" aria-label="Procurar cliente"></div>
      <div class="rolagem" style="max-height:70vh"><table class="t" style="min-width:1150px"><thead><tr>${COLS.map(([k, t, n]) => `<th class="${n ? 'num' : ''} ordena" data-ord="${k}" title="Ordenar">${t}${st.ord === k ? (st.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead><tbody>
      ${vis.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th><a href="#cliente-${encodeURIComponent(x.cod)}">${esc(x.nome)}</a>${x.razao && x.razao !== x.nome ? `<div class="peq mut">${esc(x.razao)}</div>` : ''}</th><td>${esc(x.bairro)}</td><td>${x.curva}</td>
        <td class="num ${x.dias === null ? 'mut' : x.dias > 60 ? 'verm b' : x.dias > 30 ? 'lar b' : ''}">${x.ultimo ? `${dt(x.ultimo)}/${x.ultimo.slice(2, 4)} · ${x.dias}d` : 'nunca comprou'}</td>
        <td class="num ${x.noPeriodo ? 'b' : 'mut'}">${x.noPeriodo ? rs(x.noPeriodo) : '—'}</td><td class="num">${x.pedidos || '—'}</td><td class="num">${x.media3 ? rs(x.media3) : '—'}</td>
        <td class="num">${x.emAberto ? rs(x.emAberto) : '—'}</td><td class="num ${x.vencido ? 'verm b' : ''}">${x.vencido ? rs(x.vencido) : '—'}</td>
        <td>${[x.bloqueado ? '<span class="chip cr">bloqueado</span>' : '', x.novo ? '<span class="chip ok">novo</span>' : '', x.roteiroHoje ? `<span class="chip">roteiro hoje · ${esc(x.roteiroHoje)}</span>` : ''].join(' ')}</td></tr>`).join('') || '<tr><td colspan="11" class="vazio">Nenhum cliente nesse filtro.</td></tr>'}
      </tbody></table></div>`;
    el.querySelectorAll('[data-fc]').forEach((b) => { b.onclick = () => { st.filtro = b.dataset.fc; sessionStorage.setItem('filtroCarteira', st.filtro); desenhar(); }; });
    el.querySelectorAll('[data-ord]').forEach((th) => { th.onclick = () => { if (st.ord === th.dataset.ord) st.dir = -st.dir; else { st.ord = th.dataset.ord; st.dir = ['cod', 'nome', 'bairro', 'curva', 'dias'].includes(st.ord) ? 1 : -1; } desenhar(); }; });
    const bi = el.querySelector('#buscaCart'); bi.oninput = () => { st.busca = bi.value.trim().toLowerCase(); const pos = bi.selectionStart; desenhar(); const n = el.querySelector('#buscaCart'); n.focus(); n.setSelectionRange(pos, pos); };
  };
  desenhar();
}
function secaoMetasProdVendedor(v) {
  const l = v.metasProdutoDele || [];
  if (!l.length) return '';
  const cel = (r, m, pctv, fmt) => (m ? `<td class="num">${fmt(r)} <span class="mut">/ ${fmt(m)}</span><div class="mini"><div class="tr"><i style="width:${Math.min(100, (pctv || 0) * 100)}%;background:${(pctv || 0) >= (v.periodo.pctCiclo ?? v.periodo.pct) ? 'var(--blue)' : 'var(--orange)'}"></i></div><span>${pc(pctv, 0)}</span></div></td>` : `<td class="num mut">${fmt(r)}</td>`);
  return `<section class="card"><div class="cab"><h2>Metas de produto de ${esc(v.guerra)}</h2><span class="mut peq">Realizado / meta · azul: no ritmo · laranja: abaixo</span></div>
    <div class="rolagem"><table class="t" style="min-width:820px"><thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th class="num">Quantidade</th><th class="num">Valor</th><th class="num">Clientes</th><th>Situação</th></tr></thead><tbody>
    ${l.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante, v.cod)}</td>${cel(x.qtd, x.metaQtd, x.pctQtd, (n) => nf(n))}${cel(x.valor, x.metaVal, x.pctVal, (n) => rsc(n))}<td class="num">${nf(x.clientes)}</td><td>${chipStatus(x.status, x.ritmo)}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}
function secaoProdVendedor(v) {
  const top = v.produtosTop || [], falt = v.produtosFaltando || [];
  if (!top.length && !falt.length) return '';
  return `<section class="linha"><div class="card largo"><h2 style="margin-bottom:12px">Produtos que ${esc(v.guerra)} mais vende</h2>
    <div class="rolagem"><table class="t" style="min-width:640px"><thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th>Curva</th><th class="num">Vendido</th><th class="num">% dele</th><th class="num">Clientes</th><th class="num">vs. média 3m</th></tr></thead><tbody>
    ${top.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante, v.cod)}</td><td>${x.curva}</td><td class="num">${rs(x.vendido)}</td><td class="num">${pc(x.participacao)}</td><td class="num">${nf(x.clientes)}</td><td class="num ${x.variacao === null ? '' : x.variacao >= 0 ? 'azul' : 'verm'}">${var_(x.variacao)}</td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="card largo"><h2 style="margin-bottom:4px">Produtos da curva A para ele trabalhar</h2><p class="mut peq" style="margin:0 0 10px">Curva A da equipe com menos clientes dele comprando do que a média · "+ clientes" = quantos a mais para chegar na equipe</p>
    <div class="rolagem"><table class="t" style="min-width:640px"><thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th class="num">Clientes dele</th><th class="num">Cobertura</th><th class="num">Equipe</th><th class="num">+ clientes</th><th>Estoque</th></tr></thead><tbody>
    ${falt.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante, v.cod)}</td><td class="num">${nf(x.clientes)}</td><td class="num lar b">${pc(x.cobertura, 0)}</td><td class="num">${pc(x.coberturaEquipe, 0)}</td><td class="num b">+${x.clientesAMais}</td><td><span class="chip ${x.situacao === 'Ok' ? 'ok' : x.situacao === 'Ruptura' ? 'cr' : 'at'}">${x.situacao}</span></td></tr>`).join('') || '<tr><td colspan="8" class="vazio">Cobertura igual ou acima da equipe em toda a curva A.</td></tr>'}
    </tbody></table></div></div></section>`;
}

// ============================================================ CLIENTE
async function telaCliente(cod) {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let c; try { c = await api(`cliente/${encodeURIComponent(cod)}?${filtros()}`); } catch (e) { return falha(e); }
  aviso(c.modo);
  PERS = !!(c.periodo && c.periodo.personalizado);
  $('titulo').textContent = c.nome;
  const k = (r, val, d, cls = '') => `<div class="card kpi"><span class="r">${r}</span><span class="v">${val}</span><span class="d ${cls}">${d}</span></div>`;
  const mx = Math.max(1, ...c.doze.map((x) => x.valor)) * 1.05;
  const venc = c.titulos.filter((t) => t.vencido);
  const pauta = [];
  if (c.variacao !== null && c.variacao < -0.2) pauta.push(['Entender a queda', `${PERS ? 'Compras no período' : 'Projeção do mês'} ${var_(c.variacao)} contra a média dos últimos 3 meses (${rsc(c.media3)}).`]);
  if (c.parou.length) pauta.push(['Retomar o que parou de comprar', c.parou.slice(0, 3).map((p) => `${p.nome} (${rsc(p.mensal)}/mês${p.ruptura ? ', em ruptura aqui' : ''})`).join('; ') + '.']);
  if (venc.length) pauta.push(['Resolver os títulos vencidos', `${venc.length} título${venc.length > 1 ? 's' : ''} vencido${venc.length > 1 ? 's' : ''}: ${rsc(c.vencido)}. O mais antigo há ${Math.max(...venc.map((t) => t.dias))} dias.`]);
  if (c.recompra && c.recompra.atrasado) pauta.push(['Recompra atrasada', `Costuma comprar a cada ${c.recompra.intervalo} dias e já faz ${c.recompra.dias}. Devia ter comprado em ${dt(c.recompra.prevista)}.`]);
  if (c.sugestoes && c.sugestoes.length) pauta.push(['Oferecer o que os parecidos compram', c.sugestoes.slice(0, 4).map((x) => `${x.nome} (${pc(x.penetracao, 0)} dos clientes parecidos)`).join('; ') + '.']);
  if (c.oportunidade > 100) pauta.push(['Ampliar categorias', `Se comprasse cada categoria na proporção da equipe, seriam cerca de ${rsc(c.oportunidade)} a mais por mês.`]);
  C.innerHTML = `<p style="margin:0"><a href="#painel">‹ Voltar ao painel</a></p>
  <section class="card"><span class="mut peq">${esc([c.razao, c.bairro, c.desde ? 'cliente desde ' + c.desde.slice(0, 4) : '', 'vendedor ' + (c.vendedores.join(', ') || '—'), c.telefone].filter(Boolean).join(' · '))}</span>
    <h2 style="font-size:22px;margin-top:4px">${c.frequencia ? `Compra a cada ${c.frequencia} dias, em média ${rsc(c.media3)} por mês.` : `Média de ${rsc(c.media3)} por mês.`} ${c.ultimo ? `Último pedido em ${dt(c.ultimo)}.` : 'Sem compras nos últimos 12 meses.'} ${c.variacao !== null ? (PERS ? `No período: ${rsc(c.noMes)} (${var_(c.variacao)} vs. a média).` : `Projeção do mês: ${rsc(c.projecao)} (${var_(c.variacao)}).`) : ''}</h2>
    ${c.bloqueio ? `<p class="verm b" style="margin:6px 0 0">Cliente com bloqueio de venda (código ${esc(c.bloqueio)}).</p>` : ''}</section>
  <section class="grid g-kpi">
    ${k('Média dos últimos 3 meses', rsc(c.media3), 'por mês')}
    ${k(PERS ? 'No período' : 'Neste mês', rsc(c.noMes), `${PERS ? 'vs. média no mesmo número de dias' : 'projeção ' + rsc(c.projecao)} · ${var_(c.variacao)}`, c.variacao !== null && c.variacao < -0.2 ? 'verm' : '')}
    ${k('Ticket médio', rsc(c.ticket), `mix de ${nf(c.mix, 0)} itens por pedido`)}
    ${k('Crédito usado', pc(c.pctCredito, 0), `${rsc(c.emAberto)} de ${rsc(c.limite)}`, c.pctCredito > 0.9 ? 'verm' : '')}
    ${k('Vencido', rsc(c.vencido), `${venc.length} título${venc.length === 1 ? '' : 's'}`, c.vencido ? 'verm' : '')}
    ${k('Prazo padrão', c.prazoPadrao ? c.prazoPadrao + ' dias' : '—', `desconto médio ${pc(c.desconto)}`)}
  </section>
  <section class="card" id="cliPeriodo"></section>
  ${pauta.length ? `<section class="card" style="border:2px solid var(--ink)"><h2 style="margin-bottom:12px">Pauta para a próxima visita</h2><div class="pauta">${pauta.map(([t, d], i) => `<div><b>${i + 1}. ${esc(t)}</b><span class="mut">${esc(d)}</span></div>`).join('')}</div></section>` : ''}
  <section class="linha"><div class="card largo"><h2 style="margin-bottom:12px">Compras nos últimos 12 meses</h2>
    <div class="cols" style="grid-template-columns:repeat(12,minmax(0,1fr));height:180px">${c.doze.map((x) => `<div class="col"><i class="${x.projetado ? 'proj' : ''}" style="height:${x.valor / mx * 100}%;background:${x.projetado ? '#fff' : 'var(--blueM)'}" title="${rsc(x.valor)}"></i></div>`).join('')}</div>
    <div class="rot" style="grid-template-columns:repeat(12,minmax(0,1fr))">${c.doze.map((x) => `<span>${MESES[Number(x.mes.slice(5)) - 1]}</span>`).join('')}</div>
    <p class="mut peq" style="margin:8px 0 0">Mês atual projetado (tracejado). Mais comprados nos últimos 3 meses: ${esc(c.maisComprados.join(', ') || '—')}.</p></div>
    <div class="card"><h2 style="margin-bottom:4px">O que compra e o que não compra</h2><p class="mut peq" style="margin:0 0 10px">Participação nas compras de 12 meses · cinza = média da equipe</p>
    ${c.categorias.map((x) => `<div style="margin-bottom:9px"><div class="par" style="padding:0 0 3px"><span>${esc(x.nome)}</span><b class="${x.equipe - x.participacao > 0.03 ? 'verm' : ''}">${x.participacao ? pc(x.participacao, 0) : 'não compra'} · equipe ${pc(x.equipe, 0)}</b></div><div class="mini"><div class="tr" style="height:8px"><i style="height:8px;width:${x.participacao * 100}%"></i></div></div><div style="height:4px;width:${x.equipe * 100}%;background:#A8B0BC;border-radius:2px;margin-top:3px"></div></div>`).join('')}
    ${c.oportunidade > 100 ? `<p style="background:var(--blueL);border-radius:8px;padding:10px;margin:8px 0 0"><b>Oportunidade:</b> cerca de ${rsc(c.oportunidade)} a mais por mês.</p>` : ''}</div></section>
  <section class="linha"><div class="card"><h2 style="margin-bottom:6px">Ritmo de compra</h2>
    ${c.recompra ? `<div class="n2" style="margin:8px 0 10px"><div><span class="v">${nf(c.recompra.intervalo)} dias</span><span class="r">intervalo normal entre pedidos</span></div><div><span class="v ${c.recompra.atrasado ? 'verm' : c.recompra.atraso > 0 ? 'lar' : 'azul'}">${c.recompra.atrasado ? 'Atrasado' : c.recompra.atraso > 0 ? 'No limite' : 'Em dia'}</span><span class="r">${c.recompra.dias} dias desde o último pedido</span></div></div>
      <p class="peq" style="margin:0">Próxima compra prevista: <b>${dt(c.recompra.prevista)}</b>${c.recompra.atrasado ? ` · <span class="verm b">${c.recompra.atraso} dias de atraso</span>` : ''}.</p>` : '<p class="mut">Poucos pedidos para calcular o ritmo (precisa de 3 ou mais).</p>'}</div>
    <div class="card largo"><h2 style="margin-bottom:4px">Oportunidade: o que os clientes parecidos compram e ele não</h2><p class="mut peq" style="margin:0 0 10px">Clientes que compram entre metade e o dobro do que ele compra · produtos que ele não levou nos últimos 90 dias</p>
    ${c.sugestoes && c.sugestoes.length ? `<div class="rolagem"><table class="t" style="min-width:640px"><thead><tr><th>Produto</th><th>Fabricante</th><th class="num">Parecidos que compram</th><th class="num">Compram por mês</th><th class="num">Estoque</th></tr></thead><tbody>
      ${c.sugestoes.map((x) => `<tr><th><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}</th><td>${esc(x.fabricanteNome)}</td><td class="num"><div class="mini"><div class="tr"><i style="width:${x.penetracao * 100}%"></i></div><span>${pc(x.penetracao, 0)}</span></div></td><td class="num">${rs(x.mensalMedio)}</td><td class="num ${x.estoque !== null && x.estoque <= 0 ? 'verm b' : ''}">${fEst(x)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="mut">Sem sugestão: ele já compra o que os clientes parecidos compram.</p>'}</div></section>
  <section class="linha"><div class="card"><h2 style="margin-bottom:12px">Produtos que parou de comprar</h2>
    <div class="rolagem"><table class="t" style="min-width:460px"><thead><tr><th>Código</th><th>Descrição</th><th class="num">Média por mês</th><th>Última vez</th><th></th></tr></thead><tbody>
    ${c.parou.map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td class="num">${rs(x.mensal)}</td><td>há ${x.dias} dias</td><td>${x.ruptura ? '<span class="chip cr">nossa ruptura</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhum produto frequente parado.</td></tr>'}
    </tbody></table></div></div>
    <div class="card"><h2 style="margin-bottom:4px">Últimos pedidos</h2><p class="mut peq" style="margin:0 0 10px">Clique no pedido para ver os itens</p>
    <div class="rolagem"><table class="t" style="min-width:460px"><thead><tr><th>Pedido</th><th>Data</th><th class="num">Valor</th><th class="num">Itens</th><th>Condição</th><th>Situação</th></tr></thead><tbody>
    ${c.pedidos.map((x, i) => `<tr class="clicavel" data-ped="${i}" title="Ver os itens do pedido"><th><span class="lk-ped">${esc(x.n)}</span></th><td>${dt(x.data)}</td><td class="num">${rs(x.valor)}</td><td class="num">${x.itens}</td><td>${esc(x.condicao)}</td><td>${x.situacao ? `<span class="chip ${chipSit(x.situacao)}">${esc(x.situacao)}</span>${x.nf ? ` <span class="mut peq">NF ${esc(x.nf)}</span>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Sem pedidos.</td></tr>'}
    </tbody></table></div></div>
    <div class="card"><h2 style="margin-bottom:12px">Títulos em aberto</h2>
    <div class="rolagem"><table class="t" style="min-width:420px"><thead><tr><th>Documento</th><th>Vencimento</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody>
    ${c.titulos.map((t) => `<tr><th>${esc(t.doc || t.nf)}</th><td>${dt(t.dv)}/${t.dv.slice(2, 4)}</td><td class="num">${rs(t.val)}</td><td>${t.vencido ? `<span class="chip cr">vencido há ${t.dias} dias</span>` : '<span class="chip">a vencer</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhum título em aberto.</td></tr>'}
    </tbody></table></div></div></section>`;
  desenharPeriodoCliente(c);
  C.querySelectorAll('[data-ped]').forEach((tr) => { tr.onclick = () => abrirItensPedido(c.pedidos[Number(tr.dataset.ped)], c.nome); });
}
// ---- cliente: resumo do que comprou no período / ciclo
function desenharPeriodoCliente(c) {
  const el = $('cliPeriodo'), R = c.resumoPeriodo; if (!el || !R) return;
  const per = c.periodo || {}, quando = `${dt(per.ini)} a ${dt(per.ate)}`;
  if (!R.valor) { el.innerHTML = `<h2 style="margin-bottom:4px">O que comprou no período</h2><p class="mut" style="margin:0">Nenhuma compra de ${quando}.</p>`; return; }
  const mx = Math.max(...R.porFabricante.map((f) => f.val), 1);
  el.innerHTML = `<div class="cab"><h2>O que comprou no período <span class="mut peq" style="font-weight:400">${quando}${$('selCiclo') && $('selCiclo').value ? ' · ciclo ' + esc($('selCiclo').selectedOptions[0].textContent.replace(' · atual', '')) : ''}</span></h2></div>
    <div class="n3" style="margin:6px 0 14px"><div><span class="r">Comprou</span><span class="v">${rsc(R.valor)}</span></div><div><span class="r">Pedidos</span><span class="v">${nf(R.pedidos)}</span></div>
      <div><span class="r">Produtos diferentes</span><span class="v">${nf(R.produtos)}</span></div><div><span class="r">Ticket médio</span><span class="v">${rsc(div0(R.valor, R.pedidos))}</span></div><div><span class="r">Desconto</span><span class="v">${rsc(R.desconto)}</span></div></div>
    <div class="cli-per">
      <div id="cliPerProd"></div>
      <div><h3 style="margin:0 0 8px;font-size:14px">Por fabricante</h3>${R.porFabricante.map((f) => `<div style="margin-bottom:8px"><div class="par" style="padding:0 0 3px"><span>${esc(f.nome)}</span><b>${rs(f.val)} · ${pc(f.part, 0)}</b></div><div class="mini"><div class="tr"><i style="width:${f.val / mx * 100}%"></i></div></div></div>`).join('')}</div>
    </div>`;
  tabelaOrd($('cliPerProd'), 'Produtos', [
    { k: 'nome', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}`, txt: (x) => `${x.cod} ${x.nome} ${x.fab}` },
    { k: 'fab', t: 'Fabricante', h: (x) => esc(x.fab) },
    { k: 'q', t: 'Quantidade', num: true, h: (x) => `${nf(x.q)} ${esc(x.un)}` },
    { k: 'val', t: 'Valor', num: true, h: (x) => rs(x.val) },
    { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) },
  ], R.porProduto, { ord: 'val' });
}
// ---- itens de um pedido (janela)
function abrirItensPedido(p, cliente) {
  if (!p) return;
  const L = p.linhas || [], tot = L.reduce((a, x) => a + x.val, 0), des = L.reduce((a, x) => a + x.des, 0);
  abrirJanela(`Pedido ${p.n}`, `${esc(cliente)} · ${dt(p.data)} · ${esc(p.condicao || '')}${p.situacao ? ' · ' + esc(p.situacao) : ''}${p.nf ? ' · NF ' + esc(p.nf) : ''}`,
    `<div class="rolagem"><table class="t"><thead><tr><th>Produto</th><th>Fabricante</th><th class="num">Quantidade</th><th class="num">Preço unit.</th><th class="num">Desconto</th><th class="num">Total</th></tr></thead><tbody>
      ${L.map((x) => `<tr><td><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}</td><td>${esc(x.fab)}</td><td class="num">${nf(x.q)} ${esc(x.un)}</td><td class="num">${x.q ? rs(x.val / x.q) : '—'}</td><td class="num">${x.des ? rs(x.des) : '—'}</td><td class="num b">${rs(x.val)}</td></tr>`).join('') || '<tr><td colspan="6" class="mut">Sem itens.</td></tr>'}
      </tbody><tfoot><tr><th colspan="4">${L.length} ${L.length === 1 ? 'item' : 'itens'}</th><td class="num">${des ? rs(des) : '—'}</td><td class="num b">${rs(tot)}</td></tr></tfoot></table></div>`);
}

// ============================================================ METAS
const mesMais = (ym, k) => { const [a, m] = ym.split('-').map(Number); const d = new Date(a, m - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
async function telaMetas() {
  $('titulo').textContent = 'Metas';
  const mesHoje = E.hoje.slice(0, 7);
  let mes = sessionStorage.getItem('metaMes') || ($('selData').value || E.hoje).slice(0, 7);
  const abaM = sessionStorage.getItem('metaAba') || 'definir';
  const topo = `<nav class="abas" role="tablist"><button role="tab" class="aba-bt${abaM === 'definir' ? ' ativa' : ''}" data-mab="definir">Definir metas</button><button role="tab" class="aba-bt${abaM === 'acomp' ? ' ativa' : ''}" data-mab="acomp">Acompanhar metas</button>
    ${$('selReg') && $('selReg').value ? `<span class="peq lar" style="align-self:center;margin-left:12px" title="A meta e os números são do vendedor inteiro (todas as cidades)">Só vendedores que atendem ${esc(nomeRegiao())}</span>` : ''}
    <span class="mt-mes"><label>Mês (ciclo)<input type="month" id="mtMes" value="${mes}"></label><button data-mmes="${mesHoje}"${mes === mesHoje ? ' class="ativo"' : ''}>Este mês</button><button data-mmes="${mesMais(mesHoje, 1)}"${mes === mesMais(mesHoje, 1) ? ' class="ativo"' : ''}>Próximo ciclo</button></span></nav>`;
  const ligarTopo = () => {
    C.querySelectorAll('[data-mab]').forEach((b) => { b.onclick = () => { sessionStorage.setItem('metaAba', b.dataset.mab); telaMetas(); }; });
    C.querySelectorAll('[data-mmes]').forEach((b) => { b.onclick = () => { sessionStorage.setItem('metaMes', b.dataset.mmes); telaMetas(); }; });
    $('mtMes').onchange = () => { if (/^\d{4}-\d{2}$/.test($('mtMes').value)) { sessionStorage.setItem('metaMes', $('mtMes').value); telaMetas(); } };
  };
  if (abaM === 'acomp') { C.innerHTML = topo + '<div id="mtAcomp"><div class="carregando">Lendo os dados…</div></div>'; ligarTopo(); return telaAcompMetas(mes); }
  C.innerHTML = '<div class="carregando">Carregando…</div>';
  let r; try { r = await api(`metas?mes=${mes}`); } catch (e) { return falha(e); }
  const M0 = r.metas, vs = r.vendedores;
  const nomeProd = new Map(r.produtos.map((x) => [x.cod, x]));
  const nomeFabM = new Map(r.fabricantes.map((x) => [x.cod, x.nome]));
  const num = (t) => { const n = Number(String(t ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const fmtIn = (v) => (v === undefined || v === null || v === '' ? '' : String(v));

  // ---- tudo organizado por vendedor: { fat, posit, mix, novos, margem, fab: {f: R$}, prod: {p: {qtd, val}} }
  const S = {};
  for (const v of vs) {
    const m = (M0.vendedores || {})[v.cod] || {};
    S[v.cod] = { fat: m.fat ?? '', vol: m.vol ?? '', posit: m.posit ?? '', mix: m.mix ?? '', novos: m.novos ?? '', margem: m.margem ?? '', fab: {}, prod: {} };
  }
  for (const [f, mf] of Object.entries(M0.fabricantes || {})) for (const [v, val] of Object.entries(mf.vendedores || {})) if (S[v]) S[v].fab[f] = val;
  for (const [pc, mp] of Object.entries(M0.produtos || {})) for (const [v, x] of Object.entries(mp.vendedores || {})) if (S[v]) S[v].prod[pc] = { qtd: x.qtd ?? '', val: x.val ?? '' };
  let sel = sessionStorage.getItem('metaVend');
  if (!S[sel]) sel = vs.length ? vs[0].cod : null;

  const totalEquipe = () => vs.reduce((a, v) => a + num(S[v.cod].fat), 0);
  // nome bonito: "JOSE CARLOS SERRA SILVA" → "Jose Carlos Serra Silva"
  const titulo = (t) => String(t || '').toLowerCase().replace(/(^|\s)(\S)/g, (m0, a1, b1) => a1 + b1.toUpperCase()).replace(/\s(D[aeo]s?|E)\s/g, (m0) => m0.toLowerCase());
  const iniciais = (t) => String(t || '?').trim().split(/\s+/).filter((w) => w.length > 2 || /^\d/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  let filtroV = '';
  const listaHtml = () => vs.filter((v) => !filtroV || `${v.nome} ${v.cod}`.toLowerCase().includes(filtroV)).map((v) => { const x = S[v.cod]; const nf2 = Object.keys(x.fab).length, np = Object.keys(x.prod).length;
    const sub = [nf2 ? nf2 + ' fabricante' + (nf2 > 1 ? 's' : '') : '', np ? np + ' produto' + (np > 1 ? 's' : '') : ''].filter(Boolean).join(' · ') || 'sem metas por fabricante ou produto';
    return `<button class="vend-item${v.cod === sel ? ' ativo' : ''}" data-sel="${esc(v.cod)}" title="${esc(v.nome)} (${esc(v.codigo || v.cod)})">
      <span class="vend-ini">${esc(iniciais(v.nome))}</span><span class="vend-nome"><b>${esc(titulo(v.nome))} <span class="cod-v">${esc(v.codigo || v.cod)}</span></b><span>${esc(sub)}</span></span>
      <span class="vend-valor${num(x.fat) ? '' : ' sem'}">${num(x.fat) ? rsc(num(x.fat)) : 'sem meta'}</span></button>`; }).join('') || '<div class="vazio" style="padding:14px">Nenhum vendedor com esse nome.</div>';

  C.innerHTML = topo + `<section class="card mt-ferr"><div class="cab"><h2>Montar as metas de ${mesTxt(mes + '-01')}</h2><span class="mut peq">cada opção já salva as metas; depois dá para ajustar à mão e clicar em <b>Salvar metas</b></span></div>
      <div class="mt-acoes">
        <button id="mtCopiar" title="Usa exatamente as metas que foram salvas para ${esc(mesTxt(mesMais(mes, -1) + '-01'))}">↺ Repetir as metas de ${esc(mesTxt(mesMais(mes, -1) + '-01'))}</button>
        <span class="mt-aj"><span>Subir ou baixar todas em</span><input id="mtPct" type="number" step="0.5" value="5" aria-label="Percentual"><span>%</span><button id="mtAjustar">Aplicar</button></span>
        <button class="pri" id="mtSugerir">✦ Sugestão automática</button>
      </div><div id="mtSug"></div></section>
    <section class="card"><div class="cab"><h2>Metas de ${mesTxt(mes + '-01')}</h2><span class="mut peq">${r.salvas ? 'Metas salvas.' : 'Ainda não salvas' + (E.modo === 'demo' ? ' (mostrando as da demonstração).' : '.')} Para outro mês, use o seletor Mês (ciclo) aqui em cima.</span></div>
    <div class="meta-geral"><span>Meta geral da equipe</span><b id="totEquipe">${rs(totalEquipe())}</b><span class="peq mut">soma das metas dos vendedores</span></div>
    ${r.erro ? `<div class="erro">Não consegui ler os vendedores do ERP: ${esc(r.erro)}</div>` : ''}
    ${vs.length ? `<div class="metas-layout">
      <div class="vend-col"><input class="vend-busca" id="buscaVend" placeholder="Procurar vendedor…" aria-label="Procurar vendedor"><div class="vend-lista" id="listaVend">${listaHtml()}</div></div>
      <div id="editor"></div>
    </div>` : '<div class="vazio">Nenhum vendedor com carteira de clientes ou venda foi encontrado no ERP. Confira em Conexão se o painel está ligado ao banco certo.</div>'}
    <div style="display:flex;gap:10px;align-items:center;margin-top:18px"><button class="pri" id="bSalvarMetas">Salvar metas</button><span id="msgMetas" class="peq"></span></div></section>`;

  const atualizarLista = () => { $('listaVend').innerHTML = listaHtml(); $('totEquipe').textContent = rs(totalEquipe()); ligarLista(); };
  const ligarLista = () => C.querySelectorAll('[data-sel]').forEach((b) => { b.onclick = () => { sel = b.dataset.sel; sessionStorage.setItem('metaVend', sel); atualizarLista(); desenharEditor(); }; });

  function desenharEditor() {
    if (!sel) return;
    const v = vs.find((x) => x.cod === sel), x = S[sel];
    const fabs = Object.keys(x.fab), prods = Object.keys(x.prod);
    $('editor').innerHTML = `<div class="ed-topo"><h3 class="ed-titulo">${esc(titulo(v.nome))} <span class="mut peq">cód. ${esc(v.codigo || v.cod)}</span></h3>
      <details class="ed-copiar"><summary>⧉ Copiar esta meta para outros vendedores</summary><div class="ed-copiar-in">
        <div class="peq"><b>O que copiar:</b> <label><input type="checkbox" data-cpo="fat" checked> faturamento</label> <label><input type="checkbox" data-cpo="vol" checked> volume</label>
          <label><input type="checkbox" data-cpo="fab" checked> fabricantes</label> <label><input type="checkbox" data-cpo="prod" checked> produtos</label> <label><input type="checkbox" data-cpo="outras" checked> outras (positivação, mix, novos, margem)</label></div>
        <div class="peq" style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><b>Para quem:</b><span><a href="#" id="cpTodos">marcar todos</a> · <a href="#" id="cpNenhum">nenhum</a></span></div>
        <div class="ed-copiar-l">${vs.filter((o) => o.cod !== sel).map((o) => `<label><input type="checkbox" data-cpd="${esc(o.cod)}"> ${esc(titulo(o.nome))} <span class="mut">${esc(o.codigo || o.cod)}${num(S[o.cod].fat) ? ' · tem meta ' + rsc(num(S[o.cod].fat)) : ''}</span></label>`).join('')}</div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:8px"><button class="pri" id="cpAplicar">Copiar</button><span class="peq mut">substitui o que o destino tinha nas partes marcadas</span></div>
      </div></details></div>
      <div class="mt-duas"><label class="meta-fat">Quanto ele tem que vender no mês (R$)<input id="edFat" value="${esc(fmtIn(x.fat))}" inputmode="decimal" placeholder="ex.: 150000"></label>
      <label class="meta-fat">Meta de volume (caixas/fardos)<input id="edVol" value="${esc(fmtIn(x.vol))}" inputmode="decimal" placeholder="ex.: 800"></label></div>

      <div class="ed-bloco"><div class="ed-cab"><b>Metas por fabricante</b><span class="peq mut">quanto ele tem que vender de cada fabricante (R$)</span></div>
        <table class="t"><tbody>${fabs.map((f) => `<tr><th>${esc(nomeFabM.get(f) || f)}</th><td style="width:180px"><input data-edfab="${esc(f)}" value="${esc(fmtIn(x.fab[f]))}" inputmode="decimal" placeholder="R$"></td><td style="width:40px"><button class="mini-x" data-tirafab="${esc(f)}" title="Tirar">✕</button></td></tr>`).join('') || '<tr><td class="vazio">Nenhuma ainda.</td></tr>'}</tbody></table>
        <select id="addFab" aria-label="Adicionar fabricante"><option value="">+ adicionar fabricante…</option>${r.fabricantes.filter((f) => !(f.cod in x.fab)).map((f) => `<option value="${esc(f.cod)}">${esc(f.nome)}</option>`).join('')}</select>
      </div>

      <div class="ed-bloco"><div class="ed-cab"><b>Metas por produto</b><span class="peq mut">quantidade e/ou valor que ele tem que vender de cada produto</span></div>
        <table class="t"><thead>${prods.length ? '<tr><th>Produto</th><th>Quantidade</th><th>Valor (R$)</th><th></th></tr>' : ''}</thead><tbody>${prods.map((pc) => { const pr = nomeProd.get(pc) || {}; return `<tr><th>${esc(pr.des || pc)} <span class="mut peq">${esc(pc)}</span></th>
          <td style="width:140px"><input data-edprod="${esc(pc)}" data-c="qtd" value="${esc(fmtIn(x.prod[pc].qtd))}" inputmode="decimal" placeholder="unidades"></td>
          <td style="width:160px"><input data-edprod="${esc(pc)}" data-c="val" value="${esc(fmtIn(x.prod[pc].val))}" inputmode="decimal" placeholder="R$"></td>
          <td style="width:40px"><button class="mini-x" data-tiraprod="${esc(pc)}" title="Tirar">✕</button></td></tr>`; }).join('') || '<tr><td class="vazio">Nenhuma ainda.</td></tr>'}</tbody></table>
        <div style="display:flex;gap:8px"><input id="buscaProd" list="listaProd" placeholder="+ adicionar produto: digite o código ou a descrição" style="flex:1" aria-label="Adicionar produto"><datalist id="listaProd">${r.produtos.map((p2) => `<option value="${esc(p2.cod)} · ${esc(p2.des)}"></option>`).join('')}</datalist><button id="bAddProd">Adicionar</button></div>
      </div>

      <details class="ed-bloco"><summary class="b">Outras metas (opcional)</summary>
        <div class="form" style="margin-top:10px">
          <label>Positivação (%)<input data-ed="posit" value="${esc(fmtIn(x.posit))}" inputmode="decimal"></label>
          <label>Mix (itens por pedido)<input data-ed="mix" value="${esc(fmtIn(x.mix))}" inputmode="decimal"></label>
          <label>Clientes novos<input data-ed="novos" value="${esc(fmtIn(x.novos))}" inputmode="decimal"></label>
          <label>Margem (%)<input data-ed="margem" value="${esc(fmtIn(x.margem))}" inputmode="decimal"></label>
        </div></details>`;
    $('edFat').oninput = () => { x.fat = $('edFat').value; atualizarLista(); };
    $('edVol').oninput = () => { x.vol = $('edVol').value; };
    $('cpTodos').onclick = (ev) => { ev.preventDefault(); C.querySelectorAll('[data-cpd]').forEach((c) => { c.checked = true; }); };
    $('cpNenhum').onclick = (ev) => { ev.preventDefault(); C.querySelectorAll('[data-cpd]').forEach((c) => { c.checked = false; }); };
    $('cpAplicar').onclick = () => {
      const dest = [...C.querySelectorAll('[data-cpd]:checked')].map((c) => c.dataset.cpd);
      const o = new Set([...C.querySelectorAll('[data-cpo]:checked')].map((c) => c.dataset.cpo));
      if (!dest.length) { $('msgMetas').innerHTML = '<span class="verm">Marque pelo menos um vendedor de destino.</span>'; return; }
      for (const d of dest) { const y = S[d]; if (!y) continue;
        if (o.has('fat')) y.fat = x.fat; if (o.has('vol')) y.vol = x.vol;
        if (o.has('fab')) y.fab = { ...x.fab };
        if (o.has('prod')) y.prod = Object.fromEntries(Object.entries(x.prod).map(([k, m]) => [k, { ...m }]));
        if (o.has('outras')) for (const k of ['posit', 'mix', 'novos', 'margem']) y[k] = x[k]; }
      atualizarLista(); desenharEditor();
      $('msgMetas').innerHTML = `<span class="ok-msg">Meta de ${esc(titulo(v.nome))} copiada para ${dest.length} vendedor${dest.length > 1 ? 'es' : ''}. Clique em Salvar metas para gravar.</span>`;
    };
    C.querySelectorAll('[data-ed]').forEach((i) => { i.oninput = () => { x[i.dataset.ed] = i.value; }; });
    C.querySelectorAll('[data-edfab]').forEach((i) => { i.oninput = () => { x.fab[i.dataset.edfab] = i.value; }; });
    C.querySelectorAll('[data-tirafab]').forEach((b) => { b.onclick = () => { delete x.fab[b.dataset.tirafab]; atualizarLista(); desenharEditor(); }; });
    $('addFab').onchange = () => { const f = $('addFab').value; if (f) { x.fab[f] = ''; atualizarLista(); desenharEditor(); const i = C.querySelector(`[data-edfab="${CSS.escape(f)}"]`); if (i) i.focus(); } };
    C.querySelectorAll('[data-edprod]').forEach((i) => { i.oninput = () => { x.prod[i.dataset.edprod][i.dataset.c] = i.value; }; });
    C.querySelectorAll('[data-tiraprod]').forEach((b) => { b.onclick = () => { delete x.prod[b.dataset.tiraprod]; atualizarLista(); desenharEditor(); }; });
    const addProd = () => {
      const t = $('buscaProd').value.trim(); if (!t) return;
      const c0 = t.split(' · ')[0].trim();
      const achou = nomeProd.has(c0) ? c0 : (r.produtos.find((p2) => String(p2.des).toLowerCase().includes(t.toLowerCase())) || {}).cod;
      if (!achou) { $('msgMetas').textContent = 'Produto não encontrado no cadastro.'; return; }
      if (!x.prod[achou]) x.prod[achou] = { qtd: '', val: '' };
      atualizarLista(); desenharEditor();
      const i = C.querySelector(`[data-edprod="${CSS.escape(achou)}"][data-c="qtd"]`); if (i) i.focus();
    };
    $('bAddProd').onclick = addProd;
    $('buscaProd').onkeydown = (ev) => { if (ev.key === 'Enter') addProd(); };
  }
  $('buscaVend').oninput = () => { filtroV = $('buscaVend').value.trim().toLowerCase(); atualizarLista(); };
  ligarLista(); desenharEditor(); ligarTopo();
  const msgM = (t, erro) => { $('msgMetas').innerHTML = `<span class="${erro ? 'verm' : 'ok-msg'}">${esc(t)}</span>`; };
  const refazer = async (t) => { atualizarLista(); desenharEditor(); if (await salvarMetas()) msgM(t + ' Metas salvas. Pode conferir e mudar à vontade (depois clique em Salvar metas).'); $('msgMetas').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  // 1) repetir as metas do mês anterior
  $('mtCopiar').onclick = async () => {
    let a; try { a = await api(`metas?mes=${mesMais(mes, -1)}`); } catch (e) { return msgM(e.message, true); }
    if (!a.salvas) return msgM(`Não há metas salvas para ${mesTxt(mesMais(mes, -1) + '-01')}.`, true);
    const MA = a.metas; let n = 0;
    for (const v of vs) {
      const m = (MA.vendedores || {})[v.cod]; const x = S[v.cod];
      if (m) { for (const k of ['fat', 'vol', 'posit', 'mix', 'novos', 'margem']) x[k] = m[k] ?? ''; n++; }
      x.fab = {}; for (const [f, mf] of Object.entries(MA.fabricantes || {})) if ((mf.vendedores || {})[v.cod] !== undefined) x.fab[f] = mf.vendedores[v.cod];
      x.prod = {}; for (const [pc, mp] of Object.entries(MA.produtos || {})) if ((mp.vendedores || {})[v.cod]) x.prod[pc] = { qtd: mp.vendedores[v.cod].qtd ?? '', val: mp.vendedores[v.cod].val ?? '' };
    }
    refazer(`Metas de ${mesTxt(mesMais(mes, -1) + '-01')} copiadas para ${n} vendedores.`);
  };
  // 2) subir/baixar tudo em X% (valor, volume, fabricantes e produtos; positivação, mix e margem ficam)
  $('mtAjustar').onclick = () => {
    const p0 = Number(String($('mtPct').value).replace(',', '.')); if (!Number.isFinite(p0) || p0 <= -100) return msgM('Percentual inválido.', true);
    const f = 1 + p0 / 100; const k = (v0) => (v0 === '' || v0 === null || v0 === undefined || !num(v0) ? v0 : Math.round(num(v0) * f));
    for (const x of Object.values(S)) { x.fat = k(x.fat); x.vol = k(x.vol); for (const fb of Object.keys(x.fab)) x.fab[fb] = k(x.fab[fb]); for (const pc of Object.keys(x.prod)) x.prod[pc] = { qtd: k(x.prod[pc].qtd), val: k(x.prod[pc].val) }; }
    refazer(`Todas as metas ${p0 >= 0 ? 'subiram' : 'baixaram'} ${nf(Math.abs(p0), 1)}%.`);
  };
  // 3) sugestão automática pelo histórico
  $('mtSugerir').onclick = () => sugestaoMetas(mes, vs, S, nomeFabM, () => refazer('Sugestão aplicada.'));

  async function salvarMetas() {
    const vendedores = {}, fabricantes = {}, produtos = {};
    for (const [cod, x] of Object.entries(S)) {
      vendedores[cod] = { fat: x.fat, vol: x.vol, posit: x.posit, mix: x.mix, novos: x.novos, margem: x.margem };
      for (const [f, val] of Object.entries(x.fab)) ((fabricantes[f] = fabricantes[f] || { vendedores: {} }).vendedores[cod] = val);
      for (const [pc, m] of Object.entries(x.prod)) ((produtos[pc] = produtos[pc] || { vendedores: {} }).vendedores[cod] = m);
    }
    const parcial = $('selReg') && $('selReg').value ? vs.map((v) => v.cod) : null;   // região: grava só estes, sem mexer nos outros
    try { await api('metas', { mes, vendedores, categorias: M0.categorias || {}, fabricantes, produtos, ...(parcial ? { soEstes: parcial } : {}) }); $('msgMetas').innerHTML = `<span class="ok-msg">Metas salvas. Meta geral da equipe: ${rs(totalEquipe())}.</span>`; return true; }
    catch (e) { $('msgMetas').innerHTML = `<span class="verm">${esc(e.message)}</span>`; return false; }
  }
  $('bSalvarMetas').onclick = salvarMetas;
}

// ============================================================ CONFIGURAÇÕES
async function telaConfig() {
  $('titulo').textContent = 'Configurações';
  aviso('');
  let c; try { c = await api('config' + qb()); } catch (e) { return falha(e); }
  const b = c.banco || {};
  const cons = c.conexoes || [{ id: '1', nome: 'Base 1' }];
  if (!cons.some((x) => x.id === cfgBase)) cfgBase = '1';
  const nomeB = (cons.find((x) => x.id === cfgBase) || {}).nome || 'Base 1';
  const pl = c.parallello;   // dentro do Parallello: a conexão com o banco é a dele
  const cardsConexao = pl ? `<section class="card" id="cardBases" style="max-width:860px;margin:8px auto 0;width:100%">
    <h2 style="margin-bottom:6px">Bancos de dados (conexões do Parallello)</h2>
    <p class="mut" style="margin:0 0 12px">${esc(pl.mensagem)} Com duas ou mais, o cabeçalho ganha o filtro <b>Base</b>: <b>Todas (juntas)</b> ou uma de cada vez.</p>
    <div class="conexoes">${cons.map((x) => `<div class="conexao${x.id === cfgBase ? ' sel' : ''}">
      <span class="cx-nome"><b>${esc(x.nome)}</b> <span class="peq ${x.configurada ? 'verde' : 'mut'}">${x.configurada ? '● pronta' : '○ sem conexão'}</span>${x.id === '1' ? ' <span class="peq mut">principal</span>' : ''}</span>
      <span class="cx-bt"><button data-cx-cfg="${esc(x.id)}">${x.id === cfgBase ? 'Selecionada' : 'Selecionar'}</button></span></div>`).join('')}</div></section>
  <section class="card" style="max-width:860px;margin:0 auto;width:100%">
    <h2 style="margin-bottom:6px">Conectar ao banco do ATIVO — ${esc(nomeB)}</h2>
    ${!pl.temConexao ? `<div class="aviso-cx">Nenhuma conexão do Parallello ligada a esta base. ${esc(pl.mensagem)} Depois de cadastrar, feche a aba do painel e abra de novo.</div>`
      : pl.windows ? '<div class="erro">Esta conexão do Parallello usa a autenticação do Windows. O painel precisa de usuário e senha do SQL Server: ajuste a conexão no Parallello.</div>'
      : `<div class="pauta"><div><b>Servidor</b>${esc(b.servidor || '')}${b.porta ? `, porta ${esc(b.porta)}` : ''}</div><div><b>Banco</b>${esc(b.banco || '')}</div><div><b>Usuário</b>${esc(b.usuario || '')}</div></div>
    <p class="mut" style="margin:12px 0 0">Clique em Conectar para o painel achar as tabelas e entender as operações de venda deste banco.</p>
    <button class="pri" id="bConectar" style="margin-top:18px;width:100%;padding:12px;font-size:15px">Conectar</button>`}
    <div id="msgCon" style="margin-top:14px"></div>
    <p class="peq mut" style="margin:14px 0 0">O painel só lê o banco, nunca altera nada.</p></section>` : null;
  C.innerHTML = (cardsConexao ? cardsConexao + `
    <section class="card" id="cardFiltros" style="max-width:860px;margin:0 auto 24px;width:100%"><div class="carregando">Lendo os tipos do cadastro…</div></section>
    <section class="card" id="cardFabSel" style="max-width:860px;margin:0 auto 24px;width:100%"><div class="carregando">Lendo os fabricantes…</div></section>` : '') || `<section class="card" id="cardBases" style="max-width:860px;margin:8px auto 0;width:100%">
    <h2 style="margin-bottom:6px">Bancos de dados (conexões)</h2>
    <p class="mut" style="margin:0 0 12px">Cada conexão é um banco do ATIVO. Com duas ou mais conectadas, o cabeçalho ganha o filtro <b>Base</b>: <b>Todas (juntas)</b> ou uma de cada vez.
      Juntas, o mesmo cliente é reconhecido pelo <b>CNPJ/CPF (NroInsc)</b> e o mesmo vendedor pelo <b>CPF</b> do cadastro de pessoal, mesmo com códigos diferentes.</p>
    <div class="conexoes">${cons.map((x) => `<div class="conexao${x.id === cfgBase ? ' sel' : ''}">
      <span class="cx-nome"><b>${esc(x.nome)}</b> <span class="peq ${x.configurada ? 'verde' : 'mut'}">${x.configurada ? '● conectada' : '○ não conectada'}</span>${x.id === '1' ? ' <span class="peq mut">principal</span>' : ''}</span>
      <span class="cx-bt"><button data-cx-cfg="${esc(x.id)}">${x.id === cfgBase ? 'Configurando' : 'Configurar'}</button>
      <button data-cx-ren="${esc(x.id)}" title="Mudar o nome">Renomear</button>${x.id === '1' ? '' : `<button data-cx-exc="${esc(x.id)}" class="verm" title="Tirar esta conexão do painel">Excluir</button>`}</span></div>`).join('')}</div>
    <div class="form" style="margin-top:12px;display:flex;gap:8px;align-items:flex-end"><label style="flex:1">Nova conexão<input id="cxNome" placeholder="nome, ex.: Filial Santarém" maxlength="40"></label><button id="bCxNova">+ Incluir conexão</button></div>
    <div id="msgCx"></div></section>
  <section class="card" style="max-width:860px;margin:0 auto;width:100%">
    <h2 style="margin-bottom:6px">Conectar ao banco do ATIVO — ${esc(nomeB)}</h2>
    <p class="mut" style="margin:0 0 16px">Os mesmos dados que você usa para entrar no SQL Server. Clique em Conectar e o painel abre com os números.</p>
    <div class="form form-con">
      <label>Servidor<input id="cServ" value="${esc(b.servidor || '')}" placeholder="ex.: SERVIDOR ou SERVIDOR\\SQLEXPRESS"></label>
      <label>Banco<input id="cBanco" value="${esc(b.banco || '')}"></label>
      <label>Usuário<input id="cUsu" value="${esc(b.usuario || '')}" autocomplete="off"></label>
      <label>Senha<input id="cSen" type="password" placeholder="${b.temSenha ? 'já guardada (pode deixar vazio)' : ''}" autocomplete="new-password"></label>
      <label>Porta <span class="mut">(se não souber, deixe vazio)</span><input id="cPorta" value="${esc(b.porta || '')}" inputmode="numeric"></label>
    </div>
    <button class="pri" id="bConectar" style="margin-top:18px;width:100%;padding:12px;font-size:15px">Conectar</button>
    <div id="msgCon" style="margin-top:14px"></div>
    <p class="peq mut" style="margin:14px 0 0">O painel só lê o banco, nunca altera nada.</p></section>
    <section class="card" id="cardFiltros" style="max-width:860px;margin:0 auto 24px;width:100%"><div class="carregando">Lendo os tipos do cadastro…</div></section>
    <section class="card" id="cardFabSel" style="max-width:860px;margin:0 auto 24px;width:100%"><div class="carregando">Lendo os fabricantes…</div></section>`;
  desenharFiltros(); desenharFabSel();
  if (pl) document.querySelectorAll('[data-cx-cfg]').forEach((bt) => { bt.onclick = () => { cfgBase = bt.dataset.cxCfg; telaConfig(); }; });
  else ligarConexoes();
  C.insertAdjacentHTML('beforeend', '<section class="card" id="cardAvisos" style="max-width:860px;margin:0 auto 24px;width:100%"></section><section class="card" id="cardUsuarios" style="max-width:860px;margin:0 auto 24px;width:100%"></section>');
  desenharAvisos(); if (typeof desenharUsuarios === 'function') desenharUsuarios();
  C.insertAdjacentHTML('beforeend', '<section class="card" id="cardMargem" style="max-width:860px;margin:0 auto 24px;width:100%"></section><section class="card" id="cardWhats" style="max-width:860px;margin:0 auto 24px;width:100%"></section>'); desenharMargemCfg(); desenharWhats();
  C.insertAdjacentHTML('beforeend', '<section class="card" id="cardOcultos" style="max-width:860px;margin:0 auto 24px;width:100%"></section>'); desenharOcultos();
  C.insertAdjacentHTML('beforeend', '<section class="card" id="cardAssist" style="max-width:860px;margin:0 auto 24px;width:100%"></section>'); desenharAssistCfg();
  const NOMES = { pedidos: 'Pedidos', vendas: 'Pedidos de venda faturados', itens: 'Itens dos pedidos', clientes: 'Clientes', vendedores: 'Vendedores', produtos: 'Produtos', receber: 'Contas a receber' };
  if ($('cSen')) $('cSen').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('bConectar').click(); });
  if ($('bConectar')) $('bConectar').onclick = async () => {
    const bt = $('bConectar'); bt.disabled = true; bt.textContent = 'Conectando…';
    $('msgCon').innerHTML = '<span class="mut">Conectando e conferindo os dados (pode levar alguns segundos)…</span>';
    try {
      const r = await api('config' + qb(), pl ? { conectar: true }
        : { conectar: true, banco: { servidor: $('cServ').value, banco: $('cBanco').value, usuario: $('cUsu').value, senha: $('cSen').value, porta: $('cPorta').value } });
      if ($('cSen')) $('cSen').value = '';
      if (!r.ok) { $('msgCon').innerHTML = `<div class="erro">${esc(r.erro)}</div>`; return; }
      const d = r.diag || {};
      const prob = Object.keys(NOMES).filter((k) => !d[k] || !d[k].ok || !d[k].n);
      await carregarEstado();
      if (!prob.length) {
        $('selPeriodo').value = 'mes'; aplicarAtalho('mes');
        location.hash = '#painel';
        return;
      }
      $('msgCon').innerHTML = `<div class="erro">Conectou no banco, mas faltou dado em: ${esc(prob.map((k) => NOMES[k]).join(', '))}.</div>
        <div style="margin-top:10px">${Object.keys(NOMES).map((k) => `<div class="par"><span>${NOMES[k]}</span><b class="${d[k] && d[k].ok && d[k].n ? '' : 'verm'}">${d[k] ? (d[k].ok ? nf(d[k].n) + ' registros' : esc(d[k].erro)) : '—'}</b></div>`).join('')}</div>
        <p class="peq mut">${r.operacoes ? `Operações consideradas venda: ${r.operacoes.venda} · devolução: ${r.operacoes.devolucao} · outras: ${r.operacoes.fora}. ` : ''}Me mande um print desta tela que eu ajusto.</p>`;
    } catch (e) { $('msgCon').innerHTML = `<div class="erro">${esc(e.message)}</div>`; }
    finally { bt.disabled = false; bt.textContent = 'Conectar'; }
  };
}

function ligarConexoes() {
  const msg = (t, e) => { $('msgCx').innerHTML = t ? `<div class="${e ? 'erro' : 'ok-msg'}" style="margin-top:10px">${esc(t)}</div>` : ''; };
  document.querySelectorAll('[data-cx-cfg]').forEach((b) => { b.onclick = () => { cfgBase = b.dataset.cxCfg; telaConfig(); }; });
  document.querySelectorAll('[data-cx-ren]').forEach((b) => { b.onclick = async () => {
    const n = prompt('Nome desta conexão:'); if (!n) return;
    try { await api('conexoes', { renomear: b.dataset.cxRen, nome: n }); await carregarEstado(); telaConfig(); } catch (e) { msg(e.message, true); } }; });
  document.querySelectorAll('[data-cx-exc]').forEach((b) => { b.onclick = async () => {
    if (!confirm('Tirar esta conexão do painel? Os dados do banco não são apagados, só a ligação do painel com ele.')) return;
    try { await api('conexoes', { excluir: b.dataset.cxExc }); cfgBase = '1'; await carregarEstado(); telaConfig(); } catch (e) { msg(e.message, true); } }; });
  $('bCxNova').onclick = async () => {
    try { const r = await api('conexoes', { nova: true, nome: $('cxNome').value }); cfgBase = r.id; telaConfig(); } catch (e) { msg(e.message, true); }
  };
}

// nomes prováveis dos códigos de tipo (o cadastro do ATIVO só guarda a letra; os exemplos mostram o que é cada um)
const TIPO_PROD = { P: 'Produto acabado', A: 'Produto acabado', M: 'Matéria-prima', D: 'Descontinuado', E: 'Embalagem', I: 'Insumo', S: 'Serviço', R: 'Revenda', U: 'Uso e consumo', C: 'Consumo', K: 'Kit', B: 'Brinde', '': 'Sem tipo' };
const PAPEL = { venda: 'painel de vendas', bonificacao: 'quadro de bonificação', devolucao: 'quadro de devoluções' };
const TIPO_OP = { V: 'Venda', B: 'Bonificação', D: 'Devolução', T: 'Transferência', C: 'Compra', E: 'Entrada', R: 'Remessa', S: 'Saída', O: 'Outras', '': 'Sem tipo' };
async function desenharFiltros() {
  const el = $('cardFiltros'); if (!el) return;
  let f; try { f = await api('filtros' + qb()); } catch (e) { el.innerHTML = `<h2>O que entra nos relatórios</h2><div class="erro">${esc(e.message)}</div>`; return; }
  if (!f.disponivel) { el.innerHTML = '<h2 style="margin-bottom:6px">O que entra nos relatórios</h2><p class="mut">Conecte ao banco do ATIVO para escolher os tipos de produto e de operação.</p>'; return; }
  const grupo = (id, itens, marc, nomes, unid) => itens.map((t) => `<label class="opc-filtro"><input type="checkbox" data-g="${id}" value="${esc(t.cod)}"${marc.includes(t.cod) ? ' checked' : ''}>
    <span><b>${t.cod ? esc(t.cod) : '(vazio)'}</b>${nomes[t.cod] ? ` · ${esc(nomes[t.cod])} <span class="mut peq">(provável)</span>` : ''} <span class="mut peq">· ${nf(t.n)} ${unid}</span><br>
    <span class="mut peq">ex.: ${esc(t.exemplos.join(' · ') || '—')}</span></span></label>`).join('');
  el.innerHTML = `<h2 style="margin-bottom:4px">O que entra nos relatórios</h2>
    <p class="mut" style="margin:0 0 16px">Marque o que quer ver. Vale para todas as telas (painel, clientes, visitas, margem e resumo) e para todas as bases.</p>
    <div class="filtros-cfg">
      <div><div class="b" style="margin-bottom:4px">Tipo de produto <span class="mut peq">(campo Tipo do cadastro de produtos)</span></div>
        <p class="mut peq" style="margin:0 0 8px">Nenhum marcado = todos os produtos.</p>${grupo('prod', f.tiposProduto, f.marcados.tiposProduto, TIPO_PROD, 'produtos')}</div>
      <div><div class="b" style="margin-bottom:4px">Tipos de operação <span class="mut peq">(TipoOp da operação)</span></div>
        <p class="mut peq" style="margin:0 0 8px">Marque os tipos que entram no painel. Venda alimenta o painel todo; bonificação e devolução vão só para os quadros delas. Nenhum marcado = automático pelo nome da operação.</p>
        ${f.tiposOp.map((t) => `<label class="opc-filtro"><input type="checkbox" data-g="op" value="${esc(t.cod)}"${f.marcados.tiposOp.includes(t.cod) ? ' checked' : ''}>
          <span><b>${t.cod ? esc(t.cod) : '(vazio)'}</b> <span class="chip ${t.papel === 'venda' ? 'ok' : t.papel === 'devolucao' ? 'cr' : 'at'}">vai para: ${PAPEL[t.papel]}</span> <span class="mut peq">· ${nf(t.n)} operações</span><br>
          <span class="mut peq">ex.: ${esc(t.exemplos.join(' · ') || '—')}</span></span></label>`).join('')}</div>
    </div>
    <div style="margin-top:14px" class="b">Rota e GPS</div>
    <label class="peq" style="display:flex;gap:8px;align-items:center;margin-top:6px">Pedido conta como feito "no ponto do cliente" até <input id="cRaio" type="number" min="20" max="5000" step="10" value="${esc(f.raioGps || 300)}" style="width:90px;min-height:32px;border:1px solid var(--line);border-radius:7px;padding:0 6px"> metros do endereço cadastrado</label>
    <button class="pri" id="bSalvarFiltros" style="margin-top:16px">Salvar e atualizar os números</button> <span id="msgFiltros" class="peq"></span>`;
  $('bSalvarFiltros').onclick = async () => {
    const bt = $('bSalvarFiltros'); bt.disabled = true; bt.textContent = 'Salvando…';
    const marc = (g) => [...el.querySelectorAll(`input[data-g="${g}"]:checked`)].map((i) => i.value);
    try {
      const r = await api('filtros' + qb(), { tiposProduto: marc('prod'), tiposOp: marc('op'), raioGps: $('cRaio').value });
      $('msgFiltros').innerHTML = `<span class="ok-msg">Salvo.${r.operacoes ? ` Operações: ${r.operacoes.venda} de venda, ${r.operacoes.bonificacao} de bonificação, ${r.operacoes.devolucao} de devolução.` : ''}</span> <a href="#painel">Ver o painel ›</a>`;
    } catch (e) { $('msgFiltros').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
    finally { bt.disabled = false; bt.textContent = 'Salvar e atualizar os números'; }
  };
}

async function desenharAvisos() {
  const el = $('cardAvisos'); if (!el) return;
  let a; try { a = await api('avisos'); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  el.innerHTML = `<h2 style="margin-bottom:4px">Avisos automáticos por e-mail</h2>
    <p class="mut" style="margin:0 0 14px">Todo dia, no horário escolhido, o painel manda o resumo do dia anterior e os pontos de atenção (pedidos travados, clientes curva A parados, vendedores fora do ritmo). Funciona enquanto o painel estiver aberto neste computador.</p>
    <label class="chk"><input type="checkbox" id="avAtivo"${a.ativo ? ' checked' : ''}> Ligar os avisos diários</label>
    <div class="form-con" style="margin-top:10px">
      <label>Mandar para (separe com vírgula)<input id="avPara" value="${esc(a.para.join(', '))}" placeholder="supervisor@empresa.com.br, gerente@empresa.com.br"></label>
      <label>Horário<input type="time" id="avHora" value="${esc(a.hora)}"></label></div>
    <div class="chips-sel" style="margin-top:10px">${DIAS.map((d, i) => `<label class="chip-sel"><input type="checkbox" data-dia="${i}"${a.dias.includes(i) ? ' checked' : ''}>${d}</label>`).join('')}</div>
    <div class="b" style="margin:16px 0 6px">Servidor de e-mail (SMTP)</div>
    <div class="form-con">
      <label>Servidor<input id="avHost" value="${esc(a.smtp.host)}" placeholder="ex.: smtp.gmail.com"></label><label>Porta<input id="avPorta" inputmode="numeric" value="${esc(a.smtp.porta)}"></label>
      <label>Usuário<input id="avUsu" value="${esc(a.smtp.usuario)}" autocomplete="off"></label><label>Senha${a.smtp.temSenha ? ' <span class="mut">(guardada; deixe vazio para manter)</span>' : ''}<input id="avSenha" type="password" autocomplete="new-password"></label>
      <label>Remetente<input id="avDe" value="${esc(a.smtp.de)}" placeholder="painel@empresa.com.br"></label>
      <label class="chk" style="flex-direction:row;align-items:center;margin-top:18px"><input type="checkbox" id="avSeg"${a.smtp.seguro ? ' checked' : ''}> Conexão segura direta (porta 465)</label></div>
    <p class="mut peq" style="margin:8px 0 0">Gmail e Outlook pedem uma "senha de app" em vez da senha normal. ${a.ultimoEnvio ? `Último envio automático: ${brD(a.ultimoEnvio)}.` : ''}</p>
    <div style="display:flex;gap:8px;margin-top:14px;align-items:center"><button class="pri" id="avSalvar">Salvar</button><button id="avTestar">Mandar um teste agora</button><span id="avMsg" class="peq"></span></div>`;
  const corpo = () => ({ ativo: $('avAtivo').checked, para: $('avPara').value, hora: $('avHora').value, dias: [...el.querySelectorAll('[data-dia]:checked')].map((x) => Number(x.dataset.dia)),
    smtp: { host: $('avHost').value, porta: $('avPorta').value, usuario: $('avUsu').value, senha: $('avSenha').value || undefined, de: $('avDe').value, seguro: $('avSeg').checked } });
  $('avSalvar').onclick = async () => { try { await api('avisos', corpo()); $('avMsg').innerHTML = '<span class="ok-msg">Salvo.</span>'; } catch (e) { $('avMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; } };
  $('avTestar').onclick = async () => {
    $('avMsg').textContent = 'Enviando…';
    try { await api('avisos', corpo()); const r = await api('avisos/testar', {}); $('avMsg').innerHTML = r.ok ? '<span class="ok-msg">E-mail de teste enviado. Confira a caixa de entrada.</span>' : `<span class="verm">Não enviou: ${esc(r.erro)}</span>`; }
    catch (e) { $('avMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
  };
}

// ============================================================ SEÇÕES NOVAS DO PAINEL
// estoque já vem na unidade de venda (estoque em unidades ÷ fator do cadastro)
const fEst = (x) => {
  if (x.estoque === null || x.estoque === undefined) return '—';
  const f = Number(x.fator) || 1, u = x.estoqueUnid;
  // igual ao cadastro do ATIVO: caixas/unidades soltas (ex.: 1.216 un. em CX/20 → 60/16)
  const txt = f > 1 && u !== null && u !== undefined
    ? `${u < 0 ? '−' : ''}${nf(Math.floor(Math.abs(u) / f))}/${nf(Math.round(Math.abs(u) % f))}`
    : nf(x.estoque, Math.abs(x.estoque % 1) > 0.05 ? 1 : 0);
  const un = x.unidade ? `${x.unidade}${f > 1 ? '/' + nf(f) : ''}` : '';
  return `${txt}${un ? ` <span class="mut peq">${esc(un)}</span>` : ''}`;
};
// quantidade de lote (sub-locais) no mesmo formato do ATIVO: caixas/unidades
const fLote = (l, p) => (l.q === null || l.q === undefined ? '—' : fEst({ estoque: l.q, fator: p.fator, estoqueUnid: l.qUnid, unidade: p.un }));
// cor da situação do pedido: Entregue (verde) · Faturado (azul) · Aberto (cinza; bloqueado em vermelho)
const chipSit = (s) => (s === 'Entregue' ? 'ok' : s === 'Faturado' ? 'az' : /crédito|estoque|desconto|alçada|bloq/i.test(s || '') ? 'cr' : '');
const varC = (v) => `<span class="${v === null || v === undefined ? 'mut' : v >= 0 ? 'azul' : 'verm'} b">${var_(v)}</span>`;
const diaSem = (d) => ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(d + 'T00:00:00').getDay()];

function secaoRitmoDiario(p) {
  const r = p.ritmoDiario, per = p.periodo, eq = p.equipe;
  const W = 1100, H = 230, L = 56, R = 1090, T = 10, B = 200;
  const vals = r.dias.map((d) => d.v || 0);
  const max = Math.max(1, ...vals, r.metaDia || 0, eq.necessarioDia || 0) * 1.1;
  const n = r.dias.length || 1, bw = (R - L) / n;
  const y = (v) => B - (B - T) * v / max;
  const lbl = (v) => (v >= 1e6 ? nf(v / 1e6, 1) + ' mi' : nf(v / 1e3) + ' mil');
  const passo = max > 4e5 ? 1e5 : max > 1e5 ? 5e4 : max > 4e4 ? 1e4 : 5e3;
  const grade = []; for (let v = passo; v < max; v += passo) grade.push(v);
  const restam = r.restantes > 0 && !PERS;
  const svg = `<svg viewBox="0 0 ${W} ${H + 18}" style="width:100%;height:auto" role="img" aria-label="Venda por dia útil${r.metaDia ? ', meta diária ' + rsc(r.metaDia) : ''}">
    <g font-size="11" fill="#5B6472">${grade.map((v) => `<line x1="${L}" y1="${y(v)}" x2="${R}" y2="${y(v)}" stroke="#EEF0F2"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${lbl(v)}</text>`).join('')}
    <line x1="${L}" y1="${B}" x2="${R}" y2="${B}" stroke="#C9CED6"/>
    ${r.dias.map((d, i) => { const x = L + i * bw + bw * 0.15, w = bw * 0.7;
      const bar = d.v === null ? `<rect x="${x}" y="${T}" width="${w}" height="${B - T}" fill="#F6F7F8"/>` : `<rect x="${x}" y="${y(d.v)}" width="${w}" height="${Math.max(0, B - y(d.v))}" rx="2" fill="${r.metaDia && d.v < r.metaDia ? '#F0B27E' : '#0E7C85'}"><title>${dt(d.d)} (${diaSem(d.d)}): ${rs(d.v)}</title></rect>`;
      return bar + (n <= 31 && (i % (n > 20 ? 2 : 1) === 0) ? `<text x="${x + w / 2}" y="${B + 14}" text-anchor="middle">${d.d.slice(8)}</text>` : ''); }).join('')}</g>
    ${r.metaDia ? `<line x1="${L}" y1="${y(r.metaDia)}" x2="${R}" y2="${y(r.metaDia)}" stroke="#16202B" stroke-width="2"/>` : ''}
    ${restam && eq.necessarioDia ? `<line x1="${L}" y1="${y(eq.necessarioDia)}" x2="${R}" y2="${y(eq.necessarioDia)}" stroke="#D9681E" stroke-width="2" stroke-dasharray="7 5"/>` : ''}
  </svg>`;
  return `<section class="card"><div class="cab"><h2>Ritmo dia a dia${restam ? `: faltam ${r.restantes} dias úteis` : ''}</h2><div class="leg"><span><i style="background:var(--blue)"></i>dia acima da meta diária</span><span><i style="background:#F0B27E"></i>abaixo</span>${r.metaDia ? `<span><i style="background:var(--ink);height:3px"></i>meta por dia ${rsc(r.metaDia)}</span>` : ''}${restam && eq.necessarioDia ? `<span><i style="border-top:2px dashed var(--orange);height:0;background:none"></i>precisa ${rsc(eq.necessarioDia)} por dia daqui em diante</span>` : ''}</div></div>
    ${svg}
    <div class="rolagem"><table class="t" style="min-width:980px"><thead><tr><th>Vendedor</th><th class="num">Meta</th><th class="num">Realizado</th><th class="num">Falta</th><th class="num">Média por dia útil</th>${restam ? '<th class="num">Precisa por dia útil</th><th class="num">Diferença por dia</th>' : '<th class="num">Meta por dia útil</th>'}<th class="num">${r.ontem ? 'Vendeu em ' + dt(r.ontem) : 'Dia anterior'}</th><th class="num">Hoje</th></tr></thead><tbody>
    ${r.vendedores.map((v) => { const dif = v.precisaDia !== null && v.mediaDia !== null ? v.precisaDia - v.mediaDia : null;
      return `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th><td class="num">${rs(v.meta)}</td><td class="num">${rs(v.realizado)}</td><td class="num">${v.meta ? rs(v.falta) : '—'}</td><td class="num">${rs(v.mediaDia)}</td>
      ${restam ? `<td class="num b">${v.meta ? rs(v.precisaDia) : '—'}</td><td class="num ${dif > 0 ? 'verm b' : 'azul'}">${dif === null ? '—' : (dif > 0 ? '+' : '−') + rs(Math.abs(dif)).replace('R$ ', 'R$ ')}</td>` : `<td class="num">${rs(v.metaDia)}</td>`}
      <td class="num ${v.metaDia && v.ontem !== null && v.ontem < v.metaDia ? 'lar' : ''}">${v.ontem === null ? '—' : rs(v.ontem)}</td><td class="num">${v.hoje ? rs(v.hoje) : '—'}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${p.periodo.pesos ? `<p class="peq" style="margin:10px 0 0"><b>A projeção considera o dia da semana</b> (peso de cada dia nos últimos 3 meses): ${[1, 2, 3, 4, 5, 6, 0].filter((w) => p.periodo.pesos[w] !== undefined).map((w) => `${['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][w]} ${pc(p.periodo.pesos[w], 0)}`).join(' · ')}. Pela média simples, a projeção seria ${rsc(p.equipe.projecaoSimples)}.</p>` : ''}
    <p class="mut peq" style="margin:8px 0 0">${restam ? 'Diferença por dia: quanto cada um precisa vender a mais (vermelho) ou a menos (azul) por dia, comparado com a média que está fazendo.' : 'Período fechado: média por dia útil contra a meta diária.'}</p></section>`;
}

function secaoComparativo(p) {
  const c = p.comparativo;
  if (!c.temMes && !c.temAno) return '';
  const cabM = c.temMes ? `<th class="num">Mês anterior<br><span class="mut peq">${dt(c.mesIni)} a ${dt(c.mesAte)}</span></th><th class="num">Variação</th>` : '';
  const cabA = c.temAno ? `<th class="num">Ano anterior<br><span class="mut peq">${brD(c.anoIni)} a ${brD(c.anoAte)}</span></th><th class="num">Variação</th>` : '';
  const cel = (x) => (c.temMes ? `<td class="num">${rs(x.mesAnt)}</td><td class="num">${varC(x.varMes)}</td>` : '') + (c.temAno ? `<td class="num">${rs(x.anoAnt)}</td><td class="num">${varC(x.varAno)}</td>` : '');
  return `<section class="card"><div class="cab"><h2>Comparativo: ${c.temMes ? `${var_(c.equipe.varMes)} sobre o mês anterior` : ''}${c.temMes && c.temAno ? ' · ' : ''}${c.temAno ? `${var_(c.equipe.varAno)} sobre o ano passado` : ''}</h2><span class="mut peq">Sempre o mesmo período (mesmos dias)</span></div>
    <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Vendedor</th><th class="num">${PERS ? 'No período' : 'Este mês'}</th>${cabM}${cabA}<th class="num">Clientes</th>${c.temAno ? '<th class="num">Clientes ano anterior</th>' : ''}</tr></thead><tbody>
    ${c.vendedores.map((v) => `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th><td class="num b">${rs(v.atual)}</td>${cel(v)}<td class="num">${nf(v.clientes)}</td>${c.temAno ? `<td class="num">${nf(v.clientesAnoAnt)}</td>` : ''}</tr>`).join('')}
    </tbody><tfoot><tr><td>Equipe</td><td class="num">${rs(c.equipe.atual)}</td>${cel(c.equipe)}<td></td>${c.temAno ? '<td></td>' : ''}</tr></tfoot></table></div>
    <div class="b" style="margin:18px 0 6px">Por fabricante</div>
    <div class="rolagem"><table class="t" style="min-width:760px"><thead><tr><th>Fabricante</th><th class="num">${PERS ? 'No período' : 'Este mês'}</th>${cabM}${cabA}</tr></thead><tbody>
    ${c.fabricantes.map((f) => `<tr><th>${linkFab(f.cod, f.nome)}</th><td class="num b">${rs(f.atual)}</td>${cel(f)}</tr>`).join('')}
    </tbody></table></div></section>`;
}

function secaoMix(p) {
  const m = p.mix, e = m.equipe;
  return `<section class="card"><div class="cab"><h2>Mix e ticket: quanto da linha cada cliente leva</h2><span class="mut peq">${nf(m.totalFabricantes)} fabricantes vendidos ${noP()} · clique no número de clientes com 1 fabricante para ver quem são</span></div>
    <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Vendedor</th><th class="num">Ticket médio</th><th class="num">Pedidos</th><th class="num">Itens por pedido</th><th class="num">Produtos por cliente</th><th class="num">Fabricantes por cliente</th><th class="num">Só 1 fabricante</th></tr></thead><tbody>
    ${m.vendedores.map((v) => `<tr><th><a href="#vendedor-${encodeURIComponent(v.cod)}">${esc(v.nome)}</a> ${codV(v)}</th><td class="num">${rs(v.ticket)}</td><td class="num">${nf(v.pedidos)}</td>
      <td class="num ${v.itensPedido !== null && e.itensPedido && v.itensPedido < e.itensPedido * 0.85 ? 'lar b' : ''}">${nf(v.itensPedido, 1)}</td><td class="num">${nf(v.skusCliente, 1)}</td>
      <td class="num ${v.fabsCliente !== null && e.fabsCliente && v.fabsCliente < e.fabsCliente * 0.85 ? 'lar b' : ''}">${nf(v.fabsCliente, 1)}</td>
      <td class="num">${v.umFab ? `<a role="button" tabindex="0" data-lista="umFab|${esc(v.cod)}" data-titulo="Clientes de ${esc(v.nome)} que compram só 1 fabricante">${nf(v.umFab)}</a> · ${pc(v.pctUmFab, 0)}` : '0'}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Equipe</td><td class="num">${rs(e.ticket)}</td><td class="num">${nf(e.pedidos)}</td><td class="num">${nf(e.itensPedido, 1)}</td><td class="num">${nf(e.skusCliente, 1)}</td><td class="num">${nf(e.fabsCliente, 1)}</td>
      <td class="num">${e.umFab ? `<a role="button" tabindex="0" data-lista="umFab" data-titulo="Clientes que compram só 1 fabricante">${nf(e.umFab)}</a> · ${pc(e.pctUmFab, 0)}` : '0'}</td></tr></tfoot></table></div>
    <p class="mut peq" style="margin:8px 0 0">Laranja: mais de 15% abaixo da média da equipe.</p></section>`;
}

function secaoBonDev(p) {
  const b = p.bonificacao, d = p.devolucao;
  const maxB = Math.max(1, ...b.porVendedor.map((v) => v.valor)), maxD = Math.max(1, ...d.porVendedor.map((v) => v.valor));
  const barras = (l, max, cor, lista, tit) => l.map((v) => `<div class="hb"><span><a role="button" tabindex="0" data-lista="${lista}|${esc(v.cod)}" data-titulo="${tit} de ${esc(v.nome)}">${esc(String(v.nome).split(' ')[0])}</a></span><div class="tr"><i style="width:${v.valor / max * 100}%;background:${cor}"></i></div><b>${rsc(v.valor)} · ${pc(v.pct)}</b></div>`).join('') || '<div class="vazio">Nada no período.</div>';
  return `<section class="grid g-auto" id="secBonDev">
    <div class="card"><div class="cab"><h2>Bonificação ${noP()}</h2>${b.pedidos ? `<a role="button" tabindex="0" data-lista="bon" data-titulo="Itens bonificados">Ver os itens ›</a>` : ''}</div>
      <div class="n3"><div><span class="v">${rsc(b.valor)}</span><span class="r">bonificado (preço de venda)</span></div><div><span class="v">${pc(b.pct)}</span><span class="r">sobre a venda</span></div><div><span class="v">${nf(b.clientes)}</span><span class="r">clientes · ${nf(b.pedidos)} pedidos</span></div></div>
      <div class="b" style="margin:4px 0 8px">Por vendedor <span class="mut peq">(% sobre a venda dele)</span></div>${barras(b.porVendedor, maxB, 'var(--blueM)', 'bon', 'Bonificação')}
      ${b.produtos.length ? `<div class="b" style="margin:12px 0 6px">Produtos mais bonificados</div>${b.produtos.slice(0, 5).map((x) => `<div class="par"><span>${esc(x.nome)}</span><b>${nf(x.qtd)} un. · ${rsc(x.valor)}</b></div>`).join('')}` : ''}
      <p class="mut peq" style="margin:8px 0 0">Custo da mercadoria bonificada: ${rsc(b.custo)}. Não entra no faturamento nem nas metas.</p></div>
    <div class="card"><div class="cab"><h2>Devoluções ${noP()}</h2>${d.valor ? `<a role="button" tabindex="0" data-lista="dev" data-titulo="Devoluções">Ver as devoluções ›</a>` : ''}</div>
      <div class="n3"><div><span class="v verm">${rsc(d.valor)}</span><span class="r">devolvido</span></div><div><span class="v">${pc(d.pct)}</span><span class="r">da venda</span></div><div><span class="v">${nf(d.clientes)}</span><span class="r">clientes · ${nf(d.pedidos)} pedidos</span></div></div>
      <div class="b" style="margin:4px 0 8px">Por vendedor</div>${barras(d.porVendedor, maxD, '#A9480F', 'dev', 'Devoluções')}
      ${d.motivos.length ? `<div class="b" style="margin:12px 0 6px">Motivos</div>${d.motivos.map((m) => `<div class="hb"><span>${esc(m.nome)}</span><div class="tr"><i style="width:${m.valor / (d.valor || 1) * 100}%;background:#A9480F"></i></div><b>${pc(m.valor / (d.valor || 1), 0)}</b></div>`).join('')}` : ''}
      <p class="mut peq" style="margin:8px 0 0">Não é descontado do faturamento do painel; aparece aqui separado.</p></div>
  </section>`;
}

function secaoCorte(p) {
  const c = p.corte;
  if (!c.usado) return '';
  if (!c.confiavel) return `<section class="card"><h2 style="margin-bottom:6px">Corte (vendido e não atendido)</h2><p class="mut">Os pedidos têm quantidade conferida, mas os números não batem com o que foi vendido de um jeito que dê para confiar (ex.: conferência em outra unidade). Por isso o corte não está sendo mostrado. O retrato está em diagnostico-novos.json, na pasta de dados.</p></section>`;
  const maxV = Math.max(1, ...c.porVendedor.map((v) => v.valor));
  return `<section class="card"><div class="cab"><h2>Corte: ${rsc(c.valor)} vendidos e não atendidos ${noP()}</h2>${c.itens ? `<a role="button" tabindex="0" data-lista="corte" data-titulo="Itens cortados">Ver os ${nf(c.itens)} itens cortados ›</a>` : ''}</div>
    <div class="n3" style="margin-bottom:14px"><div><span class="v lar">${pc(c.pct)}</span><span class="r">do que foi vendido</span></div><div><span class="v">${nf(c.pedidos)}</span><span class="r">pedidos com corte, de ${nf(c.pedidosConferidos)} conferidos</span></div><div><span class="v">${nf(c.itens)}</span><span class="r">itens cortados</span></div></div>
    <div class="linha"><div style="flex:1 1 320px"><div class="b" style="margin-bottom:8px">Por vendedor</div>
      ${c.porVendedor.map((v) => `<div class="hb"><span><a role="button" tabindex="0" data-lista="corte|${esc(v.cod)}" data-titulo="Itens cortados de ${esc(v.nome)}">${esc(v.nome.split(' ')[0])}</a></span><div class="tr"><i style="width:${v.valor / maxV * 100}%;background:#D9681E"></i></div><b>${rsc(v.valor)} · ${pc(v.pct)}</b></div>`).join('') || '<div class="vazio">Nenhum corte.</div>'}</div>
    <div style="flex:2 1 520px"><div class="b" style="margin-bottom:8px">Produtos mais cortados</div><div class="rolagem"><table class="t" style="min-width:620px"><thead><tr><th>Código</th><th>Descrição</th><th>Fabricante</th><th class="num">Qtd. cortada</th><th class="num">Valor</th><th class="num">Pedidos</th><th class="num">Estoque hoje</th></tr></thead><tbody>
      ${c.porProduto.slice(0, 12).map((x) => `<tr><td class="cod">${esc(codM(x.cod))}</td><th>${esc(x.nome)}</th><td>${linkFab(x.fabCod, x.fabricante)}</td><td class="num">${nf(x.qtd)}</td><td class="num">${rs(x.valor)}</td><td class="num">${nf(x.pedidos)}</td><td class="num ${x.estoque !== null && x.estoque <= 0 ? 'verm b' : ''}">${x.estoque === null ? '—' : fEst(x)}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhum corte.</td></tr>'}
    </tbody></table></div></div></div>
    <p class="mut peq" style="margin:8px 0 0">Corte = quantidade vendida menos a quantidade conferida (QuantConf) nos pedidos que passaram pela conferência, pelo preço do item.</p></section>`;
}

// ============================================================ TABELA ORDENÁVEL (com busca e limite de linhas)
/** cols: [{k, t, num, h(linha) → html, txt(linha) → texto da busca}] */
function tabelaOrd(el, titulo, cols, linhas, op = {}) {
  const st = { ord: op.ord || cols[0].k, dir: op.dir || -1, busca: '' };
  const MAX = op.max || 400;
  const desenhar = () => {
    const vis = linhas.filter((x) => !st.busca || cols.map((c) => (c.txt ? c.txt(x) : x[c.k])).join(' ').toLowerCase().includes(st.busca))
      .sort((a, b) => { const A = a[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15), B = b[st.ord] ?? (st.dir < 0 ? -1e15 : 1e15); return (A > B ? 1 : A < B ? -1 : 0) * st.dir; });
    el.innerHTML = `<div class="cab"><h2>${titulo}</h2><span class="mut peq">${nf(vis.length)} na lista${op.nota ? ' · ' + op.nota : ''}</span></div>
      ${linhas.length > 12 ? `<div class="filtros-cart"><input type="search" class="busca-t" placeholder="Procurar…" value="${esc(st.busca)}" aria-label="Procurar na tabela"></div>` : ''}
      <div class="rolagem" style="max-height:${op.altura || '70vh'}"><table class="t" style="min-width:${op.largura || 900}px"><thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''} ordena" data-ord="${c.k}">${c.t}${st.ord === c.k ? (st.dir < 0 ? ' ▼' : ' ▲') : ''}</th>`).join('')}</tr></thead>
      <tbody>${vis.slice(0, MAX).map((x) => `<tr>${cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.h ? c.h(x) : esc(x[c.k] ?? '')}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="vazio">Nada para mostrar.</td></tr>`}</tbody></table></div>
      ${vis.length > MAX ? `<p class="mut peq">Mostrando ${MAX} de ${nf(vis.length)}. Use a busca para achar os outros.</p>` : ''}`;
    el.querySelectorAll('[data-ord]').forEach((th) => { th.onclick = () => { const k = th.dataset.ord; if (st.ord === k) st.dir = -st.dir; else { st.ord = k; st.dir = cols.find((c) => c.k === k).num ? -1 : 1; } desenhar(); }; });
    const bi = el.querySelector('.busca-t');
    if (bi) bi.oninput = () => { st.busca = bi.value.trim().toLowerCase(); const pos = bi.selectionStart; desenhar(); const n2 = el.querySelector('.busca-t'); n2.focus(); n2.setSelectionRange(pos, pos); };
  };
  desenhar();
}
const titulo1 = (t) => String(t || '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (a, b, c) => b + c.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (x) => x.toLowerCase());
const lkV = (cod, nome) => `<a href="#vendedor-${encodeURIComponent(cod)}">${esc(nome)}</a>`;
const lkC = (cod, nome) => `<a href="#cliente-${encodeURIComponent(cod)}">${esc(nome)}</a>`;

// ============================================================ MARGEM E DESCONTO
async function telaRentabilidade() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`rentabilidade?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = !!r.periodo.personalizado;
  $('titulo').textContent = `Margem e desconto · ${nomeEquipe()} · ${periodoTxt()}`;
  const e = r.equipe, mm = r.margemMinima ? r.margemMinima / 100 : null;
  const corM = (m) => (mm && m !== null && m < mm ? 'verm b' : '');
  const k = (rot, v, d, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${d}</span></div>`;
  C.innerHTML = `<section class="grid g-kpi">
      ${k(`Faturado ${noP()}`, rsc(e.valor), `${nf(e.pedidos)} pedidos`)}
      ${k('Margem bruta', pc(e.margem), `${rsc(e.margemR)} sobre o custo${mm ? ' · mínimo ' + pc(mm, 0) : ''}`, corM(e.margem))}
      ${k('Margem de contribuição', pc(e.contribuicao), `${rsc(e.contribuicaoR)} depois de impostos, comissão e prazo`, corM(e.contribuicao))}
      ${k('Desconto médio', pc(e.desconto), `${rsc(e.descontoR)} de desconto dado`)}
      ${k('Abaixo do preço mínimo', nf(r.totalAbaixoMinimo) + ' itens', `${rsc(e.perdaMin)} a menos que o mínimo`, r.totalAbaixoMinimo ? 'verm' : '')}
      ${k('Pedidos abaixo da margem mínima', nf(r.totalPedidosAbaixoMargem), mm ? `margem menor que ${pc(mm, 0)}` : 'margem mínima não configurada', r.totalPedidosAbaixoMargem ? 'lar' : '')}
    </section>
    <section class="card"><div class="cab"><h2>Do faturado à margem de contribuição</h2><span class="mut peq">juros de ${nf(r.parametros.taxaMes, 1)}% ao mês sobre o prazo · frete ${nf(r.parametros.fretePct, 1)}% · ajuste em Configurações</span></div>
      ${[['Faturado', e.valor, ''], ['(−) Custo da mercadoria', -e.custo, ''], ['= Margem bruta', e.margemR, 'b'], ['(−) Impostos (ICMS, PIS, COFINS)', -e.impostos, ''], ['(−) Comissão', -e.comissao, ''],
        ['(−) Custo do prazo dado', -e.financeiro, ''], ['(−) Frete', -e.frete, ''], ['= Margem de contribuição', e.contribuicaoR, 'b']].map(([t, v, c]) => `<div class="cascata ${c}"><span>${t}</span><span class="cs-bar"><i style="width:${Math.min(100, Math.abs(v) / (e.valor || 1) * 100)}%" class="${v < 0 ? 'neg' : ''}"></i></span><span class="num">${rs(v)}</span><span class="num mut">${pc(v / (e.valor || 1))}</span></div>`).join('')}
    </section>
    <section class="card" id="rtVend"></section><section class="card" id="rtFab"></section><section class="card" id="rtProd"></section>
    <section class="card" id="rtMin"></section><section class="card" id="rtPedM"></section><section class="card" id="rtCli"></section>`;
  const colsBase = [
    { k: 'valor', t: 'Faturado', num: true, h: (x) => rs(x.valor) }, { k: 'custo', t: 'Custo', num: true, h: (x) => rs(x.custo) },
    { k: 'margemR', t: 'Margem R$', num: true, h: (x) => rs(x.margemR) }, { k: 'margem', t: 'Margem %', num: true, h: (x) => `<span class="${corM(x.margem)}">${pc(x.margem)}</span>` },
    { k: 'desconto', t: 'Desconto %', num: true, h: (x) => pc(x.desconto) }, { k: 'descontoR', t: 'Desconto R$', num: true, h: (x) => rs(x.descontoR) },
    { k: 'itensAbaixoMin', t: 'Itens abaixo do mínimo', num: true, h: (x) => (x.itensAbaixoMin ? `<span class="verm b">${nf(x.itensAbaixoMin)}</span>` : '0') },
    { k: 'perdaMin', t: 'A menos que o mínimo', num: true, h: (x) => (x.perdaMin ? rs(x.perdaMin) : '—') },
    { k: 'impostos', t: 'Impostos', num: true, h: (x) => rs(x.impostos) }, { k: 'comissao', t: 'Comissão', num: true, h: (x) => rs(x.comissao) },
    { k: 'financeiro', t: 'Custo do prazo', num: true, h: (x) => rs(x.financeiro) },
    { k: 'contribuicaoR', t: 'Contribuição R$', num: true, h: (x) => rs(x.contribuicaoR) }, { k: 'contribuicao', t: 'Contribuição %', num: true, h: (x) => `<span class="${corM(x.contribuicao)} b">${pc(x.contribuicao)}</span>` },
  ];
  tabelaOrd($('rtVend'), 'Por vendedor', [{ k: 'nome', t: 'Vendedor', h: (x) => `${lkV(x.cod, x.nome)} ${codV(x)}` }, ...colsBase], r.porVendedor, { ord: 'margem', dir: 1, largura: 1650, nota: 'menor margem primeiro' + (mm ? ' · vermelho: abaixo da margem mínima' : '') });
  tabelaOrd($('rtFab'), 'Por fabricante', [{ k: 'nome', t: 'Fabricante', h: (x) => linkFab(x.cod, x.nome) }, { k: 'participacao', t: 'Participação', num: true, h: (x) => pc(x.participacao) }, ...colsBase], r.porFabricante, { ord: 'valor', largura: 1700 });
  tabelaOrd($('rtProd'), 'Por produto', [{ k: 'cod', t: 'Código', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span>` }, { k: 'nome', t: 'Descrição', txt: (x) => `${x.cod} ${x.nome} ${x.fabricante}` }, { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) },
    { k: 'qtd', t: 'Qtd.', num: true, h: (x) => nf(x.qtd) }, { k: 'precoMedio', t: 'Preço médio', num: true, h: (x) => rs(x.precoMedio).replace(/^R\$ (\d+)$/, 'R$ $1') }, { k: 'custoMedio', t: 'Custo médio', num: true, h: (x) => nf(x.custoMedio, 2) }, ...colsBase], r.porProduto, { ord: 'valor', largura: 1950 });
  tabelaOrd($('rtMin'), 'Itens vendidos abaixo do preço mínimo', [{ k: 'n', t: 'Pedido' }, { k: 'd', t: 'Data', h: (x) => brD(x.d) }, { k: 'cliente', t: 'Cliente', h: (x) => lkC(x.c, x.cliente) }, { k: 'vendedor', t: 'Vendedor', h: (x) => lkV(x.v, x.vendedor) },
    { k: 'produto', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.p))}</span> ${esc(x.produto)}`, txt: (x) => `${x.p} ${x.produto} ${x.cliente} ${x.vendedor} ${x.n}` }, { k: 'q', t: 'Qtd.', num: true, h: (x) => nf(x.q) },
    { k: 'vi', t: 'Preço vendido', num: true, h: (x) => nf(x.vi, 2) }, { k: 'pmin', t: 'Preço mínimo', num: true, h: (x) => nf(x.pmin, 2) }, { k: 'perda', t: 'A menos', num: true, h: (x) => `<span class="verm b">${nf(x.perda, 2)}</span>` }],
  r.abaixoMinimo, { ord: 'perda', largura: 1200, nota: r.totalAbaixoMinimo > r.abaixoMinimo.length ? `os ${nf(r.abaixoMinimo.length)} maiores de ${nf(r.totalAbaixoMinimo)}` : '' });
  tabelaOrd($('rtPedM'), `Pedidos abaixo da margem mínima${mm ? ' (' + pc(mm, 0) + ')' : ''}`, [{ k: 'n', t: 'Pedido' }, { k: 'd', t: 'Data', h: (x) => brD(x.d) }, { k: 'cliente', t: 'Cliente', h: (x) => lkC(x.c, x.cliente), txt: (x) => `${x.n} ${x.cliente} ${x.vendedor}` },
    { k: 'vendedor', t: 'Vendedor', h: (x) => lkV(x.v, x.vendedor) }, { k: 'valor', t: 'Valor', num: true, h: (x) => rs(x.valor) }, { k: 'margem', t: 'Margem', num: true, h: (x) => `<span class="verm b">${pc(x.margem)}</span>` }, { k: 'desconto', t: 'Desconto', num: true, h: (x) => pc(x.desconto) }],
  r.pedidosAbaixoMargem, { ord: 'margem', dir: 1, largura: 900 });
  tabelaOrd($('rtCli'), 'Por cliente', [{ k: 'nome', t: 'Cliente', h: (x) => lkC(x.cod, x.nome), txt: (x) => `${x.cod} ${x.nome} ${x.vendedorNome}` }, { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.vendedor, x.vendedorNome) }, ...colsBase], r.porCliente, { ord: 'valor', largura: 1800, nota: 'os 300 que mais compraram' });
}

// ============================================================ VISITAS
const ST_VIS = { pedido: ['Visitado com pedido', 'ok'], motivo: ['Não comprou', 'at'], semMotivo: ['Visitado sem motivo informado', ''], naoVisitado: ['Não visitado', 'cr'], hoje: ['Agenda de hoje', ''] };
async function telaVisitas() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`visitas?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  $('titulo').textContent = `Visitas · ${nomeEquipe()} · ${periodoTxt()}`;
  if (!r.disponivel) { C.innerHTML = '<section class="card" style="max-width:760px"><h2 style="margin-bottom:8px">Sem agenda de visitas</h2><p class="mut">Não encontrei a tabela ClientesVisitas no banco (ou ela não tem visitas no período). Quando o ATIVO registrar as visitas, elas aparecem aqui com os motivos de não compra.</p></section>'; return; }
  PERS = !!r.periodo.personalizado;
  const g = r.geral;
  const st = { f: 'todos', v: '', m: '', busca: '' };
  const kpi = (f, rot, n, sub, cls = '') => `<button class="card kpi kpi-btn" data-kf="${f}"><span class="r">${rot}</span><span class="v ${cls}">${nf(n)}</span><span class="d">${sub}</span></button>`;
  const maxM = Math.max(1, ...r.motivos.map((m) => m.qtd));
  const num = (n, f, v) => (n ? `<a role="button" tabindex="0" data-f="${f}" data-v="${esc(v)}">${nf(n)}</a>` : '<span class="mut">0</span>');
  const nomeMot = Object.fromEntries(r.motivos.map((m) => [m.cod, m.nome]));
  C.innerHTML = `<section class="grid g-kpi">
      ${kpi('todos', 'Visitas agendadas', g.agendadas, `${nf(g.agendaHoje)} na agenda de hoje`)}
      ${kpi('visitadas', 'Visitadas', g.visitadas, `${pc(g.cobertura)} da agenda até ontem`, 'azul')}
      ${kpi('pedido', 'Com pedido', g.comPedido, `${pc(g.efetividade)} das visitas viraram pedido`, 'azul')}
      ${kpi('motivo', 'Não compraram', g.comMotivo, 'com motivo informado', 'lar')}
      ${kpi('semMotivo', 'Sem motivo informado', g.semMotivo, 'visitou, não vendeu e não disse por quê')}
      ${kpi('naoVisitado', 'Não visitados', g.naoVisitadas, 'estavam na agenda e ninguém foi', 'verm')}
    </section>
    <section class="linha"><div class="card"><h2 style="margin-bottom:12px">Por que não compraram</h2>
      ${r.motivos.map((m) => `<div class="hb"><span><a role="button" tabindex="0" data-mot="${esc(m.cod)}">${esc(m.nome)}</a></span><div class="tr"><i style="width:${m.qtd / maxM * 100}%;background:#D9681E"></i></div><b>${nf(m.qtd)} · ${pc(m.pct, 0)}</b></div>`).join('') || '<div class="vazio">Nenhum motivo registrado.</div>'}</div>
    <div class="card largo"><div class="cab"><h2>Por vendedor</h2><span class="mut peq">Menor efetividade primeiro · clique num número para ver os clientes</span></div>
      <div class="rolagem"><table class="t" style="min-width:980px"><thead><tr><th>Vendedor</th><th class="num">Agendadas</th><th class="num">Visitadas</th><th>Cobertura</th><th class="num">Com pedido</th><th>Efetividade</th><th class="num">Não compraram</th><th class="num">Sem motivo</th><th class="num">Não visitados</th><th>Motivo mais comum</th></tr></thead><tbody>
      ${r.porVendedor.map((v) => { const top = Object.entries(v.motivos).sort((a, b) => b[1] - a[1])[0];
        return `<tr><th>${lkV(v.cod, v.nome)} ${codV(v)}</th><td class="num">${num(v.agendadas, 'todos', v.cod)}</td><td class="num">${num(v.visitadas, 'visitadas', v.cod)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${(v.cobertura || 0) * 100}%"></i></div><span>${pc(v.cobertura, 0)}</span></div></td><td class="num">${num(v.comPedido, 'pedido', v.cod)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${(v.efetividade || 0) * 100}%"></i></div><span>${pc(v.efetividade, 0)}</span></div></td><td class="num">${num(v.comMotivo, 'motivo', v.cod)}</td><td class="num">${num(v.semMotivo, 'semMotivo', v.cod)}</td>
        <td class="num ${v.naoVisitadas ? 'verm' : ''}">${num(v.naoVisitadas, 'naoVisitado', v.cod)}</td><td>${top ? esc(nomeMot[top[0]] || top[0]) + ` <span class="mut">(${top[1]})</span>` : '—'}</td></tr>`; }).join('')}
      </tbody></table></div></div></section>
    <section class="card" id="listaVis"></section>`;
  const FIL = [['todos', 'Todas'], ['pedido', 'Com pedido'], ['motivo', 'Não compraram'], ['semMotivo', 'Sem motivo'], ['naoVisitado', 'Não visitados'], ['hoje', 'Agenda de hoje']];
  const passa = (x, f) => (f === 'todos' ? true : f === 'visitadas' ? ['pedido', 'motivo', 'semMotivo'].includes(x.status) : x.status === f);
  const desenhar = () => {
    const el = $('listaVis');
    const base0 = r.linhas.filter((x) => (!st.v || x.vendedor === st.v) && (!st.m || x.motivo === st.m) && (!st.busca || `${x.cod} ${x.nome} ${x.bairro} ${x.vendedorNome} ${x.motivoNome}`.toLowerCase().includes(st.busca)));
    const vis = base0.filter((x) => passa(x, st.f));
    el.innerHTML = `<div class="cab"><h2>Agenda de visitas${st.v ? ' de ' + esc((r.porVendedor.find((v) => v.cod === st.v) || {}).nome || st.v) : ''}${st.m ? ' · ' + esc(nomeMot[st.m] || st.m) : ''}</h2><span class="mut peq">${nf(vis.length)} visitas na lista</span></div>
      <div class="filtros-cart">${FIL.map(([k2, t]) => `<button class="chip-f${st.f === k2 ? ' ativo' : ''}" data-fv="${k2}">${t} <b>${nf(base0.filter((x) => passa(x, k2)).length)}</b></button>`).join('')}
        <select id="visVend" aria-label="Vendedor"><option value="">Todos os vendedores</option>${r.porVendedor.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.v ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select>
        <select id="visMot" aria-label="Motivo"><option value="">Todos os motivos</option>${r.motivos.map((m) => `<option value="${esc(m.cod)}"${m.cod === st.m ? ' selected' : ''}>${esc(m.nome)}</option>`).join('')}</select>
        <input type="search" id="buscaVis" placeholder="Procurar cliente, bairro…" value="${esc(st.busca)}" aria-label="Procurar cliente"></div>
      <div class="rolagem" style="max-height:72vh"><table class="t" style="min-width:1000px"><thead><tr><th>Data</th><th>Código</th><th>Cliente</th><th>Bairro</th><th>Vendedor</th><th>Situação</th><th>Motivo</th></tr></thead><tbody>
      ${vis.slice(0, 800).map((x) => { const s2 = ST_VIS[x.status] || ['', '']; return `<tr><td>${dt(x.data)} <span class="mut peq">${diaSem(x.data).slice(0, 3)}</span></td><td class="cod">${esc(codM(x.cod))}</td><th>${lkC(x.cod, x.nome)}</th><td>${esc(x.bairro)}</td>
        <td>${lkV(x.vendedor, x.vendedorNome)} <span class="cod-v">${esc(x.vendedorCodigo)}</span></td><td><span class="chip ${s2[1]}">${s2[0]}</span></td><td>${esc(x.motivoNome)}</td></tr>`; }).join('') || '<tr><td colspan="7" class="vazio">Nenhuma visita nesse filtro.</td></tr>'}
      </tbody></table></div>${vis.length > 800 ? `<p class="mut peq">Mostrando 800 de ${nf(vis.length)}. Escolha um vendedor ou use a busca.</p>` : ''}`;
    el.querySelectorAll('[data-fv]').forEach((b) => { b.onclick = () => { st.f = b.dataset.fv; desenhar(); }; });
    el.querySelector('#visVend').onchange = (ev) => { st.v = ev.target.value; desenhar(); };
    el.querySelector('#visMot').onchange = (ev) => { st.m = ev.target.value; if (st.m) st.f = 'motivo'; desenhar(); };
    const bi = el.querySelector('#buscaVis'); bi.oninput = () => { st.busca = bi.value.trim().toLowerCase(); const pos = bi.selectionStart; desenhar(); const n2 = el.querySelector('#buscaVis'); n2.focus(); n2.setSelectionRange(pos, pos); };
  };
  const ir = () => $('listaVis').scrollIntoView({ behavior: 'smooth', block: 'start' });
  C.querySelectorAll('[data-kf]').forEach((b) => { b.onclick = () => { st.f = b.dataset.kf; st.v = ''; st.m = ''; desenhar(); ir(); }; });
  C.querySelectorAll('[data-f]').forEach((a) => { a.onclick = () => { st.f = a.dataset.f; st.v = a.dataset.v; st.m = ''; desenhar(); ir(); }; });
  C.querySelectorAll('[data-mot]').forEach((a) => { a.onclick = () => { st.f = 'motivo'; st.m = a.dataset.mot; desenhar(); ir(); }; });
  desenhar();
}

// ============================================================ RESUMO DO DIA
async function telaResumo() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`resumo?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = false;
  const perTxt = r.umDia ? `${diaSem(r.hoje)}, ${brD(r.hoje)}` : `${brD(r.ini)} a ${brD(r.hoje)}`;
  const curto = r.umDia ? (r.hoje === E.hoje ? 'hoje' : `em ${dt(r.hoje)}`) : 'no período';
  $('titulo').textContent = `Resumo ${r.umDia ? 'de' : 'de'} ${perTxt} · ${nomeEquipe()}`;
  const d = r.noPeriodo, m = r.mes;
  const k = (rot, v, sub, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${sub}</span></div>`;
  const metaTxt = d.metaPeriodo ? `meta ${r.umDia ? 'do dia' : `de ${nf(r.diasUteis)} dias úteis`}: ${rsc(d.metaPeriodo)} · ${pc(d.pctPeriodo)}` : 'sem meta cadastrada';
  const texto = [
    `*Resumo de vendas – ${perTxt}*`, `${nomeEquipe()}`, '',
    `Faturado ${curto}: ${rs(d.valor)} (${nf(d.pedidos)} pedidos, ${nf(d.clientes)} clientes)`,
    d.metaPeriodo ? `Meta ${r.umDia ? 'do dia' : 'do período'}: ${rs(d.metaPeriodo)} → ${d.valor >= d.metaPeriodo ? 'bateu ✅' : `${pc(d.pctPeriodo)} ⚠️`}` : null, '',
    `*Mês até ${dt(r.hoje)}:* ${rs(m.realizado)}${m.meta ? ` de ${rs(m.meta)} (${pc(m.pctMeta)})` : ''}`,
    `Projeção: ${rs(m.projecao)}${m.meta ? ` (${pc(m.pctProjecao)} da meta)` : ''}`,
    m.meta && m.necessarioDia ? `Para bater a meta: ${rs(m.necessarioDia)} por dia útil` : null,
    `Positivação: ${pc(m.positivacao)} (${nf(m.positivados)} de ${nf(m.carteira)} clientes)`,
    `Bonificação no mês: ${rs(r.bonificacao.valor)} · Devoluções: ${rs(r.devolucao.valor)}`, '',
    `*Vendedores ${curto}:*`,
    ...r.vendedores.map((v) => `• ${v.guerra || v.nome}: ${rs(v.valor)}${v.bateu === null ? '' : v.bateu ? ' ✅' : ' ⚠️'}${v.pctMeta !== null && v.pctMeta !== undefined ? ` · mês ${pc(v.pctMeta, 0)} da meta` : ''}`),
    r.alertas.length ? '' : null, r.alertas.length ? '*Atenção:*' : null,
    ...r.alertas.map((a) => `• ${a.titulo}`),
  ].filter((x) => x !== null).join('\n');
  C.innerHTML = `<section class="grid g-kpi">
      ${k(`Faturado ${curto}`, rsc(d.valor), metaTxt, d.metaPeriodo ? (d.valor >= d.metaPeriodo ? 'azul' : 'lar') : '')}
      ${k(`Pedidos ${curto}`, nf(d.pedidos), `${nf(d.clientes)} clientes · ticket ${rsc(d.ticket)}`)}
      ${k(`Margem ${curto}`, pc(d.margem), '')}
      ${k(`Mês até ${dt(r.hoje)}`, rsc(m.realizado), m.meta ? `${pc(m.pctMeta)} da meta de ${rsc(m.meta)}` : 'sem meta')}
      ${k('Projeção do mês', rsc(m.projecao), m.meta ? `${pc(m.pctProjecao)} da meta${m.necessarioDia ? ` · precisa ${rsc(m.necessarioDia)}/dia` : ''}` : '', m.meta ? (m.pctProjecao >= 1 ? 'azul' : 'lar') : '')}
      ${k('A faturar', rsc(r.aFaturar.valor), `${nf(r.aFaturar.pedidos)} pedidos em aberto`)}
    </section>
    <section class="linha"><div class="card largo"><div class="cab"><h2>Vendedores ${r.umDia ? (r.hoje === E.hoje ? 'hoje' : 'em ' + perTxt) : 'de ' + perTxt}</h2><span class="mut peq">✓ bateu a meta ${r.umDia ? 'do dia' : 'do período'} (meta do mês ÷ dias úteis)</span></div>
      <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Vendedor</th><th class="num">Vendeu</th><th class="num">Pedidos</th><th class="num">Clientes</th><th class="num">Meta ${r.umDia ? 'do dia' : 'do período'}</th><th></th><th class="num">Mês</th><th>% da meta do mês</th><th>Ritmo</th></tr></thead><tbody>
      ${r.vendedores.map((v) => `<tr><th>${lkV(v.cod, v.nome)} ${codV(v)}</th><td class="num b">${rs(v.valor)}</td><td class="num">${nf(v.pedidos)}</td><td class="num">${nf(v.clientes)}</td><td class="num">${rs(v.metaPeriodo)}</td>
        <td>${v.bateu === null ? '' : v.bateu ? '<span class="chip ok">✓ bateu</span>' : `<span class="chip at">${pc(v.pctPeriodo, 0)}</span>`}</td><td class="num">${rs(v.realizado)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${Math.min(100, (v.pctMeta || 0) * 100)}%"></i></div><span>${pc(v.pctMeta)}</span></div></td><td>${chipStatus(v.status, v.ritmo)}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="card"><div class="cab"><h2>Para mandar no WhatsApp</h2><span style="display:flex;gap:6px"><button id="bCopiar">Copiar texto</button><a id="bWhats" class="bt-whats" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(texto)}">Abrir no WhatsApp</a></span></div>
        <textarea id="txtResumo" readonly style="width:100%;min-height:360px;font:13px/1.45 inherit;border:1px solid var(--line);border-radius:9px;padding:10px">${esc(texto)}</textarea>
        <span id="msgCopia" class="ok-msg peq"></span></div></section>
    ${r.alertas.length ? `<section class="card"><h2 style="margin-bottom:10px">O que olhar hoje</h2>${r.alertas.map((a) => `<div class="par"><span><b>${esc(a.titulo)}</b></span><span class="mut">${esc(a.detalhe || '')}</span></div>`).join('')}<p class="peq" style="margin:10px 0 0"><a href="#painel">Abrir o painel completo ›</a></p></section>` : ''}`;
  $('bCopiar').onclick = async () => {
    const t = $('txtResumo');
    try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); }
    $('msgCopia').textContent = 'Copiado. É só colar no WhatsApp.';
  };
}


// ============================================================ ROTA E GPS
const LOCAL = { noPonto: ['No ponto do cliente', 'ok'], longe: ['Longe do cliente', 'cr'], semGps: ['Sem GPS', 'at'], semCadastro: ['Cliente sem localização', ''] };
const fDist = (m) => (m === null || m === undefined ? '—' : m >= 1000 ? nf(m / 1000, 1) + ' km' : nf(m) + ' m');
const linkMapa = (x) => (x.local === 'semGps' ? '' : x.cliLat !== null
  ? `<a href="https://www.google.com/maps/dir/${x.lat},${x.lon}/${x.cliLat},${x.cliLon}" target="_blank" rel="noopener">ver no mapa</a>`
  : `<a href="https://www.google.com/maps/search/?api=1&query=${x.lat},${x.lon}" target="_blank" rel="noopener">ver no mapa</a>`);
function mapaDia(l, raio) {
  const pts = l.filter((x) => x.local !== 'semGps');
  const todos = [...pts.map((x) => [x.lat, x.lon]), ...pts.filter((x) => x.cliLat !== null).map((x) => [x.cliLat, x.cliLon])];
  if (!todos.length) return '<div class="vazio">Nenhum ponto de GPS neste dia.</div>';
  const W = 900, H = 480, M = 40;
  const lat0 = Math.min(...todos.map((p) => p[0])), lat1 = Math.max(...todos.map((p) => p[0])), lon0 = Math.min(...todos.map((p) => p[1])), lon1 = Math.max(...todos.map((p) => p[1]));
  const kx = Math.cos(((lat0 + lat1) / 2) * Math.PI / 180);
  const larg = Math.max((lon1 - lon0) * kx, 0.002), alt = Math.max(lat1 - lat0, 0.002);
  const esc_ = Math.min((W - 2 * M) / larg, (H - 2 * M) / alt);
  const X = (lon) => M + ((lon - lon0) * kx) * esc_ + ((W - 2 * M) - larg * esc_) / 2, Y = (lat) => H - M - (lat - lat0) * esc_ - ((H - 2 * M) - alt * esc_) / 2;
  const metrosPx = esc_ / 111000; const escala = [100, 200, 500, 1000, 2000, 5000, 10000].find((m) => m * metrosPx > 60) || 10000;
  const cor = (x) => (x.local === 'longe' ? '#9B1C1C' : x.tipo === 'naoCompra' ? '#D9681E' : '#0E7C85');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;background:#F7F8F6;border-radius:10px" role="img" aria-label="Trajeto do dia com ${pts.length} pontos">
    ${pts.filter((x) => x.cliLat !== null).map((x) => `<line x1="${X(x.lon)}" y1="${Y(x.lat)}" x2="${X(x.cliLon)}" y2="${Y(x.cliLat)}" stroke="${x.local === 'longe' ? '#9B1C1C' : '#9AA3AF'}" stroke-width="1.5" stroke-dasharray="4 4"/>
      <rect x="${X(x.cliLon) - 5}" y="${Y(x.cliLat) - 5}" width="10" height="10" fill="#fff" stroke="#5B6472" stroke-width="1.5"><title>${esc(x.nome)} (ponto cadastrado)</title></rect>`).join('')}
    <polyline points="${pts.map((x) => `${X(x.lon)},${Y(x.lat)}`).join(' ')}" fill="none" stroke="#16202B" stroke-width="2" stroke-opacity=".45"/>
    ${pts.map((x, i) => `<g><circle cx="${X(x.lon)}" cy="${Y(x.lat)}" r="11" fill="${cor(x)}" stroke="#fff" stroke-width="2"><title>${i + 1}. ${x.hora} ${esc(x.nome)} · ${x.tipo === 'pedido' ? 'pedido' : 'não compra: ' + esc(x.motivo)} · ${fDist(x.dist)} do cliente</title></circle>
      <text x="${X(x.lon)}" y="${Y(x.lat) + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#fff" pointer-events="none">${i + 1}</text></g>`).join('')}
    <g font-size="11" fill="#3A4352"><line x1="${W - M - escala * metrosPx}" y1="${H - 14}" x2="${W - M}" y2="${H - 14}" stroke="#3A4352" stroke-width="3"/><text x="${W - M}" y="${H - 20}" text-anchor="end">${fDist(escala)}</text></g>
  </svg>`;
}
let gpsMapa = null;
async function telaGps() {
  gpsMapa = null;
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`gps?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  $('titulo').textContent = `Rota e GPS · ${nomeEquipe()} · ${periodoTxt()}`;
  if (!r.disponivel) { C.innerHTML = '<section class="card" style="max-width:760px"><h2 style="margin-bottom:8px">Sem dados de GPS</h2><p class="mut">Não encontrei pedidos do celular (tabela Prevendas) nem visitas com latitude e longitude no período.</p></section>'; return; }
  PERS = !!r.periodo.personalizado;
  const g = r.geral;
  const kpi = (f, rot, v, sub, cls = '') => `<button class="card kpi kpi-btn" data-kf="${f}"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${sub}</span></button>`;
  const num = (n, f, v) => (n ? `<a role="button" tabindex="0" data-f="${f}" data-v="${esc(v)}">${nf(n)}</a>` : '<span class="mut">0</span>');
  C.innerHTML = `<section class="grid g-kpi">
      ${kpi('todos', 'Pedidos e não compras com registro', nf(g.eventos), `${nf(g.pedidos)} pedidos · ${nf(g.naoCompra)} não compras`)}
      ${kpi('noPonto', 'No ponto do cliente', pc(g.pctNoPonto), `até ${fDist(r.raio)} do endereço cadastrado`, 'azul')}
      ${kpi('longe', 'Longe do cliente', nf(g.longe), `${nf(g.longePedidos)} pedidos e ${nf(g.longe - g.longePedidos)} não compras a mais de ${fDist(r.raio)}`, 'verm')}
      ${kpi('fora', 'Fora da rota', nf(g.fora), `${pc(g.pctFora)} · cliente não estava na agenda do dia`, 'lar')}
      ${kpi('semGps', 'Sem GPS', nf(g.semGps), 'o celular não mandou o ponto')}
      ${kpi('semCadastro', 'Cliente sem localização', nf(g.semCadastro), `${nf(r.clientesComLocal)} clientes com ponto cadastrado`)}
    </section>
    <section class="card"><div class="cab"><h2>Por vendedor</h2><span class="mut peq">Menor % no ponto primeiro · clique num número para ver a lista</span></div>
      <div class="rolagem"><table class="t" style="min-width:1100px"><thead><tr><th>Vendedor</th><th class="num">Pedidos</th><th class="num">Não compras</th><th>No ponto do cliente</th><th class="num">Longe</th><th class="num">Dentro da rota</th><th class="num">Fora da rota</th><th class="num">Sem GPS</th><th class="num">Dias</th><th class="num">Km por dia</th><th></th></tr></thead><tbody>
      ${r.porVendedor.map((v) => `<tr><th>${lkV(v.cod, v.nome)} ${codV(v)}</th><td class="num">${nf(v.pedidos)}</td><td class="num">${nf(v.naoCompra)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${(v.pctNoPonto || 0) * 100}%"></i></div><span>${pc(v.pctNoPonto, 0)}</span></div></td>
        <td class="num ${v.longe ? 'verm b' : ''}">${num(v.longe, 'longe', v.cod)}</td><td class="num">${num(v.dentro, 'dentro', v.cod)}</td><td class="num ${v.fora ? 'lar b' : ''}">${num(v.fora, 'fora', v.cod)}</td>
        <td class="num">${num(v.semGps, 'semGps', v.cod)}</td><td class="num">${nf(v.dias)}</td><td class="num">${v.kmMedio === null ? '—' : nf(v.kmMedio, 1)}</td>
        <td><a role="button" tabindex="0" data-dia="${esc(v.cod)}">ver trajeto</a></td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="card" id="trajeto"></section>
    <section class="card" id="listaGps"></section>`;
  // ---- trajeto do dia (ponto A, ponto B…)
  const vends = r.porVendedor;
  const st = { v: vends[0] ? vends[0].cod : '', d: '', f: 'todos', fv: '', busca: '' };
  const desenharTrajeto = () => {
    const el = $('trajeto');
    const dias = [...new Set(r.linhas.filter((x) => x.v === st.v).map((x) => x.data))].sort().reverse();
    if (!dias.includes(st.d)) st.d = dias[0] || '';
    const l = r.linhas.filter((x) => x.v === st.v && x.data === st.d);
    const km = r.km[`${st.v}|${st.d}`];
    el.innerHTML = `<div class="cab"><h2>Trajeto do dia</h2><span class="mut peq">${nf(l.length)} paradas${km ? ` · ${nf(km, 1)} km entre os pontos` : ''}</span><a role="button" tabindex="0" id="trMapa">Ver nas ruas do mapa ›</a></div>
      <div class="filtros-cart"><select id="trV" aria-label="Vendedor">${vends.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.v ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select>
        <select id="trD" aria-label="Dia">${dias.map((d) => `<option value="${d}"${d === st.d ? ' selected' : ''}>${diaSem(d)}, ${brD(d)}</option>`).join('')}</select>
        <span class="leg"><span><i style="background:#0E7C85;border-radius:50%"></i>pedido</span><span><i style="background:#D9681E;border-radius:50%"></i>não compra</span><span><i style="background:#9B1C1C;border-radius:50%"></i>longe do cliente</span><span><i style="background:#fff;border:1.5px solid #5B6472"></i>ponto cadastrado do cliente</span></span></div>
      <div class="linha"><div style="flex:3 1 560px"><div id="gpsMapa" class="mapa" style="height:480px;min-height:0;margin-top:0"></div></div>
      <div style="flex:2 1 380px"><div class="rolagem" style="max-height:480px"><table class="t"><thead><tr><th class="num">#</th><th>Hora</th><th>Cliente</th><th>O que fez</th><th>Rota</th><th class="num">Distância do cliente</th><th></th></tr></thead><tbody>
      ${l.map((x, i) => { const lc = LOCAL[x.local]; return `<tr><td class="num b">${x.local === 'semGps' ? '—' : l.filter((y, j) => j <= i && y.local !== 'semGps').length}</td><td>${esc(x.hora || '—')}</td><td>${lkC(x.c, x.nome)}<br><span class="mut peq">${esc(x.bairro)}</span></td>
        <td>${x.tipo === 'pedido' ? '<span class="chip ok">pedido</span>' : `<span class="chip at">não comprou</span> <span class="peq">${esc(x.motivo)}</span>`}</td>
        <td>${x.rota === 'dentro' ? 'dentro' : '<span class="lar b">fora</span>'}</td><td class="num"><span class="chip ${lc[1]}">${x.local === 'noPonto' || x.local === 'longe' ? fDist(x.dist) : lc[0]}</span></td><td>${linkMapa(x)}</td></tr>`; }).join('') || '<tr><td colspan="7" class="vazio">Nada neste dia.</td></tr>'}
      </tbody></table></div></div></div>`;
    carregarLeaflet().then(() => {
      if (gpsMapa) gpsMapa.remove();
      gpsMapa = criarMapa('gpsMapa'); const camada = window.L.layerGroup().addTo(gpsMapa);
      const pts = l.filter((x) => x.local !== 'semGps');
      if (pts.length) pintarAB(window.L, gpsMapa, camada, pts); else { gpsMapa.setView([-3.1, -60.02], 12); $('gpsMapa').insertAdjacentHTML('beforeend', '<div class="mapa-aviso">Nenhum ponto de GPS neste dia.</div>'); }
      setTimeout(() => gpsMapa.invalidateSize(), 50);
    }).catch((e) => { $('gpsMapa').innerHTML = `<div class="erro">${esc(e.message)}</div>`; });
    el.querySelector('#trMapa').onclick = () => { sessionStorage.setItem('mapaAbrir', JSON.stringify({ v: st.v, d: st.d })); location.hash = '#mapa'; };
    el.querySelector('#trV').onchange = (ev) => { st.v = ev.target.value; st.d = ''; desenharTrajeto(); };
    el.querySelector('#trD').onchange = (ev) => { st.d = ev.target.value; desenharTrajeto(); };
  };
  // ---- lista
  const FIL = [['todos', 'Todos'], ['longe', 'Longe do cliente'], ['fora', 'Fora da rota'], ['dentro', 'Dentro da rota'], ['semGps', 'Sem GPS'], ['naoCompra', 'Não compras'], ['pedido', 'Pedidos']];
  const passa = (x, f) => (f === 'todos' ? true : f === 'fora' || f === 'dentro' ? x.rota === f : f === 'naoCompra' || f === 'pedido' ? x.tipo === f : x.local === f);
  const desenharLista = () => {
    const el = $('listaGps');
    const base0 = r.linhas.filter((x) => (!st.fv || x.v === st.fv) && (!st.busca || `${x.c} ${x.nome} ${x.bairro} ${x.vendedorNome} ${x.motivo}`.toLowerCase().includes(st.busca)));
    const vis = base0.filter((x) => passa(x, st.f)).slice().sort((a, b) => (b.data > a.data ? 1 : b.data < a.data ? -1 : 0) || (b.hora > a.hora ? 1 : -1));
    el.innerHTML = `<div class="cab"><h2>Pedidos e não compras com localização</h2><span class="mut peq">${nf(vis.length)} na lista</span></div>
      <div class="filtros-cart">${FIL.map(([k2, t]) => `<button class="chip-f${st.f === k2 ? ' ativo' : ''}" data-fg="${k2}">${t} <b>${nf(base0.filter((x) => passa(x, k2)).length)}</b></button>`).join('')}
        <select id="gV" aria-label="Vendedor"><option value="">Todos os vendedores</option>${vends.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.fv ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select>
        <input type="search" id="buscaGps" placeholder="Procurar cliente, bairro…" value="${esc(st.busca)}" aria-label="Procurar cliente"></div>
      <div class="rolagem" style="max-height:70vh"><table class="t" style="min-width:1150px"><thead><tr><th>Data</th><th>Hora</th><th>Cliente</th><th>Bairro</th><th>Vendedor</th><th>O que fez</th><th>Rota</th><th>Onde estava</th><th class="num">Distância</th><th></th></tr></thead><tbody>
      ${vis.slice(0, 800).map((x) => { const lc = LOCAL[x.local]; return `<tr><td>${dt(x.data)}</td><td>${esc(x.hora || '—')}</td><td>${lkC(x.c, x.nome)}</td><td>${esc(x.bairro)}</td><td>${lkV(x.v, x.vendedorNome)} <span class="cod-v">${esc(x.vendedorCodigo)}</span></td>
        <td>${x.tipo === 'pedido' ? 'Pedido' + (x.doc ? ` <span class="mut peq">${esc(x.doc)}</span>` : '') : 'Não comprou: ' + esc(x.motivo)}</td><td>${x.rota === 'dentro' ? 'Dentro' : '<span class="lar b">Fora</span>'}</td>
        <td><span class="chip ${lc[1]}">${lc[0]}</span></td><td class="num">${fDist(x.dist)}</td><td>${linkMapa(x)}</td></tr>`; }).join('') || '<tr><td colspan="10" class="vazio">Nada nesse filtro.</td></tr>'}
      </tbody></table></div>${vis.length > 800 ? `<p class="mut peq">Mostrando 800 de ${nf(vis.length)}. Escolha um vendedor ou use a busca.</p>` : ''}`;
    el.querySelectorAll('[data-fg]').forEach((b) => { b.onclick = () => { st.f = b.dataset.fg; desenharLista(); }; });
    el.querySelector('#gV').onchange = (ev) => { st.fv = ev.target.value; desenharLista(); };
    const bi = el.querySelector('#buscaGps'); bi.oninput = () => { st.busca = bi.value.trim().toLowerCase(); const pos = bi.selectionStart; desenharLista(); const n2 = el.querySelector('#buscaGps'); n2.focus(); n2.setSelectionRange(pos, pos); };
  };
  const ir = (id) => $(id).scrollIntoView({ behavior: 'smooth', block: 'start' });
  C.querySelectorAll('[data-kf]').forEach((b) => { b.onclick = () => { st.f = b.dataset.kf; st.fv = ''; desenharLista(); ir('listaGps'); }; });
  C.querySelectorAll('[data-f]').forEach((a) => { a.onclick = () => { st.f = a.dataset.f; st.fv = a.dataset.v; desenharLista(); ir('listaGps'); }; });
  C.querySelectorAll('[data-dia]').forEach((a) => { a.onclick = () => { st.v = a.dataset.dia; st.d = ''; desenharTrajeto(); ir('trajeto'); }; });
  desenharTrajeto(); desenharLista();
}


// ============================================================ VOLUME E RUPTURA
async function telaVolume() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`volume?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = !!r.periodo.personalizado;
  $('titulo').textContent = `Volume e ruptura · ${nomeEquipe()} · ${periodoTxt()}`;
  const v = r.volume, ru = r.ruptura, e = v.equipe;
  const k = (rot, val, sub, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${val}</span><span class="d">${sub}</span></div>`;
  C.innerHTML = `<section class="grid g-kpi">
      ${k(`Volumes vendidos ${noP()}`, nf(e.volumes), 'só volume fechado, pelo Fator HL', 'azul')}
      ${k('Unidades vendidas', nf(e.unidades), `${nf(e.itensSemVolume)} itens não fecharam nenhum volume`)}
      ${k('Volumes por cliente', nf(div0(e.volumes, e.clientes), 1), `${nf(e.clientes)} clientes · ${nf(e.pedidos)} pedidos`)}
      ${ru.disponivel ? k(`Ruptura ${noP()}`, rsc(ru.valor), `${pc(ru.pct)} do que foi lançado na pré-venda`, ru.valor ? 'verm' : '') : ''}
      ${ru.disponivel ? k('Itens com ruptura', nf(ru.itens), `${nf(ru.pedidos)} pedidos · ${rsc(ru.naoVirou)} não viraram pedido${ru.corteConfiavel ? ` · ${rsc(ru.corte)} cortados` : ''}`, ru.itens ? 'lar' : '') : ''}
      ${ru.disponivel && ru.semPedido.qtd ? k('Pré-vendas sem pedido', nf(ru.semPedido.qtd), `${rsc(ru.semPedido.valor)} lançados que não viraram pedido nenhum`) : ''}
    </section>
    <section class="card" id="vlVend"></section>
    <section class="card" id="vlProd"></section>
    ${ru.disponivel ? '<section class="card" id="rpVend"></section><section class="card" id="rpProd"></section><section class="card" id="rpLista"></section>'
      : '<section class="card"><h2 style="margin-bottom:6px">Ruptura</h2><p class="mut">Não encontrei as tabelas de pré-venda (Prevendas e PrevendasItens) no banco.</p></section>'}
    <p class="mut peq rodape">Volume: em cada item do pedido, quantidade vendida × Fator HL do cadastro do produto, contando só o volume inteiro. Fator 1: cada unidade vendida é 1 volume. Fator 1/15 (0,0667): vender 14 não fecha volume, 15 fecha 1, 31 fecha 2. Produto sem Fator HL usa a quantidade do fornecedor.
      ${ru.disponivel ? 'Ruptura: o que o vendedor lançou na pré-venda menos o que ficou no pedido' + (ru.corteConfiavel ? ', mais o que foi cortado na conferência' : '') + ', pelo preço da pré-venda.' : ''}</p>`;
  const tv = vt => `${lkV(vt.cod, vt.nome)} ${codV(vt)}`;
  tabelaOrd($('vlVend'), 'Volume por vendedor', [{ k: 'nome', t: 'Vendedor', h: tv }, { k: 'volumes', t: 'Volumes', num: true, h: (x) => `<b>${nf(x.volumes)}</b>` },
    { k: 'unidades', t: 'Unidades', num: true, h: (x) => nf(x.unidades) }, { k: 'porCliente', t: 'Volumes por cliente', num: true, h: (x) => nf(x.porCliente, 1) },
    { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) },
    { k: 'itensSemVolume', t: 'Itens sem volume fechado', num: true, h: (x) => (x.itensSemVolume ? `<span class="lar b">${nf(x.itensSemVolume)}</span>` : '0') }, { k: 'valor', t: 'Vendido', num: true, h: (x) => rs(x.valor) }],
  v.porVendedor, { ord: 'volumes', largura: 1000 });
  const colVend = v.porVendedor.slice(0, 10).map((vd) => ({ k: 'v_' + vd.cod, t: esc(String(vd.nome).split(' ')[0]), num: true, h: (x) => (x.porVendedor[vd.cod] ? nf(x.porVendedor[vd.cod]) : '<span class="mut">—</span>') }));
  const prods = v.porProduto.map((x) => ({ ...x, ...Object.fromEntries(v.porVendedor.map((vd) => ['v_' + vd.cod, x.porVendedor[vd.cod] || 0])) }));
  tabelaOrd($('vlProd'), 'Volume por produto e vendedor', [{ k: 'cod', t: 'Código', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span>` }, { k: 'nome', t: 'Descrição', txt: (x) => `${x.cod} ${x.nome} ${x.fabricante}` },
    { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) }, { k: 'embalagem', t: 'Volume (Fator HL)' },
    { k: 'volumes', t: 'Volumes', num: true, h: (x) => `<b>${nf(x.volumes)}</b>` }, { k: 'unidades', t: 'Unidades', num: true, h: (x) => nf(x.unidades) }, ...colVend],
  prods, { ord: 'volumes', largura: 1100 + colVend.length * 80 });
  if (!ru.disponivel) return;
  tabelaOrd($('rpVend'), 'Ruptura por vendedor', [{ k: 'nome', t: 'Vendedor', h: tv }, { k: 'lancado', t: 'Lançado na pré-venda', num: true, h: (x) => rs(x.lancado) },
    { k: 'valor', t: 'Ruptura', num: true, h: (x) => `<span class="verm b">${rs(x.valor)}</span>` }, { k: 'pct', t: '% de ruptura', num: true, h: (x) => pc(x.pct) },
    { k: 'naoVirou', t: 'Não virou pedido', num: true, h: (x) => rs(x.naoVirou) }, ...(ru.corteConfiavel ? [{ k: 'corte', t: 'Cortado na conferência', num: true, h: (x) => rs(x.corte) }] : []),
    { k: 'itens', t: 'Itens', num: true, h: (x) => nf(x.itens) }], ru.porVendedor, { ord: 'valor', largura: 900 });
  const est = (x) => fEst(x);
  tabelaOrd($('rpProd'), 'Produtos com mais ruptura', [{ k: 'cod', t: 'Código', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span>` }, { k: 'nome', t: 'Descrição', txt: (x) => `${x.cod} ${x.nome} ${x.fabricante}` },
    { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) }, { k: 'ruptura', t: 'Qtd. que faltou', num: true, h: (x) => qtdCx(x.ruptura, x.fator) },
    { k: 'valor', t: 'Valor', num: true, h: (x) => `<span class="verm b">${rs(x.valor)}</span>` }, { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) }, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) },
    { k: 'estoque', t: 'Estoque hoje', num: true, h: est }], ru.porProduto, { ord: 'valor', largura: 1050 });
  tabelaOrd($('rpLista'), 'Itens com ruptura: pré-venda × pedido', [{ k: 'd', t: 'Data', h: (x) => brD(x.d) }, { k: 'n', t: 'Pedido' }, { k: 'cliente', t: 'Cliente', h: (x) => lkC(x.c, x.cliente), txt: (x) => `${x.n} ${x.cliente} ${x.produto} ${x.p} ${x.vendedorNome}` },
    { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.v, x.vendedorNome) }, { k: 'produto', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.p))}</span> ${esc(x.produto)}` },
    { k: 'lancado', t: 'Pré-venda', num: true, h: (x) => qtdCx(x.lancado, x.fator) }, { k: 'noPedido', t: 'Pedido', num: true, h: (x) => qtdCx(x.noPedido, x.fator) },
    ...(ru.corteConfiavel ? [{ k: 'atendido', t: 'Conferido', num: true, h: (x) => qtdCx(x.atendido, x.fator) }] : []),
    { k: 'ruptura', t: 'Faltou', num: true, h: (x) => `<b>${qtdCx(x.ruptura, x.fator)}</b>` }, { k: 'valor', t: 'Valor', num: true, h: (x) => `<span class="verm b">${rs(x.valor)}</span>` }],
  ru.linhas, { ord: 'valor', largura: 1300 });
}
const div0 = (a, b) => (b ? a / b : 0);
// quantidade em unidades mostrada como no ATIVO (caixas/soltas) quando o produto tem fator
const qtdCx = (u, f) => (f > 1 ? `${nf(Math.floor(u / f))}/${nf(Math.round(u % f))}` : nf(u));


// ============================================================ MAIORES (rankings)
const RANK_TIPOS = [['clientes', 'Clientes'], ['produtos', 'Produtos'], ['fabricantes', 'Fabricantes'], ['vendedores', 'Vendedores'], ['categorias', 'Categorias'], ['bairros', 'Bairros'],
  ['pedidos', 'Maiores pedidos'], ['cresceram', 'Quem mais cresceu'], ['cairam', 'Quem mais caiu']];
async function telaMaiores() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  const qTela = filtros(); QMIX = qTela;   // a janela do mix usa exatamente o mesmo período/filtros da tabela
  let r; try { r = await api(`maiores?${qTela}`); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = !!r.periodo.personalizado;
  $('titulo').textContent = `Maiores · ${nomeEquipe()} · ${periodoTxt()}`;
  $('titulo').insertAdjacentHTML('beforeend', ' <span class="aj" data-aj="telamaiores" role="button" tabindex="0" title="Como usar esta tela">?</span>');
  const c = r.concentracao;
  const st = { tipo: sessionStorage.getItem('rkTipo') || 'clientes', top: Number(sessionStorage.getItem('rkTop') || 20), ord: 'valor', mov: 'clientes' };
  const k = (rot, v, sub, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${sub}</span></div>`;
  C.innerHTML = `<section class="grid g-kpi">
      ${k(`Vendido ${noP()}`, rsc(r.total), r.temAnterior ? `comparando com ${dt(r.periodo.antIni)} a ${dt(r.periodo.antAte)}` : 'período longo: sem comparação')}
      ${k('10 maiores clientes', pc(c.top10Clientes), 'da venda total')}
      ${k('Clientes que fazem 80%', `${nf(c.clientesPara80)} <span class="mut" style="font-size:15px">de ${nf(c.totalClientes)}</span>`, `${pc(div0(c.clientesPara80, c.totalClientes), 0)} dos clientes que compraram`, 'azul')}
      ${k('10 maiores produtos', pc(c.top10Produtos), 'da venda total')}
      ${k('Produtos que fazem 80%', `${nf(c.produtosPara80)} <span class="mut" style="font-size:15px">de ${nf(c.totalProdutos)}</span>`, 'curva A dos produtos', 'azul')}
      ${k('3 maiores fabricantes', pc(c.top3Fabricantes), 'da venda total')}
    </section>
    <section class="card"><div class="filtros-cart" id="rkTipos"></div><div id="rkTop10" class="rk-top10"></div></section><section class="card" id="rkTabela"></section>`;
  const barra = (x) => `<div class="mini"><div class="tr"><i style="width:${Math.min(100, (x.participacao || 0) / (lista()[0] ? lista()[0].participacao || 1 : 1) * 100)}%"></i></div><span>${pc(x.participacao)}</span></div>`;
  const varCol = r.temAnterior ? [{ k: 'variacao', t: 'vs. anterior', num: true, h: (x) => varC(x.variacao) }] : [];
  const base = [{ k: 'valor', t: 'Vendido', num: true, h: (x) => `<b>${rs(x.valor)}</b>` }, { k: 'participacao', t: 'Participação', num: true, h: barra }];
  const acum = [{ k: 'acumulado', t: 'Acumulado', num: true, h: (x) => `${pc(x.acumulado, 0)} <span class="chip ${x.curva === 'A' ? 'az' : x.curva === 'B' ? '' : 'at'}">${x.curva}</span>` }];
  const comuns = [{ k: 'volumes', t: 'Volumes', num: true, h: (x) => nf(x.volumes) }, { k: 'margem', t: 'Margem', num: true, h: (x) => pc(x.margem) }, ...varCol];
  const pos = { k: 'rk', t: '#', num: false, h: (x) => `<span class="rk${x.rk <= 3 ? ' rk' + x.rk : ''}">${x.rk}</span>` };
  const COLS = {
    clientes: [pos, { k: 'nome', t: 'Cliente', h: (x) => `<a href="#" data-mix="${esc(x.cod)}" title="Ver os produtos que comprou e os que não comprou">${esc(x.nome)}</a><br><span class="mut peq">${esc(x.bairro)}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.bairro} ${x.vendedorNome}` },
      { k: 'vendedorNome', t: 'Vendedor', h: (x) => `${lkV(x.vendedor, x.vendedorNome)} <span class="cod-v">${esc(x.vendedorCodigo)}</span>` }, ...base, ...acum,
      { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) }, { k: 'ticket', t: 'Ticket', num: true, h: (x) => rs(x.ticket) }, { k: 'produtos', t: 'Mix comprado', num: true, h: (x) => `<a href="#" data-mix="${esc(x.cod)}" class="b">${nf(x.produtos)}</a> <span class="mut">de ${nf(x.portfolio)}</span>` },
      { k: 'mixPct', t: '% do mix', h: (x) => `<div class="mini"><div class="tr"><i style="width:${Math.min(100, (x.mixPct || 0) * 100)}%"></i></div><span>${pc(x.mixPct, 0)}</span></div>` },
      { k: 'naoComprados', t: 'Não comprou', num: true, h: (x) => `<a href="#" data-mix="${esc(x.cod)}" data-mix-aba="nao">${nf(x.naoComprados)}</a>` },
      { k: 'sugestao', t: 'Sugestão do mês', num: true, h: (x) => (x.sugestao ? `<a href="#" data-mix="${esc(x.cod)}" data-mix-aba="sug" title="${nf(x.sugestaoItens)} itens de recompra">${rs(x.sugestao)}</a>` : '<span class="mut">—</span>') }, ...comuns],
    produtos: [pos, { k: 'nome', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}`, txt: (x) => `${x.cod} ${x.nome} ${x.fabricante} ${x.categoria}` },
      { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) }, ...base, ...acum, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, ...comuns, { k: 'estoque', t: 'Estoque', num: true, h: (x) => fEst(x) }],
    fabricantes: [pos, { k: 'nome', t: 'Fabricante', h: (x) => linkFab(x.cod, x.nome) }, ...base, ...acum, { k: 'produtos', t: 'Produtos', num: true, h: (x) => nf(x.produtos) }, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, ...comuns],
    vendedores: [pos, { k: 'nome', t: 'Vendedor', h: (x) => `${lkV(x.cod, x.nome)} <span class="cod-v">${esc(x.codigo)}</span>` }, ...base, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) },
      { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) }, { k: 'ticket', t: 'Ticket', num: true, h: (x) => rs(x.ticket) }, ...comuns],
    categorias: [pos, { k: 'nome', t: 'Categoria' }, ...base, ...acum, { k: 'produtos', t: 'Produtos', num: true, h: (x) => nf(x.produtos) }, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, ...comuns],
    bairros: [pos, { k: 'nome', t: 'Bairro' }, ...base, ...acum, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) }, { k: 'vendedores', t: 'Vendedores', num: true, h: (x) => nf(x.vendedores) }, ...comuns],
    pedidos: [pos, { k: 'n', t: 'Pedido' }, { k: 'd', t: 'Data', h: (x) => dt(x.d) }, { k: 'nome', t: 'Cliente', h: (x) => lkC(x.cliente, x.nome), txt: (x) => `${x.n} ${x.nome} ${x.vendedorNome}` },
      { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.vendedor, x.vendedorNome) }, ...base, { k: 'itens', t: 'Itens', num: true, h: (x) => nf(x.itens) }, { k: 'volumes', t: 'Volumes', num: true, h: (x) => nf(x.volumes) }, { k: 'margem', t: 'Margem', num: true, h: (x) => pc(x.margem) }],
  };
  const colsMov = () => [pos, st.mov === 'clientes'
    ? { k: 'nome', t: 'Cliente', h: (x) => `${lkC(x.cod, x.nome)}<br><span class="mut peq">${esc(x.bairro || '')}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.vendedorNome}` }
    : { k: 'nome', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}`, txt: (x) => `${x.cod} ${x.nome} ${x.fabricante}` },
    st.mov === 'clientes' ? { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.vendedor, x.vendedorNome) } : { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) },
    { k: 'anterior', t: 'Período anterior', num: true, h: (x) => rs(x.anterior) }, { k: 'valor', t: PERS ? 'No período' : 'Este mês', num: true, h: (x) => rs(x.valor) },
    { k: 'diferenca', t: 'Diferença', num: true, h: (x) => `<b class="${x.diferenca >= 0 ? 'azul' : 'verm'}">${x.diferenca >= 0 ? '+' : '−'}${rs(Math.abs(x.diferenca))}</b>` }, { k: 'variacao', t: 'Variação', num: true, h: (x) => varC(x.variacao) }];
  const ORD = { valor: 'Vendido', volumes: 'Volumes', margem: 'Margem', pedidos: 'Pedidos', clientes: 'Clientes' };
  const ehMov = () => st.tipo === 'cresceram' || st.tipo === 'cairam';
  const lista = () => {
    if (ehMov()) return (st.mov === 'clientes' ? r.movClientes : r.movProdutos)[st.tipo];
    return r[st.tipo];
  };
  const desenhar = () => {
    sessionStorage.setItem('rkTipo', st.tipo); sessionStorage.setItem('rkTop', st.top);
    $('rkTipos').innerHTML = `${RANK_TIPOS.map(([kk, t]) => `<button class="chip-f${st.tipo === kk ? ' ativo' : ''}" data-rk="${kk}">${t}</button>`).join('')}
      ${ehMov() ? `<select id="rkMov" aria-label="Clientes ou produtos"><option value="clientes"${st.mov === 'clientes' ? ' selected' : ''}>Clientes</option><option value="produtos"${st.mov === 'produtos' ? ' selected' : ''}>Produtos</option></select>`
        : `<select id="rkOrd" aria-label="Ordenar por">${Object.entries(ORD).filter(([kk]) => (r[st.tipo][0] || {})[kk] !== undefined).map(([kk, t]) => `<option value="${kk}"${st.ord === kk ? ' selected' : ''}>Ordenar por ${t.toLowerCase()}</option>`).join('')}</select>`}
      <select id="rkTop" aria-label="Quantos mostrar">${[10, 20, 50, 100, 0].map((n) => `<option value="${n}"${st.top === n ? ' selected' : ''}>${n ? 'Top ' + n : 'Todos'}</option>`).join('')}</select>`;
    $('rkTipos').querySelectorAll('[data-rk]').forEach((b) => { b.onclick = () => { st.tipo = b.dataset.rk; st.ord = 'valor'; desenhar(); }; });
    const so = $('rkOrd'); if (so) so.onchange = () => { st.ord = so.value; desenhar(); };
    const sm = $('rkMov'); if (sm) sm.onchange = () => { st.mov = sm.value; desenhar(); };
    $('rkTop').onchange = () => { st.top = Number($('rkTop').value); desenhar(); };
    let l = lista().slice();
    if (!ehMov()) l.sort((a, b) => (b[st.ord] ?? -1e15) - (a[st.ord] ?? -1e15));
    if (st.top) l = l.slice(0, st.top);
    l.forEach((x, i) => { x.rk = i + 1; });
    const tit = ehMov() ? `${st.tipo === 'cresceram' ? 'Quem mais cresceu' : 'Quem mais caiu'}: ${st.mov}` : `${(RANK_TIPOS.find((t) => t[0] === st.tipo) || [])[1]} por ${ORD[st.ord].toLowerCase()}`;
    // destaque: os 10 primeiros em barras
    const top10 = l.slice(0, 10), campo = ehMov() ? 'diferenca' : st.ord, maxV = Math.max(1, ...top10.map((x) => Math.abs(x[campo] || 0)));
    const fmt = (v) => (campo === 'margem' ? pc(v) : campo === 'valor' || campo === 'diferenca' ? rsc(v) : nf(v));
    $('rkTop10').innerHTML = `<div class="b" style="margin-bottom:10px;grid-column:1/-1">Os 10 primeiros · ${esc(tit)}</div>${top10.map((x) => `<div class="hb rk-hb"><span><span class="rk${x.rk <= 3 ? ' rk' + x.rk : ''}">${x.rk}</span> ${esc(String(x.nome || x.n || x.cod).slice(0, 28))}</span><div class="tr"><i style="width:${Math.abs(x[campo] || 0) / maxV * 100}%;${campo === 'diferenca' && x.diferenca < 0 ? 'background:#B91C1C' : ''}"></i></div><b>${fmt(x[campo])}</b></div>`).join('') || '<div class="vazio">Nada no período.</div>'}`;
    if (ehMov() && !r.temAnterior) { $('rkTabela').innerHTML = '<div class="vazio">Com período maior que 3 meses não há comparação com o período anterior.</div>'; return; }
    tabelaOrd($('rkTabela'), tit, ehMov() ? colsMov() : COLS[st.tipo], l, { ord: 'rk', dir: 1, largura: 1050, max: 1000, nota: ehMov() ? 'contra o mesmo período anterior' : '' });
  };
  desenhar();
}


// ============================================================ APRESENTAÇÃO (BI para reunião)
// Junta o que o painel coleta em telas 16:9 para projetar: ← → troca, F tela cheia, Esc sai. Imprimir gera um PDF com uma tela por página.
async function telaBI() {
  C.innerHTML = '<div class="carregando">Montando a apresentação…</div>';
  const q = filtros();
  const nomes = ['painel', 'maiores', 'clientes', 'rentabilidade', 'volume', 'visitas', 'gps'];
  const res = await Promise.allSettled(nomes.map((n) => api(`${n}?${q}`)));
  const D = Object.fromEntries(nomes.map((n, i) => [n, res[i].status === 'fulfilled' ? res[i].value : null]));
  if (!D.painel) return falha(res[0].reason);
  const p = D.painel, eq = p.equipe, per = p.periodo;
  PERS = !!per.personalizado;
  const titPer = periodoTxt(), equipeTxt = nomeEquipe();
  const S = [];   // telas
  const tela = (titulo, sub, corpo, cls = '') => S.push({ titulo, sub, corpo, cls });
  const big = (rot, v, sub = '', cls = '') => `<div class="s-kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span>${sub ? `<span class="d">${sub}</span>` : ''}</div>`;
  const barras = (l, val, nome, fmt, n = 10, cor = '') => { const t = l.slice(0, n); const mx = Math.max(1, ...t.map((x) => Math.abs(val(x) || 0)));
    return t.map((x, i) => `<div class="s-bar"><span class="s-pos">${i + 1}</span><span class="s-nome">${esc(nome(x))}</span><div class="s-tr"><i style="width:${Math.abs(val(x) || 0) / mx * 100}%;${cor ? 'background:' + cor : ''}"></i></div><b>${fmt(x)}</b></div>`).join('') || '<div class="vazio">Sem dados no período.</div>'; };
  const corR = (r) => (r === null || r === undefined ? '' : r >= 1 ? 'azul' : r >= 0.85 ? 'lar' : 'verm');

  // 1. capa
  tela('', '', `<div class="s-capa"><span class="s-tag">Reunião de vendas</span><h1>${esc(equipeTxt)}</h1><p>${esc(titPer)}</p>
    <div class="s-grid4">${big('Faturado', rsc(eq.realizado), eq.meta ? `${pc(eq.pctMeta)} da meta` : '')}${big('Projeção', rsc(eq.projecao), eq.meta ? `${pc(eq.pctProjecao)} da meta` : '', corR(eq.pctProjecao))}
    ${big('Positivação', pc(eq.positivacao), `${nf(eq.positivados)} de ${nf(eq.carteira)} clientes`)}${big('Margem', pc(eq.margem), `ticket ${rsc(eq.ticket)}`)}</div>
    <span class="s-data">Gerado em ${brD(E.hoje)}${p.modo === 'demo' ? ' · dados de demonstração' : ''}</span></div>`, 'capa');

  // 2. resultado contra a meta
  tela('Resultado contra a meta', PERS ? 'No período escolhido' : `Dia útil ${per.nPassados} de ${per.nMes}`,
    `<div class="s-cols"><div class="s-col1">${big('Faturado', rsc(eq.realizado), eq.meta ? `meta ${rsc(eq.meta)}` : 'sem meta cadastrada')}
      ${big('Ritmo', pc(eq.ritmo), 'projeção ÷ meta', corR(eq.ritmo))}${big('Projeção de fechamento', rsc(eq.projecao), eq.meta ? (eq.projecao >= eq.meta ? 'acima da meta' : `faltam ${rsc(eq.meta - eq.projecao)}`) : '', corR(eq.pctProjecao))}
      ${eq.meta && eq.necessarioDia ? big('Precisa por dia útil', rsc(eq.necessarioDia), `hoje a média é ${rsc(eq.mediaDia)}`, eq.necessarioDia > eq.mediaDia ? 'lar' : 'azul') : ''}</div>
      <div class="s-col2">${graficoAcumulado(p)}</div></div>`);

  // 3. vendedores
  const vs = p.vendedores.slice().sort((a, b) => (b.pctMeta ?? b.realizado / 1e12) - (a.pctMeta ?? a.realizado / 1e12));
  tela('Equipe: quem está no ritmo', 'Ordenado pelo % da meta',
    `<table class="s-t"><thead><tr><th>Vendedor</th><th class="num">Faturado</th><th class="num">Meta</th><th>% da meta</th><th class="num">Projeção</th><th class="num">Ritmo</th><th class="num">Positivação</th><th class="num">Ticket</th><th class="num">Margem</th></tr></thead><tbody>
    ${vs.slice(0, 12).map((v) => `<tr><td><b>${esc(v.nome)}</b> <span class="cod-v">${esc(v.codigo)}</span></td><td class="num">${rsc(v.realizado)}</td><td class="num">${rsc(v.meta)}</td>
      <td><div class="s-mini"><i style="width:${Math.min(100, (v.pctMeta || 0) * 100)}%"></i></div> ${pc(v.pctMeta, 0)}</td><td class="num">${rsc(v.projecao)}</td><td class="num b ${corR(v.ritmo)}">${pc(v.ritmo, 0)}</td>
      <td class="num">${pc(v.positivacao, 0)}</td><td class="num">${rsc(v.ticket)}</td><td class="num">${pc(v.margem)}</td></tr>`).join('')}</tbody></table>`);

  // 4. evolução
  const hs = p.historico, mxH = Math.max(1, ...hs.map((x) => Math.max(x.valor, x.anterior)));
  tela('Evolução: últimos 12 meses', p.resumoAno.crescimento !== null ? `${var_(p.resumoAno.crescimento)} sobre o ano anterior` : '',
    `<div class="s-hist">${hs.map((x) => `<div class="s-hcol"><div class="s-hbar"><i class="ant" style="height:${x.anterior / mxH * 100}%"></i><i class="${x.projetado ? 'proj' : ''}" style="height:${x.valor / mxH * 100}%"></i></div><b>${rsc(x.valor).replace('R$ ', '')}</b><span>${MESES[Number(x.mes.slice(5)) - 1]}</span></div>`).join('')}</div>
    <div class="s-leg"><span><i style="background:var(--blue)"></i>${hs[hs.length - 1].mes.slice(0, 4)}</span><span><i style="background:#BFE6E9"></i>ano anterior</span><span><i style="background:repeating-linear-gradient(45deg,#0E7C85,#0E7C85 3px,#8FD3D8 3px,#8FD3D8 6px)"></i>mês atual projetado</span></div>
    ${p.comparativo && (p.comparativo.temMes || p.comparativo.temAno) ? `<div class="s-grid4" style="margin-top:18px">${p.comparativo.temMes ? big('vs. mês anterior (mesmos dias)', var_(p.comparativo.equipe.varMes), rsc(p.comparativo.equipe.mesAnt), p.comparativo.equipe.varMes >= 0 ? 'azul' : 'verm') : ''}
      ${p.comparativo.temAno ? big('vs. ano anterior (mesmos dias)', var_(p.comparativo.equipe.varAno), rsc(p.comparativo.equipe.anoAnt), p.comparativo.equipe.varAno >= 0 ? 'azul' : 'verm') : ''}
      ${big('Acumulado do ano', rsc(p.resumoAno.acumulado), 'mês atual projetado')}</div>` : ''}`);

  // 5. clientes
  if (D.clientes) { const g = D.clientes.geral;
    tela('Carteira de clientes', `${nf(g.carteira)} clientes vinculados aos vendedores`,
      `<div class="s-grid6">${big('Positivados', nf(g.positivados), pc(g.positivacao) + ' da carteira', 'azul')}${big('Não compraram', nf(g.naoCompraram))}${big('Parados 31–90 dias', nf(g.parados), '', 'lar')}
        ${big('Inativos +90 dias', nf(g.inativos), '', 'verm')}${big('Recuperados', nf(g.recuperados), 'voltaram a comprar', 'azul')}${big('Perdidos', nf(g.perdidos), 'passaram de 90 dias agora', 'verm')}</div>
      <div class="s-sub">Positivação por vendedor</div>${barras(D.clientes.porVendedor.slice().sort((a, b) => (b.positivacao || 0) - (a.positivacao || 0)), (x) => x.positivacao, (x) => x.nome, (x) => `${pc(x.positivacao, 0)} · ${nf(x.positivados)}/${nf(x.carteira)}`, 8)}`); }

  // 6 e 7. maiores
  if (D.maiores) { const m = D.maiores, c = m.concentracao;
    tela('Maiores clientes', `Os 10 maiores fazem ${pc(c.top10Clientes)} da venda · ${nf(c.clientesPara80)} de ${nf(c.totalClientes)} clientes fazem 80%`,
      barras(m.clientes, (x) => x.valor, (x) => `${x.nome} · ${x.vendedorNome}`, (x) => `${rsc(x.valor)} · ${pc(x.participacao)}${x.variacao !== null ? ' · ' + var_(x.variacao) : ''}`, 10));
    tela('Maiores produtos e fabricantes', `10 produtos fazem ${pc(c.top10Produtos)} da venda · 3 fabricantes fazem ${pc(c.top3Fabricantes)}`,
      `<div class="s-cols2"><div><div class="s-sub">Produtos</div>${barras(m.produtos, (x) => x.valor, (x) => x.nome, (x) => rsc(x.valor), 10)}</div>
       <div><div class="s-sub">Fabricantes</div>${barras(m.fabricantes, (x) => x.valor, (x) => x.nome, (x) => `${rsc(x.valor)} · ${pc(x.participacao, 0)}`, 10, '#0F766E')}</div></div>`);
    if (m.temAnterior) tela('Quem mais cresceu e quem mais caiu', 'Clientes, contra o mesmo período anterior',
      `<div class="s-cols2"><div><div class="s-sub">Cresceram</div>${barras(m.movClientes.cresceram, (x) => x.diferenca, (x) => x.nome, (x) => '+' + rsc(x.diferenca), 8, '#15803D')}</div>
       <div><div class="s-sub">Caíram</div>${barras(m.movClientes.cairam, (x) => x.diferenca, (x) => x.nome, (x) => rsc(x.diferenca), 8, '#B91C1C')}</div></div>`); }

  // 8. margem
  if (D.rentabilidade) { const r = D.rentabilidade, e = r.equipe;
    tela('Margem e desconto', r.margemMinima ? `Margem mínima da empresa: ${nf(r.margemMinima)}%` : '',
      `<div class="s-grid4">${big('Margem bruta', pc(e.margem), rsc(e.margemR))}${big('Desconto médio', pc(e.desconto), rsc(e.descontoR) + ' concedidos')}
        ${big('Abaixo do preço mínimo', nf(r.totalAbaixoMinimo) + ' itens', rsc(e.perdaMin) + ' a menos', r.totalAbaixoMinimo ? 'verm' : '')}${big('Pedidos abaixo da margem', nf(r.totalPedidosAbaixoMargem), '', r.totalPedidosAbaixoMargem ? 'lar' : '')}</div>
      <div class="s-cols2"><div><div class="s-sub">Margem por vendedor</div>${barras(r.porVendedor.slice().sort((a, b) => (b.margem || 0) - (a.margem || 0)), (x) => x.margem, (x) => x.nome, (x) => `${pc(x.margem)} · desc. ${pc(x.desconto)}`, 8)}</div>
       <div><div class="s-sub">Margem por fabricante</div>${barras(r.porFabricante, (x) => x.margem, (x) => x.nome, (x) => `${pc(x.margem)} · ${rsc(x.valor)}`, 8, '#0F766E')}</div></div>`); }

  // 9. volume e ruptura
  if (D.volume) { const v = D.volume.volume, ru = D.volume.ruptura;
    tela('Volume e ruptura', 'Volume: só volume fechado (Fator HL) · Ruptura: pré-venda menos pedido',
      `<div class="s-grid4">${big('Volumes vendidos', nf(v.equipe.volumes), `${nf(v.equipe.unidades)} unidades`, 'azul')}${big('Volumes por cliente', nf(div0(v.equipe.volumes, v.equipe.clientes), 1))}
        ${ru.disponivel ? big('Ruptura', rsc(ru.valor), `${pc(ru.pct)} do lançado na pré-venda`, ru.valor ? 'verm' : '') : ''}${ru.disponivel ? big('Itens com ruptura', nf(ru.itens), `${nf(ru.pedidos)} pedidos`) : ''}</div>
      <div class="s-cols2"><div><div class="s-sub">Volumes por vendedor</div>${barras(v.porVendedor, (x) => x.volumes, (x) => x.nome, (x) => nf(x.volumes), 8)}</div>
       <div><div class="s-sub">${ru.disponivel ? 'Produtos com mais ruptura' : 'Produtos com mais volume'}</div>${ru.disponivel ? barras(ru.porProduto, (x) => x.valor, (x) => x.nome, (x) => rsc(x.valor), 8, '#B91C1C') : barras(v.porProduto, (x) => x.volumes, (x) => x.nome, (x) => nf(x.volumes), 8)}</div></div>`); }

  // 10. campo: visitas e GPS
  const vi = D.visitas && D.visitas.disponivel ? D.visitas : null, gp = D.gps && D.gps.disponivel ? D.gps : null;
  if (vi || gp) tela('Equipe em campo', 'Visitas da agenda, motivos de não compra e GPS',
    `<div class="s-grid4">${vi ? big('Cobertura da agenda', pc(vi.geral.cobertura), `${nf(vi.geral.visitadas)} de ${nf(vi.geral.agendadas)} visitas`) + big('Visitas que viraram pedido', pc(vi.geral.efetividade), `${nf(vi.geral.comPedido)} pedidos`, 'azul') : ''}
      ${gp ? big('No ponto do cliente', pc(gp.geral.pctNoPonto), `até ${nf(gp.raio)} m`, 'azul') + big('Fora da rota', nf(gp.geral.fora), pc(gp.geral.pctFora), 'lar') : ''}</div>
    <div class="s-cols2">${vi ? `<div><div class="s-sub">Por que não compraram</div>${barras(vi.motivos, (x) => x.qtd, (x) => x.nome, (x) => `${nf(x.qtd)} · ${pc(x.pct, 0)}`, 7, '#EA7A1E')}</div>` : ''}
     ${gp ? `<div><div class="s-sub">No ponto do cliente, por vendedor</div>${barras(gp.porVendedor.slice().sort((a, b) => (b.pctNoPonto || 0) - (a.pctNoPonto || 0)), (x) => x.pctNoPonto, (x) => x.nome, (x) => `${pc(x.pctNoPonto, 0)} · ${nf(x.longe)} longe`, 7)}</div>` : ''}</div>`);

  // 11. bonificação e devolução
  tela('Bonificação e devolução', 'Fora do faturamento, cada uma no seu quadro',
    `<div class="s-cols2"><div>${big('Bonificação', rsc(p.bonificacao.valor), `${pc(p.bonificacao.pct)} sobre a venda · ${nf(p.bonificacao.clientes)} clientes`)}
      <div class="s-sub">Por vendedor</div>${barras(p.bonificacao.porVendedor, (x) => x.valor, (x) => x.nome, (x) => rsc(x.valor), 6, '#8FD3D8')}</div>
     <div>${big('Devoluções', rsc(p.devolucao.valor), `${pc(p.devolucao.pct)} da venda · ${nf(p.devolucao.pedidos)} pedidos`, p.devolucao.valor ? 'verm' : '')}
      <div class="s-sub">Motivos</div>${barras(p.devolucao.motivos, (x) => x.valor, (x) => x.nome, (x) => rsc(x.valor), 6, '#B91C1C')}</div></div>`);

  // 12. pontos de atenção e próximos passos
  const abaixo = p.vendedores.filter((v) => v.ritmo !== null && v.ritmo < 0.85).map((v) => v.guerra || v.nome);
  const passos = [
    eq.meta && eq.projecao < eq.meta ? `Faltam ${rsc(eq.meta - eq.projecao)} na projeção: a equipe precisa de ${rsc(eq.necessarioDia)} por dia útil.` : null,
    abaixo.length ? `Acompanhar de perto: ${abaixo.slice(0, 6).join(', ')} (abaixo de 85% do ritmo).` : null,
    D.clientes && D.clientes.geral.inativos ? `Plano de reativação para ${nf(D.clientes.geral.inativos)} clientes inativos e ${nf(D.clientes.geral.parados)} parados.` : null,
    D.maiores && D.maiores.temAnterior && D.maiores.movClientes.cairam[0] ? `Visitar os clientes que mais caíram: ${D.maiores.movClientes.cairam.slice(0, 3).map((x) => x.nome).join(', ')}.` : null,
    D.volume && D.volume.ruptura.disponivel && D.volume.ruptura.porProduto[0] ? `Ruptura: repor ${D.volume.ruptura.porProduto.slice(0, 3).map((x) => x.nome).join(', ')}.` : null,
  ].filter(Boolean);
  tela('Pontos de atenção e próximos passos', '',
    `<div class="s-cols2"><div><div class="s-sub">O que o painel apontou</div>${p.alertas.slice(0, 7).map((a) => `<div class="s-alerta ${a.nivel}"><b>${esc(a.titulo)}</b><span>${esc(a.detalhe || '')}</span></div>`).join('') || '<div class="vazio">Nenhum alerta.</div>'}</div>
     <div><div class="s-sub">Próximos passos sugeridos</div><ol class="s-passos">${passos.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>Manter o ritmo.</li>'}</ol></div></div>`);

  // ---- montagem
  let atual = 0;
  C.innerHTML = `<div class="apres" id="apres" tabindex="-1">
    <div class="apres-barra"><b>Apresentação</b><span class="mut">${esc(equipeTxt)} · ${esc(titPer)}</span>
      <span class="apres-acoes"><button id="apAnt" aria-label="Tela anterior">◀</button><span id="apNum"></span><button id="apProx" aria-label="Próxima tela">▶</button>
      <button id="apCheia">Tela cheia</button><button id="apPdf">Imprimir / PDF</button><button id="apSair">Sair</button></span></div>
    <div class="apres-palco" id="apPalco">${S.map((t, i) => `<section class="slide ${t.cls}" data-i="${i}"${i ? ' hidden' : ''}>
      ${t.titulo ? `<header><h2>${esc(t.titulo)}</h2>${t.sub ? `<span>${esc(t.sub)}</span>` : ''}</header>` : ''}<div class="slide-corpo">${t.corpo}</div>
      <footer><span>${esc(equipeTxt)} · ${esc(titPer)}</span><span>${i + 1} / ${S.length}</span></footer></section>`).join('')}</div>
    <div class="apres-pontos">${S.map((_, i) => `<button data-ir="${i}" aria-label="Tela ${i + 1}"></button>`).join('')}</div></div>`;
  $('titulo').textContent = `Apresentação · ${equipeTxt} · ${titPer}`;
  const palco = $('apPalco');
  const escala = () => { const w = palco.clientWidth - 24, h = palco.clientHeight - 24; const k = Math.min(w / 1280, h / 720);
    palco.querySelectorAll('.slide').forEach((sl) => { sl.style.transform = `scale(${k})`; }); };
  const ir = (i) => { atual = Math.max(0, Math.min(S.length - 1, i));
    palco.querySelectorAll('.slide').forEach((sl) => { sl.hidden = Number(sl.dataset.i) !== atual; });
    $('apNum').textContent = `${atual + 1} / ${S.length}`;
    document.querySelectorAll('.apres-pontos button').forEach((b) => b.classList.toggle('on', Number(b.dataset.ir) === atual)); };
  $('apAnt').onclick = () => ir(atual - 1); $('apProx').onclick = () => ir(atual + 1);
  document.querySelectorAll('.apres-pontos button').forEach((b) => { b.onclick = () => ir(Number(b.dataset.ir)); });
  $('apCheia').onclick = () => { const el = $('apres'); if (document.fullscreenElement) document.exitFullscreen(); else if (el.requestFullscreen) el.requestFullscreen(); };
  $('apPdf').onclick = () => window.print();
  $('apSair').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); location.hash = '#painel'; };
  const tecla = (ev) => { if (!$('apres')) { document.removeEventListener('keydown', tecla); return; }
    if (['ArrowRight', 'PageDown', ' '].includes(ev.key)) { ev.preventDefault(); ir(atual + 1); }
    else if (['ArrowLeft', 'PageUp'].includes(ev.key)) { ev.preventDefault(); ir(atual - 1); }
    else if (ev.key === 'Home') ir(0); else if (ev.key === 'End') ir(S.length - 1);
    else if (ev.key === 'f' || ev.key === 'F') $('apCheia').click(); };
  document.addEventListener('keydown', tecla);
  new ResizeObserver(escala).observe(palco); document.addEventListener('fullscreenchange', () => setTimeout(escala, 60));
  ir(0); escala(); $('apres').focus();
}


// ============================================================ MAPA (ruas do OpenStreetMap)
let leafletPronto = null;
function carregarLeaflet() {
  if (window.L) return Promise.resolve();
  if (leafletPronto) return leafletPronto;
  leafletPronto = new Promise((ok, falha) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.append(css);
    const js = document.createElement('script'); js.src = '/vendor/leaflet/leaflet.js'; js.onload = ok; js.onerror = () => falha(new Error('Não consegui carregar o mapa. Rode o atualizar.bat (ele instala o componente do mapa).')); document.head.append(js);
  });
  return leafletPronto;
}
const COR_SIT = { positivado: '#0E7C85', semCompraPeriodo: '#94A3B8', parado: '#EA7A1E', inativo: '#B91C1C', nunca: '#7C3AED' };
const NOME_SIT = { positivado: 'Comprou no período', semCompraPeriodo: 'Ainda não comprou', parado: 'Parado 31–90 dias', inativo: 'Inativo +90 dias', nunca: 'Nunca comprou' };
function pintarAB(L, m, camada, l) {
  // Ponto A = endereço cadastrado do cliente · Ponto B = onde o pedido (ou a não compra) foi feito
  const pinA = (n) => L.divIcon({ className: 'pino', html: `<span class="pA">A${n}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  const pinB = (n, x) => L.divIcon({ className: 'pino', html: `<span class="pB ${x.local === 'noPonto' ? 'ok' : x.local === 'longe' ? 'fora' : ''}">${x.local === 'noPonto' ? '✓' : 'B'}${n}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  const veredito = (x) => (x.local === 'noPonto' ? `<b style="color:#15803D">Feito no endereço do cliente</b> (${fDist(x.dist)} do ponto cadastrado)`
    : x.local === 'longe' ? `<b style="color:#B91C1C">Feito fora do ponto do cliente</b>: a ${fDist(x.dist)} do endereço cadastrado`
      : '<b>Cliente sem endereço geolocalizado</b>: só dá para ver onde o pedido foi feito');
  if (l.length > 1) L.polyline(l.map((x) => [x.lat, x.lon]), { color: '#16202B', weight: 2, opacity: 0.35, dashArray: '2 6' }).addTo(camada);   // caminho do dia
  l.forEach((x, i) => {
    const n = i + 1, oQue = x.tipo === 'pedido' ? 'Pedido' : 'Não compra (' + esc(x.motivo) + ')';
    const mapsAB = x.cliLat !== null ? `https://www.google.com/maps/dir/${x.cliLat},${x.cliLon}/${x.lat},${x.lon}` : `https://www.google.com/maps/search/?api=1&query=${x.lat},${x.lon}`;
    const texto = `<b>${n}. ${esc(x.hora || '')} · <a href="#cliente-${encodeURIComponent(x.c)}">${esc(x.nome)}</a></b><br>${oQue} · ${x.rota === 'dentro' ? 'dentro da rota' : '<b>fora da rota</b>'}<br>${veredito(x)}<br><a href="${mapsAB}" target="_blank" rel="noopener">abrir ponto A → ponto B no Google Maps</a>`;
    if (x.cliLat !== null && x.local === 'longe') {
      L.polyline([[x.cliLat, x.cliLon], [x.lat, x.lon]], { color: '#B91C1C', weight: 3, dashArray: '6 6' }).bindTooltip(`${fDist(x.dist)} entre o cliente e onde o pedido foi feito`, { sticky: true }).addTo(camada);
      L.marker([x.cliLat, x.cliLon], { icon: pinA(n) }).bindPopup(`<b>Ponto A${n}: endereço cadastrado</b><br>${esc(x.nome)} · ${esc(x.bairro || '')}<hr style="margin:6px 0">${texto}`).addTo(camada);
    }
    L.marker([x.lat, x.lon], { icon: pinB(n, x), zIndexOffset: 500 }).bindPopup(`<b>${x.local === 'noPonto' ? 'Ponto A = B: no cliente' : `Ponto B${n}: onde foi feito`}</b><br>${texto}`).addTo(camada);
  });
  if (l.length) m.fitBounds(l.flatMap((x) => (x.cliLat !== null ? [[x.lat, x.lon], [x.cliLat, x.cliLon]] : [[x.lat, x.lon]])), { padding: [40, 40], maxZoom: 17 });
}
/** Mapa com ruas (Esri) e opção de satélite, dentro do elemento indicado. */
function criarMapa(el) {
  const L = window.L;
  const m = L.map(el, { preferCanvas: true });
  const esri = (srv) => `https://server.arcgisonline.com/ArcGIS/rest/services/${srv}/MapServer/tile/{z}/{y}/{x}`;
  const ruas = L.tileLayer(esri('World_Street_Map'), { maxZoom: 19, attribution: 'Mapa © Esri, HERE, Garmin, © colaboradores do OpenStreetMap' }).addTo(m);
  const sat = L.tileLayer(esri('World_Imagery'), { maxZoom: 19, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' });
  L.control.layers({ 'Ruas': ruas, 'Satélite': sat }, null, { position: 'topright' }).addTo(m);
  return m;
}
async function telaMapa() {
  C.innerHTML = '<div class="carregando">Abrindo o mapa…</div>';
  let r; try { [r] = await Promise.all([api(`mapa?${filtros()}`), carregarLeaflet()]); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = !!r.periodo.personalizado;
  $('titulo').textContent = `Mapa · ${nomeEquipe()} · ${periodoTxt()}`;
  const pedido = JSON.parse(sessionStorage.getItem('mapaAbrir') || 'null'); sessionStorage.removeItem('mapaAbrir');
  const st = { modo: pedido ? 'trajeto' : 'clientes', vend: pedido ? pedido.v : '', dia: pedido ? pedido.d : '', sit: new Set(Object.keys(COR_SIT)), reg: '' };
  const naRegiao = (cid) => !st.reg || (st.reg === '@capital' ? cid === r.capital : st.reg === '@interior' ? cid !== r.capital : cid === st.reg);
  C.innerHTML = `<section class="card mapa-card"><div class="filtros-cart" id="mpCtl"></div><div id="mapa" class="mapa"></div><div class="mapa-leg" id="mpLeg"></div></section><section class="card" id="mpCid"></section>`;
  if (!r.clientes.length) $('mapa').insertAdjacentHTML('beforebegin', '<p class="lar b">Nenhum cliente tem latitude e longitude cadastradas (tabela URPClientesGeolocalizacao).</p>');
  const L = window.L;
  const m = criarMapa('mapa');
  const camada = L.layerGroup().addTo(m);
  const todos = r.clientes.map((x) => [x.lat, x.lon]);
  if (todos.length) m.fitBounds(todos, { padding: [30, 30] }); else m.setView([-3.1, -60.02], 12);
  let gps = null;
  const quando = (x) => (x.situacao === 'nunca' || !x.ultimo ? '<b style="color:#7C3AED">Nunca comprou</b>'
    : x.dias === 0 ? 'Comprou <b>hoje</b>' : `Comprou há <b>${nf(x.dias)} ${x.dias === 1 ? 'dia' : 'dias'}</b> (${brD(x.ultimo)})`);
  const pop = (x) => `<b><a href="#cliente-${encodeURIComponent(x.cod)}">${esc(x.nome)}</a></b><br><span style="color:#64748B">${esc([x.bairro, x.cidade].filter(Boolean).join(' · '))}</span><br>${quando(x)}<br>`
    + `${NOME_SIT[x.situacao] || ''}${x.valor ? ` · ${rs(x.valor)} no período` : ''}<br>Vendedor: ${esc(x.vendedorNome)}${x.curva && x.curva !== '—' ? ` · curva ${esc(x.curva)}` : ''}${x.recompraAtrasada ? '<br><b style="color:#B45309">Recompra atrasada</b>' : ''}${x.foraDaCidade ? `<br><b style="color:#B45309">⚠ Ponto cadastrado a ${nf(x.distCidade)} km de ${esc(titulo1(x.cidade))}: confira a geolocalização</b>` : ''}`;
  const tip = (x) => `${x.nome} · ${x.situacao === 'nunca' || !x.ultimo ? 'nunca comprou' : x.dias === 0 ? 'comprou hoje' : `comprou há ${x.dias} dias`}${x.foraDaCidade ? ` · ⚠ ponto longe de ${titulo1(x.cidade)}` : ''}`;
  let enquadrar = false;
  const marcadores = new Map();
  const desenharCidades = () => {
    const nomeReg = st.reg === '@capital' ? titulo1(r.capital) : st.reg === '@interior' ? 'o interior' : st.reg ? titulo1(st.reg) : 'todas as cidades';
    // vendedores que atendem a região escolhida
    const porV = new Map();
    for (const x of r.cidVend) if (naRegiao(x.cidade) && (!st.vend || x.vendedor === st.vend)) {
      const a = porV.get(x.vendedor) || { cod: x.vendedor, nome: x.vendedorNome, codigo: x.vendedorCodigo, clientes: 0, noMapa: 0, semLocal: 0, fora: 0, positivados: 0, nunca: 0, inativos: 0, valor: 0, cidades: new Set() };
      for (const k of ['clientes', 'noMapa', 'semLocal', 'fora', 'positivados', 'nunca', 'inativos', 'valor']) a[k] += x[k];
      a.cidades.add(titulo1(x.cidade)); porV.set(x.vendedor, a);
    }
    const vs = [...porV.values()].sort((a, b) => b.clientes - a.clientes);
    const T = vs.reduce((t, v) => { for (const k of ['clientes', 'noMapa', 'semLocal', 'fora', 'positivados', 'nunca', 'inativos', 'valor']) t[k] += v[k]; return t; }, { clientes: 0, noMapa: 0, semLocal: 0, fora: 0, positivados: 0, nunca: 0, inativos: 0, valor: 0 });
    const pct = (a, b) => (b ? pc(a / b, 0) : '—');
    const mostrarCid = !st.reg || st.reg === '@interior';
    const cs = r.cidades.filter((c) => naRegiao(c.nome));
    $('mpCid').innerHTML = `<div class="cab"><h2>Vendedores que atendem ${esc(nomeReg)}</h2><span class="mut peq">${nf(vs.length)} vendedores · ${nf(T.clientes)} clientes · ${nf(T.noMapa)} no mapa (${pct(T.noMapa, T.clientes)}) · ${nf(T.semLocal)} sem geolocalização</span></div>
      <div class="rolagem"><table class="t" style="min-width:1100px"><thead><tr><th>Vendedor</th>${mostrarCid ? '<th>Cidades</th>' : ''}<th class="num">Clientes</th><th class="num">No mapa</th><th class="num">Sem geolocalização</th><th class="num">% no mapa</th>${T.fora ? '<th class="num">Ponto longe da cidade</th>' : ''}<th class="num">Compraram no período</th><th class="num">Nunca compraram</th><th class="num">Inativos</th><th class="num">Vendido</th></tr></thead><tbody>
      ${vs.map((v) => `<tr><th><a href="#" data-mv="${esc(v.cod)}" title="Ver só os clientes dele no mapa">${esc(v.nome)}</a> ${codV(v)}</th>${mostrarCid ? `<td>${esc([...v.cidades].slice(0, 4).join(', '))}${v.cidades.size > 4 ? ` +${v.cidades.size - 4}` : ''}</td>` : ''}
        <td class="num b">${nf(v.clientes)}</td><td class="num">${nf(v.noMapa)}</td><td class="num ${v.semLocal ? 'lar' : ''}">${nf(v.semLocal)}</td>
        <td><div class="mini"><div class="tr"><i style="width:${v.clientes ? v.noMapa / v.clientes * 100 : 0}%"></i></div><span>${pct(v.noMapa, v.clientes)}</span></div></td>
        ${T.fora ? `<td class="num ${v.fora ? 'verm' : ''}">${nf(v.fora)}</td>` : ''}<td class="num">${nf(v.positivados)} <span class="mut">(${pct(v.positivados, v.clientes)})</span></td><td class="num">${nf(v.nunca)}</td><td class="num">${nf(v.inativos)}</td><td class="num">${rs(v.valor)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Total · ${nf(vs.length)} vendedores</td>${mostrarCid ? `<td>${nf(cs.length)} ${cs.length === 1 ? 'cidade' : 'cidades'}</td>` : ''}<td class="num">${nf(T.clientes)}</td><td class="num">${nf(T.noMapa)}</td><td class="num">${nf(T.semLocal)}</td><td class="num">${pct(T.noMapa, T.clientes)}</td>${T.fora ? `<td class="num">${nf(T.fora)}</td>` : ''}<td class="num">${nf(T.positivados)} (${pct(T.positivados, T.clientes)})</td><td class="num">${nf(T.nunca)}</td><td class="num">${nf(T.inativos)}</td><td class="num">${rs(T.valor)}</td></tr></tfoot></table></div>
      ${mostrarCid && cs.length > 1 ? `<h3 style="margin:22px 0 8px;font-size:15px">Por cidade</h3><div class="rolagem"><table class="t" style="min-width:800px"><thead><tr><th>Cidade</th><th class="num">Clientes</th><th class="num">No mapa</th><th class="num">Sem geolocalização</th><th class="num">Compraram no período</th><th class="num">Vendido</th></tr></thead><tbody>
        ${cs.map((c) => `<tr><th><a href="#" data-cid="${esc(c.nome)}">${esc(titulo1(c.nome))}</a></th><td class="num b">${nf(c.clientes)}</td><td class="num">${nf(c.noMapa - (c.localErrado || 0))}</td><td class="num ${c.semLocal ? 'lar' : ''}">${nf(c.semLocal)}</td><td class="num">${nf(c.positivados)} <span class="mut">(${pct(c.positivados, c.clientes)})</span></td><td class="num">${rs(c.valor)}</td></tr>`).join('')}
        </tbody></table></div>` : ''}`;
    $('mpCid').onclick = (ev) => {
      const a = ev.target.closest('[data-cid], [data-mv]'); if (!a) return; ev.preventDefault();
      if (a.dataset.cid) st.reg = a.dataset.cid; else st.vend = a.dataset.mv;
      st.modo = 'clientes'; enquadrar = true; desenhar(); $('mapa').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  };
  const ajustar = (pontos) => { if (pontos.length === 1) m.setView(pontos[0], 13); else if (pontos.length) m.fitBounds(pontos, { padding: [30, 30], maxZoom: 15 }); };
  // enquadra a região escolhida: clientes que estão na própria cidade + o centro de cada cidade da região
  const enquadrarRegiao = (lista) => {
    const cs = r.cidades.filter((c) => naRegiao(c.nome) && c.lat !== null);
    // escolheu cidade ou região: abre no lugar da cidade (centro oficial do município) e nos clientes que estão nela
    const centros = r.cidades.filter((c) => naRegiao(c.nome)).map((c) => c.centro || (c.lat !== null ? [c.lat, c.lon] : null)).filter(Boolean);
    const naCidade = lista.filter((x) => !x.foraDaCidade).map((x) => [x.lat, x.lon]);
    if (!st.reg) return ajustar(naCidade.length ? naCidade : lista.map((x) => [x.lat, x.lon]));
    if (!naCidade.length && centros.length === 1) return m.setView(centros[0], 13);
    ajustar([...naCidade, ...centros]);
  };
  const desenhar = async () => {
    camada.clearLayers(); marcadores.clear();
    const vends = r.vendedores;
    const cidM = r.cidades.filter((c) => c.noMapa);
    const optReg = `<select id="mpReg" aria-label="Região"><option value="">Todas as regiões</option>${r.capital ? `<option value="@capital"${st.reg === '@capital' ? ' selected' : ''}>${esc(titulo1(r.capital))} (capital)</option><option value="@interior"${st.reg === '@interior' ? ' selected' : ''}>Interior</option>` : ''}
      <optgroup label="Cidade">${r.cidades.map((c) => `<option value="${esc(c.nome)}"${st.reg === c.nome ? ' selected' : ''}>${esc(titulo1(c.nome))} · ${nf(c.clientes)}</option>`).join('')}</optgroup></select>`;
    $('mpCtl').innerHTML = `${[['clientes', 'Clientes por situação'], ['cidades', 'Onde atuo (cidades)'], ['bairros', 'Venda por bairro'], ['trajeto', 'Trajeto do vendedor']].map(([k, t]) => `<button class="chip-f${st.modo === k ? ' ativo' : ''}" data-mm="${k}">${t}</button>`).join('')}
      <select id="mpVend" aria-label="Vendedor"><option value="">${st.modo === 'trajeto' ? 'Escolha o vendedor' : 'Todos os vendedores'}</option>${vends.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.vend ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select>
      ${st.modo === 'trajeto' ? '<select id="mpDia" aria-label="Dia"></select>' : ''}
      <span class="mut peq" id="mpCont"></span>`;
    $('mpCtl').querySelectorAll('[data-mm]').forEach((b) => { b.onclick = () => { st.modo = b.dataset.mm; enquadrar = true; desenhar(); }; });
    $('mpVend').onchange = (ev) => { st.vend = ev.target.value; st.dia = ''; enquadrar = true; desenhar(); };
    if (st.modo !== 'trajeto') { $('mpVend').insertAdjacentHTML('beforebegin', optReg); $('mpReg').onchange = (ev) => { st.reg = ev.target.value; enquadrar = true; desenhar(); }; }
    const lista = r.clientes.filter((x) => (!st.vend || x.vendedor === st.vend) && naRegiao(x.cidade));
    { const cs = r.cidades.filter((c) => naRegiao(c.nome)); const sem = cs.reduce((a, c) => a + c.semLocal, 0);
      const errados = lista.filter((x) => x.foraDaCidade).length;
      const ondeTxt = esc(st.reg === '@capital' ? titulo1(r.capital) : st.reg === '@interior' ? 'nas cidades do interior' : titulo1(st.reg));
      const dentro = lista.length - errados;
      if (st.reg && !dentro) $('mpCont').innerHTML = `<span class="lar b">Nenhum cliente ${st.reg === '@interior' ? '' : 'de '}${ondeTxt} tem geolocalização dentro da cidade: não tem como apontar no mapa.</span>${sem ? ` ${nf(sem)} sem localização.` : ''}${errados ? ` ${nf(errados)} com o ponto gravado em outro lugar (confira o cadastro).` : ''}`;
      else $('mpCont').innerHTML = `${nf(st.reg ? dentro : lista.length)} clientes no mapa${st.reg ? ` em ${esc(st.reg === '@capital' ? titulo1(r.capital) : st.reg === '@interior' ? 'cidades do interior' : titulo1(st.reg))}` : ''}${!st.vend && sem ? ` · ${nf(sem)} sem localização cadastrada` : ''}${errados ? ` · <span class="lar b" title="O ponto cadastrado está a mais de 40 km do centro da cidade do cliente">${nf(errados)} com o ponto gravado longe da cidade (confira o cadastro)</span>` : ''}`; }
    desenharCidades();
    if (st.modo === 'clientes') {
      for (const x of lista) if (st.sit.has(x.situacao)) {
        const mk = L.circleMarker([x.lat, x.lon], { radius: x.curva === 'A' ? 7 : x.curva === 'B' ? 5.5 : 4.5, color: '#fff', weight: 1, fillColor: COR_SIT[x.situacao], fillOpacity: 0.9 })
          .bindTooltip(tip(x)).bindPopup(pop(x)).addTo(camada);
        marcadores.set(x.cod, mk);
      }
      $('mpLeg').innerHTML = Object.entries(NOME_SIT).map(([k, t]) => `<label><input type="checkbox" data-sit="${k}"${st.sit.has(k) ? ' checked' : ''}><i style="background:${COR_SIT[k]}"></i>${t} <b>${nf(lista.filter((x) => x.situacao === k).length)}</b></label>`).join('') + '<span class="mut peq">Ponto maior = cliente curva A</span>';
      $('mpLeg').querySelectorAll('[data-sit]').forEach((c) => { c.onchange = () => { if (c.checked) st.sit.add(c.dataset.sit); else st.sit.delete(c.dataset.sit); desenhar(); }; });
      if (enquadrar) { enquadrarRegiao(lista); enquadrar = false; }
    } else if (st.modo === 'cidades') {
      const cs = r.cidades.filter((c) => c.noMapa && naRegiao(c.nome)).map((c) => { const l = st.vend ? lista.filter((x) => x.cidade === c.nome) : null; return { ...c, n: l ? l.length : c.clientes }; }).filter((c) => c.n);
      const mx = Math.max(1, ...cs.map((c) => c.n));
      for (const c of cs) {
        const pos = c.positivados;
        L.circleMarker([c.lat, c.lon], { radius: 8 + Math.sqrt(c.n / mx) * 30, color: '#0B646B', weight: 1.5, fillColor: '#0E7C85', fillOpacity: 0.3 })
          .bindTooltip(`${titulo1(c.nome)}: ${nf(c.clientes)} clientes`, { permanent: cs.length <= 25, direction: 'top', className: 'tip-cid' })
          .bindPopup(`<b>${esc(titulo1(c.nome))}</b><br>${nf(c.clientes)} clientes na carteira (${nf(c.noMapa)} no mapa)<br>${nf(pos)} compraram no período · ${nf(c.nunca)} nunca compraram · ${nf(c.inativos)} inativos<br>Vendido: ${rs(c.valor)}<br><span style="color:#64748B">${esc(c.vendedores.join(', '))}</span><br><a href="#" data-zoom="${esc(c.nome)}">Ver os clientes desta cidade ›</a>`)
          .on('popupopen', (ev) => { const a = ev.popup.getElement().querySelector('[data-zoom]'); if (a) a.onclick = (e2) => { e2.preventDefault(); st.reg = c.nome; st.modo = 'clientes'; enquadrar = true; desenhar(); }; })
          .addTo(camada);
      }
      $('mpLeg').innerHTML = `<span>Cada círculo é uma cidade, no meio dos clientes que têm geolocalização. Maior = mais clientes. Clique para ver os números e abrir os clientes de lá.</span><span class="mut">Cidade sem nenhum cliente com geolocalização não aparece no mapa (veja a tabela abaixo).</span>`;
      if (enquadrar) { ajustar(cs.map((c) => [c.lat, c.lon])); enquadrar = false; }
    } else if (st.modo === 'bairros') {
      const bs = [...agruparJs(lista, (x) => (x.bairro || '').trim() || '(sem bairro)').entries()].map(([b, l]) => ({ nome: b, l, valor: l.reduce((a, x) => a + x.valor, 0), pos: l.filter((x) => x.situacao === 'positivado').length,
        lat: l.reduce((a, x) => a + x.lat, 0) / l.length, lon: l.reduce((a, x) => a + x.lon, 0) / l.length }));
      const mx = Math.max(1, ...bs.map((b) => b.valor));
      for (const b of bs) L.circle([b.lat, b.lon], { radius: 250 + Math.sqrt(b.valor / mx) * 1400, color: '#0B646B', weight: 1, fillColor: '#0E7C85', fillOpacity: 0.15 + 0.45 * b.valor / mx })
        .bindPopup(`<b>${esc(b.nome)}</b><br>Vendido: ${rs(b.valor)}<br>${nf(b.pos)} de ${nf(b.l.length)} clientes compraram (${pc(b.pos / b.l.length, 0)})`).bindTooltip(`${esc(b.nome)}: ${rsc(b.valor)}`).addTo(camada);
      $('mpLeg').innerHTML = `<span>Círculo maior e mais escuro = bairro que mais compra no período.</span> ${bs.sort((a, b) => b.valor - a.valor).slice(0, 5).map((b, i) => `<span class="chip">${i + 1}. ${esc(b.nome)} ${rsc(b.valor)}</span>`).join(' ')}`;
    } else {
      if (!gps) { try { gps = await api(`gps?${filtros()}`); } catch { gps = { disponivel: false }; } }
      if (!gps.disponivel) { $('mpLeg').innerHTML = '<span class="lar b">Não há pedidos com GPS no período.</span>'; return; }
      const vs = st.vend || (gps.porVendedor[0] || {}).cod; st.vend = vs; $('mpVend').value = vs;
      const dias = [...new Set(gps.linhas.filter((x) => x.v === vs).map((x) => x.data))].sort().reverse();
      if (!dias.includes(st.dia)) st.dia = dias[0] || '';
      $('mpDia').innerHTML = dias.map((d) => `<option value="${d}"${d === st.dia ? ' selected' : ''}>${diaSem(d)}, ${brD(d)}</option>`).join('');
      $('mpDia').onchange = (ev) => { st.dia = ev.target.value; desenhar(); };
      const l = gps.linhas.filter((x) => x.v === vs && x.data === st.dia && x.local !== 'semGps');
      const semPonto = gps.linhas.filter((x) => x.v === vs && x.data === st.dia && x.local === 'semGps').length;
      if (!l.length) { $('mpLeg').innerHTML = `<span class="lar b">${semPonto ? `Os ${nf(semPonto)} pedidos deste dia chegaram sem latitude e longitude.` : 'Nenhum pedido ou visita neste dia.'}</span> <span class="mut">O ponto só existe quando o vendedor faz o pedido pelo celular com a localização ligada; pedido digitado no escritório não tem ponto.</span>`; return; }
      const cor = (x) => (x.local === 'longe' ? '#9B1C1C' : x.tipo === 'naoCompra' ? '#EA7A1E' : '#0E7C85');
      pintarAB(L, m, camada, l);
      const km = gps.km[`${vs}|${st.dia}`];
      const fora = l.filter((x) => x.local === 'longe'), noP = l.filter((x) => x.local === 'noPonto');
      $('mpLeg').innerHTML = `<span><i class="lg ok">✓</i>feito no endereço do cliente (até ${fDist(gps.raio)})</span><span><i class="lg pA">A</i>endereço cadastrado do cliente</span><span><i class="lg fora">B</i>onde foi feito, fora do ponto</span>
        <span class="b">${nf(noP.length)} no ponto · <span class="verm">${nf(fora.length)} fora do ponto</span>${semPonto ? ` · ${nf(semPonto)} sem GPS` : ''}${km ? ` · ${nf(km, 1)} km entre as paradas` : ''}</span>
        <div class="rolagem" style="width:100%;margin-top:6px"><table class="t" style="min-width:900px"><thead><tr><th class="num">#</th><th>Hora</th><th>Cliente</th><th>O que fez</th><th>Ponto A (cliente)</th><th>Ponto B (onde foi feito)</th><th class="num">Distância A→B</th><th>Resultado</th></tr></thead><tbody>
        ${l.map((x, i) => `<tr><td class="num b">${i + 1}</td><td>${esc(x.hora || '—')}</td><td>${lkC(x.c, x.nome)}<br><span class="mut peq">${esc(x.bairro)}</span></td><td>${x.tipo === 'pedido' ? 'Pedido' : 'Não comprou: ' + esc(x.motivo)}</td>
          <td>${x.cliLat !== null ? `<a href="https://www.google.com/maps/search/?api=1&query=${x.cliLat},${x.cliLon}" target="_blank" rel="noopener">${nf(x.cliLat, 5)}, ${nf(x.cliLon, 5)}</a>` : '<span class="mut">sem endereço geolocalizado</span>'}</td>
          <td><a href="https://www.google.com/maps/search/?api=1&query=${x.lat},${x.lon}" target="_blank" rel="noopener">${nf(x.lat, 5)}, ${nf(x.lon, 5)}</a></td>
          <td class="num">${fDist(x.dist)}</td><td><span class="chip ${x.local === 'noPonto' ? 'ok' : x.local === 'longe' ? 'cr' : ''}">${x.local === 'noPonto' ? 'No endereço do cliente' : x.local === 'longe' ? 'Fora do ponto' : 'Sem endereço do cliente'}</span>${x.rota === 'fora' ? ' <span class="chip at">fora da rota</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>`;
    }
  };
  desenhar();
  setTimeout(() => m.invalidateSize(), 50);
}
function agruparJs(l, f) { const m = new Map(); for (const x of l) { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; }


// ============================================================ CAMPANHAS
const barraMeta = (rot, v, pctV, pctT, txt) => `<div class="cmp-meta"><div class="par" style="padding:0 0 4px"><span>${rot}</span><b>${txt}</b></div>
  <div class="trilho cmp-trilho"><i style="width:${Math.min(100, (pctV || 0) * 100)}%;${pctV !== null && pctT !== null && pctV < pctT * 0.85 ? 'background:#EA7A1E' : ''}"></i>${pctT !== null ? `<b style="left:${Math.min(100, pctT * 100)}%"></b>` : ''}</div></div>`;
async function telaCampanhas() {
  C.innerHTML = '<div class="carregando">Lendo as campanhas…</div>';
  let r; try { r = await api(`campanhas?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  $('titulo').textContent = `Campanhas · ${nomeEquipe()}`;
  const card = (c) => { if (c.erro) return `<div class="card"><b>${esc(c.nome)}</b><p class="verm">${esc(c.erro)}</p></div>`;
    const t = c.naoComecou ? null : c.pctTempo;
    return `<div class="card cmp-card"><div class="cab"><h2>${esc(c.nome)}</h2><span class="chip ${c.encerrada ? '' : c.naoComecou ? 'at' : 'ok'}">${c.encerrada ? 'encerrada' : c.naoComecou ? 'começa em ' + dt(c.ini) : `dia ${c.diasPas} de ${c.diasTot}`}</span></div>
      <p class="mut peq" style="margin:-6px 0 12px">${brD(c.ini)} a ${brD(c.fim)} · ${esc([...(c.fabricantesNomes || []), c.produtos.length ? `${c.produtos.length} produto${c.produtos.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(', '))}${c.vendedores.length ? ` · ${c.vendedores.length} vendedores` : ' · toda a equipe'}</p>
      ${barraMeta('Positivação', c.resultado.clientes, c.pctPositivacao, t, c.metaPositivacao ? `${nf(c.resultado.clientes)} de ${nf(c.metaPositivacao)} clientes · ${pc(c.pctPositivacao, 0)}` : `${nf(c.resultado.clientes)} clientes`)}
      ${barraMeta('Valor', c.resultado.valor, c.pctValor, t, c.metaValor ? `${rsc(c.resultado.valor)} de ${rsc(c.metaValor)} · ${pc(c.pctValor, 0)}` : rsc(c.resultado.valor))}
      ${barraMeta('Volume', c.resultado.volumes, c.pctVolume, t, c.metaVolume ? `${nf(c.resultado.volumes)} de ${nf(c.metaVolume)} · ${pc(c.pctVolume, 0)}` : `${nf(c.resultado.volumes)} volumes`)}
      <div class="b" style="margin:12px 0 6px">Ranking da campanha</div>
      ${c.porVendedor.slice(0, 5).map((v, i) => `<div class="hb rk-hb"><span><span class="rk${i < 3 ? ' rk' + (i + 1) : ''}">${i + 1}</span> ${esc(v.nome)}</span><div class="tr"><i style="width:${(v.valor / Math.max(1, c.porVendedor[0].valor)) * 100}%"></i></div><b>${rsc(v.valor)} · ${nf(v.clientes)} cli.</b></div>`).join('') || '<div class="vazio">Sem venda ainda.</div>'}
      <div style="display:flex;gap:8px;margin-top:12px"><a class="bt" href="#campanha-${c.id}">Ver resultado e sell-out</a><button data-ed="${c.id}">Editar</button><button data-ex="${c.id}" class="perigo">Excluir</button></div></div>`; };
  C.innerHTML = `<section class="card"><div class="cab"><h2>Campanhas de fabricante e produto</h2><button class="pri" id="bNovaCmp">+ Nova campanha</button></div>
      <p class="mut" style="margin:0">Acompanhe positivação, valor e volume de cada campanha, com ranking dos vendedores e o relatório de sell-out para prestar contas à indústria. A marca na barra é o tempo já decorrido da campanha.</p></section>
    <div id="formCmp"></div>
    <section class="grid g-auto">${r.campanhas.map(card).join('') || '<div class="card vazio">Nenhuma campanha ainda. Clique em "Nova campanha".</div>'}</section>`;
  $('bNovaCmp').onclick = () => formCampanha({});
  C.querySelectorAll('[data-ed]').forEach((b) => { b.onclick = () => formCampanha(r.campanhas.find((x) => x.id === b.dataset.ed)); });
  C.querySelectorAll('[data-ex]').forEach((b) => { b.onclick = async () => { if (!window.confirm('Excluir esta campanha?')) return; await api('campanhas', { excluir: b.dataset.ex }); telaCampanhas(); }; });
}
async function formCampanha(c) {
  const el = $('formCmp'); el.innerHTML = '<div class="carregando">Lendo fabricantes e produtos…</div>';
  let cat; try { cat = await api(`metas?mes=${(E.hoje || '').slice(0, 7)}`); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  const prods = new Set(c.produtos || []);
  const hoje = E.hoje, fimMes = isoD(new Date(new Date(hoje + 'T00:00:00').getFullYear(), new Date(hoje + 'T00:00:00').getMonth() + 1, 0));
  el.innerHTML = `<section class="card form-cmp"><h2 style="margin-bottom:12px">${c.id ? 'Editar campanha' : 'Nova campanha'}</h2>
    <div class="form-con"><label>Nome<input id="cNome" value="${esc(c.nome || '')}" placeholder="ex.: Campanha Nestlé dezembro"></label>
      <label>Início<input type="date" id="cIni" value="${c.ini || hoje}"></label><label>Fim<input type="date" id="cFim" value="${c.fim || fimMes}"></label>
      <label>Meta de positivação (clientes)<input id="cPos" inputmode="numeric" value="${c.metaPositivacao ?? ''}"></label>
      <label>Meta de valor (R$)<input id="cVal" inputmode="decimal" value="${c.metaValor ?? ''}"></label><label>Meta de volume<input id="cVol" inputmode="numeric" value="${c.metaVolume ?? ''}"></label></div>
    <div class="b" style="margin:14px 0 6px">Fabricantes da campanha</div>
    <div class="chips-sel">${cat.fabricantes.slice(0, 60).map((f) => `<label class="chip-sel"><input type="checkbox" data-fab="${esc(f.cod)}"${(c.fabricantes || []).includes(f.cod) ? ' checked' : ''}>${esc(f.nome)}</label>`).join('')}</div>
    <div class="b" style="margin:14px 0 6px">Ou produtos específicos</div>
    <input id="cProdBusca" list="cProdLista" placeholder="Digite o código ou a descrição e tecle Enter" style="width:100%"><datalist id="cProdLista">${cat.produtos.slice(0, 3000).map((p) => `<option value="${esc(p.cod)} · ${esc(p.des)}">`).join('')}</datalist>
    <div class="chips-sel" id="cProds"></div>
    <div class="b" style="margin:14px 0 6px">Vendedores <span class="mut peq">(nenhum marcado = toda a equipe)</span></div>
    <div class="chips-sel">${cat.vendedores.map((v) => `<label class="chip-sel"><input type="checkbox" data-ven="${esc(v.cod)}"${(c.vendedores || []).includes(v.cod) ? ' checked' : ''}>${esc(v.nome)}</label>`).join('')}</div>
    <div style="display:flex;gap:8px;margin-top:16px;align-items:center"><button class="pri" id="cSalvar">Salvar campanha</button><button id="cCancelar">Cancelar</button><span id="cMsg" class="peq"></span></div></section>`;
  const desenharProds = () => { $('cProds').innerHTML = [...prods].map((p) => `<span class="chip-sel on">${esc(p)} ${esc((cat.produtos.find((x) => x.cod === p) || {}).des || '')} <button data-rp="${esc(p)}" aria-label="Tirar">✕</button></span>`).join('');
    $('cProds').querySelectorAll('[data-rp]').forEach((b) => { b.onclick = () => { prods.delete(b.dataset.rp); desenharProds(); }; }); };
  desenharProds();
  $('cProdBusca').onkeydown = (ev) => { if (ev.key !== 'Enter') return; ev.preventDefault(); const codP = ev.target.value.split(' · ')[0].trim(); if (cat.produtos.some((x) => x.cod === codP)) { prods.add(codP); ev.target.value = ''; desenharProds(); } };
  $('cProdBusca').onchange = (ev) => { const codP = ev.target.value.split(' · ')[0].trim(); if (cat.produtos.some((x) => x.cod === codP)) { prods.add(codP); ev.target.value = ''; desenharProds(); } };
  $('cCancelar').onclick = () => { el.innerHTML = ''; };
  $('cSalvar').onclick = async () => {
    try {
      await api('campanhas', { id: c.id, nome: $('cNome').value, ini: $('cIni').value, fim: $('cFim').value, metaPositivacao: $('cPos').value, metaValor: $('cVal').value, metaVolume: $('cVol').value,
        fabricantes: [...el.querySelectorAll('[data-fab]:checked')].map((x) => x.dataset.fab), produtos: [...prods], vendedores: [...el.querySelectorAll('[data-ven]:checked')].map((x) => x.dataset.ven) });
      telaCampanhas();
    } catch (e) { $('cMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
  };
  el.scrollIntoView({ behavior: 'smooth' });
}
async function telaCampanha(id) {
  C.innerHTML = '<div class="carregando">Lendo a campanha…</div>';
  let c; try { c = await api(`campanhas/${encodeURIComponent(id)}?${filtros()}`); } catch (e) { return falha(e); }
  aviso(c.modo);
  $('titulo').textContent = `Campanha: ${c.nome}`;
  const t = c.naoComecou ? null : c.pctTempo;
  const k = (rot, v, sub, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${sub}</span></div>`;
  C.innerHTML = `<p style="margin:0"><a href="#campanhas">‹ Todas as campanhas</a></p>
    <section class="grid g-kpi">${k('Período', `${dt(c.ini)} a ${dt(c.fim)}`, c.encerrada ? 'encerrada' : `dia útil ${c.diasPas} de ${c.diasTot}`)}
      ${k('Clientes positivados', nf(c.resultado.clientes), c.metaPositivacao ? `${pc(c.pctPositivacao, 0)} da meta de ${nf(c.metaPositivacao)}` : 'sem meta', 'azul')}
      ${k('Valor', rsc(c.resultado.valor), c.metaValor ? `${pc(c.pctValor, 0)} da meta de ${rsc(c.metaValor)}` : 'sem meta')}
      ${k('Volumes', nf(c.resultado.volumes), c.metaVolume ? `${pc(c.pctVolume, 0)} da meta de ${nf(c.metaVolume)}` : 'sem meta')}
      ${k('Pedidos', nf(c.resultado.pedidos), `${nf(c.porProduto.length)} produtos vendidos`)}</section>
    <section class="card"><h2 style="margin-bottom:12px">Andamento das metas</h2>
      ${barraMeta('Positivação', 0, c.pctPositivacao, t, c.metaPositivacao ? pc(c.pctPositivacao, 0) : '—')}${barraMeta('Valor', 0, c.pctValor, t, c.metaValor ? pc(c.pctValor, 0) : '—')}${barraMeta('Volume', 0, c.pctVolume, t, c.metaVolume ? pc(c.pctVolume, 0) : '—')}
      <p class="mut peq" style="margin:4px 0 0">A marca preta é o tempo decorrido da campanha. Barra laranja = abaixo do ritmo. A meta de cada vendedor é a meta da campanha dividida pelos participantes.</p></section>
    <section class="card" id="cpVend"></section><section class="card" id="cpProd"></section><section class="card" id="cpSell"></section>`;
  const pctCol = (k2, t2) => ({ k: k2, t: t2, num: true, h: (x) => (x[k2] === null ? '—' : `<span class="${x[k2] >= (t || 1) ? 'azul' : 'lar'} b">${pc(x[k2], 0)}</span>`) });
  tabelaOrd($('cpVend'), 'Ranking dos vendedores', [{ k: 'nome', t: 'Vendedor', h: (x) => `${lkV(x.cod, x.nome)} <span class="cod-v">${esc(x.codigo)}</span>` }, { k: 'valor', t: 'Valor', num: true, h: (x) => `<b>${rs(x.valor)}</b>` },
    { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, { k: 'volumes', t: 'Volumes', num: true, h: (x) => nf(x.volumes) }, { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) },
    ...(c.metaPositivacao ? [pctCol('pctPositivacao', '% meta positivação')] : []), ...(c.metaValor ? [pctCol('pctValor', '% meta valor')] : []), ...(c.metaVolume ? [pctCol('pctVolume', '% meta volume')] : [])],
  c.porVendedor, { ord: 'valor', largura: 900 });
  tabelaOrd($('cpProd'), 'Produtos da campanha', [{ k: 'cod', t: 'Código', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span>` }, { k: 'nome', t: 'Descrição' }, { k: 'fabricante', t: 'Fabricante' },
    { k: 'valor', t: 'Valor', num: true, h: (x) => rs(x.valor) }, { k: 'qtd', t: 'Quantidade', num: true, h: (x) => nf(x.qtd) }, { k: 'volumes', t: 'Volumes', num: true, h: (x) => nf(x.volumes) }, { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }],
  c.porProduto, { ord: 'valor', largura: 900 });
  tabelaOrd($('cpSell'), 'Sell-out: cliente × produto (para a indústria)', [{ k: 'cliente', t: 'Código' }, { k: 'nome', t: 'Cliente', txt: (x) => `${x.cliente} ${x.nome} ${x.razao} ${x.descricao} ${x.bairro}` }, { k: 'razao', t: 'Razão social' }, { k: 'bairro', t: 'Bairro' },
    { k: 'vendedorNome', t: 'Vendedor' }, { k: 'produto', t: 'Produto' }, { k: 'descricao', t: 'Descrição' }, { k: 'fabricante', t: 'Fabricante' }, { k: 'qtd', t: 'Quantidade', num: true, h: (x) => nf(x.qtd) },
    { k: 'volumes', t: 'Volumes', num: true, h: (x) => nf(x.volumes) }, { k: 'valor', t: 'Valor', num: true, h: (x) => rs(x.valor) }], c.sellout, { ord: 'valor', largura: 1400, max: 3000, nota: 'use o botão Excel para mandar ao fornecedor' });
}

// ============================================================ PLANO DE AÇÃO
async function telaAcoes() {
  C.innerHTML = '<div class="carregando">Lendo o plano de ação…</div>';
  const pre = sessionStorage.getItem('acaoVend') || ''; sessionStorage.removeItem('acaoVend');
  let r; try { r = await api(`acoes?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  $('titulo').textContent = 'Plano de ação';
  const st = { f: 'aberta', v: pre };
  const podeEditar = !E.usuario || E.usuario.perfil !== 'vendedor';
  C.innerHTML = `${podeEditar ? '<section class="card"><div class="cab"><h2>Nova ação combinada com o vendedor</h2></div><div id="formAcao"></div></section>' : ''}<section class="card" id="listaAcoes"></section>`;
  if (podeEditar) formAcao($('formAcao'), r, pre, () => telaAcoes());
  const desenhar = () => {
    const base0 = r.acoes.filter((a) => !st.v || a.vendedor === st.v);
    const F = [['aberta', 'Abertas'], ['vencida', 'Vencidas'], ['concluida', 'Concluídas'], ['todas', 'Todas']];
    const passa = (a, f) => (f === 'todas' ? true : f === 'vencida' ? a.vencida : a.status === f);
    $('listaAcoes').innerHTML = `<div class="cab"><h2>Ações</h2></div><div class="filtros-cart">${F.map(([k, t]) => `<button class="chip-f${st.f === k ? ' ativo' : ''}" data-fa="${k}">${t} <b>${base0.filter((a) => passa(a, k)).length}</b></button>`).join('')}
      <select id="aVend" aria-label="Vendedor"><option value="">Todos os vendedores</option>${r.vendedores.map((v) => `<option value="${esc(v.cod)}"${v.cod === st.v ? ' selected' : ''}>${esc(v.nome)}</option>`).join('')}</select></div>
      <div class="acoes">${base0.filter((a) => passa(a, st.f)).map(cardAcao).join('') || '<div class="vazio">Nenhuma ação nesse filtro.</div>'}</div>`;
    $('listaAcoes').querySelectorAll('[data-fa]').forEach((b) => { b.onclick = () => { st.f = b.dataset.fa; desenhar(); }; });
    $('aVend').onchange = (ev) => { st.v = ev.target.value; desenhar(); };
    ligarAcoes($('listaAcoes'), r.acoes, () => telaAcoes());
  };
  desenhar();
}
function cardAcao(a) {
  return `<div class="acao ${a.status}${a.vencida ? ' vencida' : ''}"><div class="acao-topo"><b>${esc(a.texto)}</b><span class="chip ${a.status === 'concluida' ? 'ok' : a.vencida ? 'cr' : a.status === 'cancelada' ? '' : 'az'}">${a.status === 'concluida' ? 'concluída' : a.status === 'cancelada' ? 'cancelada' : a.vencida ? 'vencida' : 'aberta'}</span></div>
    <span class="mut peq">${lkV(a.vendedor, a.vendedorNome)} · combinada em ${dt(a.criadaEm)}${a.prazo ? ` · prazo ${dt(a.prazo)}${a.status === 'aberta' && !a.vencida ? ` (faltam ${a.diasParaPrazo} dias)` : ''}` : ''}${a.autor ? ` · por ${esc(a.autor)}` : ''}</span>
    ${a.total ? `<div class="mini" style="margin:8px 0"><div class="tr"><i style="width:${(a.progresso || 0) * 100}%"></i></div><span>${a.feitos} de ${a.total} clientes compraram · ${rsc(a.valorGerado)}</span></div>
      <div class="chips-sel">${a.clientesInfo.map((c) => `<a class="chip-sel${c.comprou ? ' ok' : ''}" href="#cliente-${encodeURIComponent(c.cod)}" title="${c.comprou ? 'Comprou em ' + dt(c.quando) : 'Ainda não comprou'}">${c.comprou ? '✓ ' : ''}${esc(c.nome)}</a>`).join('')}</div>` : ''}
    <div class="acao-bts">${a.status !== 'concluida' ? `<button data-st="${a.id}|concluida">Marcar como concluída</button>` : `<button data-st="${a.id}|aberta">Reabrir</button>`}${a.status === 'aberta' ? `<button data-st="${a.id}|cancelada">Cancelar</button>` : ''}<button data-exa="${a.id}" class="perigo">Excluir</button></div></div>`;
}
function ligarAcoes(el, lista, depois) {
  el.querySelectorAll('[data-st]').forEach((b) => { b.onclick = async () => { const [id, status] = b.dataset.st.split('|'); const a = lista.find((x) => x.id === id);
    await api('acoes', { id, vendedor: a.vendedor, texto: a.texto, prazo: a.prazo, clientes: a.clientes, status }); depois(); }; });
  el.querySelectorAll('[data-exa]').forEach((b) => { b.onclick = async () => { if (!window.confirm('Excluir esta ação?')) return; await api('acoes', { excluir: b.dataset.exa }); depois(); }; });
}
function formAcao(el, r, vendFixo, depois) {
  const sel = new Set();
  el.innerHTML = `<div class="form-con"><label>Vendedor<select id="faVend"${vendFixo && el.id !== 'formAcao' ? ' disabled' : ''}><option value="">Escolha…</option>${r.vendedores.map((v) => `<option value="${esc(v.cod)}"${v.cod === vendFixo ? ' selected' : ''}>${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select></label>
      <label>Prazo<input type="date" id="faPrazo" value="${isoD(new Date(new Date(E.hoje + 'T00:00:00').getTime() + 7 * 864e5))}"></label></div>
    <label style="display:block;margin-top:10px">O que foi combinado<input id="faTexto" style="width:100%" placeholder="ex.: Visitar os 5 clientes curva A parados e oferecer a linha Nestlé"></label>
    <label style="display:block;margin-top:10px">Clientes (opcional: o painel acompanha se compraram)<input id="faCli" list="faCliLista" style="width:100%" placeholder="Digite o nome ou o código e tecle Enter"></label><datalist id="faCliLista"></datalist>
    <div class="chips-sel" id="faCliSel"></div>
    <div style="display:flex;gap:8px;margin-top:12px;align-items:center"><button class="pri" id="faSalvar">Salvar ação</button><span id="faMsg" class="peq"></span></div>`;
  const lista = () => r.clientes.filter((c) => !$('faVend').value || c.ven === $('faVend').value);
  const encher = () => { $('faCliLista').innerHTML = lista().slice(0, 3000).map((c) => `<option value="${esc(c.cod)} · ${esc(c.nome)}">`).join(''); };
  const desenharSel = () => { $('faCliSel').innerHTML = [...sel].map((c) => `<span class="chip-sel on">${esc((r.clientes.find((x) => x.cod === c) || {}).nome || c)} <button data-rc="${esc(c)}" aria-label="Tirar">✕</button></span>`).join('');
    $('faCliSel').querySelectorAll('[data-rc]').forEach((b) => { b.onclick = () => { sel.delete(b.dataset.rc); desenharSel(); }; }); };
  const add = (v) => { const codC = v.split(' · ')[0].trim(); if (r.clientes.some((x) => x.cod === codC)) { sel.add(codC); $('faCli').value = ''; desenharSel(); } };
  encher(); $('faVend').onchange = encher;
  $('faCli').onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(ev.target.value); } };
  $('faCli').onchange = (ev) => add(ev.target.value);
  $('faSalvar').onclick = async () => {
    try { await api('acoes', { vendedor: $('faVend').value, texto: $('faTexto').value, prazo: $('faPrazo').value, clientes: [...sel] }); depois(); }
    catch (e) { $('faMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
  };
}


// ============================================================ LOGIN, PERFIS E USUÁRIOS
function mostrarLogin() {
  if ($('telaLogin')) return;
  document.body.insertAdjacentHTML('beforeend', `<div class="login-fundo" id="telaLogin"><form class="login-caixa" id="fLogin"><span class="logo">PS</span><h1>Painel de Supervisão</h1><p class="mut">Entre com o usuário que o gerente criou para você.</p>
    <label>Usuário<input id="lgUsu" autocomplete="username" autocapitalize="none" required></label><label>Senha<input id="lgSenha" type="password" autocomplete="current-password" required></label>
    <button class="pri" type="submit">Entrar</button><span id="lgMsg" class="verm peq"></span></form></div>`);
  $('lgUsu').focus();
  $('fLogin').onsubmit = async (ev) => { ev.preventDefault();
    try { await api('login', { login: $('lgUsu').value, senha: $('lgSenha').value }); location.reload(); }
    catch (e) { $('lgMsg').textContent = e.message; } };
}
function aplicarUsuario() {
  const u = E.usuario; if (!u) return;
  const esconder = (ids) => ids.forEach((id) => { const b = $(id); if (b) b.hidden = true; });
  document.body.classList.add('perfil-' + u.perfil);
  if (u.perfil === 'vendedor') {
    esconder(['bOport', 'bResumo', 'bMaiores', 'bBI', 'bClientes', 'bVisitas', 'bMapa', 'bGps', 'bMargem', 'bVolume', 'bMetas', 'bConfig', 'bInad', 'bEstoque', 'bCanais', 'bSemanal', 'bHorario']);
    document.querySelectorAll('.nav .grupo').forEach((g) => { g.hidden = true; });
    $('bPainel').querySelector('span').textContent = 'Meu painel';
    $('bPainel').onclick = () => { location.hash = '#vendedor-' + u.vendedor; };
  }
  if (u.perfil !== 'gerente') { $('selEquipe').disabled = true; esconder(['bConfig']); }
  if (!u.local) {
    document.querySelector('.nav-baixo').insertAdjacentHTML('beforeend', `<button id="bSair" title="Sair">${'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>'}<span>Sair (${esc(u.nome)})</span></button>`);
    $('bSair').onclick = async () => { await api('sair', {}); location.reload(); };
  }
}
async function desenharUsuarios() {
  const el = $('cardUsuarios'); if (!el) return;
  let r; try { r = await api('usuarios'); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  if (r.parallello) { el.remove(); return; }   // dentro do Parallello não há acesso pela rede nem usuários do painel
  let vends = []; try { vends = (await api(`metas?mes=${(E.hoje || '').slice(0, 7)}`)).vendedores; } catch { /* sem lista */ }
  const PERF = { gerente: 'Gerente (vê tudo)', supervisor: 'Supervisor (só a equipe dele)', vendedor: 'Vendedor (só o painel dele)' };
  el.innerHTML = `<h2 style="margin-bottom:4px">Acesso pelo celular e por outros computadores</h2>
    <p class="mut" style="margin:0 0 12px">Ligando o acesso pela rede, quem estiver na mesma rede da empresa abre o painel no navegador do celular ou do computador, com usuário e senha. Neste computador continua abrindo direto.</p>
    <label class="chk"><input type="checkbox" id="usRede"${r.acessoRede ? ' checked' : ''}${r.local ? '' : ' disabled'}> Permitir acesso pela rede</label>
    ${r.acessoRede ? `<p style="margin:8px 0 0">No celular (ligado ao Wi-Fi da empresa), abra: ${r.enderecos.map((x) => `<b>${esc(x)}</b>`).join(' ou ') || '<span class="mut">sem rede detectada</span>'}</p>` : ''}
    <p id="usRedeMsg" class="peq"></p>
    <div class="b" style="margin:14px 0 6px">Usuários</div>
    <div class="rolagem"><table class="t"><thead><tr><th>Login</th><th>Nome</th><th>Perfil</th><th>Equipe / vendedor</th><th></th></tr></thead><tbody>
    ${r.usuarios.map((u) => `<tr><td><b>${esc(u.login)}</b></td><td>${esc(u.nome)}</td><td>${esc(PERF[u.perfil] || u.perfil)}</td><td>${u.equipe ? esc(E.equipes[u.equipe] || 'Equipe ' + u.equipe) : u.vendedor ? esc((vends.find((v) => v.cod === u.vendedor) || {}).nome || u.vendedor) : '—'}</td>
      <td><button data-usex="${esc(u.login)}" class="perigo">Excluir</button></td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhum usuário ainda.</td></tr>'}</tbody></table></div>
    <div class="form-con" style="margin-top:12px"><label>Login<input id="usLogin" autocapitalize="none" placeholder="ex.: joao.silva"></label><label>Nome<input id="usNome"></label>
      <label>Perfil<select id="usPerfil">${Object.entries(PERF).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
      <label id="usEqL" hidden>Equipe<select id="usEquipe">${Object.entries(E.equipes || {}).map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('')}</select></label>
      <label id="usVdL" hidden>Vendedor<select id="usVend">${vends.map((v) => `<option value="${esc(v.cod)}">${esc(v.nome)} (${esc(v.codigo)})</option>`).join('')}</select></label>
      <label>Senha (mínimo 6)<input id="usSenha" type="password" autocomplete="new-password"></label></div>
    <div style="display:flex;gap:8px;margin-top:12px;align-items:center"><button class="pri" id="usSalvar">Salvar usuário</button><span id="usMsg" class="peq"></span></div>
    <p class="mut peq" style="margin:8px 0 0">Para trocar a senha de alguém, salve de novo com o mesmo login e a senha nova.</p>`;
  const perf = () => { $('usEqL').hidden = $('usPerfil').value !== 'supervisor'; $('usVdL').hidden = $('usPerfil').value !== 'vendedor'; };
  $('usPerfil').onchange = perf; perf();
  $('usRede').onchange = async () => { try { await api('usuarios', { acessoRede: $('usRede').checked }); $('usRedeMsg').innerHTML = '<span class="lar b">Salvo. Feche e abra o painel para valer.</span>'; } catch (e) { $('usRedeMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; } };
  $('usSalvar').onclick = async () => {
    try { await api('usuarios', { login: $('usLogin').value, nome: $('usNome').value, perfil: $('usPerfil').value, equipe: $('usEquipe').value, vendedor: $('usVend').value, senha: $('usSenha').value }); desenharUsuarios(); }
    catch (e) { $('usMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
  };
  el.querySelectorAll('[data-usex]').forEach((b) => { b.onclick = async () => { if (!window.confirm(`Excluir o usuário ${b.dataset.usex}?`)) return; await api('usuarios', { excluir: b.dataset.usex }); desenharUsuarios(); }; });
}


// ============================================================ OPORTUNIDADES (recompra atrasada e o que oferecer)
async function telaOportunidades() {
  C.innerHTML = '<div class="carregando">Procurando oportunidades na carteira…</div>';
  let r; try { r = await api(`oportunidades?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  $('titulo').textContent = `Oportunidades · ${nomeEquipe()}`;
  const st = { v: '' };
  const k = (rot, v, sub, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${sub}</span></div>`;
  C.innerHTML = `<section class="grid g-kpi">
      ${k('Clientes com recompra atrasada', nf(r.atrasados.length), `compram ${rsc(r.totalAtrasado)} por mês, em média`, 'lar')}
      ${k('Clientes com produto para oferecer', nf(r.sugestoes.length), 'compram menos itens que os parecidos', 'azul')}
      ${k('Potencial por mês', rsc(r.totalPotencial), 'se levassem o que os parecidos levam', 'azul')}
    </section>
    <section class="card"><div class="cab"><h2>Por vendedor</h2><span class="mut peq">Clique no nome para filtrar as listas abaixo</span></div>
      <div class="rolagem"><table class="t" style="min-width:760px"><thead><tr><th>Vendedor</th><th class="num">Recompra atrasada</th><th class="num">Compram por mês</th><th class="num">Clientes com sugestão</th><th class="num">Potencial por mês</th></tr></thead><tbody>
      ${r.porVendedor.map((v) => `<tr><th><a role="button" tabindex="0" data-fv="${esc(v.cod)}">${esc(v.nome)}</a> <span class="cod-v">${esc(v.codigo)}</span></th><td class="num">${nf(v.atrasados)}</td><td class="num">${rs(v.valorAtrasado)}</td><td class="num">${nf(v.comSugestao)}</td><td class="num b">${rs(v.potencial)}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nada encontrado.</td></tr>'}
      </tbody></table></div></section>
    <section class="card" id="opAtr"></section><section class="card" id="opSug"></section>
    <p class="mut peq rodape">Recompra atrasada: o cliente costuma comprar a cada X dias (mediana entre os pedidos) e já passou de 1,5 vez esse intervalo. Sugestão: produtos que pelo menos 40% dos clientes de porte parecido (compram entre metade e o dobro dele nos últimos 90 dias) levaram e ele não.</p>`;
  const desenhar = () => {
    const at = r.atrasados.filter((x) => !st.v || x.vendedor === st.v), sg = r.sugestoes.filter((x) => !st.v || x.vendedor === st.v);
    const nomeF = st.v ? ` de ${esc((r.porVendedor.find((v) => v.cod === st.v) || {}).nome || st.v)}` : '';
    tabelaOrd($('opAtr'), `Recompra atrasada${nomeF}`, [{ k: 'nome', t: 'Cliente', h: (x) => `${lkC(x.cod, x.nome)}<br><span class="mut peq">${esc(x.bairro)}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.bairro} ${x.vendedorNome}` },
      { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.vendedor, x.vendedorNome) }, { k: 'intervalo', t: 'Compra a cada', num: true, h: (x) => `${nf(x.intervalo)} dias` },
      { k: 'ultimo', t: 'Último pedido', num: true, h: (x) => `${dt(x.ultimo)} · ${x.dias}d` }, { k: 'atraso', t: 'Atraso', num: true, h: (x) => `<span class="verm b">${nf(x.atraso)} dias</span>` },
      { k: 'mediaMensal', t: 'Compra por mês', num: true, h: (x) => rs(x.mediaMensal) }], at, { ord: 'mediaMensal', largura: 900 });
    tabelaOrd($('opSug'), `O que oferecer a cada cliente${nomeF}`, [{ k: 'nome', t: 'Cliente', h: (x) => `${lkC(x.cod, x.nome)}<br><span class="mut peq">${esc(x.bairro)}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.vendedorNome} ${x.produtos.map((p) => p.nome).join(' ')}` },
      { k: 'vendedorNome', t: 'Vendedor', h: (x) => lkV(x.vendedor, x.vendedorNome) }, { k: 'mediaMensal', t: 'Compra hoje por mês', num: true, h: (x) => rs(x.mediaMensal) },
      { k: 'produtos', t: 'Oferecer (% dos parecidos que compram)', h: (x) => x.produtos.map((p) => `<span class="chip-sel" title="${rs(p.mensal)} por mês nos parecidos">${esc(p.nome)} · ${pc(p.penetracao, 0)}</span>`).join(' '), txt: () => '' },
      { k: 'potencial', t: 'Potencial por mês', num: true, h: (x) => `<b class="azul">${rs(x.potencial)}</b>` }], sg, { ord: 'potencial', largura: 1200 });
  };
  C.querySelectorAll('[data-fv]').forEach((a) => { a.onclick = () => { st.v = st.v === a.dataset.fv ? '' : a.dataset.fv; desenhar(); $('opAtr').scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  desenhar();
}

// ============================================================ EXPORTAR (Excel) E IMPRIMIR
function nomeArquivo(t) { return (t || 'tabela').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'tabela'; }
function exportarTabela(tab, titulo) {
  const linhas = [];
  for (const tr of tab.querySelectorAll('tr')) {
    if (tr.hidden) continue;
    linhas.push([...tr.children].map((c) => {
      let t = c.innerText.replace(/\s+/g, ' ').replace(/[▲▼]/g, '').trim();
      if (c.querySelector('.aj')) t = t.replace(/\s*\?$/, '');   // sem o botão de ajuda (?)
      if (/^[−-]?R\$ ?[\d.,]+$/.test(t)) t = t.replace('R$', '').replace('−', '-').trim();   // número puro para o Excel somar
      if (/^−?[\d.]+\/\d+( [A-Z]{1,3}\/[\d.]+)?$/.test(t)) t = `="${t}"`;   // estoque 60/16: texto, senão o Excel vira data
      return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    }).join(';'));
  }
  const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nomeArquivo(`${titulo} ${periodoTxt().replace(/\//g, '-')}`) + '.csv';
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function botoesExportar(raiz) {
  raiz.querySelectorAll('.card, .modal').forEach((card) => {
    if (card.querySelector(':scope .bt-exp') || !card.querySelector('table.t') || card.id === 'cardUsuarios') return;
    const b = document.createElement('button');
    b.className = 'bt-exp'; b.type = 'button'; b.textContent = '⬇ Excel'; b.title = 'Baixar esta tabela para abrir no Excel';
    b.onclick = () => { const h = card.querySelector('h2'); card.querySelectorAll('table.t').forEach((t, i) => exportarTabela(t, (h ? h.textContent : 'tabela') + (i ? ' ' + (i + 1) : ''))); };
    let cab = card.querySelector('.cab, .modal-cab');
    const h2 = card.querySelector(':scope > h2');
    if (!cab && h2) { cab = document.createElement('div'); cab.className = 'cab'; h2.before(cab); cab.append(h2); }   // botão sempre ao lado do título
    if (cab) cab.append(b); else card.prepend(b);
  });
}
let expPend = null;
new MutationObserver(() => { clearTimeout(expPend); expPend = setTimeout(() => botoesExportar(document), 60); }).observe(document.body, { childList: true, subtree: true });

// ============================================================ NAVEGAÇÃO
const NAV = { painel: 'bPainel', resumo: 'bResumo', clientes: 'bClientes', visitas: 'bVisitas', gps: 'bGps', margem: 'bMargem', volume: 'bVolume', maiores: 'bMaiores', bi: 'bBI', mapa: 'bMapa', campanhas: 'bCampanhas', acoes: 'bAcoes', oportunidades: 'bOport', metas: 'bMetas', config: 'bConfig', manual: 'bManual', inadimplencia: 'bInad', estoque: 'bEstoque', canais: 'bCanais', semanal: 'bSemanal', horario: 'bHorario', sugestoes: 'bSugest' };
function marcarMenu(h) {
  const k = h.startsWith('vendedor-') || h.startsWith('fabricante-') ? 'painel' : h.startsWith('cliente-') ? 'clientes' : h.startsWith('campanha-') ? 'campanhas' : h;
  const alvo = $(NAV[k]); if (alvo) abrirGrupoDe(alvo);
  document.querySelectorAll('.lateral .nav button').forEach((b) => { const on = b.id === NAV[k]; b.classList.toggle('ativo', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
}
function rota() {
  let h = location.hash.slice(1) || 'painel';
  if (E.usuario && E.usuario.perfil === 'vendedor' && !(h === 'manual' || h === 'vendedor-' + E.usuario.vendedor || /^(cliente-|campanha)/.test(h) || h === 'campanhas' || h === 'acoes')) {
    h = 'vendedor-' + E.usuario.vendedor; if (location.hash !== '#' + h) { location.replace('#' + h); }
  }
  if (E.usuario && E.usuario.perfil !== 'gerente' && h === 'config') { h = 'painel'; location.replace('#painel'); }
  marcarMenu(h);
  document.body.classList.toggle('modo-bi', h === 'bi');
  window.scrollTo(0, 0);
  if (h.startsWith('vendedor-')) return telaVendedor(decodeURIComponent(h.slice(9)));
  if (h.startsWith('cliente-')) return telaCliente(decodeURIComponent(h.slice(8)));
  if (h.startsWith('fabricante-')) { const [f, v] = h.slice(11).split('~'); return telaFabricante(decodeURIComponent(f), v ? decodeURIComponent(v) : null); }
  if (h === 'metas') return telaMetas();
  if (h === 'clientes') return telaClientes();
  if (h === 'margem') return telaRentabilidade();
  if (h === 'visitas') return telaVisitas();
  if (h === 'resumo') return telaResumo();
  if (h === 'gps') return telaGps();
  if (h === 'volume') return telaVolume();
  if (h === 'maiores') return telaMaiores();
  if (h === 'bi') return telaBI();
  if (h === 'mapa') return telaMapa();
  if (h === 'campanhas') return telaCampanhas();
  if (h.startsWith('campanha-')) return telaCampanha(h.slice(9));
  if (h === 'acoes') return telaAcoes();
  if (h === 'oportunidades') return telaOportunidades();
  if (h === 'sugestoes') return telaSugestoes();
  if (h === 'config') return telaConfig();
  if (h === 'manual') return telaManual();
  if (h === 'inadimplencia') return telaInadimplencia();
  if (h === 'estoque') return telaEstoque();
  if (h === 'canais') return telaCanais();
  if (h === 'semanal') return telaSemanal();
  if (h === 'horario') return telaHorario();
  return telaPainel(false);
}
async function carregarEstado() {
  E = { ...(await api('estado')), usuario: E.usuario };
  const sel = $('selEquipe'), atual = sel.value;
  sel.innerHTML = '<option value="">Todas</option>' + Object.entries(E.equipes).map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join('');
  sel.value = Object.keys(E.equipes).includes(atual) ? atual : '';
  // seletor de base: só com 2 ou mais conexões ligadas
  const sb = $('selBase'), bases = E.bases || [];
  let guardada = sb.value; if (!guardada) { try { guardada = localStorage.getItem('baseSel') || ''; } catch { /* sem armazenamento */ } }
  $('flBase').hidden = bases.length < 2;
  sb.innerHTML = '<option value="todas">Todas (juntas)</option>' + bases.map((x) => `<option value="${esc(x.id)}">${esc(x.nome)}</option>`).join('');
  sb.value = guardada === 'todas' || bases.some((x) => x.id === guardada) ? guardada : 'todas';
  if (!E.usuario || E.usuario.perfil !== 'vendedor') await carregarRegioes();
  await carregarCiclos();
  aviso(E.modo);
}
window.addEventListener('hashchange', rota);
const medirTopo = () => document.documentElement.style.setProperty('--topoH', ((document.querySelector('.topo') || {}).offsetHeight || 72) + 'px');
window.addEventListener('resize', medirTopo); medirTopo();
// ---- menu lateral recolhível (lembra a escolha)
const aplicarMenu = (rec) => {
  document.querySelector('.app').classList.toggle('recolhido', rec);
  const b = $('bRecolher'); b.title = rec ? 'Abrir o menu' : 'Recolher o menu'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-expanded', String(!rec));
  try { localStorage.setItem('menuRecolhido', rec ? '1' : '0'); } catch { /* sem armazenamento */ }
  setTimeout(medirTopo, 220);
};
let menuRec = false; try { menuRec = localStorage.getItem('menuRecolhido') === '1'; } catch { /* sem armazenamento */ }
aplicarMenu(menuRec);
$('bRecolher').onclick = () => { menuRec = !menuRec; aplicarMenu(menuRec); };
$('bPainel').onclick = () => { location.hash = '#painel'; if (location.hash === '#painel') rota(); };
$('bMetas').onclick = () => { location.hash = '#metas'; };
$('bClientes').onclick = () => { location.hash = '#clientes'; };
$('bResumo').onclick = () => { $('selPeriodo').value = 'hoje'; aplicarAtalho('hoje'); if (location.hash === '#resumo') rota(); else location.hash = '#resumo'; };
$('bVisitas').onclick = () => { location.hash = '#visitas'; };
$('bGps').onclick = () => { location.hash = '#gps'; };
$('bVolume').onclick = () => { location.hash = '#volume'; };
$('bMaiores').onclick = () => { location.hash = '#maiores'; };
$('bBI').onclick = () => { location.hash = '#bi'; };
$('bMapa').onclick = () => { location.hash = '#mapa'; };
$('bCampanhas').onclick = () => { location.hash = '#campanhas'; };
$('bAcoes').onclick = () => { location.hash = '#acoes'; };
$('bOport').onclick = () => { location.hash = '#oportunidades'; };
$('bSugest').onclick = () => { location.hash = '#sugestoes'; };
$('bMargem').onclick = () => { location.hash = '#margem'; };
$('bInad').onclick = () => { location.hash = '#inadimplencia'; };
$('bEstoque').onclick = () => { location.hash = '#estoque'; };
$('bCanais').onclick = () => { location.hash = '#canais'; };
$('bSemanal').onclick = () => { location.hash = '#semanal'; };
$('bHorario').onclick = () => { location.hash = '#horario'; };
$('bImprimir').onclick = () => window.print();
$('bConfig').onclick = () => { location.hash = '#config'; };
$('bAtualizar').onclick = async () => { const h = location.hash.slice(1) || 'painel'; if (h === 'painel') return telaPainel(true); try { await api(`painel?${filtros()}&novo=1`); } catch { /* a tela mostra o erro */ } rota(); };
$('selEquipe').onchange = rota;
$('selReg').onchange = () => { try { localStorage.setItem('regiaoSel', $('selReg').value); } catch { /* sem armazenamento */ } rota(); };
$('selCat').onchange = () => { try { localStorage.setItem('catCliSel', $('selCat').value); } catch { /* sem armazenamento */ } rota(); };
async function carregarRegioes() {
  const g = $('selReg'); let r;
  try { r = await api('regioes' + ($('selBase') && !$('flBase').hidden ? '?base=' + encodeURIComponent($('selBase').value) : '')); } catch { $('flReg').hidden = true; return; }
  const ant = g.value || (() => { try { return localStorage.getItem('regiaoSel') || ''; } catch { return ''; } })();
  const tt = (t) => String(t || '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (a, b, c) => b + c.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (x) => x.toLowerCase());
  g.innerHTML = `<option value="">Todas</option>${r.capital ? `<option value="@capital" data-nome="${esc(tt(r.capital))}">${esc(tt(r.capital))}</option><option value="@interior">Interior</option>` : ''}
    ${r.cidades.length > 1 ? `<optgroup label="Cidade">${r.cidades.map((c) => `<option value="${esc(c.nome)}" data-nome="${esc(tt(c.nome))}">${esc(tt(c.nome))} · ${c.clientes}</option>`).join('')}</optgroup>` : ''}`;
  g.value = [...g.options].some((o) => o.value === ant) ? ant : '';
  $('flReg').hidden = r.cidades.length < 2;
  // categoria do cliente
  const k = $('selCat'), cats = r.categoriasCli || [];
  const antC = k.value || (() => { try { return localStorage.getItem('catCliSel') || ''; } catch { return ''; } })();
  k.innerHTML = `<option value="">Todas</option>${cats.map((c) => `<option value="${esc(c.cod)}" data-nome="${esc(tt(c.nome))}">${esc(tt(c.nome))}${c.nome !== c.cod && c.cod !== '(SEM)' ? ` (${esc(c.cod)})` : ''} · ${c.clientes}</option>`).join('')}`;
  k.value = [...k.options].some((o) => o.value === antC) ? antC : '';
  $('flCat').hidden = cats.length < 2;
}
const nomeCategoriaCli = () => { const k = $('selCat'); if (!k || $('flCat').hidden || !k.value) return ''; const o = k.selectedOptions[0]; return (o && o.dataset.nome) || k.value; };
$('selBase').onchange = async () => { try { localStorage.setItem('baseSel', $('selBase').value); } catch { /* sem armazenamento */ } await carregarEstado(); rota(); };
// ---- período: atalhos e datas
/** data de referência: hoje, ou a última venda do banco quando ele está desatualizado */
const refHoje = () => E.hoje;   // sempre a data de hoje (Este mês = mês atual)
function aplicarAtalho(tipo) {
  const r = new Date(refHoje() + 'T00:00:00');
  let de, ate;
  if (tipo === 'hoje') { de = ate = isoD(r); }
  else if (tipo === 'mes') { de = isoD(new Date(r.getFullYear(), r.getMonth(), 1)); ate = isoD(r); }
  else if (tipo === 'passado') { de = isoD(new Date(r.getFullYear(), r.getMonth() - 1, 1)); ate = isoD(new Date(r.getFullYear(), r.getMonth(), 0)); }
  else if (tipo === '30') { de = isoD(new Date(r.getFullYear(), r.getMonth(), r.getDate() - 29)); ate = isoD(r); }
  else if (tipo === 'ano') { de = isoD(new Date(r.getFullYear(), 0, 1)); ate = isoD(r); }
  else return;
  $('selDe').value = de; $('selData').value = ate;
}
$('selPeriodo').onchange = () => { aplicarAtalho($('selPeriodo').value); if ($('selPeriodo').value !== 'pers') rota(); else $('selDe').focus(); };
const mudouData = () => {
  if ($('selDe').value && $('selData').value && $('selDe').value > $('selData').value) $('selDe').value = $('selData').value;
  $('selPeriodo').value = 'pers';
  rota();
};
$('selDe').onchange = mudouData;
$('selData').onchange = mudouData;
(async () => {
  try { const eu = await api('eu'); E.usuario = eu.usuario; avisoVersao(eu.versao); } catch { E.usuario = null; }
  if (!E.usuario) return mostrarLogin();
  aplicarUsuario();
  try { await carregarEstado(); } catch (e) { return falha(e); }
  if (E.usuario.perfil === 'supervisor') { $('selEquipe').value = E.usuario.equipe; }
  $('selPeriodo').value = 'mes'; aplicarAtalho('mes');
  if (E.modo === 'demo' && !location.hash && E.usuario.perfil === 'gerente') location.hash = '#config';
  rota();
})();

// ============================================================ AJUDA (?), MANUAL E ASSISTENTE
// O texto vem de public/manual.json (o mesmo que o assistente usa para responder).
let MANUAL = null;
async function lerManual() { if (!MANUAL) { try { MANUAL = await (await fetch('/manual.json')).json(); } catch { MANUAL = { ajuda: [], telas: [] }; } } return MANUAL; }
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const normRot = (t) => semAcento(t).replace(/[▲▼?]/g, '').replace(/\s+/g, ' ').trim();
/** Texto simples do manual → HTML: parágrafos, listas com "- " e **negrito**. */
function textoHtml(t) {
  const neg = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  return String(t || '').split(/\n{2,}/).map((bl) => {
    const ls = bl.split('\n');
    if (ls.every((l) => /^\s*- /.test(l))) return `<ul>${ls.map((l) => `<li>${neg(l.replace(/^\s*- /, ''))}</li>`).join('')}</ul>`;
    const ini = ls.findIndex((l) => /^\s*- /.test(l));
    if (ini > 0 && ls.slice(ini).every((l) => /^\s*- /.test(l))) return `<p>${ls.slice(0, ini).map(neg).join('<br>')}</p><ul>${ls.slice(ini).map((l) => `<li>${neg(l.replace(/^\s*- /, ''))}</li>`).join('')}</ul>`;
    return `<p>${ls.map(neg).join('<br>')}</p>`;
  }).join('');
}
// ---- botão "?" ao lado de cada número que tem explicação (quadros, colunas e títulos)
let mapaAjuda = null;
function decorarAjuda(raiz) {
  if (!MANUAL) return;
  if (!mapaAjuda) { mapaAjuda = new Map(); for (const a of MANUAL.ajuda) for (const n of a.nomes) mapaAjuda.set(normRot(n), a.id); }
  raiz.querySelectorAll('.kpi .r, table.t th, .card > h2, .card .cab > h2, .s-kpi .r').forEach((el) => {
    if (el.dataset.ajOk) return; el.dataset.ajOk = '1';
    if (el.tagName === 'TH' && el.closest('tbody')) return;   // nome de linha, não cabeçalho
    const id = mapaAjuda.get(normRot(el.textContent));
    if (!id) return;
    const b = document.createElement('span');
    b.className = 'aj'; b.dataset.aj = id; b.setAttribute('role', 'button'); b.tabIndex = 0;
    b.title = 'De onde vem e como é calculado'; b.setAttribute('aria-label', b.title); b.textContent = '?';
    el.appendChild(b);
  });
}
function abrirAjuda(btn) {
  const a = MANUAL.ajuda.find((x) => x.id === btn.dataset.aj); if (!a) return;
  const pop = $('ajPop');
  pop.innerHTML = `<div class="aj-cab"><b>${esc(a.titulo)}</b><button class="assist-x" aria-label="Fechar">×</button></div><div class="aj-txt">${textoHtml(a.texto)}</div>
    <div class="aj-pe"><a href="#manual">Abrir o manual</a></div>`;
  pop.hidden = false;
  const r = btn.getBoundingClientRect(), w = Math.min(380, window.innerWidth - 24);
  pop.style.width = w + 'px';
  pop.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left - w / 2)) + 'px';
  const h = pop.offsetHeight; const embaixo = r.bottom + 8 + h < window.innerHeight;
  pop.style.top = (embaixo ? r.bottom + 8 : Math.max(12, r.top - h - 8)) + 'px';
  pop.querySelector('button').onclick = () => { pop.hidden = true; };
  pop.querySelector('a').onclick = () => { pop.hidden = true; };
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-aj]');
  if (b) { ev.preventDefault(); ev.stopPropagation(); abrirAjuda(b); return; }
  if (!ev.target.closest('#ajPop')) $('ajPop').hidden = true;
}, true);
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') $('ajPop').hidden = true;
  const b = ev.target.closest && ev.target.closest('[data-aj]');
  if (b && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); abrirAjuda(b); }
});
lerManual().then(() => { decorarAjuda(document); new MutationObserver(() => decorarAjuda(C)).observe(C, { childList: true, subtree: true }); });

// ---- busca no manual (funciona sem internet; o assistente com IA usa quando não está ligado)
const PARADAS = new Set('a o as os de da do das dos e é em no na nos nas um uma uns umas para pra por com como que qual quais onde quando porque por que se eu me meu minha voce você o que isso esse essa ver vejo mostra mostrar painel tela'.split(' ').map(semAcento));
const raiz = (p) => p.replace(/(coes|cao|ões|ção)$/, 'c').replace(/(s|es)$/, '').slice(0, 7);
const termos = (t) => semAcento(t).replace(/[^a-z0-9% ]/g, ' ').split(/\s+/).filter((p) => p.length > 1 && !PARADAS.has(p)).map(raiz);
function buscarManual(pergunta) {
  const q = termos(pergunta); if (!q.length || !MANUAL) return [];
  const itens = [...MANUAL.ajuda.map((a) => ({ tipo: 'ajuda', titulo: a.titulo, texto: a.texto, chave: a.nomes.join(' ') })), ...MANUAL.telas.map((t) => ({ tipo: 'tela', titulo: t.titulo, texto: t.texto, tela: t.tela, chave: t.titulo }))];
  return itens.map((it) => {
    const tc = new Set(termos(it.titulo + ' ' + it.chave)), tt = termos(it.texto);
    let s = 0; for (const p of q) { if (tc.has(p)) s += 5; s += Math.min(3, tt.filter((x) => x === p).length); }
    return { ...it, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3);
}

// ---- tela do manual
async function telaManual() {
  $('titulo').textContent = 'Manual e dúvidas'; aviso('');
  const m = await lerManual();
  C.innerHTML = `<section class="card manual-busca"><h2>Tem alguma dúvida?</h2><p class="mut" style="margin:4px 0 12px">Pergunte ao assistente (botão <b>Dúvidas</b>, no canto da tela) ou procure aqui. Em todo número com <span class="aj aj-ex">?</span> ao lado, clique para ver de onde vem e como é a conta.</p>
    <input id="manBusca" type="search" placeholder="Procurar no manual: margem, ruptura, positivação, metas…" style="width:100%"></section>
    <section class="manual-cols"><nav class="card manual-ind"><b>Telas</b>${m.telas.map((t) => `<a href="#" data-man="t-${t.id}">${esc(t.titulo)}</a>`).join('')}<b style="margin-top:10px">Como é calculado</b>${m.ajuda.map((a) => `<a href="#" data-man="a-${a.id}">${esc(a.titulo)}</a>`).join('')}</nav>
    <div class="manual-txt">${m.telas.map((t) => `<article class="card manual-sec" id="t-${t.id}"><div class="cab"><h2>${esc(t.titulo)}</h2>${t.tela && t.id !== 'comeco' ? `<a class="peq" href="#${esc(t.tela)}">Abrir a tela ›</a>` : ''}</div>${textoHtml(t.texto)}</article>`).join('')}
    <h2 style="margin:18px 0 8px">Como é calculado</h2>${m.ajuda.map((a) => `<article class="card manual-sec" id="a-${a.id}"><h3>${esc(a.titulo)}</h3>${textoHtml(a.texto)}</article>`).join('')}</div></section>`;
  C.querySelectorAll('[data-man]').forEach((a) => { a.onclick = (ev) => { ev.preventDefault(); const el = document.getElementById(a.dataset.man); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  $('manBusca').oninput = () => { const t = semAcento($('manBusca').value.trim()); C.querySelectorAll('.manual-sec').forEach((s) => { s.hidden = !!t && !semAcento(s.textContent).includes(t); }); };
}

// ---- assistente (canto da tela)
const histAssist = [];
function msgAssist(quem, html) { const d = document.createElement('div'); d.className = 'am am-' + quem; d.innerHTML = html; $('assistMsgs').appendChild(d); $('assistMsgs').scrollTop = 1e9; return d; }
function respostaLocal(p) {
  const r = buscarManual(p);
  if (!r.length) return '<p>Não achei isso no manual. Tente com outras palavras (ex.: "margem", "ruptura", "positivação", "meta") ou abra o <a href="#manual">manual</a>.</p>';
  return r.map((x) => `<div class="am-item"><b>${esc(x.titulo)}</b>${textoHtml(x.texto)}${x.tela ? `<a href="#${esc(x.tela)}">Abrir a tela ›</a>` : ''}</div>`).join('');
}
let assistIA = null;
async function abrirAssist(abrir) {
  const p = $('assist'); p.hidden = !abrir; $('bAssist').setAttribute('aria-expanded', String(abrir));
  if (!abrir) return;
  await lerManual();
  if (assistIA === null) { try { assistIA = (await api('assistente/estado')).ligado; } catch { assistIA = false; } }
  $('assistModo').textContent = assistIA ? 'com inteligência artificial' : 'busca no manual';
  if (!$('assistMsgs').children.length) msgAssist('ia', `<p>Olá! Pergunte sobre as telas, os números ou como um cálculo é feito.${assistIA ? ' Também posso olhar os números do período que está no cabeçalho.' : ''}</p>`);
  $('assistTxt').focus();
}
$('bAssist').onclick = () => abrirAssist($('assist').hidden);
$('assistFechar').onclick = () => abrirAssist(false);
$('bManual').onclick = () => { location.hash = '#manual'; };
$('assistForm').onsubmit = async (ev) => {
  ev.preventDefault();
  const p = $('assistTxt').value.trim(); if (!p) return;
  $('assistTxt').value = '';
  msgAssist('eu', `<p>${esc(p)}</p>`);
  if (!assistIA) { msgAssist('ia', respostaLocal(p)); return; }
  const esp = msgAssist('ia', '<p class="mut">Pensando…</p>');
  try {
    const r = await api(`assistente?${filtros()}`, { pergunta: p, historico: histAssist.slice(-6), tela: location.hash.slice(1) || 'painel' });
    esp.innerHTML = textoHtml(r.resposta);
    histAssist.push({ p, r: r.resposta });
  } catch (e) { esp.innerHTML = `<p class="verm">${esc(e.message)}</p>${respostaLocal(p)}`; }
};

async function desenharAssistCfg() {
  const el = $('cardAssist'); if (!el) return;
  let a; try { a = await api('config/assistente'); } catch (e) { el.innerHTML = `<h2>Assistente</h2><div class="erro">${esc(e.message)}</div>`; return; }
  el.innerHTML = `<h2 style="margin-bottom:6px">Assistente de dúvidas (inteligência artificial)</h2>
    <p class="mut" style="margin:0 0 10px">Sem chave, o botão <b>Dúvidas</b> responde buscando no manual. Com a chave da Anthropic (Claude), ele entende a pergunta do jeito que a pessoa escrever e também responde sobre os números do período (vendedores, metas, maiores clientes, produtos e fabricantes).</p>
    <p class="peq mut" style="margin:0 0 12px">Ao ligar, a pergunta, o manual e um resumo dos números do período (o que o supervisor está vendo na tela) são enviados para a Anthropic a cada pergunta. O vendedor só pergunta sobre o funcionamento do painel, sem números. Cada pergunta custa alguns centavos na conta da Anthropic.</p>
    <div class="form form-con">
      <label>Chave da API (console.anthropic.com)<input id="iaChave" type="password" autocomplete="new-password" placeholder="${a.temChave ? 'já guardada (pode deixar vazio)' : 'sk-ant-...'}"></label>
      <label>Modelo<input id="iaModelo" value="${esc(a.modelo || '')}"></label>
    </div>
    <label class="peq" style="display:flex;gap:8px;align-items:center;margin:12px 0"><input type="checkbox" id="iaLigado" ${a.ligado ? 'checked' : ''}> Ligar o assistente com inteligência artificial</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="pri" id="iaSalvar">Salvar</button>${a.temChave ? '<button id="iaApagar">Apagar a chave</button>' : ''}</div>
    <div id="iaMsg" style="margin-top:10px"></div>`;
  const fim = (r, t) => { $('iaMsg').innerHTML = `<div class="ok-msg">${esc(t)}</div>`; assistIA = r.ligado; $('assistModo').textContent = r.ligado ? 'com inteligência artificial' : 'busca no manual'; };
  $('iaSalvar').onclick = async () => {
    try { const r = await api('config/assistente', { chave: $('iaChave').value, modelo: $('iaModelo').value, ligado: $('iaChave').value.trim() ? true : $('iaLigado').checked });
      $('iaChave').value = ''; fim(r, r.ligado ? 'Assistente ligado. Teste no botão Dúvidas.' : 'Salvo. O assistente responde pelo manual.'); desenharAssistCfg(); }
    catch (e) { $('iaMsg').innerHTML = `<div class="erro">${esc(e.message)}</div>`; }
  };
  if ($('iaApagar')) $('iaApagar').onclick = async () => { try { const r = await api('config/assistente', { apagarChave: true, ligado: false }); fim(r, 'Chave apagada.'); desenharAssistCfg(); } catch (e) { $('iaMsg').innerHTML = `<div class="erro">${esc(e.message)}</div>`; } };
}

async function desenharOcultos() {
  const el = $('cardOcultos'); if (!el) return;
  let r; try { r = await api('equipe/ocultos'); } catch (e) { el.innerHTML = `<h2>Vendedores na lista</h2><div class="erro">${esc(e.message)}</div>`; return; }
  const n = r.vendedores.filter((x) => x.oculto).length;
  el.innerHTML = `<div class="cab"><h2>Vendedores na lista</h2><span class="mut peq">${nf(r.vendedores.length - n)} atuando${n ? ` · ${nf(n)} fora da lista` : ''}</span></div>
    <p class="mut" style="margin:4px 0 12px">Quem saiu da empresa: clique em <b>Tirar da lista</b> e ele some do painel, das metas e dos rankings. Vale para <b>todas as bases</b> (o vendedor é reconhecido pelo CPF).
      Aparecem aqui só os vendedores com <b>cargo V</b>, <b>admitidos</b> e <b>com CPF</b> no cadastro de pessoal${$('selBase').value === 'todas' && !$('flBase').hidden ? '; com a base em <b>Todas (juntas)</b>, só quem tem o mesmo CPF nas bases' : ''}. As vendas que ele já fez continuam no total da equipe. Também dá para tirar pela tela do vendedor.</p>
    <input id="ocBusca" type="search" placeholder="Procurar vendedor" style="width:100%;margin-bottom:8px">
    <div class="rolagem" style="max-height:420px"><table class="t"><thead><tr><th>Vendedor</th><th>Código</th><th></th></tr></thead><tbody>
    ${r.vendedores.map((x) => `<tr class="${x.oculto ? 'apagado' : ''}" data-oc-nome="${esc(semAcento(x.nome + ' ' + x.codigo))}"><th>${esc(x.nome)}</th><td>${esc(x.codigo)}</td>
      <td style="text-align:right">${x.oculto ? `<button data-oc="${esc(x.cod)}" data-v="0">Voltar para a lista</button>` : `<button data-oc="${esc(x.cod)}" data-v="1" class="verm">Tirar da lista</button>`}</td></tr>`).join('')}
    ${r.vendedores.length ? '' : '<tr><td colspan="3" class="mut">Nenhum vendedor com cargo V, admitido e com CPF.</td></tr>'}</tbody></table></div>`;
  $('ocBusca').oninput = () => { const t = semAcento($('ocBusca').value.trim()); el.querySelectorAll('tr[data-oc-nome]').forEach((tr) => { tr.hidden = !!t && !tr.dataset.ocNome.includes(t); }); };
  el.querySelectorAll('[data-oc]').forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { await api('equipe/ocultos', { cod: b.dataset.oc, ocultar: b.dataset.v === '1' }); desenharOcultos(); } catch (e) { alert(e.message); b.disabled = false; }
  }; });
}

// ============================================================ INADIMPLÊNCIA
const kc = (rot, v, d, cls = '') => `<div class="card kpi"><span class="r">${rot}</span><span class="v ${cls}">${v}</span><span class="d">${d}</span></div>`;
const FX = ['1-30', '31-60', '61-90', '90+'];
async function telaInadimplencia() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`inadimplencia?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); $('titulo').textContent = `Inadimplência · ${nomeEquipe()} · posição de ${brD(r.hoje)}`;
  const barra = (f) => { const t = FX.reduce((a, k) => a + (f[k] || 0), 0) || 1;
    return `<div class="fx-barra">${FX.map((k, i) => `<i class="fx${i}" style="width:${(f[k] || 0) / t * 100}%" title="${k} dias: ${rs(f[k] || 0)}"></i>`).join('')}</div>`; };
  C.innerHTML = `<section class="grid g-kpi">
      ${kc('Títulos vencidos', rsc(r.vencido), `${pc(r.pctVencido)} de ${rsc(r.total)} em aberto · ${nf(r.clientesVencidos)} clientes`, r.vencido ? 'verm' : '')}
      ${FX.map((k, i) => kc(`Vencido há ${k} dias`, rsc(r.faixas[k]), pc((r.faixas[k] || 0) / (r.vencido || 1)) + ' do vencido', i >= 2 && r.faixas[k] ? 'verm' : '')).join('')}
      ${kc('Vendido para quem deve', rsc(r.totalVendaRisco), `no período, para ${nf(r.vendaRisco.length)} clientes com título vencido há mais de 30 dias`, r.totalVendaRisco ? 'lar' : '')}
    </section>
    <section class="card"><div class="cab"><h2>Por idade do atraso</h2><span class="mut peq">quanto mais à direita, mais difícil de receber</span></div>${barra(r.faixas)}
      <div class="fx-leg">${FX.map((k, i) => `<span><i class="fx${i}"></i>${k} dias · ${rs(r.faixas[k])}</span>`).join('')}</div></section>
    <section class="card" id="inVend"></section><section class="card" id="inRisco"></section><section class="card" id="inCli"></section>`;
  tabelaOrd($('inVend'), 'Por vendedor', [{ k: 'nome', t: 'Vendedor', h: (x) => `${lkV(x.cod, x.nome)} ${codV(x)}` },
    { k: 'vencido', t: 'Vencido', num: true, h: (x) => `<span class="${x.vencido ? 'verm b' : ''}">${rs(x.vencido)}</span>` }, { k: 'pctVencido', t: '% da carteira', num: true, h: (x) => pc(x.pctVencido) },
    { k: 'clientes', t: 'Clientes devendo', num: true, h: (x) => nf(x.clientes) }, ...FX.map((f) => ({ k: 'fx' + f, t: f + ' dias', num: true, h: (x) => rs(x.faixas[f]) })),
    { k: 'barra', t: 'Idade', h: (x) => barra(x.faixas) }, { k: 'vendaRisco', t: 'Vendeu p/ quem deve', num: true, h: (x) => (x.vendaRisco ? `<span class="lar b">${rs(x.vendaRisco)}</span>` : '—') }],
  r.porVendedor.map((x) => ({ ...x, ...Object.fromEntries(FX.map((f) => ['fx' + f, x.faixas[f]])) })), { ord: 'vencido', largura: 1300 });
  tabelaOrd($('inRisco'), 'Vendas no período para clientes com título vencido há mais de 30 dias', [{ k: 'cliente', t: 'Cliente', h: (x) => lkC(x.c, x.cliente), txt: (x) => `${x.c} ${x.cliente} ${x.vendedor}` },
    { k: 'vendedor', t: 'Vendedor', h: (x) => lkV(x.v, x.vendedor) }, { k: 'vendido', t: 'Vendido', num: true, h: (x) => rs(x.vendido) }, { k: 'pedidos', t: 'Pedidos', num: true, h: (x) => nf(x.pedidos) },
    { k: 'vencido', t: 'Já devia', num: true, h: (x) => `<span class="verm b">${rs(x.vencido)}</span>` }, { k: 'maiorAtraso', t: 'Maior atraso', num: true, h: (x) => nf(x.maiorAtraso) + ' dias' }],
  r.vendaRisco, { ord: 'vencido', largura: 900, nota: 'liberou pedido para quem não está pagando' });
  tabelaOrd($('inCli'), 'Clientes com título vencido', [{ k: 'cliente', t: 'Cliente', h: (x) => lkC(x.c, x.cliente), txt: (x) => `${x.c} ${x.cliente} ${x.vendedor}` },
    { k: 'vendedor', t: 'Vendedor', h: (x) => lkV(x.v, x.vendedor) }, { k: 'vencido', t: 'Vencido', num: true, h: (x) => `<span class="verm b">${rs(x.vencido)}</span>` },
    { k: 'titulos', t: 'Títulos', num: true, h: (x) => nf(x.titulos) }, { k: 'maiorAtraso', t: 'Maior atraso', num: true, h: (x) => nf(x.maiorAtraso) + ' dias' },
    { k: 'protestado', t: 'Protesto', h: (x) => (x.protestado ? '<span class="chip cr">protestado</span>' : '') }, { k: 'barra', t: 'Idade', h: (x) => barra(x.faixas) }],
  r.porCliente, { ord: 'vencido', largura: 1000 });
}

// ============================================================ ESTOQUE E GIRO
const ST_EST = { venc: ['Vencimento: vencidos, vencem em 30 dias ou em risco', 'cr'], falta: ['Em falta', 'cr'], vaiFaltar: ['Vai faltar (< 7 dias)', 'at'], parado: ['Parado (sem venda em 60 dias)', 'cr'], excesso: ['Excesso (> 90 dias)', 'at'], ok: ['Normal', 'ok'], semEstoque: ['Sem estoque', ''] };
async function telaEstoque() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`estoque?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); $('titulo').textContent = `Estoque e giro · posição de ${brD(r.hoje)}`;
  const m = r.resumo; let filtro = '';
  const abaEst = sessionStorage.getItem('abaEstoque') === 'venc' && r.temVencimento ? 'venc' : 'giro';
  C.innerHTML = `${r.temVencimento ? `<nav class="abas" role="tablist"><button role="tab" class="aba-bt${abaEst === 'giro' ? ' ativa' : ''}" data-abaest="giro">Estoque e giro</button><button role="tab" class="aba-bt${abaEst === 'venc' ? ' ativa' : ''}" data-abaest="venc">Produtos vencendo</button></nav>` : ''}
    <div id="abaGiro"${abaEst === 'venc' ? ' hidden' : ''}><section class="grid g-kpi">
      <button class="card kpi kpi-btn" data-st="falta"><span class="r">Em falta</span><span class="v ${m.falta ? 'verm' : ''}">${nf(m.falta)}</span><span class="d">vendem e estão sem estoque · ~${rsc(m.vendaPerdidaDia)} por dia sem vender</span></button>
      <button class="card kpi kpi-btn" data-st="vaiFaltar"><span class="r">Vai faltar</span><span class="v ${m.vaiFaltar ? 'lar' : ''}">${nf(m.vaiFaltar)}</span><span class="d">estoque para menos de 7 dias</span></button>
      <button class="card kpi kpi-btn" data-st="parado"><span class="r">Parados</span><span class="v">${nf(m.parado)}</span><span class="d">sem venda em 60 dias · ${rsc(m.valorParado)} em estoque</span></button>
      <button class="card kpi kpi-btn" data-st="excesso"><span class="r">Excesso</span><span class="v">${nf(m.excesso)}</span><span class="d">mais de 90 dias de estoque · ${rsc(m.valorExcesso)}</span></button>
      <button class="card kpi kpi-btn" data-st="ok"><span class="r">Normais</span><span class="v">${nf(m.ok)}</span><span class="d">clique num quadro para filtrar</span></button>
      ${r.temVencimento ? `<button class="card kpi kpi-btn" data-st="venc"><span class="r">Vencimento</span><span class="v ${m.vencidos || m.riscoVenc ? 'verm' : ''}">${nf(m.riscoVenc)}</span><span class="d">em risco (não vende antes de vencer) · ${nf(m.vencidos)} vencidos · ${nf(m.vence30)} vencem em 30 dias · ${rsc(m.valorRiscoVenc)}</span></button>` : ''}
    </section><section class="card" id="esTab"></section></div>
    <div id="abaVenc"${abaEst === 'venc' ? '' : ' hidden'}></div>`;
  const desenhar = () => tabelaOrd($('esTab'), filtro ? ST_EST[filtro][0] : 'Todos os produtos com estoque ou venda', [
    { k: 'cod', t: 'Código', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span>` }, { k: 'nome', t: 'Produto', h: (x) => `<span class="lk-ped" data-lotes="${esc(x.cod)}" title="Ver vencimentos e lotes">${esc(x.nome)}</span>${x.lotes && x.lotes.length > 1 ? ` <span class="chip">${x.lotes.length} lotes</span>` : ''}`, txt: (x) => `${x.cod} ${x.nome} ${x.fabricante}` },
    { k: 'fabricante', t: 'Fabricante', h: (x) => linkFab(x.fabCod, x.fabricante) }, { k: 'status', t: 'Situação', h: (x) => `<span class="chip ${ST_EST[x.status][1]}">${ST_EST[x.status][0]}</span>` },
    ...(r.temVencimento ? [{ k: 'est', t: 'Estoque', num: true, h: (x) => (x.est === null || x.est === undefined ? '<span class="mut">—</span>' : fEst({ estoque: x.est, fator: x.fator, estoqueUnid: x.estUnid, unidade: x.un })) }] : []),
    { k: 'disp', t: r.temVencimento ? 'Estoque disponível' : 'Estoque', num: true, h: (x) => fEst({ estoque: x.disp, fator: x.fator, estoqueUnid: x.dispUnid, unidade: x.un }) },
    ...(r.temVencimento ? [{ k: 'diasVencProx', t: 'Vencimento', num: true, h: (x) => (!x.vencProx ? '<span class="mut">—</span>'
      : `${brD(x.vencProx)} <span class="chip ${x.diasVencProx < 0 ? 'cr' : x.diasVencProx <= 30 ? 'at' : ''}">${x.diasVencProx < 0 ? `vencido há ${nf(-x.diasVencProx)}d` : x.diasVencProx === 0 ? 'vence hoje' : `${nf(x.diasVencProx)}d`}</span>`
        + (x.riscoVenc ? ' <span class="chip cr" title="Algum lote não vende antes de vencer, no ritmo de venda dos últimos 60 dias (ou já venceu)">risco</span>' : '')) }] : []),
    { k: 'mediaDia', t: 'Venda/dia', num: true, h: (x) => nf(x.mediaDia, 1) },
    { k: 'cobertura', t: 'Dá para (dias)', num: true, h: (x) => (x.cobertura === null ? '—' : `<span class="${x.cobertura < 7 ? 'verm b' : ''}">${nf(x.cobertura)}</span>`) },
    { k: 'vendido60', t: 'Vendido 60 dias', num: true, h: (x) => nf(x.vendido60) }, { k: 'valor60', t: 'R$ 60 dias', num: true, h: (x) => rs(x.valor60) },
    { k: 'diasSemVenda', t: 'Última venda', num: true, h: (x) => (x.ultimaVenda ? `${brD(x.ultimaVenda)} · ${nf(x.diasSemVenda)}d` : 'nunca') }, { k: 'valorEstoque', t: 'Estoque a custo', num: true, h: (x) => rs(x.valorEstoque) }],
  r.produtos.filter((x) => !filtro || (filtro === 'venc' ? x.disp > 0 && x.diasVencProx !== null && (x.riscoVenc || x.diasVencProx <= 30) : x.status === filtro)),
  { ord: filtro === 'venc' ? 'diasVencProx' : filtro === 'parado' || filtro === 'excesso' ? 'valorEstoque' : 'valor60', dir: filtro === 'venc' ? 1 : -1, largura: 1450, nota: 'venda/dia = média dos últimos 60 dias' });
  desenhar();
  ['abaGiro', 'abaVenc'].forEach((id) => $(id).addEventListener('click', (ev) => { const a = ev.target.closest('[data-lotes]'); if (!a) return; abrirLotes(r.produtos.find((x) => x.cod === a.dataset.lotes)); }));
  C.querySelectorAll('[data-abaest]').forEach((b) => { b.onclick = () => {
    sessionStorage.setItem('abaEstoque', b.dataset.abaest);
    C.querySelectorAll('[data-abaest]').forEach((x) => x.classList.toggle('ativa', x === b));
    $('abaGiro').hidden = b.dataset.abaest !== 'giro'; $('abaVenc').hidden = b.dataset.abaest !== 'venc';
    if (b.dataset.abaest === 'venc') telaVencendo(r);
  }; });
  if (abaEst === 'venc') telaVencendo(r);
  C.querySelectorAll('[data-st]').forEach((b) => { b.onclick = () => { filtro = filtro === b.dataset.st ? '' : b.dataset.st; C.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('ativo', x.dataset.st === filtro)); desenhar(); }; });
}

// ============================================================ CANAIS (tipo de PDV e categoria do cliente)
async function telaCanais() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`canais?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); PERS = true; $('titulo').textContent = `Canais de clientes · ${nomeEquipe()} · ${periodoTxt()}`;
  let campo = 'tipoPdv';
  C.innerHTML = `<nav class="abas" role="tablist"><button role="tab" class="aba-bt ativa" data-cp="tipoPdv">Por tipo de PDV</button><button role="tab" class="aba-bt" data-cp="categoria">Por categoria do cliente</button></nav>
    <section class="card" id="caTab"></section><section class="card" id="caMat"></section>`;
  const desenhar = () => {
    const d = r[campo];
    tabelaOrd($('caTab'), campo === 'tipoPdv' ? 'Venda por tipo de PDV (canal)' : 'Venda por categoria do cliente', [{ k: 'nome', t: 'Canal' },
      { k: 'valor', t: 'Faturado', num: true, h: (x) => rs(x.valor) }, { k: 'participacao', t: 'Participação', num: true, h: (x) => pc(x.participacao) },
      { k: 'clientes', t: 'Clientes', num: true, h: (x) => nf(x.clientes) }, { k: 'positivados', t: 'Positivados', num: true, h: (x) => nf(x.positivados) },
      { k: 'positivacao', t: 'Positivação', num: true, h: (x) => `<div class="mini"><div class="tr"><i style="width:${Math.min(100, (x.positivacao || 0) * 100)}%"></i></div><span>${pc(x.positivacao)}</span></div>` },
      { k: 'ticket', t: 'Ticket médio', num: true, h: (x) => rs(x.ticket) }, { k: 'mix', t: 'Mix por pedido', num: true, h: (x) => nf(x.mix, 1) },
      { k: 'margem', t: 'Margem %', num: true, h: (x) => pc(x.margem) }, { k: 'contribuicao', t: 'Contribuição %', num: true, h: (x) => pc(x.contribuicao) }], d.grupos, { ord: 'valor', largura: 1100 });
    const cor = (p) => (p === null ? '' : p >= 0.6 ? 'hm4' : p >= 0.45 ? 'hm3' : p >= 0.3 ? 'hm2' : p > 0 ? 'hm1' : 'hm0');
    $('caMat').innerHTML = `<div class="cab"><h2>Positivação de cada vendedor em cada canal</h2><span class="mut peq">positivados / clientes da carteira no canal · mais escuro = melhor</span></div>
      <div class="rolagem"><table class="t hm" style="min-width:${240 + d.colunas.length * 130}px"><thead><tr><th>Vendedor</th>${d.colunas.map((c) => `<th class="num">${esc(c.nome)}</th>`).join('')}</tr></thead><tbody>
      ${d.matriz.map((v) => `<tr><th>${lkV(v.cod, v.nome)}</th>${v.celulas.map((c) => `<td class="num ${c.clientes ? cor(c.positivacao) : ''}" title="${c.clientes ? `${c.positivados} de ${c.clientes} clientes · ${rs(c.valor)}` : 'sem clientes neste canal'}">${c.clientes ? `${pc(c.positivacao, 0)}<small> ${c.positivados}/${c.clientes}</small>` : '—'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
  };
  desenhar();
  C.querySelectorAll('[data-cp]').forEach((b) => { b.onclick = () => { campo = b.dataset.cp; C.querySelectorAll('[data-cp]').forEach((x) => x.classList.toggle('ativa', x === b)); desenhar(); }; });
}

// ============================================================ EVOLUÇÃO SEMANAL
async function telaSemanal() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`semanal?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); $('titulo').textContent = `Evolução semanal · ${nomeEquipe()} · últimas 12 semanas`;
  const rot = (s) => `${brD(s.ini).slice(0, 5)}${s.atual ? '*' : ''}`;
  const cel = (v, med) => { if (!v.valor) return '<td class="num hm0">—</td>'; const k = med ? v.valor / med : 1;
    const c = k >= 1.15 ? 'hmB4' : k >= 1 ? 'hmB3' : k >= 0.85 ? 'hmB2' : k >= 0.7 ? 'hmR1' : 'hmR2';
    return `<td class="num ${c}" title="${rs(v.valor)} · ${v.pedidos} pedidos · ${v.clientes} clientes · ${pc(k - 1)} vs. a média dele">${nf(v.valor / 1000, 1)}</td>`; };
  const SM = ['1 a 7', '8 a 14', '15 a 21', '22 a 28', '29 em diante'];
  C.innerHTML = `<section class="card"><div class="cab"><h2>Faturado por semana (em R$ mil)</h2><span class="mut peq">cor = comparado com a média do próprio vendedor · azul acima, vermelho abaixo · * semana atual (incompleta)</span></div>
    <div class="rolagem"><table class="t hm" style="min-width:1250px"><thead><tr><th>Vendedor</th>${r.semanas.map((s) => `<th class="num">${rot(s)}</th>`).join('')}<th class="num">Média</th><th class="num">Tendência</th></tr></thead><tbody>
    ${r.vendedores.map((v) => `<tr><th>${lkV(v.cod, v.nome)}</th>${v.semanas.map((x, i) => (r.semanas[i].atual ? `<td class="num" title="semana atual, ainda incompleta">${x.valor ? nf(x.valor / 1000, 1) : '—'}</td>` : cel(x, v.media))).join('')}<td class="num b">${nf(v.media / 1000, 1)}</td>
      <td class="num ${v.tendencia === null ? '' : v.tendencia < -0.1 ? 'verm b' : v.tendencia > 0.1 ? 'azul b' : ''}" title="últimas 4 semanas contra as 4 anteriores">${v.tendencia === null ? '—' : (v.tendencia > 0 ? '+' : '') + pc(v.tendencia, 0)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Equipe</td>${r.equipe.map((x) => `<td class="num">${nf(x.valor / 1000, 1)}</td>`).join('')}<td></td><td></td></tr></tfoot></table></div></section>
    <section class="card"><div class="cab"><h2>Em que parte do mês cada um vende</h2><span class="mut peq">${brD(r.periodoRitmo.ini)} a ${brD(r.periodoRitmo.fim)} · quem deixa tudo para o fim do mês aparece primeiro</span></div>
    <div class="rolagem"><table class="t" style="min-width:900px"><thead><tr><th>Vendedor</th>${SM.map((t) => `<th class="num">Dias ${t}</th>`).join('')}<th>Distribuição</th><th class="num">Do dia 22 em diante</th></tr></thead><tbody>
    ${r.ritmoMes.map((v) => `<tr><th>${lkV(v.cod, v.nome)}</th>${v.partes.map((p) => `<td class="num">${pc(p, 0)}</td>`).join('')}
      <td><div class="fx-barra">${v.partes.map((p, i) => `<i class="sm${i}" style="width:${(p || 0) * 100}%"></i>`).join('')}</div></td><td class="num ${v.fimDeMes > 0.45 ? 'verm b' : ''}">${pc(v.fimDeMes, 0)}</td></tr>`).join('')}
    </tbody></table></div><p class="mut peq" style="margin:8px 0 0">Num mês equilibrado, do dia 22 em diante fica perto de 30%. Bem acima disso, o vendedor está empurrando a venda para o fim do mês.</p></section>`;
}

// ============================================================ HORÁRIO DE TRABALHO
async function telaHorario() {
  C.innerHTML = '<div class="carregando">Lendo os dados…</div>';
  let r; try { r = await api(`horario?${filtros()}`); } catch (e) { return falha(e); }
  aviso(r.modo); $('titulo').textContent = `Horário de trabalho · ${nomeEquipe()} · ${periodoTxt()}`;
  if (!r.disponivel) { C.innerHTML = '<section class="card" style="max-width:760px"><h2 style="margin-bottom:8px">Sem horário das visitas</h2><p class="mut">O horário vem da pré-venda feita no celular (tabela Prevendas, campo HoraVisita). Não achei pré-vendas com hora no período. Quando o celular gravar a hora, esta tela se preenche sozinha.</p></section>'; return; }
  const mx = Math.max(...r.porHora, 1);
  C.innerHTML = `<section class="card"><div class="cab"><h2>Atendimentos por hora do dia</h2><span class="mut peq">${nf(r.total)} atendimentos com horário no período (${nf(r.prevendas)} pré-vendas, ${nf(r.visitas)} visitas da agenda) · as horas em campo só aparecem quando o vendedor tem 2 ou mais atendimentos no dia</span></div>
      <div class="horas">${r.porHora.map((n, h) => (h >= 5 && h <= 21 ? `<div class="hb-col" title="${h}h: ${n}"><i style="height:${n / mx * 100}%"></i><span>${h}h</span></div>` : '')).join('')}</div></section>
    <section class="card" id="hoTab"></section><section class="card" id="hoDias"></section>`;
  tabelaOrd($('hoTab'), 'Por vendedor', [{ k: 'nome', t: 'Vendedor', h: (x) => lkV(x.cod, x.nome) }, { k: 'dias', t: 'Dias com atendimento', num: true, h: (x) => nf(x.dias) },
    { k: 'mediaPrimeiro', t: 'Começa (média)', num: true, h: (x) => (x.mediaPrimeiro ? `<span class="${x.mediaPrimeiro > '09:00' ? 'verm b' : ''}">${x.mediaPrimeiro}</span>` : '—') },
    { k: 'mediaUltimo', t: 'Termina (média)', num: true, h: (x) => (x.mediaUltimo ? `<span class="${x.mediaUltimo < '16:00' ? 'lar b' : ''}">${x.mediaUltimo}</span>` : '—') },
    { k: 'mediaHoras', t: 'Horas em campo', num: true, h: (x) => (x.mediaHoras !== null && x.mediaHoras !== undefined ? nf(x.mediaHoras, 1) + ' h' : '<span class="mut" title="Só um atendimento por dia: não dá para medir">—</span>') }, { k: 'atendimentosDia', t: 'Atendimentos/dia', num: true, h: (x) => (x.dias ? nf(x.atendimentosDia, 1) : '—') },
    { k: 'porHora', t: 'Por hora', num: true, h: (x) => (x.porHora !== null && x.porHora !== undefined ? nf(x.porHora, 1) : '—') }, { k: 'diasTarde', t: 'Dias começou depois das 9h', num: true, h: (x) => (x.diasTarde ? `<span class="verm">${nf(x.diasTarde)}</span>` : '0') },
    { k: 'diasCedo', t: 'Dias parou antes das 16h', num: true, h: (x) => (x.diasCedo ? `<span class="lar">${nf(x.diasCedo)}</span>` : '0') }], r.vendedores, { ord: 'mediaPrimeiro', dir: -1, largura: 1200, nota: 'horário da primeira e da última pré-venda/visita do dia' });
  $('hoDias').innerHTML = `<div class="cab"><h2>Últimos dias de cada vendedor</h2></div><div class="rolagem"><table class="t" style="min-width:800px"><thead><tr><th>Vendedor</th><th>Dia</th><th class="num">Primeiro</th><th class="num">Último</th><th class="num">Horas</th><th class="num">Atendimentos</th><th class="num">Com pedido</th></tr></thead><tbody>
    ${r.vendedores.filter((v) => v.dias).map((v) => v.ultimosDias.map((d, i) => `<tr>${i ? '<td></td>' : `<th>${lkV(v.cod, v.nome)}</th>`}<td>${brD(d.dia)}</td><td class="num">${d.primeiro}</td><td class="num">${d.ultimo}</td><td class="num">${d.horas === null ? '<span class="mut" title="Só um atendimento no dia: não dá para medir">—</span>' : nf(d.horas, 1)}</td><td class="num">${nf(d.atendimentos)}</td><td class="num">${nf(d.comPedido)}</td></tr>`).join('')).join('')}
    </tbody></table></div>`;
}

async function desenharMargemCfg() {
  const el = $('cardMargem'); if (!el) return;
  let m; try { m = await api('config/margem' + qb()); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  el.innerHTML = `<h2 style="margin-bottom:6px">Margem de contribuição</h2>
    <p class="mut" style="margin:0 0 12px">Margem de contribuição = faturado − custo − impostos do item (ICMS, PIS e COFINS gravados no pedido) − comissão − custo do prazo dado − frete. Ajuste os números da empresa:</p>
    <div class="form"><label>Margem mínima (%)<input id="mgMin" type="number" step="0.5" min="0" max="100" value="${m.margemMinima}"></label>
      <label>Juros ao mês sobre o prazo (%)<input id="mgTaxa" type="number" step="0.1" min="0" max="20" value="${m.taxaMes}"></label>
      <label>Frete sobre a venda (%)<input id="mgFrete" type="number" step="0.1" min="0" max="50" value="${m.fretePct}"></label></div>
    <label class="peq" style="display:flex;gap:8px;align-items:center;margin:12px 0"><input type="checkbox" id="mgIcmsf" ${m.descontaICMSF ? 'checked' : ''}> Descontar também o ICMS-F do item (deixe desmarcado se ele for ICMS-ST pago pelo cliente)</label>
    <button class="pri" id="mgSalvar">Salvar</button><span id="mgMsg" class="peq" style="margin-left:10px"></span>`;
  $('mgSalvar').onclick = async () => {
    try { await api('config/margem' + qb(), { margemMinima: $('mgMin').value, taxaMes: $('mgTaxa').value, fretePct: $('mgFrete').value, descontaICMSF: $('mgIcmsf').checked }); $('mgMsg').innerHTML = '<span class="ok-msg">Salvo.</span>'; }
    catch (e) { $('mgMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
  };
}
async function desenharWhats() {
  const el = $('cardWhats'); if (!el) return;
  let w; try { w = await api('config/whatsapp'); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  const DS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const linhaD = (d = {}) => `<div class="wz-linha"><input class="wzNome" placeholder="Nome" value="${esc(d.nome || '')}" maxlength="40"><input class="wzTel" placeholder="55 92 99999-9999" value="${esc(d.telefone || '')}">
    <input class="wzChave" type="password" autocomplete="new-password" placeholder="${d.temChave ? 'chave guardada' : 'chave do CallMeBot'}"><button class="wzTeste" title="Mandar um teste só para esta pessoa">Testar</button><button class="wzTirar verm" title="Tirar">×</button></div>`;
  el.innerHTML = `<h2 style="margin-bottom:6px">Aviso pelo WhatsApp</h2>
    <p class="mut" style="margin:0 0 6px">Manda o <b>resumo do dia</b> de manhã e, se quiser, um <b>alerta no meio do dia</b> (vendedores com meta em risco, pedidos travados) para o WhatsApp de cada pessoa. Funciona com o painel aberto neste computador.</p>
    <details class="peq" style="margin:0 0 12px"><summary>Como cada pessoa ativa (uma vez só, de graça)</summary>
      <ol style="margin:8px 0 0 18px;padding:0"><li>Abra <b>callmebot.com</b> (WhatsApp → "Free API") e salve no celular o número do robô que aparece lá (ele muda de vez em quando).</li><li>Mande pelo WhatsApp para ele a mensagem: <b>I allow callmebot to send me messages</b></li>
      <li>Ele responde com a sua <b>apikey</b> (um número). Coloque aqui, com o telefone da pessoa.</li></ol>
      <p class="mut" style="margin:8px 0 0">O texto do resumo passa pelo serviço CallMeBot até chegar no WhatsApp. A versão grátis é para uso pessoal: cada pessoa recebe no próprio número. Se não quiser usar, na tela Resumo do dia tem o botão <b>Abrir no WhatsApp</b>, que manda pelo seu próprio WhatsApp.</p></details>
    <div id="wzLista">${(w.destinos.length ? w.destinos : [{}]).map(linhaD).join('')}</div>
    <button id="wzMais" style="margin:6px 0 12px">+ Incluir pessoa</button>
    <div class="form"><label>Resumo às<input id="wzHora" type="time" value="${esc(w.hora)}"></label><label>Alerta do meio do dia às (vazio = não manda)<input id="wzHoraA" type="time" value="${esc(w.horaAlerta)}"></label></div>
    <div class="peq" style="margin:10px 0">Dias: ${DS.map((d, i) => `<label style="display:inline-flex;gap:4px;margin-right:10px"><input type="checkbox" class="wzDia" value="${i}" ${w.dias.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div>
    <label class="peq" style="display:flex;gap:8px;align-items:center;margin:8px 0 12px"><input type="checkbox" id="wzAtivo" ${w.ativo ? 'checked' : ''}> Ligar o aviso pelo WhatsApp</label>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="pri" id="wzSalvar">Salvar</button><button id="wzTesteTodos">Mandar o resumo agora para todos</button><button id="wzTesteAlerta">Mandar o alerta agora</button></div>
    <div id="wzMsg" style="margin-top:10px"></div>${w.ultimoEnvio ? `<p class="peq mut">Último resumo: ${brD(w.ultimoEnvio)}</p>` : ''}`;
  const msg = (t, erro) => { $('wzMsg').innerHTML = `<div class="${erro ? 'erro' : 'ok-msg'}">${esc(t)}</div>`; };
  const ligar = () => {
    el.querySelectorAll('.wzTirar').forEach((b) => { b.onclick = () => { b.closest('.wz-linha').remove(); }; });
    el.querySelectorAll('.wzTeste').forEach((b) => { b.onclick = async () => { const tel = b.closest('.wz-linha').querySelector('.wzTel').value; b.disabled = true; msg('Mandando…');
      try { await salvar(); const r = await api('config/whatsapp/testar', { telefone: tel }); msg(`Mandado para ${r.enviados} pessoa(s). Confira o WhatsApp.`); } catch (e) { msg(e.message, true); } b.disabled = false; }; });
  };
  const salvar = () => api('config/whatsapp', { ativo: $('wzAtivo').checked, hora: $('wzHora').value, horaAlerta: $('wzHoraA').value,
    dias: [...el.querySelectorAll('.wzDia:checked')].map((x) => Number(x.value)),
    destinos: [...el.querySelectorAll('.wz-linha')].map((l) => ({ nome: l.querySelector('.wzNome').value, telefone: l.querySelector('.wzTel').value, chave: l.querySelector('.wzChave').value }))
      .filter((d) => d.nome || d.telefone || d.chave) });
  $('wzMais').onclick = () => { $('wzLista').insertAdjacentHTML('beforeend', linhaD()); ligar(); };
  $('wzSalvar').onclick = async () => { try { await salvar(); msg('Salvo.'); desenharWhats(); } catch (e) { msg(e.message, true); } };
  $('wzTesteTodos').onclick = async () => { msg('Mandando…'); try { await salvar(); const r = await api('config/whatsapp/testar', {}); msg(`Resumo mandado para ${r.enviados} pessoa(s).${r.erros.length ? ' Falhou: ' + r.erros.join(' ') : ''}`); } catch (e) { msg(e.message, true); } };
  $('wzTesteAlerta').onclick = async () => { msg('Mandando…'); try { await salvar(); const r = await api('config/whatsapp/testar', { tipo: 'alerta' }); msg(`Alerta mandado para ${r.enviados} pessoa(s).`); } catch (e) { msg(e.message, true); } };
  ligar();
}

// ============================================================ MENU: grupos que abrem e fecham
function itensDoGrupo(g) { const l = []; let x = g.nextElementSibling; while (x && !x.classList.contains('grupo')) { if (x.tagName === 'BUTTON') l.push(x); x = x.nextElementSibling; } return l; }
const gruposFechados = () => { try { return JSON.parse(localStorage.getItem('menuFechados') || '[]'); } catch { return []; } };
function aplicarGrupo(g, aberto) {
  g.setAttribute('aria-expanded', String(aberto));
  itensDoGrupo(g).forEach((b) => b.classList.toggle('dobrado', !aberto));
}
function abrirGrupoDe(bt) {
  let g = bt.previousElementSibling; while (g && !g.classList.contains('grupo')) g = g.previousElementSibling;
  if (g && g.getAttribute('aria-expanded') === 'false') aplicarGrupo(g, true);
}
document.querySelectorAll('.lateral .nav .grupo').forEach((g) => {
  if (gruposFechados().includes(g.textContent.trim())) aplicarGrupo(g, false);
  const alternar = () => {
    const aberto = g.getAttribute('aria-expanded') !== 'true'; aplicarGrupo(g, aberto);
    const l = new Set(gruposFechados()); if (aberto) l.delete(g.textContent.trim()); else l.add(g.textContent.trim());
    try { localStorage.setItem('menuFechados', JSON.stringify([...l])); } catch { /* sem armazenamento */ }
  };
  g.onclick = alternar;
  g.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alternar(); } };
});

// ============================================================ QUADROS DE NÚMEROS: linhas sempre equilibradas (nada de um quadro sozinho na última linha)
function equilibrarKpis(raiz) {
  raiz.querySelectorAll('.g-kpi, .pauta').forEach((g) => {
    const n = [...g.children].filter((x) => !x.hidden).length; if (!n) return;
    const w = g.clientWidth; if (!w) return;
    const minimo = g.classList.contains('pauta') ? 230 : 178;
    const cabe = Math.max(1, Math.floor((w + 14) / (minimo + 14)));   // quantos cabem com a largura mínima
    const linhas = Math.ceil(n / cabe); const cols = Math.ceil(n / linhas);
    g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  });
}
let eqPend = null;
const agendarEq = () => { clearTimeout(eqPend); eqPend = setTimeout(() => equilibrarKpis(document), 30); };
new MutationObserver(agendarEq).observe(C, { childList: true, subtree: true });
window.addEventListener('resize', agendarEq);

// ============================================================ VENDEDOR × FABRICANTE (aba do painel)
const VF_MODOS = [['pv', 'Pré-venda', 'o que o vendedor lançou na pré-venda (quantidade × preço)'], ['ped', 'Pedidos', 'itens dos pedidos de venda faturados no período'],
  ['liq', 'Pedido − devoluções', 'faturado menos o que voltou de devolução no período'], ['dif', 'Pré-venda × pedido', 'quanto da pré-venda não virou pedido (ruptura, corte ou ainda não faturado)']];
async function desenharVendFab() {
  const el = $('vfCard'); if (!el) return;
  let r; try { r = await api(`vendfab?${filtros()}`); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  let modo = sessionStorage.getItem('vfModo') || (r.temPrevenda ? 'pv' : 'ped');
  if (modo !== 'ped' && !r.temPrevenda && modo !== 'liq') modo = 'ped';
  const ler = (k, pad) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v === null ? pad : v; } catch { return pad; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } };
  let limite = ler('vfLim', 10);                      // 10, 20 ou 0 (todos)
  let fixos = ler('vfFixos', []);                     // fabricantes que aparecem sempre
  let soComVenda = ler('vfSoVenda', false);           // esconder quem não vendeu
  const abertos = new Set();                          // vendedores com a lista completa aberta
  const valor = (t, m) => (!t ? 0 : m === 'pv' ? t.pv : m === 'ped' ? t.ped : m === 'liq' ? t.ped - t.dev : t.pv - t.ped);
  const desenhar = () => {
    // colunas: os fixos + os maiores do período até o limite; o resto vai para "Outros"
    const ord = r.fabricantes;
    const mostra = limite ? [...ord.filter((f) => fixos.includes(f.cod)), ...ord.filter((f) => !fixos.includes(f.cod)).slice(0, Math.max(0, limite - fixos.filter((c) => ord.some((f) => f.cod === c)).length))] : ord;
    const fabs = ord.filter((f) => mostra.includes(f));
    const resto = ord.filter((f) => !mostra.includes(f));
    const soma = (v, l, m) => l.reduce((a, f) => a + valor(v.fab[f.cod], m), 0);
    const linhas = r.vendedores.map((v) => ({ ...v, tot: soma(v, ord, modo), outros: soma(v, resto, modo), totPv: soma(v, ord, 'pv'), totPed: soma(v, ord, 'ped') }))
      .map((v) => ({ ...v, semMov: !ord.some((f) => v.fab[f.cod]) })).sort((a, b) => (a.semMov - b.semMov) || (b.tot - a.tot) || String(a.nome).localeCompare(String(b.nome)));   // todos os vendedores; quem não vendeu fica no fim
    const semVenda = linhas.filter((v) => v.semMov).length;
    if (soComVenda) for (let k = linhas.length - 1; k >= 0; k--) if (linhas[k].semMov) linhas.splice(k, 1);
    const totF = (f) => linhas.reduce((a, v) => a + valor(v.fab[f.cod], modo), 0);
    const total = linhas.reduce((a, v) => a + v.tot, 0), totOutros = linhas.reduce((a, v) => a + v.outros, 0);
    const cel = (x, m = modo) => (m === 'dif' ? (x ? `<span class="${x > 0 ? 'verm' : 'azul'}">${rs(x)}</span>` : '<span class="mut">—</span>') : x ? rs(x) : '<span class="mut">R$ 0</span>');
    const md = VF_MODOS.find((x) => x[0] === modo);
    const nCol = 2 + fabs.length + (resto.length ? 1 : 0) + (modo === 'dif' ? 3 : 0);
    const detalhe = (v) => { const l = ord.filter((f) => v.fab[f.cod]).map((f) => ({ f, t: v.fab[f.cod] })).sort((a, b) => valor(b.t, modo) - valor(a.t, modo));
      return `<tr class="vf-det"><td colspan="${nCol}"><div class="vf-det-in"><b>${esc(v.nome)}: todos os fabricantes (${nf(l.length)})</b>
        <table class="t"><thead><tr><th>Fabricante</th><th class="num">Pré-venda</th><th class="num">Pedidos</th><th class="num">Devoluções</th><th class="num">Pedido − devoluções</th><th class="num">Pré-venda × pedido</th></tr></thead><tbody>
        ${l.map(({ f, t }) => `<tr><td>${esc(f.nome)}</td><td class="num">${rs(t.pv)}</td><td class="num">${rs(t.ped)}</td><td class="num">${t.dev ? rs(t.dev) : '—'}</td><td class="num">${rs(t.ped - t.dev)}</td><td class="num">${cel(t.pv - t.ped, 'dif')}</td></tr>`).join('')}
        </tbody><tfoot><tr><td>Total de ${esc(v.nome)}</td>${['pv', 'ped', 'dev'].map((k) => `<td class="num">${rs(l.reduce((x, y) => x + y.t[k], 0))}</td>`).join('')}
          <td class="num">${rs(l.reduce((x, y) => x + y.t.ped - y.t.dev, 0))}</td><td class="num">${cel(l.reduce((x, y) => x + y.t.pv - y.t.ped, 0), 'dif')}</td></tr></tfoot></table></div></td></tr>`; };
    el.innerHTML = `<div class="cab"><h2>Vendedor × fabricante</h2><span class="mut peq">${esc(periodoTxt())} · ${esc(md[2])}</span></div>
      <div class="vf-barra"><div class="seg" role="tablist">${VF_MODOS.map(([k, t]) => `<button role="tab" data-vfm="${k}" class="${k === modo ? 'ativo' : ''}"${(k === 'pv' || k === 'dif') && !r.temPrevenda ? ' disabled title="Sem pré-vendas no banco"' : ''}>${t}</button>`).join('')}</div>
        <div class="seg" title="Quantos fabricantes aparecem como coluna">${[[10, '10 maiores'], [20, '20 maiores'], [0, 'Todos']].map(([n, t]) => `<button data-vfl="${n}" class="${n === limite ? 'ativo' : ''}">${t}</button>`).join('')}</div>
        <label class="vf-flag"><input type="checkbox" id="vfSoVenda" ${soComVenda ? 'checked' : ''}> Exibir somente com vendas${semVenda ? ` <span class="mut">(${nf(semVenda)} sem venda)</span>` : ''}</label>
        <details class="vf-fabs"><summary>Fixar fabricantes${fixos.length ? ` (${nf(fixos.length)})` : ''}</summary><div class="vf-fabs-l">
          <span class="mut peq" style="white-space:normal">Marcados aparecem sempre como coluna, mesmo fora dos maiores.</span>
          ${ord.map((f) => `<label><input type="checkbox" data-vff="${esc(f.cod)}" ${fixos.includes(f.cod) ? 'checked' : ''}> ${esc(f.nome)}</label>`).join('')}</div></details></div>
      <div class="rolagem"><table class="t vf" style="min-width:${280 + fabs.length * 130 + (resto.length ? 150 : 0) + (modo === 'dif' ? 390 : 140)}px"><thead><tr><th>Vendedor</th>${fabs.map((f) => `<th class="num">${esc(f.nome)}</th>`).join('')}${resto.length ? `<th class="num" title="${esc(resto.map((f) => f.nome).join(', '))}">Outros (${nf(resto.length)})</th>` : ''}${modo === 'dif' ? '<th class="num">Pré-venda</th><th class="num">Pedidos</th>' : ''}<th class="num">${modo === 'dif' ? 'Diferença' : 'Total'}</th>${modo === 'dif' ? '<th class="num">% que não virou</th>' : ''}</tr></thead><tbody>
      ${linhas.map((v) => `<tr><th><button class="vf-abre" data-vfa="${esc(v.cod)}"${v.semMov ? ' disabled style="visibility:hidden"' : ''} aria-expanded="${abertos.has(v.cod)}" title="Ver todos os fabricantes deste vendedor">${abertos.has(v.cod) ? '▾' : '▸'}</button>${lkV(v.cod, v.nome)} ${codV(v)}${v.semMov ? ' <span class="chip">sem venda</span>' : ''}</th>${fabs.map((f) => `<td class="num">${cel(valor(v.fab[f.cod], modo))}</td>`).join('')}${resto.length ? `<td class="num">${cel(v.outros)}</td>` : ''}${modo === 'dif' ? `<td class="num">${rs(v.totPv)}</td><td class="num">${rs(v.totPed)}</td>` : ''}<td class="num b">${cel(v.tot)}</td>${modo === 'dif' ? `<td class="num">${v.totPv ? pc(v.tot / v.totPv) : '—'}</td>` : ''}</tr>${abertos.has(v.cod) ? detalhe(v) : ''}`).join('')}
      </tbody><tfoot><tr><td>Total · ${nf(linhas.length)} vendedores${!soComVenda && semVenda ? ` (${nf(semVenda)} sem venda)` : ''}</td>${fabs.map((f) => `<td class="num">${cel(totF(f))}</td>`).join('')}${resto.length ? `<td class="num">${cel(totOutros)}</td>` : ''}${modo === 'dif' ? `<td class="num">${rs(linhas.reduce((a, v) => a + v.totPv, 0))}</td><td class="num">${rs(linhas.reduce((a, v) => a + v.totPed, 0))}</td>` : ''}<td class="num">${cel(total)}</td>${modo === 'dif' ? `<td class="num">${pc(total / (linhas.reduce((a, v) => a + v.totPv, 0) || 1))}</td>` : ''}</tr></tfoot></table></div>
      <p class="mut peq" style="margin:8px 0 0">Aparecem só fabricantes com movimento no período (${nf(ord.length)}). Clique na setinha ao lado do vendedor para ver todos os fabricantes dele. O faturamento é medido pelo <b>pedido</b>; a diferença para a pré-venda é ruptura, corte na conferência ou pré-venda ainda não faturada.</p>`;
    el.querySelectorAll('[data-vfm]').forEach((b) => { b.onclick = () => { modo = b.dataset.vfm; sessionStorage.setItem('vfModo', modo); desenhar(); }; });
    $('vfSoVenda').onchange = (ev) => { soComVenda = ev.target.checked; guardar('vfSoVenda', soComVenda); desenhar(); };
    el.querySelectorAll('[data-vfl]').forEach((b) => { b.onclick = () => { limite = Number(b.dataset.vfl); guardar('vfLim', limite); desenhar(); }; });
    el.querySelectorAll('[data-vfa]').forEach((b) => { b.onclick = () => { const c = b.dataset.vfa; if (abertos.has(c)) abertos.delete(c); else abertos.add(c); desenhar(); }; });
    el.querySelectorAll('[data-vff]').forEach((c) => { c.onchange = () => {
      fixos = [...el.querySelectorAll('[data-vff]:checked')].map((x) => x.dataset.vff); guardar('vfFixos', fixos); desenhar(); el.querySelector('.vf-fabs').open = true; }; });
  };
  desenhar();
}

// ============================================================ METAS: sugestão automática pelo histórico
async function sugestaoMetas(mes, vs, S, nomeFabM, aplicado) {
  const el = $('mtSug'); el.innerHTML = '<div class="carregando">Lendo o histórico…</div>';
  let h; try { h = await api(`metas/historico?mes=${mes}`); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  const ult = h.meses[0] ? mesTxt(h.meses[0] + '-01') : '';
  const st = { base: 'media3', cresc: 5, desemp: true, extra: 3, corte: 80, fat: true, vol: true, fab: true, nFab: 5, arred: 1000 };
  const porCod = new Map(h.vendedores.map((v) => [v.cod, v]));
  const manual = {};   // valores mexidos à mão na prévia
  const calcula = (v) => {
    const b = { media3: v.media3, ultimo: v.ultimo, anoAnterior: v.anoAnterior, maior: Math.max(v.media3, v.anoAnterior), metaAnt: v.metaAnt || 0 }[st.base] || 0;
    let f = 1 + st.cresc / 100;
    if (st.desemp && v.pctAnt !== null) { if (v.pctAnt >= 1) f += st.extra / 100; else if (v.pctAnt < st.corte / 100) f = Math.min(f, 1); }
    const r = (x) => (st.arred ? Math.round(x / st.arred) * st.arred : Math.round(x));
    return { fat: b ? r(b * f) : 0, vol: Math.round((v.volMedia3 || 0) * f), fator: f };
  };
  const desenhar = () => {
    const linhas = vs.map((v0) => { const v = porCod.get(v0.cod); return v ? { v, c: calcula(v) } : null; }).filter(Boolean);
    if (!linhas.length) { el.innerHTML = `<div class="erro" style="margin-top:12px">Não achei histórico de venda dos vendedores para sugerir a meta de ${esc(mesTxt(mes + '-01'))}. Confira se o painel está lendo o banco certo (Base) e tente "Repetir as metas" ou digite à mão.</div>`; return; }
    const tot = linhas.reduce((a, l) => a + (manual[l.v.cod] ?? l.c.fat), 0);
    el.innerHTML = `<div class="mt-sug">
      <div class="form mt-sug-f">
        <label>Partir de<select id="sgBase">
          <option value="media3">Média dos últimos 3 meses</option><option value="ultimo">Último mês (${esc(ult)}${h.mesCorrenteParcial ? ', projetado' : ''})</option>
          <option value="anoAnterior">Mesmo mês do ano passado (sazonalidade)</option><option value="maior">O maior entre média 3 meses e ano passado</option><option value="metaAnt">A meta do mês anterior</option></select></label>
        <label>Crescimento (%)<input id="sgCresc" type="number" step="0.5" value="${st.cresc}"></label>
        <label>Arredondar para<select id="sgArred"><option value="0">não arredondar</option><option value="100">R$ 100</option><option value="500">R$ 500</option><option value="1000">R$ 1.000</option><option value="5000">R$ 5.000</option></select></label>
      </div>
      <label class="peq mt-chk"><input type="checkbox" id="sgDes" ${st.desemp ? 'checked' : ''}> Pelo desempenho no mês anterior: quem <b>bateu a meta</b> ganha mais <input id="sgExtra" type="number" step="0.5" value="${st.extra}" class="mt-mini">% e quem ficou <b>abaixo de</b> <input id="sgCorte" type="number" step="5" value="${st.corte}" class="mt-mini">% da meta não tem aumento</label>
      <div class="peq mt-chk">Gerar meta de: <label><input type="checkbox" id="sgFat" ${st.fat ? 'checked' : ''}> faturamento</label> <label><input type="checkbox" id="sgVol" ${st.vol ? 'checked' : ''}> volume</label>
        <label><input type="checkbox" id="sgFab" ${st.fab ? 'checked' : ''}> fabricantes (os <input id="sgNFab" type="number" min="1" max="20" value="${st.nFab}" class="mt-mini"> maiores de cada vendedor)</label></div>
      <div class="rolagem"><table class="t" style="min-width:1050px"><thead><tr><th>Vendedor</th>${h.meses.slice().reverse().map((m) => `<th class="num">${esc(mesTxt(m + '-01').replace(/ de \d{4}/, ''))}${m === E.hoje.slice(0, 7) ? '*' : ''}</th>`).join('')}
        <th class="num">Ano passado</th><th class="num">Meta anterior</th><th class="num">Bateu</th><th class="num">Meta sugerida (R$)</th><th class="num">vs. média</th><th class="num">Volume</th></tr></thead><tbody>
      ${linhas.map(({ v, c }) => { const val = manual[v.cod] ?? c.fat; return `<tr><th>${esc(v.nome)} ${codV(v)}</th>${v.meses.slice().reverse().map((m) => `<td class="num">${rs(m.parcial ? m.proj : m.val)}</td>`).join('')}
        <td class="num">${v.anoAnterior ? rs(v.anoAnterior) : '—'}</td><td class="num">${v.metaAnt ? rs(v.metaAnt) : '—'}</td>
        <td class="num">${v.pctAnt === null ? '—' : `<span class="${v.pctAnt >= 1 ? 'verde b' : v.pctAnt < st.corte / 100 ? 'verm' : ''}">${pc(v.pctAnt, 0)}</span>`}</td>
        <td class="num"><input class="mt-in" data-sgv="${esc(v.cod)}" value="${val}" inputmode="decimal"></td>
        <td class="num">${v.media3 ? `${val / v.media3 >= 1 ? '+' : ''}${pc(val / v.media3 - 1, 1)}` : '—'}</td><td class="num">${st.vol ? nf(c.vol) : '—'}</td></tr>`; }).join('')}
      </tbody><tfoot><tr><td>Equipe</td>${h.meses.map(() => '<td></td>').join('')}<td></td><td></td><td></td><td class="num">${rs(tot)}</td><td></td><td></td></tr></tfoot></table></div>
      <p class="mut peq">${h.mesCorrenteParcial ? '* mês corrente pela projeção (o que deve fechar no ritmo de hoje). ' : ''}Dá para mudar o valor de qualquer vendedor na coluna "Meta sugerida" antes de usar.</p>
      <div style="display:flex;gap:8px"><button class="pri" id="sgUsar">Usar estas metas</button><button id="sgFechar">Fechar</button></div></div>`;
    $('sgBase').value = st.base; $('sgArred').value = String(st.arred);
    const re = () => { st.base = $('sgBase').value; st.cresc = Number($('sgCresc').value) || 0; st.arred = Number($('sgArred').value); st.desemp = $('sgDes').checked; st.extra = Number($('sgExtra').value) || 0; st.corte = Number($('sgCorte').value) || 0;
      st.fat = $('sgFat').checked; st.vol = $('sgVol').checked; st.fab = $('sgFab').checked; st.nFab = Math.max(1, Math.min(20, Number($('sgNFab').value) || 5)); for (const k of Object.keys(manual)) delete manual[k]; desenhar(); };
    for (const id of ['sgBase', 'sgCresc', 'sgArred', 'sgDes', 'sgExtra', 'sgCorte', 'sgFat', 'sgVol', 'sgFab', 'sgNFab']) $(id).onchange = re;
    el.querySelectorAll('[data-sgv]').forEach((i) => { i.oninput = () => { const n = Number(String(i.value).replace(/\./g, '').replace(',', '.')); if (Number.isFinite(n)) manual[i.dataset.sgv] = n; }; i.onchange = desenhar; });
    $('sgFechar').onclick = () => { el.innerHTML = ''; };
    $('sgUsar').onclick = () => {
      for (const { v, c } of linhas) {
        const x = S[v.cod]; if (!x) continue;
        const fat = manual[v.cod] ?? c.fat;
        if (st.fat && fat) x.fat = fat;
        if (st.vol && c.vol) x.vol = c.vol;
        if (st.fab) { const k = v.media3 ? fat / v.media3 : c.fator;   // fabricantes acompanham a meta do vendedor
          for (const [f, val] of Object.entries(v.fabMedia).filter(([f2]) => f2 !== '?').sort((a, b) => b[1] - a[1]).slice(0, st.nFab)) x.fab[f] = Math.round(val * k / 100) * 100; }
      }
      el.innerHTML = ''; aplicado();
    };
  };
  desenhar();
}

// ============================================================ METAS: acompanhamento
async function telaAcompMetas(mes) {
  const el = $('mtAcomp');
  const ate = mes === E.hoje.slice(0, 7) ? ($('selData').value || E.hoje) : mes < E.hoje.slice(0, 7) ? (() => { const [a, m] = mes.split('-').map(Number); const d = new Date(a, m, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })() : null;
  if (!ate) { el.innerHTML = `<section class="card"><p class="mut">${esc(mesTxt(mes + '-01'))} ainda não começou. Use <b>Definir metas</b> para montar o ciclo.</p></section>`; return; }
  let r; try { r = await api(`metasacomp?data=${ate}&de=${mes}-01${$('selEquipe').value ? '&equipe=' + encodeURIComponent($('selEquipe').value) : ''}`); } catch (e) { el.innerHTML = `<div class="erro">${esc(e.message)}</div>`; return; }
  const T = r.total; const P = r.periodo;
  const barra = (pct, esperado) => `<div class="mini"><div class="tr" style="position:relative"><i style="width:${Math.min(100, (pct || 0) * 100)}%;background:${pct === null ? 'var(--line)' : (pct >= (esperado || 0) ? 'var(--blue)' : '#F0B43C')}"></i>${esperado ? `<b class="mk" style="left:${Math.min(100, esperado * 100)}%"></b>` : ''}</div><span>${pct === null ? '—' : pc(pct, 0)}</span></div>`;
  const stt = (pp) => (pp === null ? '<span class="mut">sem meta</span>' : pp >= 1 ? '<span class="chip ok">No ritmo</span>' : pp >= 0.9 ? '<span class="chip at">Atenção</span>' : '<span class="chip cr">Crítico</span>');
  const abertos = new Set();
  let visao = sessionStorage.getItem('mtVisao') || 'vend';
  // ---- por fabricante (equipe): junta as metas de cada vendedor
  const porFab = new Map();
  for (const v of r.vendedores) for (const f of v.fabs) {
    const a = porFab.get(f.cod) || { cod: f.cod, nome: f.nome, meta: 0, real: 0, projecao: 0, vends: [] };
    a.meta += f.meta || 0; a.real += f.real; a.projecao += f.projecao; a.vends.push({ ...f, vcod: v.cod, vnome: v.nome, vcodigo: v.codigo }); porFab.set(f.cod, a);
  }
  const fabsEq = [...porFab.values()].map((f) => ({ ...f, pct: f.meta ? f.real / f.meta : null, pctProj: f.meta ? f.projecao / f.meta : null, noRitmo: f.vends.filter((x) => (x.pctProj || 0) >= 1).length }))
    .sort((a, b) => (a.pctProj ?? 9) - (b.pctProj ?? 9));
  const linhaBarra = (t, meta, real, proj, fmt = rs) => { const pct = meta ? real / meta : null, pp = meta ? proj / meta : null;
    return `<div class="mt-lin"><div class="mt-lin-t"><span>${t}</span><span>${fmt(real)}${meta ? ` <span class="mut">de ${fmt(meta)}</span>` : ' <span class="mut">sem meta</span>'}</span></div>
      ${barra(pct, meta ? P.pct : null)}<div class="mt-lin-p"><span class="mut">projeção ${fmt(proj)}${pp === null ? '' : ` (${pc(pp, 0)})`}</span>${stt(pp)}</div></div>`; };
  const detalheVend = (v) => abrirJanela(v.nome, `${esc(mesTxt(mes + '-01'))} · dia útil ${nf(P.dia)} de ${nf(P.dias)}`, `
      <div class="mt-det-top">${linhaBarra('Faturamento', v.fat.meta, v.fat.real, v.fat.projecao)}${linhaBarra('Volume (caixas/fardos)', v.vol.meta, v.vol.real, v.vol.projecao, nf)}</div>
      <h3 class="mt-h3">Objetivos por fabricante ${v.fabs.length ? `<span class="mut peq">${nf(v.fabBatidas)} de ${nf(v.fabs.length)} no ritmo</span>` : ''}</h3>
      ${v.fabs.length ? `<div class="mt-cards">${v.fabs.map((f) => `<div class="mt-mini-card">${linhaBarra(esc(f.nome), f.meta, f.real, f.projecao)}</div>`).join('')}</div>` : '<p class="mut">Sem meta por fabricante para este vendedor.</p>'}
      <h3 class="mt-h3">Objetivos por produto ${v.prods.length ? `<span class="mut peq">${nf(v.prodBatidas)} de ${nf(v.prods.length)} no ritmo</span>` : ''}</h3>
      ${v.prods.length ? `<table class="t"><thead><tr><th>Produto</th><th class="num">Meta qtd</th><th class="num">Vendido</th><th class="num">Meta R$</th><th class="num">Vendido R$</th><th>% da meta</th></tr></thead><tbody>
        ${v.prods.map((x) => `<tr><td>${esc(x.nome)}</td><td class="num">${x.metaQtd ? nf(x.metaQtd) : '—'}</td><td class="num">${nf(x.qtd)}</td><td class="num">${x.metaVal ? rs(x.metaVal) : '—'}</td><td class="num">${rs(x.val)}</td><td>${barra(x.pct, P.pct)}</td></tr>`).join('')}</tbody></table>` : '<p class="mut">Sem meta por produto para este vendedor.</p>'}
      <p style="margin-top:14px"><a href="#vendedor-${encodeURIComponent(v.cod)}">Abrir a tela completa do vendedor ›</a></p>`);
  const detalheFab = (f) => abrirJanela(f.nome, `meta da equipe ${rs(f.meta)} · ${nf(f.vends.length)} vendedores com meta`, `
      <div class="mt-det-top">${linhaBarra('Equipe', f.meta, f.real, f.projecao)}</div>
      <h3 class="mt-h3">Por vendedor <span class="mut peq">${nf(f.noRitmo)} de ${nf(f.vends.length)} no ritmo</span></h3>
      <div class="mt-cards">${f.vends.sort((a, b) => (a.pctProj ?? 9) - (b.pctProj ?? 9)).map((x) => `<div class="mt-mini-card">${linhaBarra(esc(x.vnome), x.meta, x.real, x.projecao)}</div>`).join('')}</div>`);
  const desenhar = () => {
    const cartoesVend = `<div class="mt-cards mt-cards-g">${r.vendedores.map((v) => `<button class="card mt-card" data-mtv="${esc(v.cod)}">
        <div class="mt-card-cab"><b>${esc(v.nome)}</b> ${codV(v)}${stt(v.fat.pctProj)}</div>
        ${linhaBarra('Faturamento', v.fat.meta, v.fat.real, v.fat.projecao)}
        ${v.vol.meta ? linhaBarra('Volume', v.vol.meta, v.vol.real, v.vol.projecao, nf) : ''}
        <div class="mt-card-pe"><span>Fabricantes <b>${v.fabs.length ? `${nf(v.fabBatidas)}/${nf(v.fabs.length)}` : '—'}</b></span><span>Produtos <b>${v.prods.length ? `${nf(v.prodBatidas)}/${nf(v.prods.length)}` : '—'}</b></span><span class="mt-ver">ver objetivos ›</span></div></button>`).join('')}</div>`;
    const cartoesFab = fabsEq.length ? `<div class="mt-cards mt-cards-g">${fabsEq.map((f) => `<button class="card mt-card" data-mtf="${esc(f.cod)}">
        <div class="mt-card-cab"><b>${esc(f.nome)}</b>${stt(f.pctProj)}</div>
        ${linhaBarra('Equipe', f.meta, f.real, f.projecao)}
        <div class="mt-card-pe"><span>Vendedores no ritmo <b>${nf(f.noRitmo)}/${nf(f.vends.length)}</b></span><span class="mt-ver">ver vendedores ›</span></div></button>`).join('')}</div>`
      : '<section class="card"><p class="mut">Nenhuma meta por fabricante neste mês. Defina em <b>Definir metas</b> (ou use a Sugestão automática).</p></section>';
    el.innerHTML = `<section class="grid g-kpi">
        ${kc('Meta de faturamento', T.fat.meta ? rsc(T.fat.meta) : 'sem meta', `realizado ${rsc(T.fat.real)} · ${T.fat.pct === null ? '' : pc(T.fat.pct, 0)} · esperado até hoje ${pc(P.pct, 0)}`)}
        ${kc('Projeção do faturamento', rsc(T.fat.projecao), T.fat.pctProj === null ? 'sem meta' : `${pc(T.fat.pctProj, 0)} da meta`, T.fat.pctProj === null ? '' : T.fat.pctProj >= 1 ? 'azul' : 'verm')}
        ${kc('Meta de volume', T.vol.meta ? nf(T.vol.meta) : 'sem meta', `realizado ${nf(T.vol.real)}${T.vol.pct === null ? '' : ' · ' + pc(T.vol.pct, 0)}`)}
        ${kc('Projeção do volume', nf(T.vol.projecao), T.vol.pctProj === null ? 'sem meta' : `${pc(T.vol.pctProj, 0)} da meta`, T.vol.pctProj === null ? '' : T.vol.pctProj >= 1 ? 'azul' : 'verm')}
        ${kc('Fabricantes no ritmo', `${nf(r.vendedores.reduce((a, v) => a + v.fabBatidas, 0))} de ${nf(r.vendedores.reduce((a, v) => a + v.fabs.length, 0))}`, 'metas por fabricante dos vendedores')}
      </section>
      <div class="seg mt-visao">${[['vend', 'Painel por vendedor'], ['fab', 'Painel por fabricante'], ['tab', 'Tabela completa']].map(([k, t]) => `<button data-mtvis="${k}" class="${k === visao ? 'ativo' : ''}">${t}</button>`).join('')}</div>
      ${visao === 'vend' ? cartoesVend : visao === 'fab' ? cartoesFab : ''}
      <section class="card"${visao === 'tab' ? '' : ' hidden'}><div class="cab"><h2>Metas por vendedor · ${esc(mesTxt(mes + '-01'))}</h2><span class="mut peq">dia útil ${nf(P.dia)} de ${nf(P.dias)} · a marquinha mostra onde deveria estar hoje (${pc(P.pct, 0)}) · clique na setinha para ver fabricantes e produtos</span></div>
      <div class="rolagem"><table class="t" style="min-width:1250px"><thead><tr><th>Vendedor</th><th class="num">Meta R$</th><th class="num">Realizado</th><th>% da meta</th><th class="num">Projeção</th><th>Situação</th>
        <th class="num">Meta volume</th><th class="num">Volume</th><th>% volume</th><th class="num">Fabricantes</th><th class="num">Produtos</th></tr></thead><tbody>
      ${r.vendedores.map((v) => `<tr><th><button class="vf-abre" data-mta="${esc(v.cod)}"${v.fabs.length || v.prods.length ? '' : ' style="visibility:hidden"'}>${abertos.has(v.cod) ? '▾' : '▸'}</button>${lkV(v.cod, v.nome)} ${codV(v)}</th>
        <td class="num">${v.fat.meta ? rs(v.fat.meta) : '—'}</td><td class="num">${rs(v.fat.real)}</td><td>${barra(v.fat.pct, v.fat.meta ? P.pct : null)}</td><td class="num">${rs(v.fat.projecao)}${v.fat.pctProj === null ? '' : ` <span class="mut">(${pc(v.fat.pctProj, 0)})</span>`}</td><td>${stt(v.fat.pctProj)}</td>
        <td class="num">${v.vol.meta ? nf(v.vol.meta) : '—'}</td><td class="num">${nf(v.vol.real)}</td><td>${barra(v.vol.pct, v.vol.meta ? P.pct : null)}</td>
        <td class="num">${v.fabs.length ? `${nf(v.fabBatidas)}/${nf(v.fabs.length)}` : '—'}</td><td class="num">${v.prods.length ? `${nf(v.prodBatidas)}/${nf(v.prods.length)}` : '—'}</td></tr>
        ${abertos.has(v.cod) ? `<tr class="vf-det"><td colspan="11"><div class="vf-det-in" style="max-width:1000px">
          ${v.fabs.length ? `<b>Metas por fabricante</b><table class="t"><thead><tr><th>Fabricante</th><th class="num">Meta</th><th class="num">Realizado</th><th>%</th><th class="num">Projeção</th><th>Situação</th></tr></thead><tbody>
            ${v.fabs.map((f) => `<tr><td>${esc(f.nome)}</td><td class="num">${rs(f.meta)}</td><td class="num">${rs(f.real)}</td><td>${barra(f.pct, P.pct)}</td><td class="num">${rs(f.projecao)} <span class="mut">(${pc(f.pctProj, 0)})</span></td><td>${stt(f.pctProj)}</td></tr>`).join('')}</tbody></table>` : ''}
          ${v.prods.length ? `<b style="display:block;margin-top:12px">Metas por produto</b><table class="t"><thead><tr><th>Produto</th><th class="num">Meta qtd</th><th class="num">Vendido</th><th class="num">Meta R$</th><th class="num">Vendido R$</th><th>%</th></tr></thead><tbody>
            ${v.prods.map((x) => `<tr><td>${esc(x.nome)}</td><td class="num">${x.metaQtd ? nf(x.metaQtd) : '—'}</td><td class="num">${nf(x.qtd)}</td><td class="num">${x.metaVal ? rs(x.metaVal) : '—'}</td><td class="num">${rs(x.val)}</td><td>${barra(x.pct, P.pct)}</td></tr>`).join('')}</tbody></table>` : ''}
        </div></td></tr>` : ''}`).join('')}
      </tbody><tfoot><tr><td>Equipe</td><td class="num">${T.fat.meta ? rs(T.fat.meta) : '—'}</td><td class="num">${rs(T.fat.real)}</td><td>${T.fat.pct === null ? '' : pc(T.fat.pct, 0)}</td><td class="num">${rs(T.fat.projecao)}</td><td>${stt(T.fat.pctProj)}</td>
        <td class="num">${T.vol.meta ? nf(T.vol.meta) : '—'}</td><td class="num">${nf(T.vol.real)}</td><td>${T.vol.pct === null ? '' : pc(T.vol.pct, 0)}</td><td></td><td></td></tr></tfoot></table></div></section>
      ${r.fabricantes.length && visao === 'tab' ? `<section class="card" id="mtFab"></section>` : ''}`;
    el.querySelectorAll('[data-mtvis]').forEach((b) => { b.onclick = () => { visao = b.dataset.mtvis; sessionStorage.setItem('mtVisao', visao); desenhar(); }; });
    el.querySelectorAll('[data-mtv]').forEach((b) => { b.onclick = () => detalheVend(r.vendedores.find((v) => v.cod === b.dataset.mtv)); });
    el.querySelectorAll('[data-mtf]').forEach((b) => { b.onclick = () => detalheFab(fabsEq.find((f) => f.cod === b.dataset.mtf)); });
    if (r.fabricantes.length && visao === 'tab') tabelaOrd($('mtFab'), 'Metas por fabricante (equipe)', [{ k: 'nome', t: 'Fabricante' }, { k: 'meta', t: 'Meta', num: true, h: (x) => rs(x.meta) },
      { k: 'real', t: 'Realizado', num: true, h: (x) => rs(x.real) }, { k: 'pct', t: '% da meta', h: (x) => barra(x.pct, P.pct) }, { k: 'projecao', t: 'Projeção', num: true, h: (x) => `${rs(x.projecao)} <span class="mut">(${pc(x.pctProj, 0)})</span>` },
      { k: 'pctProj', t: 'Situação', h: (x) => stt(x.pctProj) }], r.fabricantes, { ord: 'real', largura: 900 });
    el.querySelectorAll('[data-mta]').forEach((b) => { b.onclick = () => { const c = b.dataset.mta; if (abertos.has(c)) abertos.delete(c); else abertos.add(c); desenhar(); }; });
  };
  desenhar();
}

// ============================================================ MIX DO CLIENTE (janela): comprou × não comprou
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('[data-mix]'); if (!a) return;
  ev.preventDefault(); ev.stopPropagation(); abrirMixCliente(a.dataset.mix, a.dataset.mixAba || 'sim');
});
var QMIX = '';   // var: a tela pode rodar antes desta linha
async function abrirMixCliente(cod, aba = 'sim') {
  let ref = 'empresa';   // sempre abre comparando com tudo o que a empresa vendeu em 3 meses
  const qF = (location.hash.startsWith('#maiores') && QMIX) || filtros();
  const buscar = async () => api(`mixcliente?cliente=${encodeURIComponent(cod)}&ref=${ref}&${qF}`);
  let r; try { r = await buscar(); } catch (e) { alert(e.message); return; }
  let atual = aba, busca = '', sg = null, sgErro = '';
  const carregarSug = async () => { try { sg = await api(`sugestaomes?cliente=${encodeURIComponent(cod)}&${qF}`); } catch (e) { sgErro = e.message; } desenhar(); };
  const fundo = abrirJanela(r.cliente.nome, `${esc(r.cliente.bairro || '')} · ${brD(r.periodo.ini)} a ${brD(r.periodo.ate)} <span class="aj" data-aj="mixjanela" role="button" tabindex="0" title="Como usar esta janela">?</span>`, '<div id="mixCorpo"></div>');
  const desenhar = () => {
    const t = semAcento(busca);
    const fil = (l) => (t ? l.filter((x) => semAcento(`${x.cod} ${x.nome} ${x.fabricante} ${x.categoria}`).includes(t)) : l);
    const lc = fil(r.comprou), ln = fil(r.naoComprou);
    fundo.querySelector('#mixCorpo').innerHTML = `
      ${atual === 'sug' ? '' : `<div class="grid g-kpi">${kc('Mix comprado', `${nf(r.comprados)} <span class="mut" style="font-size:15px">de ${nf(r.portfolio)}</span>`, `${pc(r.mixPct, 0)} · ${esc(r.refs[r.ref]).toLowerCase()}`, 'azul')}
        ${kc('Não comprou', nf(r.naoComprados), `${nf(r.naoComprou.filter((x) => x.comprouAntes).length)} ele já comprou antes e parou`, r.naoComprados ? 'lar' : '')}
        ${kc('Vendido para ele', rsc(r.valor), `${nf(r.comprou.reduce((a, x) => a + x.pedidos, 0))} itens de pedido no período`)}</div>`}
      <div class="mix-barra"><div class="seg"><button data-mxa="sim" class="${atual === 'sim' ? 'ativo' : ''}">Comprou (${nf(r.comprados)})</button><button data-mxa="nao" class="${atual === 'nao' ? 'ativo' : ''}">Não comprou (${nf(r.naoComprados)})</button><button data-mxa="sug" class="${atual === 'sug' ? 'ativo' : ''}">Sugestão do mês</button></div>
        <label class="peq"${atual === 'sug' ? ' hidden' : ''}>Comparar com <select id="mixRef">${Object.entries(r.refs).map(([k, t]) => `<option value="${k}"${k === r.ref ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <input type="search" id="mixBusca" placeholder="Procurar produto ou fabricante…" value="${esc(busca)}"><a href="#cliente-${encodeURIComponent(r.cliente.cod)}" class="peq">Abrir a ficha do cliente ›</a></div>
      ${r.diag && atual !== 'sug' ? `<div class="card" style="border-left:4px solid var(--lar,#c2410c);padding:10px 14px;margin-bottom:10px">Nenhuma venda deste cliente (código <b>${esc(codM(r.cliente.cod))}</b>) entre ${brD(r.periodo.ini)} e ${brD(r.periodo.ate)}${r.diag.regiao ? ` na região escolhida (fora dela: ${nf(r.diag.deleForaRegiao)} itens)` : ''}. Itens dele antes do período: ${nf(r.diag.deleAntes)}.<br><span class="mut peq">Conferência: ${nf(r.diag.clientesPeriodo)} clientes e ${rs(r.diag.totalPeriodo)} vendidos no período${r.codigos && r.codigos.length > 1 ? ` · códigos juntados: ${esc(r.codigos.join(', '))}` : ''}${r.diag.mesmoNome.length ? ` · mesmo nome com venda: ${r.diag.mesmoNome.map((x) => `${esc(x.cod)} (${rs(x.valor)})`).join(', ')}` : ''}</span></div>` : ''}
      ${atual === 'sug' ? htmlSugestao(sg, sgErro, t) : atual === 'sim' ? `<table class="t"><thead><tr><th>Produto</th><th>Fabricante</th><th class="num">Quantidade</th><th class="num">Valor</th><th class="num">Pedidos</th><th class="num">Última compra</th></tr></thead><tbody>
          ${lc.map((x) => `<tr><td><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}</td><td>${esc(x.fabricante)}</td><td class="num">${nf(x.qtd)} ${esc(x.un)}</td><td class="num">${rs(x.valor)}</td><td class="num">${nf(x.pedidos)}</td><td class="num">${brD(x.ultima)}</td></tr>`).join('') || '<tr><td colspan="6" class="mut">Nada encontrado.</td></tr>'}</tbody></table>`
      : `<table class="t"><thead><tr><th>Produto</th><th>Fabricante</th><th class="num">Clientes que compram</th><th class="num">Já comprou antes</th><th class="num">Estoque</th></tr></thead><tbody>
          ${ln.map((x) => `<tr><td><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}</td><td>${esc(x.fabricante)}</td><td class="num">${nf(x.clientesCompram)} <span class="mut">(${pc(x.penetracao, 0)})</span></td>
            <td class="num">${x.comprouAntes ? `<span class="lar b" title="Comprou antes do período e parou">${brD(x.comprouAntes)}</span>` : '<span class="mut">nunca</span>'}</td><td class="num">${x.estoque === null ? '—' : nf(x.estoque)}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Nada encontrado.</td></tr>'}</tbody></table>
        <p class="mut peq">Primeiro os que ele já comprou antes e parou; depois os que mais clientes compram (últimos 3 meses). Troque a base de comparação em "Comparar com".</p>`}`;
    fundo.querySelector('#mixRef').onchange = async (e) => { ref = e.target.value; r = await buscar(); desenhar(); };
    fundo.querySelectorAll('[data-mxa]').forEach((b) => { b.onclick = () => { atual = b.dataset.mxa; desenhar(); }; });
    if (atual === 'sug' && !sg && !sgErro && !fundo.dataset.sugCarregando) { fundo.dataset.sugCarregando = '1'; carregarSug(); }
    const i = fundo.querySelector('#mixBusca'); i.oninput = () => { busca = i.value; const pos = i.selectionStart; desenhar(); const j = fundo.querySelector('#mixBusca'); j.focus(); j.setSelectionRange(pos, pos); };
    decorarAjuda(fundo);
    fundo.querySelectorAll('a[href^="#cliente-"]').forEach((a) => a.addEventListener('click', () => fecharLista()));
  };
  desenhar();
}


// ============================================================ CONFIGURAÇÕES: quais fabricantes fazem parte dos números
async function desenharFabSel() {
  const el = $('cardFabSel'); if (!el) return;
  let f; try { f = await api('config/fabricantes'); } catch (e) { el.innerHTML = `<h2>Fabricantes que entram nos números</h2><div class="erro">${esc(e.message)}</div>`; return; }
  const marc = new Set(f.ativo ? f.marcados : f.fabricantes.map((x) => x.chave));   // desligado = todos marcados
  let busca = '';
  el.innerHTML = `<h2 style="margin-bottom:4px">Fabricantes que entram nos números</h2>
    <p class="mut" style="margin:0 0 12px">Desmarque os fabricantes que não devem aparecer (ex.: material de uso interno). Vale para todas as telas e todas as bases. Tudo marcado = todos os fabricantes.</p>
    <div class="fs-barra"><button id="fsTodos">Marcar todos</button><button id="fsNenhum">Desmarcar todos</button><button id="fsVenda" title="Marca só quem vendeu nos últimos 90 dias">Só os que venderam (90 dias)</button>
      <input type="search" id="fsBusca" placeholder="Procurar fabricante…"><span id="fsConta" class="mut peq"></span></div>
    <div id="fsLista" class="fs-lista"></div>
    <button class="pri" id="fsSalvar" style="margin-top:14px">Salvar e atualizar os números</button> <span id="fsMsg" class="peq"></span>`;
  const conta = () => { $('fsConta').textContent = `${nf(marc.size)} de ${nf(f.fabricantes.length)} marcados`; };
  const lista = () => {
    const t = semAcento(busca);
    const l = f.fabricantes.filter((x) => !t || semAcento(`${x.nome} ${x.cod} ${x.baseNome}`).includes(t));
    $('fsLista').innerHTML = l.map((x) => `<label class="fs-item${marc.has(x.chave) ? ' on' : ''}"><input type="checkbox" data-fs="${esc(x.chave)}"${marc.has(x.chave) ? ' checked' : ''}>
      <span class="fs-nome">${esc(x.nome)}${f.variasBases ? ` <span class="chip">${esc(x.baseNome)}</span>` : ''}</span>
      <span class="mut peq">${nf(x.produtos)} produtos · ${x.venda90 ? rsc(x.venda90) + ' em 90 dias' : 'sem venda em 90 dias'}</span></label>`).join('') || '<p class="mut">Nenhum fabricante encontrado.</p>';
    $('fsLista').querySelectorAll('[data-fs]').forEach((i) => { i.onchange = () => { if (i.checked) marc.add(i.dataset.fs); else marc.delete(i.dataset.fs); i.closest('.fs-item').classList.toggle('on', i.checked); conta(); }; });
    conta();
  };
  const visiveis = () => [...$('fsLista').querySelectorAll('[data-fs]')].map((i) => i.dataset.fs);
  $('fsTodos').onclick = () => { visiveis().forEach((k) => marc.add(k)); lista(); };
  $('fsNenhum').onclick = () => { visiveis().forEach((k) => marc.delete(k)); lista(); };
  $('fsVenda').onclick = () => { marc.clear(); f.fabricantes.filter((x) => x.venda90 > 0).forEach((x) => marc.add(x.chave)); lista(); };
  $('fsBusca').oninput = (e) => { busca = e.target.value; lista(); };
  $('fsSalvar').onclick = async () => {
    if (!marc.size) { $('fsMsg').innerHTML = '<span class="verm">Marque pelo menos um fabricante.</span>'; return; }
    const todos = marc.size === f.fabricantes.length;
    const bt = $('fsSalvar'); bt.disabled = true; bt.textContent = 'Salvando…';
    try { const r = await api('config/fabricantes', { ativo: !todos, lista: todos ? [] : [...marc] });
      $('fsMsg').innerHTML = `<span class="ok-msg">Salvo. ${r.ativo ? `${nf(r.marcados)} fabricantes entram nos números.` : 'Todos os fabricantes entram nos números.'}</span> <a href="#painel">Ver o painel ›</a>`;
    } catch (e) { $('fsMsg').innerHTML = `<span class="verm">${esc(e.message)}</span>`; }
    finally { bt.disabled = false; bt.textContent = 'Salvar e atualizar os números'; }
  };
  lista();
}

// ---- aba "Sugestão do mês" da janela do cliente (pedido sugerido)
const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesCurto = (d) => MES_CURTO[Number(String(d).slice(5, 7)) - 1] || '';
function htmlSugestao(sg, erro, busca) {
  if (erro) return `<div class="erro">${esc(erro)}</div>`;
  if (!sg) return '<div class="carregando">Calculando a sugestão…</div>';
  const R = sg.resumo, mesN = mesCurto(sg.mes);
  const fil = (l) => (busca ? l.filter((x) => semAcento(`${x.cod} ${x.nome} ${x.fabricante}`).includes(busca)) : l);
  const rec = fil(sg.recompra), pend = rec.filter((x) => x.sugerido > 0), ok = rec.filter((x) => !x.sugerido), nov = fil(sg.cruzada);
  const est = (x) => (x.estoque === null || x.estoque === undefined ? '—' : `<span class="${x.semEstoque ? 'verm b' : ''}" ${x.semEstoque ? 'title="Estoque menor que a sugestão"' : ''}>${nf(x.estoque)}</span>`);
  const linhaR = (x) => `<tr${x.sugerido ? '' : ' class="mut"'}><td><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}<br><span class="mut peq">${esc(x.fabricante)}</span></td>
    <td><span class="chip ${x.prioridade === 0 ? 'ok' : x.prioridade >= 3 ? 'cr' : 'at'}">${esc(x.motivo)}</span></td>
    <td class="num">${x.meses.map((q) => nf(q)).join(' · ')}</td><td class="num">${nf(Math.round(x.mediaMes * 10) / 10)}</td><td class="num">${nf(x.noMes)}</td>
    <td class="num b">${x.sugerido ? `${nf(x.sugerido)} ${esc(x.un)}` : '✓'}</td><td class="num">${x.sugerido ? rs(x.valor) : '—'}</td><td class="num">${est(x)}</td></tr>`;
  const cab = `<th>Produto</th><th>Por quê</th><th class="num">${sg.meses.map(mesCurto).join(' · ')}</th><th class="num">Média/mês</th><th class="num">Já em ${mesN}</th><th class="num">Sugerido</th><th class="num">Valor estimado</th><th class="num">Estoque</th>`;
  return `<div class="grid g-kpi">
      ${kc(`Pedido sugerido · ${mesN}`, rsc(R.valorRecompra + R.valorNovos), `${nf(R.itensRecompra)} de recompra + ${nf(R.itensNovos)} novos`, 'azul')}
      ${kc('Média mensal dele', rsc(R.mediaMensal), `últimos 3 meses (${sg.meses.map(mesCurto).join(', ')})`)}
      ${kc(`Já comprou em ${mesN}`, rsc(R.compradoMes), R.faltaParaMedia > 0 ? `faltam ${rsc(R.faltaParaMedia)} para a média` : 'já passou da média', R.faltaParaMedia > 0 ? 'lar' : '')}</div>
    <h3 class="sug-tit">Recompra: o que ele costuma comprar <span class="mut peq">(${nf(pend.length)} para oferecer)</span></h3>
    <div class="rolagem-x"><table class="t"><thead><tr>${cab}</tr></thead><tbody>${pend.map(linhaR).join('') || '<tr><td colspan="8" class="mut">Nada a repor: ele já comprou neste mês o que costuma levar.</td></tr>'}
      ${ok.length ? `<tr><td colspan="8" class="mut peq b">Já comprou o suficiente neste mês (${nf(ok.length)})</td></tr>${ok.map(linhaR).join('')}` : ''}</tbody></table></div>
    <h3 class="sug-tit">Para aumentar o mix: o que clientes parecidos compram e ele não</h3>
    <div class="rolagem-x"><table class="t"><thead><tr><th>Produto</th><th>Por quê</th><th class="num">Sugerido</th><th class="num">Valor estimado</th><th class="num">Estoque</th></tr></thead><tbody>
      ${nov.map((x) => `<tr><td><span class="cod">${esc(codM(x.cod))}</span> ${esc(x.nome)}<br><span class="mut peq">${esc(x.fabricante)}</span></td><td><span class="chip">${esc(x.motivo)}</span></td><td class="num b">${nf(x.sugerido)} ${esc(x.un)}</td><td class="num">${rs(x.valor)}</td><td class="num">${est(x)}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Sem sugestão: poucos clientes parecidos para comparar.</td></tr>'}</tbody></table></div>
    <p class="mut peq">Como é calculado: média dos últimos 3 meses fechados, com mais peso no mês mais recente (1, 2 e 3), menos o que ele já comprou em ${mesN}. Quem compra de vez em quando recebe o tamanho de uma compra dele. Valor = quantidade × último preço que ele pagou. Clientes parecidos = quem compra entre metade e o dobro do que ele compra.</p>`;
}

// ============================================================ TELA "SUGESTÃO DE COMPRA": clientes com pedido sugerido no mês vigente
async function telaSugestoes() {
  C.innerHTML = '<div class="carregando">Calculando a sugestão de compra de cada cliente…</div>';
  const ate = $('selData').value || E.hoje;
  const q = `data=${encodeURIComponent(ate)}${$('selEquipe').value ? '&equipe=' + encodeURIComponent($('selEquipe').value) : ''}`;
  let r; try { r = await api(`sugestoes?${q}`); } catch (e) { return falha(e); }
  aviso(r.modo);
  const mesN = mesCurto(r.mes);
  $('titulo').textContent = `Sugestão de compra · ${nomeEquipe()} · ${mesTxt(ate)}`;
  $('titulo').insertAdjacentHTML('beforeend', ' <span class="aj" data-aj="sugmes" role="button" tabindex="0" title="Como é calculado">?</span>');
  const st = { sit: sessionStorage.getItem('sgSit') || '', vend: sessionStorage.getItem('sgVend') || '' };
  const T = r.total;
  C.innerHTML = `<section class="grid g-kpi">
      ${kc('Clientes com sugestão', nf(T.clientes), `pedido sugerido para ${mesTxt(ate)}`, 'azul')}
      ${kc('Valor sugerido', rsc(T.valor), 'recompra que falta no mês (média × preço)')}
      ${kc(`Não compraram em ${mesN}`, nf(T.semCompra), `${rsc(T.valorSemCompra)} sugeridos para eles`, T.semCompra ? 'lar' : '')}
      ${kc('Abaixo do ritmo', nf(T.abaixo), `compraram menos que ${pc(r.ritmoMes, 0)} da média (o quanto o mês já andou)`)}
    </section>
    <section class="card"><div class="filtros-cart" id="sgFil"></div></section>
    <section class="card" id="sgVendT"></section>
    <section class="card" id="sgTab"></section>`;
  const SIT = { '': 'Todos', sem: `Não compraram em ${mesN}`, abaixo: 'Abaixo do ritmo', ritmo: 'No ritmo' };
  const desenhar = () => {
    sessionStorage.setItem('sgSit', st.sit); sessionStorage.setItem('sgVend', st.vend);
    $('sgFil').innerHTML = `${Object.entries(SIT).map(([k, t]) => `<button class="chip-f${st.sit === k ? ' ativo' : ''}" data-sit="${k}">${t}</button>`).join('')}
      <select id="sgVend" aria-label="Vendedor"><option value="">Todos os vendedores</option>${r.porVendedor.map((v) => `<option value="${esc(v.cod)}"${st.vend === v.cod ? ' selected' : ''}>${esc(v.nome)} (${nf(v.clientes)})</option>`).join('')}</select>`;
    $('sgFil').querySelectorAll('[data-sit]').forEach((b) => { b.onclick = () => { st.sit = b.dataset.sit; desenhar(); }; });
    $('sgVend').onchange = (e) => { st.vend = e.target.value; desenhar(); };
    const l = r.clientes.filter((x) => (!st.sit || x.situacao === st.sit) && (!st.vend || x.vendedor === st.vend));
    const chipSit = (x) => `<span class="chip ${x.situacao === 'sem' ? 'cr' : x.situacao === 'abaixo' ? 'at' : 'ok'}">${x.situacao === 'sem' ? 'não comprou' : x.situacao === 'abaixo' ? 'abaixo do ritmo' : 'no ritmo'}</span>`;
    tabelaOrd($('sgTab'), `Clientes com sugestão de compra · ${mesN}`, [
      { k: 'nome', t: 'Cliente', h: (x) => `<a href="#" data-mix="${esc(x.cod)}" data-mix-aba="sug" title="Ver os produtos sugeridos">${esc(x.nome)}</a><br><span class="mut peq">${esc(x.bairro)}${x.cidade ? ' · ' + esc(x.cidade) : ''}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.bairro} ${x.cidade} ${x.vendedorNome}` },
      { k: 'vendedorNome', t: 'Vendedor', h: (x) => `<a href="#" data-sgv="${esc(x.vendedor)}" title="Filtrar por este vendedor">${esc(x.vendedorNome)}</a> <span class="cod-v">${esc(x.vendedorCodigo)}</span>` },
      { k: 'situacao', t: 'Situação', h: chipSit },
      { k: 'mediaMensal', t: 'Média mensal', num: true, h: (x) => rs(x.mediaMensal) },
      { k: 'compradoMes', t: `Já comprou em ${mesN}`, num: true, h: (x) => `${rs(x.compradoMes)} <span class="mut peq">${pc(x.pctMedia, 0)}</span>` },
      { k: 'falta', t: 'Falta para a média', num: true, h: (x) => (x.falta ? `<b class="lar">${rs(x.falta)}</b>` : '<span class="mut">—</span>') },
      { k: 'itens', t: 'Itens sugeridos', num: true, h: (x) => `${nf(x.itens)}${x.itensTodoMes ? ` <span class="mut peq">(${nf(x.itensTodoMes)} todo mês)</span>` : ''}` },
      { k: 'valorSugerido', t: 'Sugestão do mês', num: true, h: (x) => `<a href="#" data-mix="${esc(x.cod)}" data-mix-aba="sug" class="b">${rs(x.valorSugerido)}</a>` },
      { k: 'ultimaCompra', t: 'Última compra', num: true, h: (x) => brD(x.ultimaCompra) },
    ], l, { ord: 'valorSugerido', largura: 1500, nota: 'clique no cliente para ver os produtos sugeridos' });
    const lv = r.porVendedor.filter((v) => !st.vend || v.cod === st.vend);
    tabelaOrd($('sgVendT'), 'Por vendedor', [
      { k: 'nome', t: 'Vendedor', h: (x) => `<a href="#" data-sgv="${esc(x.cod)}" title="Ver os clientes com sugestão deste vendedor">${esc(x.nome)}</a> <span class="cod-v">${esc(x.codigo)}</span>` },
      { k: 'clientes', t: 'Clientes com sugestão', num: true, h: (x) => nf(x.clientes) },
      { k: 'semCompra', t: `Não compraram em ${mesN}`, num: true, h: (x) => (x.semCompra ? `<b class="lar">${nf(x.semCompra)}</b>` : '0') },
      { k: 'valor', t: 'Valor sugerido', num: true, h: (x) => rs(x.valor) },
    ], lv, { ord: 'valor', nota: st.vend ? 'clique em "Todos os vendedores" para voltar' : 'clique no vendedor para ver os clientes dele' });
    if (st.vend) $('sgVendT').insertAdjacentHTML('beforeend', '<button id="sgTodosV" style="margin-top:10px">← Todos os vendedores</button>');
    const tv = $('sgTodosV'); if (tv) tv.onclick = () => { st.vend = ''; desenhar(); };
    C.querySelectorAll('[data-sgv]').forEach((a) => { a.onclick = (ev) => { ev.preventDefault(); st.vend = a.dataset.sgv; desenhar(); $('sgTab').scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  };
  desenhar();
}

// ============================================================ CICLO DA META (cabeçalho): as datas filtram a venda; o ciclo diz de qual mês é a meta
async function carregarCiclos() {
  const sel = $('selCiclo'); if (!sel) return;
  let r; try { r = await api(`ciclos?data=${encodeURIComponent(E.hoje)}`); } catch { return; }
  const guardado = sessionStorage.getItem('cicloMeta') || '';
  sel.innerHTML = '<option value="">Nenhum (usar as datas)</option>' + r.ciclos.map((c) => `<option value="${c.ciclo}">${MESES_L[Number(c.ciclo.slice(5, 7)) - 1]}/${c.ciclo.slice(0, 4)}${c.temMeta ? '' : ' (sem meta)'}${c.ciclo === r.atual ? ' · atual' : ''}</option>`).join('');
  if ([...sel.options].some((o) => o.value === guardado)) sel.value = guardado;
  const db = sessionStorage.getItem('cicloDataBase'); if (db) $('selDataBase').value = db;
  aplicarCiclo(false);
  sel.onchange = () => { sessionStorage.setItem('cicloMeta', sel.value); $('selDataBase').value = ''; aplicarCiclo(true); };
  $('selDataBase').onchange = () => { sessionStorage.setItem('cicloDataBase', $('selDataBase').value); aplicarCiclo(true); };
}
// CICLO DE VENDA escolhido: venda e meta dentro do ciclo. As datas ficam travadas (esmaecidas):
// De = 1º dia do ciclo, Até = Data base (limitada ao ciclo; padrão = hoje, ou o último dia se o ciclo já acabou).
function aplicarCiclo(recarregar) {
  const c = $('selCiclo').value, trava = !!c;
  ['selPeriodo', 'selDe', 'selData'].forEach((id) => { $(id).disabled = trava; $(id).closest('.fl').classList.toggle('esmaecido', trava); });
  $('flDataBase').hidden = !trava;
  if (trava) {
    const [a, m] = c.split('-').map(Number);
    const ini = isoD(new Date(a, m - 1, 1)), fim = isoD(new Date(a, m, 0));
    let base = $('selDataBase').value || (E.hoje < fim ? E.hoje : fim);
    if (base < ini) base = ini; if (base > fim) base = fim;
    $('selDataBase').min = ini; $('selDataBase').max = fim; $('selDataBase').value = base;
    sessionStorage.setItem('cicloDataBase', base);
    $('selDe').value = ini; $('selData').value = base; $('selPeriodo').value = 'pers';
  } else if (recarregar) {
    sessionStorage.removeItem('cicloDataBase'); $('selPeriodo').value = 'mes'; aplicarAtalho('mes');
  }
  if (recarregar) rota();
}

// ---- exibir/ocultar o gráfico "Realizado acumulado" (lembra a escolha neste computador)
function acumOculto() { try { return localStorage.getItem('graficoAcumOculto') === '1'; } catch { return false; } }
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tog-acum]'); if (!b) return;
  const oc = !acumOculto(); try { localStorage.setItem('graficoAcumOculto', oc ? '1' : '0'); } catch { /* sem storage */ }
  const card = b.closest('.card'); const g = card && card.querySelector('.graf-acum'); if (g) g.hidden = oc;
  b.textContent = oc ? 'Exibir gráfico' : 'Ocultar gráfico';
});

// ---- janela com os lotes e vencimentos de um produto (o que vence antes vende antes)
function abrirLotes(x) {
  if (!x) return;
  // sem lista de lotes (cadastro com um vencimento só): mostra a data que existe
  const L = x.lotes && x.lotes.length ? x.lotes : x.venc ? [{ venc: x.venc, q: x.disp, lote: '', local: '', dias: x.diasVenc, acabaEm: x.cobertura, risco: x.riscoVenc }] : [];
  const temQ = L.some((l) => l.q !== null && l.q !== undefined), temLote = L.some((l) => l.lote), temLocal = L.some((l) => l.local);
  const quando = (d) => (d === null || d === undefined ? '—' : d < 1 ? 'hoje' : `~${nf(d)} dias`);
  abrirJanela(`${x.nome}`, `${esc(codM(x.cod))} · ${esc(x.fabricante)} · ${x.est !== null && x.est !== undefined ? `estoque ${fEst({ estoque: x.est, fator: x.fator, estoqueUnid: x.estUnid, unidade: x.un })} · ` : ''}disponível ${fEst({ estoque: x.disp, fator: x.fator, estoqueUnid: x.dispUnid, unidade: x.un })} · vende ${nf(x.mediaDia, 1)}/dia`,
    L.length ? `<div class="rolagem"><table class="t"><thead><tr>${temLote ? '<th>Lote</th>' : ''}${temLocal ? '<th>Local</th>' : ''}<th>Vencimento</th><th class="num">Faltam</th>${temQ ? '<th class="num">Quantidade</th><th class="num">Vende até</th>' : ''}<th>Situação</th></tr></thead><tbody>
      ${L.map((l) => `<tr>${temLote ? `<td>${esc(l.lote || '—')}</td>` : ''}${temLocal ? `<td>${esc(l.local || '—')}</td>` : ''}<td>${brD(l.venc)}</td>
        <td class="num">${l.dias < 0 ? `<span class="verm b">vencido há ${nf(-l.dias)}d</span>` : `${nf(l.dias)} dias`}</td>
        ${temQ ? `<td class="num" title="${l.qUnid !== null && l.qUnid !== undefined ? nf(l.qUnid) + ' unidades no banco' : ''}">${fLote(l, x)}</td><td class="num">${quando(l.acabaEm)}</td>` : ''}
        <td>${l.semSaldo ? '<span class="chip">sem saldo</span>' : l.dias < 0 ? '<span class="chip cr">vencido</span>' : l.risco ? '<span class="chip cr" title="No ritmo de venda atual, este lote não acaba antes de vencer">risco: não vende a tempo</span>' : l.dias <= 30 ? '<span class="chip at">vence em até 30 dias</span>' : '<span class="chip ok">ok</span>'}</td></tr>`).join('')}
      </tbody></table></div><p class="mut peq" style="margin:10px 0 0">Do lote que vence primeiro para o último. "Vende até" = em quantos dias, no ritmo dos últimos 60 dias, este lote termina de vender (vendendo primeiro os que vencem antes).</p>`
      : `<p class="mut">Este produto não tem vencimento cadastrado na tabela de sublocais.</p><p class="peq mut">Estoque: ${nf(x.disp)} ${esc(x.un)} · dá para ${x.cobertura === null ? '—' : nf(x.cobertura) + ' dias'} · última venda ${x.ultimaVenda ? brD(x.ultimaVenda) : 'nunca'}.</p>`);
}

// aviso quando a tela é nova mas o servidor ainda é o antigo (precisa fechar e abrir o painel)
const VERSAO_TELA = '2.10.1';
function avisoVersao(v) {
  if (!v || v === VERSAO_TELA || $('avisoVersao')) return;
  const d = document.createElement('div'); d.id = 'avisoVersao'; d.className = 'aviso-reg'; d.style.cssText = 'margin:8px 24px;background:#fef2f2;border-color:#fecaca;color:#991b1b;font-weight:600';
  d.textContent = `O painel foi atualizado, mas ainda está rodando a versão antiga (${v}). Feche o painel e abra de novo (ou rode o atualizar.bat) para usar tudo.`;
  const a = $('aviso'); if (a) a.before(d); else document.body.prepend(d);
}

// ============================================================ ESTOQUE · aba "Produtos vencendo": lotes por período de vencimento
function telaVencendo(r) {
  const el = $('abaVenc'); if (!el) return;
  const hoje = r.hoje, mais = (d) => isoD(new Date(new Date(hoje + 'T00:00:00').getTime() + d * 864e5));
  const st = JSON.parse(sessionStorage.getItem('vencFiltro') || 'null') || { de: hoje, ate: mais(30), vencidos: true, semSaldo: false };
  // todos os lotes com vencimento (um por linha)
  const todos = [];
  for (const p of r.produtos) for (const l of p.lotes || []) todos.push({ ...l, cod: p.cod, nome: p.nome, fabricante: p.fabricante, fabCod: p.fabCod, un: p.un, fator: p.fator, mediaDia: p.mediaDia,
    custo: l.q !== null && l.q !== undefined ? l.q * (p.custoUn || 0) : 0 });
  el.innerHTML = `<section class="card"><div class="linha-filtros" style="display:flex;flex-wrap:wrap;gap:12px;align-items:end">
      <label class="fl"><span>Vence de</span><input type="date" id="vdDe" value="${st.de}"></label>
      <label class="fl"><span>até</span><input type="date" id="vdAte" value="${st.ate}"></label>
      <div class="seg" style="display:flex;gap:6px;flex-wrap:wrap">${[['vencidos', 'Já vencidos'], [7, '7 dias'], [15, '15 dias'], [30, '30 dias'], [60, '60 dias'], [90, '90 dias']].map(([k, t]) => `<button class="chip-f" data-vp="${k}">${t}</button>`).join('')}</div>
      <label class="peq" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="vdVenc"${st.vencidos ? ' checked' : ''}> incluir os já vencidos</label>
      <label class="peq" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="vdZero"${st.semSaldo ? ' checked' : ''}> incluir lotes sem saldo</label>
    </div></section>
    <section class="grid g-kpi" id="vdKpi"></section><section class="card" id="vdTab"></section>`;
  const desenhar = () => {
    sessionStorage.setItem('vencFiltro', JSON.stringify(st));
    const l = todos.filter((x) => (st.semSaldo || !x.semSaldo) && ((x.venc >= st.de && x.venc <= st.ate) || (st.vencidos && x.dias < 0 && x.venc <= st.ate)));
    const vencidos = l.filter((x) => x.dias < 0), risco = l.filter((x) => x.risco && x.dias >= 0);
    const sm = (a) => a.reduce((t, x) => t + (x.custo || 0), 0);
    $('vdKpi').innerHTML = `${kc('Lotes no período', nf(l.length), `${nf(new Set(l.map((x) => x.cod)).size)} produtos · ${rsc(sm(l))} a custo`, 'azul')}
      ${kc('Já vencidos', nf(vencidos.length), rsc(sm(vencidos)) + ' a custo', vencidos.length ? 'verm' : '')}
      ${kc('Não vendem a tempo', nf(risco.length), `no ritmo atual · ${rsc(sm(risco))} a custo`, risco.length ? 'lar' : '')}`;
    tabelaOrd($('vdTab'), `Lotes que vencem de ${brD(st.de)} a ${brD(st.ate)}${st.vencidos ? ' (e os já vencidos)' : ''}`, [
      { k: 'nome', t: 'Produto', h: (x) => `<span class="cod">${esc(codM(x.cod))}</span> <span class="lk-ped" data-lotes="${esc(x.cod)}" title="Ver todos os lotes">${esc(x.nome)}</span>`, txt: (x) => `${x.cod} ${x.nome} ${x.fabricante} ${x.lote} ${x.local}` },
      { k: 'fabricante', t: 'Fabricante', h: (x) => esc(x.fabricante) },
      { k: 'lote', t: 'Lote', h: (x) => esc(x.lote || '—') }, { k: 'local', t: 'Local', h: (x) => esc(x.local || '—') },
      { k: 'venc', t: 'Vencimento', h: (x) => brD(x.venc) },
      { k: 'dias', t: 'Faltam', num: true, h: (x) => (x.dias < 0 ? `<span class="verm b">vencido há ${nf(-x.dias)}d</span>` : x.dias === 0 ? '<b class="lar">hoje</b>' : `${nf(x.dias)} dias`) },
      { k: 'q', t: 'Quantidade', num: true, h: (x) => fLote(x, x) },
      { k: 'acabaEm', t: 'Vende em', num: true, h: (x) => (x.acabaEm === null || x.acabaEm === undefined ? '—' : x.acabaEm < 1 ? 'hoje' : `~${nf(x.acabaEm)} dias`) },
      { k: 'custo', t: 'Valor a custo', num: true, h: (x) => rs(x.custo) },
      { k: 'risco', t: 'Situação', h: (x) => (x.semSaldo ? '<span class="chip">sem saldo</span>' : x.dias < 0 ? '<span class="chip cr">vencido</span>' : x.risco ? '<span class="chip cr">não vende a tempo</span>' : x.dias <= 30 ? '<span class="chip at">vence em até 30 dias</span>' : '<span class="chip ok">ok</span>') },
    ], l, { ord: 'dias', dir: 1, largura: 1300, nota: 'clique no produto para ver todos os lotes dele' });
  };
  $('vdDe').onchange = (e) => { st.de = e.target.value || hoje; if (st.ate < st.de) st.ate = st.de; $('vdAte').value = st.ate; desenhar(); };
  $('vdAte').onchange = (e) => { st.ate = e.target.value || st.de; desenhar(); };
  $('vdVenc').onchange = (e) => { st.vencidos = e.target.checked; desenhar(); };
  $('vdZero').onchange = (e) => { st.semSaldo = e.target.checked; desenhar(); };
  el.querySelectorAll('[data-vp]').forEach((b) => { b.onclick = () => {
    if (b.dataset.vp === 'vencidos') { st.de = '2000-01-01'; st.ate = mais(-1); st.vencidos = true; }
    else { st.de = hoje; st.ate = mais(Number(b.dataset.vp)); }
    $('vdDe').value = st.de; $('vdAte').value = st.ate; $('vdVenc').checked = st.vencidos; desenhar();
  }; });
  desenhar();
}
}
