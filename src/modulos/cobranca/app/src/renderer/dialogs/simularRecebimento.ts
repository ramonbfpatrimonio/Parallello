// ============================================================
// SIMULAR RECEBIMENTO
// O cliente liga: "se eu pagar dia tal, fica quanto?". Carrega os títulos em aberto do cliente
// e recalcula valor + juros + multa de cada um para a data de pagamento informada.
// Juros: a taxa ao dia de cada título no ERP (Juros_Dia), ou a taxa ao mês digitada.
// Multa: o valor de multa do título no ERP, cobrado só se estiver vencido na data do pagamento.
// ============================================================
import type { ClientePainel, Titulo } from '../../shared/types.js';
import { campo, dataBR, descricaoTipo, listaTipos, docEl, docNum, h, hojeBR, imprimir, inteiro, limpar, mascaraData, modal, moeda, siglaDoc, toast } from '../ui.js';

interface LinhaSim { t: Titulo; sigla: string; dias: number; juros: number; multa: number; total: number }

const r2 = (n: number) => Math.round(n * 100) / 100;
/** dd/mm/aaaa -> Date (meia-noite) ou null */
function lerData(s: string): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) ? d : null;
}
const isoParaData = (iso: string) => { const [a, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(a, m - 1, d); };
const diasEntre = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / 86400000);

/** Juros ao dia (%) do título: o do ERP ou, se o servidor for antigo, deduzido dos juros de hoje. */
function taxaDiaErp(t: Titulo): number {
  if (typeof t.taxaJuros === 'number') return t.taxaJuros;
  return t.dias > 0 && t.valor > 0 ? (t.juros / (t.valor * t.dias)) * 100 : 0;
}

export function simularRecebimento(c: ClientePainel): void {
  const titulos = [...c.titulos].sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  if (!titulos.length) { toast('Este cliente não tem títulos em aberto.', 'info'); return; }
  const m = modal(`Simular recebimento · ${c.nome}`, { largura: 'min(1120px, 97vw)' });

  const inData = (v: string) => { const i = h('input', { class: 'campo sim-data', value: v, placeholder: 'dd/mm/aaaa', maxlength: '10' }) as HTMLInputElement; mascaraData(i); return i; };
  const vencDe = inData(dataBR(titulos[0].vencimento));
  // abre com os vencidos (até hoje); sem vencidos, com todos. O período decide quais títulos entram na lista.
  const hojeIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const temVencido = titulos.some((t) => t.vencimento < hojeIso);
  const vencAte = inData(temVencido ? hojeBR() : dataBR(titulos[titulos.length - 1].vencimento));
  const pagamento = inData(hojeBR());
  // taxa ao mês = juros ao dia do contas a receber × 30 (vem preenchida). O cálculo usa sempre o que está no campo:
  // em branco ou 0 = sem juros.
  const fmtTaxa = (n: number) => (Math.round(n * 10000) / 10000).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  const freq = new Map<number, number>();
  for (const t of titulos) { const m = Math.round(taxaDiaErp(t) * 30 * 10000) / 10000; freq.set(m, (freq.get(m) ?? 0) + 1); }
  const taxaPadrao = [...freq].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const jurosMes = h('input', { class: 'campo sim-num', inputmode: 'decimal', value: fmtTaxa(taxaPadrao) }) as HTMLInputElement;
  const dicaTaxa = h('div', { class: 'ajuda' });
  const comMulta = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;

  // todos os tipos da tabela Tipos de Documentos a Receber (marcados); a quantidade é dos títulos do cliente
  const siglaTit = (t: Titulo) => siglaDoc(t.documento) || t.tipoDoc || '';
  const qtdTipo = new Map<string, number>();
  for (const t of titulos) qtdTipo.set(siglaTit(t), (qtdTipo.get(siglaTit(t)) ?? 0) + 1);
  const siglas = [...listaTipos().map((x) => x.sigla.toUpperCase())];
  for (const sg of [...qtdTipo.keys()].sort()) if (!siglas.includes(sg)) siglas.push(sg);
  const tiposSel = new Set(siglas);
  const caixaTipos = h('div', { class: 'sim-tipos' }, ...siglas.map((sg) => {
    const ck = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
    ck.addEventListener('change', () => { ck.checked ? tiposSel.add(sg) : tiposSel.delete(sg); pendente(); });
    const n = qtdTipo.get(sg) ?? 0;
    return h('label', { class: `sim-tipo${n ? '' : ' sem-tit'}` }, ck, sg ? h('span', { class: 'tag-tipodoc' }, sg) : h('span', { class: 'cinza' }, 'Sem tipo'),
      h('span', { class: 'sim-tipo-nome' }, descricaoTipo(sg)), h('span', { class: 'tipodoc-qtd' }, n ? `${n}` : ''));
  }));
  const marcarTipos = (v: boolean) => { caixaTipos.querySelectorAll('input').forEach((i) => { (i as HTMLInputElement).checked = v; }); tiposSel.clear(); if (v) siglas.forEach((x) => tiposSel.add(x)); pendente(); };

  const fora = new Set<string>();     // títulos desmarcados na tabela
  const chave = (t: Titulo) => `${t.documento}#${t.vencimento}`;
  const area = h('div', { class: 'rolagem sim-tabela' });
  const totais = h('div', { class: 'sim-totais' });
  const aviso = h('div', { class: 'cinza sim-aviso' });
  let linhasAtuais: LinhaSim[] = [];

  // parâmetros da última consulta (o cálculo só muda ao clicar em Consultar)
  interface Params { dataPag: Date; rotPag: string; digitada: boolean; de: Date | null; ate: Date | null; txMes: number; multa: boolean; tipos: Set<string> }
  const lerTaxa = () => { const v = jurosMes.value.trim(); if (!v) return 0; return Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v); };
  const dataOk = (i: HTMLInputElement) => i.value.trim() === '' || !!lerData(i.value);
  let params: Params;
  const btnConsultar = h('button', { class: 'btn btn-primario sim-consultar', type: 'button', onclick: () => consultar() }, 'Consultar');
  const pendente = () => {
    btnConsultar.classList.add('pendente');
    aviso.textContent = 'Você mudou os dados da simulação: clique em Consultar para recalcular.';
    aviso.classList.add('sim-pendente');
  };
  const atualizarDica = () => {
    const tx = lerTaxa();
    jurosMes.classList.toggle('invalido', !(tx >= 0));
    dicaTaxa.textContent = tx > 0 ? `= ${fmtTaxa(tx / 30)}% ao dia` : 'sem juros';
  };
  const consultar = () => {
    const erros = [vencDe, vencAte, pagamento].filter((i) => !dataOk(i));
    for (const i of [vencDe, vencAte, pagamento]) i.classList.toggle('invalido', !dataOk(i));
    const tx = lerTaxa();
    if (erros.length || !(tx >= 0)) { toast('Confira as datas (dd/mm/aaaa) e a taxa de juros.', 'erro'); return; }
    const digitada = lerData(pagamento.value);
    params = { dataPag: digitada ?? lerData(hojeBR())!, rotPag: digitada ? pagamento.value : hojeBR(), digitada: !!digitada,
      de: lerData(vencDe.value), ate: lerData(vencAte.value), txMes: tx, multa: comMulta.checked, tipos: new Set(tiposSel) };
    btnConsultar.classList.remove('pendente'); aviso.classList.remove('sim-pendente');
    calcular();
  };

  const calcular = () => {
    const { dataPag, rotPag, digitada, de, ate, txMes } = params;
    const visiveis = titulos.filter((t) => {
      const v = isoParaData(t.vencimento);
      return (!de || v >= de) && (!ate || v <= ate) && params.tipos.has(siglaTit(t));
    });
    linhasAtuais = visiveis.map((t) => {
      const dias = Math.max(0, diasEntre(dataPag, isoParaData(t.vencimento)));
      const juros = dias > 0 && txMes > 0 ? r2(t.valor * (txMes / 30 / 100) * dias) : 0;
      const multa = dias > 0 && params.multa ? r2(t.multa) : 0;
      return { t, sigla: siglaDoc(t.documento) || t.tipoDoc || '', dias, juros, multa, total: r2(t.valor + juros + multa) };
    });

    const todos = h('input', { type: 'checkbox', title: 'Marcar todos' }) as HTMLInputElement;
    todos.checked = linhasAtuais.every((l) => !fora.has(chave(l.t)));
    todos.addEventListener('change', () => { for (const l of linhasAtuais) todos.checked ? fora.delete(chave(l.t)) : fora.add(chave(l.t)); calcular(); });
    const variasEmp = new Set(titulos.map((t) => t.base).filter(Boolean)).size > 1;
    const tab = h('table', { class: 'tabela sim-grade' },
      h('thead', null, h('tr', null, h('th', { style: 'width:28px' }, todos), h('th', null, 'Vencimento'), h('th', null, 'Documento'),
        variasEmp ? h('th', null, 'Empresa') : null, h('th', null, 'Emissão'),
        h('th', { class: 'd' }, 'Valor'), h('th', { class: 'd' }, 'Juros'), h('th', { class: 'd' }, 'Multa'), h('th', { class: 'c' }, 'Atraso'), h('th', { class: 'd' }, 'Total'))),
      h('tbody', null, ...linhasAtuais.map((l) => {
        const ck = h('input', { type: 'checkbox', checked: !fora.has(chave(l.t)) }) as HTMLInputElement;
        ck.addEventListener('change', () => { ck.checked ? fora.delete(chave(l.t)) : fora.add(chave(l.t)); calcular(); });
        return h('tr', { class: fora.has(chave(l.t)) ? 'sim-fora' : '' }, h('td', null, ck), h('td', null, dataBR(l.t.vencimento)), h('td', null, docEl(l.t.documento)),
          variasEmp ? h('td', null, h('span', { class: 'tag-base' }, l.t.base)) : null, h('td', null, dataBR(l.t.emissao)),
          h('td', { class: 'd' }, moeda(l.t.valor)), h('td', { class: 'd' }, moeda(l.juros)), h('td', { class: 'd' }, moeda(l.multa)),
          h('td', { class: 'c' }, l.dias > 0 ? `${inteiro(l.dias)} dias` : 'em dia'), h('td', { class: 'd' }, h('strong', null, moeda(l.total))));
      })));
    limpar(area).append(linhasAtuais.length ? tab : h('div', { class: 'vazio' }, 'Nenhum título neste período e tipo.'));

    const sel = marcadas();
    const soma = (f: (l: LinhaSim) => number) => sel.reduce((a, l) => a + f(l), 0);
    limpar(totais).append(
      h('div', null, h('span', null, 'Valor'), h('strong', null, moeda(soma((l) => l.t.valor)))),
      h('div', null, h('span', null, 'Juros'), h('strong', null, moeda(soma((l) => l.juros)))),
      h('div', null, h('span', null, 'Multa'), h('strong', null, moeda(soma((l) => l.multa)))),
      h('div', { class: 'sim-total' }, h('span', null, `Total para ${rotPag}`), h('strong', null, moeda(soma((l) => l.total)))));
    aviso.textContent = `${digitada ? '' : `pagamento considerado hoje (${rotPag}) · `}${inteiro(sel.length)} de ${inteiro(linhasAtuais.length)} título(s) no cálculo · ${txMes > 0 ? `juros de ${fmtTaxa(txMes)}% ao mês` : 'sem juros'}${params.multa ? ' · multa nos títulos vencidos' : ' · sem multa'}`;
  };
  const marcadas = () => linhasAtuais.filter((l) => !fora.has(chave(l.t)));

  for (const i of [vencDe, vencAte, pagamento, jurosMes]) {
    i.addEventListener('input', pendente);
    i.addEventListener('keydown', (e) => { if (e.key === 'Enter') consultar(); });
  }
  jurosMes.addEventListener('input', atualizarDica);
  comMulta.addEventListener('change', pendente);

  const textoCliente = () => {
    const sel = marcadas();
    return [`Simulação de pagamento em ${params.rotPag} — ${c.nome}`, '',
      ...sel.map((l) => `${docNum(l.t.documento)} (venc. ${dataBR(l.t.vencimento)}): ${moeda(l.t.valor)}${l.juros ? ` + juros ${moeda(l.juros)}` : ''}${l.multa ? ` + multa ${moeda(l.multa)}` : ''} = ${moeda(l.total)}`),
      '', `Total: ${moeda(sel.reduce((a, l) => a + l.total, 0))}`].join('\n');
  };

  m.corpo.append(
    h('div', { class: 'sim-topo' },
      h('div', { class: 'sim-campos' },
        h('div', { class: 'sim-cli' }, h('span', { class: 'cinza' }, 'Cliente'), h('strong', null, `${c.codigo} · ${c.nome}`)),
        h('div', { class: 'sim-linha' }, campo('Vencimento de', vencDe), campo('até', vencAte)),
        h('div', { class: 'sim-linha' }, campo('Pagamento', pagamento), campo('Juros ao mês (%)', h('div', { class: 'sim-taxa' }, jurosMes, dicaTaxa)),
          h('label', { class: 'sim-multa' }, comMulta, ' Cobrar multa'), h('div', { class: 'sim-btn-consultar' }, btnConsultar)),
      ),
      h('div', { class: 'sim-tipos-box' }, h('div', { class: 'sim-tipos-cab' }, h('span', { class: 'rotulo' }, 'Tipos de documento'), h('a', { class: 'link-discreto', onclick: () => marcarTipos(true) }, 'todos'), h('a', { class: 'link-discreto', onclick: () => marcarTipos(false) }, 'nenhum')), caixaTipos)),
    area, aviso, totais);
  m.rodape.append(
    h('button', { class: 'btn', title: 'Copia o cálculo em texto, para mandar ao cliente', onclick: async () => {
      try { await navigator.clipboard.writeText(textoCliente()); toast('Cálculo copiado. Cole no WhatsApp ou no e-mail.', 'ok'); } catch { toast('Não consegui copiar.', 'erro'); }
    } }, 'Copiar texto'),
    h('button', { class: 'btn', onclick: () => imprimir(`Simulação de recebimento · ${c.codigo} - ${c.nome}`, h('div', null, area.firstElementChild?.cloneNode(true) ?? '', totais.cloneNode(true)), `Pagamento em ${params.rotPag} · ${aviso.textContent}`) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  atualizarDica();
  consultar();
  setTimeout(() => { pagamento.focus(); pagamento.select(); }, 50);
}
