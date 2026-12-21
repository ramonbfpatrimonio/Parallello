// Supervisão → Baixar contas a receber.
// Parecida com a "Baixar Contas a Pagar por Tipo de Documento" do ERP: em cima os títulos dos pagamentos
// confirmados (localizados); clicando, o título desce para a grade de baixa. Embaixo dá para conferir ou
// redefinir desconto, multa e juros e baixar tudo de uma vez, cada título na data do seu pagamento.
import type { ItemBaixa, ListaParaBaixa, TituloParaBaixa } from '../../shared/types.js';
import { chamar } from '../api.js';
import { comEspera, confirmar, docTela, h, hojeBR, imprimir, inteiro, limpar, mascaraData, modal, selecao, toast } from '../ui.js';

/** Título na grade de baixa, com o que foi redefinido na tela. */
interface NaBaixa { t: TituloParaBaixa; desconto: number; multa: number; juros: number; cheque: string; obs: string; marcado: boolean; forma: string }

const numBR = (s: string) => { const v = Number(String(s).replace(/\s|R\$/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN; };
const fmt = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (v: number) => Math.round(v * 100) / 100;
/** dd/mm/aaaa → número para comparar datas */
const chaveData = (d: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d.trim()); return m ? Number(`${m[3]}${m[2]}${m[1]}`) : NaN; };

export async function telaBaixaReceber(): Promise<void> {
  let dados = await comEspera(() => chamar<ListaParaBaixa>('baixa:lista'), 'Buscando os pagamentos confirmados...');
  if (!dados) return;
  const m = modal('Baixar Contas a Receber · pagamentos confirmados', { largura: 'min(1320px, 98vw)', classe: 'bx-janela' });
  const naBaixa = new Map<string, NaBaixa>();

  // ---------- pagamento (vale para os títulos da grade de baixa) ----------
  // duas datas, como no ERP: RECEBIMENTO = dia em que o cliente pagou; BAIXA = dia em que o dinheiro entrou na conta
  // (PIX e depósito: o mesmo dia; boleto: pode ser D+1)
  const usarDataDoPag = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const dataFixa = h('input', { class: 'campo bx-data', value: hojeBR(), maxlength: 10, disabled: true }) as HTMLInputElement;
  mascaraData(dataFixa);
  usarDataDoPag.addEventListener('change', () => { dataFixa.disabled = usarDataDoPag.checked; desenhar(); });
  dataFixa.addEventListener('input', () => desenhar());
  const baixaIgual = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const dataBaixaFixa = h('input', { class: 'campo bx-data', value: hojeBR(), maxlength: 10, disabled: true }) as HTMLInputElement;
  mascaraData(dataBaixaFixa);
  baixaIgual.addEventListener('change', () => { dataBaixaFixa.disabled = baixaIgual.checked; desenhar(); });
  dataBaixaFixa.addEventListener('input', () => desenhar());
  // ---------- baixa por empresa ----------
  // cada empresa (base do ERP) tem os seus tipos de recebimento, com códigos diferentes: a baixa é feita
  // uma empresa de cada vez e a tela mostra só os títulos e os tipos de recebimento da empresa escolhida
  const porEmpresa = () => !!dados!.variasEmpresas;
  const qtdDaEmpresa = (e: string) => dados!.titulos.filter((t) => t.empresa === e).length;
  const empresaInicial = () => dados!.empresas.find((e) => qtdDaEmpresa(e) > 0) ?? dados!.empresas[0] ?? '';
  let empresa = porEmpresa() ? empresaInicial() : '';
  const selEmpresa = h('select', { class: 'campo bx-empresa' }) as HTMLSelectElement;
  const opcoesEmpresa = () => {
    limpar(selEmpresa).append(...dados!.empresas.map((e) => h('option', { value: e }, `${e} (${inteiro(qtdDaEmpresa(e))} título(s))`)));
    selEmpresa.value = empresa;
  };
  // tipos de recebimento do ERP da empresa escolhida: dizem a conta do caixa/banco onde o dinheiro entra
  /** código em ordem crescente: 1, 2, 3... (numérico quando o código é número) */
  const ordemCodigo = (a: { codigo: string }, b: { codigo: string }) => {
    const na = Number(a.codigo.trim()), nb = Number(b.codigo.trim());
    if (Number.isFinite(na) && Number.isFinite(nb) && a.codigo.trim() && b.codigo.trim()) return na - nb;
    return a.codigo.trim().localeCompare(b.codigo.trim(), 'pt-BR', { numeric: true });
  };
  const formasAtuais = () => [...(porEmpresa() ? dados!.formasPorEmpresa?.[empresa] ?? [] : dados!.formas)].sort(ordemCodigo);
  const nomeForma = (cod: string, emp = empresa) => {
    const f = (porEmpresa() ? dados!.formasPorEmpresa?.[emp] ?? [] : dados!.formas).find((x) => x.codigo === cod);
    return f ? `${f.codigo} - ${f.nome}` : cod;
  };
  const forma = h('select', { class: 'campo' }) as HTMLSelectElement;
  const avisoForma = h('div', { class: 'aviso-erro', style: 'margin-top:6px' });
  const opcoesForma = () => {
    const valor = forma.value;
    limpar(forma).append(h('option', { value: '' }, '— escolha o tipo de recebimento —'),
      ...formasAtuais().map((f) => h('option', { value: f.codigo }, `${f.codigo} - ${f.nome}${f.conta ? ` (conta ${f.conta})` : ' (sem caixa/banco)'}`)));
    forma.value = formasAtuais().some((f) => f.codigo === valor) ? valor : '';
    const aviso = porEmpresa() ? dados!.avisosFormas?.[empresa] ?? '' : dados!.avisoFormas;
    avisoForma.textContent = aviso ? `Tipos de recebimento do ERP${porEmpresa() ? ` (${empresa})` : ''}: ${aviso}` : '';
    avisoForma.style.display = aviso ? '' : 'none';
  };
  // o tipo de recebimento é escolhido aqui e vale para todos os títulos da grade de baixa
  forma.addEventListener('change', () => { forma.classList.toggle('bx-falta', !forma.value); desenhar(); });
  selEmpresa.addEventListener('change', async () => {
    const nova = selEmpresa.value;
    if (nova === empresa) return;
    if (naBaixa.size && !(await confirmar(`A grade de baixa tem ${naBaixa.size} título(s) da ${empresa}. Ao trocar para a ${nova}, eles voltam para cima e não são baixados agora.\n\nTrocar de empresa?`, 'Trocar de empresa', 'Trocar', 'Continuar na ' + empresa))) {
      selEmpresa.value = empresa;
      return;
    }
    naBaixa.clear();
    empresa = nova;
    forma.value = '';
    opcoesForma();
    desenhar();
  });
  opcoesEmpresa();
  opcoesForma();

  // ---------- redefinir baixas (nos marcados da grade de baixa; sem marcados, em todos) ----------
  const rDesc = h('input', { class: 'campo bx-num', value: '0,00', inputmode: 'decimal' }) as HTMLInputElement;
  const rMulta = h('input', { class: 'campo bx-num', value: '0,00', inputmode: 'decimal' }) as HTMLInputElement;
  const rJuros = h('input', { class: 'campo bx-num', value: '0,00', inputmode: 'decimal' }) as HTMLInputElement;
  const rCheque = h('input', { class: 'campo', maxlength: 30 }) as HTMLInputElement;
  const rObs = h('textarea', { class: 'campo bx-obs', maxlength: 300, rows: 3,
    placeholder: 'Padrão: BAIXA POR COBRANÇA. Escreva aqui e clique em Redefinir para trocar.' }) as HTMLTextAreaElement;
  /** observação padrão de todo título baixado por aqui (curta: o campo Observação do ERP é pequeno) */
  const obsPadrao = (_t: TituloParaBaixa) => 'BAIXA POR COBRANÇA';
  const alvos = () => { const l = [...naBaixa.values()]; const mk = l.filter((x) => x.marcado); return mk.length ? mk : l; };
  const redefinir = (campo: 'desconto' | 'multa' | 'juros' | 'cheque' | 'obs', el: HTMLInputElement | HTMLTextAreaElement) => {
    const l = alvos();
    if (!l.length) { toast('Passe os títulos para a grade de baixa antes de redefinir.', 'info'); return; }
    if (campo === 'cheque' || campo === 'obs') { for (const x of l) x[campo] = el.value.trim(); }
    else {
      const v = numBR(el.value || '0');
      if (Number.isNaN(v) || v < 0) { toast('Valor inválido.', 'erro'); el.focus(); return; }
      for (const x of l) x[campo] = v;
    }
    toast(`Redefinido em ${inteiro(l.length)} título(s)${l.some((x) => x.marcado) ? ' marcado(s)' : ''}.`, 'ok');
    desenhar();
  };
  const btRedef = (campo: Parameters<typeof redefinir>[0], el: HTMLInputElement | HTMLTextAreaElement) =>
    h('button', { class: 'btn btn-mini', type: 'button', title: 'Aplica nos títulos marcados da grade de baixa (sem marcados, em todos)', onclick: () => redefinir(campo, el) }, 'Redefinir');

  // ---------- grades ----------
  const areaLoc = h('div', { class: 'bx-grade' });
  const areaBaixa = h('div', { class: 'bx-grade' });
  const totLoc = h('input', { class: 'campo bx-tot', readonly: true }) as HTMLInputElement;
  const qtdLoc = h('input', { class: 'campo bx-qtd', readonly: true }) as HTMLInputElement;
  const totBaixa = h('input', { class: 'campo bx-tot', readonly: true }) as HTMLInputElement;
  const qtdBaixa = h('input', { class: 'campo bx-qtd', readonly: true }) as HTMLInputElement;
  const btBaixar = h('button', { class: 'btn btn-verde' }, 'Baixar') as HTMLButtonElement;

  /** data do recebimento: o dia em que o cliente pagou (a do "Já pagou" ou a digitada) */
  const dataReceb = (t: TituloParaBaixa) => (usarDataDoPag.checked ? t.dataPagamento || hojeBR() : dataFixa.value.trim());
  /** data da baixa: o dia em que o dinheiro entrou na conta (igual ao recebimento ou a digitada) */
  const dataBaixa = (t: TituloParaBaixa) => (baixaIgual.checked ? dataReceb(t) : dataBaixaFixa.value.trim());
  /** tipo de recebimento do ERP: o escolhido no quadro Pagamento, para todos os títulos da grade ('' = falta escolher) */
  const formaDe = (_x: NaBaixa) => forma.value;
  const totalDe = (x: NaBaixa) => {
    const principal = x.t.parcial ? r2(x.t.total - x.t.multa - x.t.juros + x.t.desconto) : x.t.valor;
    return r2(principal - x.desconto + x.multa + x.juros);
  };

  const localizados = (): TituloParaBaixa[] => {
    // sem filtros: aparece tudo o que foi confirmado e ainda não está na grade de baixa
    return dados!.titulos.filter((t) => !naBaixa.has(t.chave) && (!porEmpresa() || t.empresa === empresa));
  };

  const cab = (extra: string[]) => h('thead', null, h('tr', null, ...[...extra, 'Nome', 'Tipo', 'Documento', 'Emissão', 'Vencimento', 'Pago em', 'Valor', 'Desconto', 'Multa', 'Juros', 'Total', 'Saldo', 'Observação']
    .map((c) => h('th', { class: ['Valor', 'Desconto', 'Multa', 'Juros', 'Total', 'Saldo'].includes(c) ? 'd' : '' }, c))));
  const colunasTitulo = (t: TituloParaBaixa) => [
    h('td', { class: 'bx-nome', title: `${t.codigo} - ${t.cliente}` }, t.cliente),
    h('td', null, t.tipoDoc), h('td', null, docTela(t.documento)), h('td', null, t.emissao), h('td', null, t.vencimento), h('td', null, t.dataPagamento),
  ];

  const desenhar = () => {
    // localizadas
    const loc = localizados();
    limpar(areaLoc).append(loc.length
      ? h('table', { class: 'tabela bx-tab' }, cab([]),
        h('tbody', null, ...loc.map((t) => h('tr', { class: 'linha-clicavel', title: 'Clique para passar para a baixa', onclick: () => { naBaixa.set(t.chave, { t, desconto: t.desconto, multa: t.multa, juros: t.juros, cheque: '', obs: '', marcado: false, forma: '' }); desenhar(); } },
          ...colunasTitulo(t),
          h('td', { class: 'd' }, fmt(t.valor)), h('td', { class: 'd' }, fmt(t.desconto)), h('td', { class: 'd' }, fmt(t.multa)), h('td', { class: 'd' }, fmt(t.juros)),
          h('td', { class: 'd' }, h('strong', null, fmt(t.total))), h('td', { class: 'd' }, t.parcial ? fmt(t.saldo) : '0,00'),
          h('td', { class: 'bx-obs-cel', title: t.observacao }, [t.parcial ? 'PARCIAL' : '', t.meio, t.confirmadoPor ? `confirmado: ${t.confirmadoPor}` : '', t.observacao].filter(Boolean).join(' · '))))))
      : h('div', { class: 'vazio' }, porEmpresa() && dados!.titulos.length && !qtdDaEmpresa(empresa) ? `Nenhum pagamento confirmado da ${empresa} esperando baixa. Escolha outra empresa no alto.`
        : dados!.titulos.length ? 'Todos os títulos já estão na grade de baixa.' : 'Nenhum pagamento confirmado esperando baixa. Confirme os pagamentos em "Pagos, aguardando baixa" (botão Confirmar pagamento).'));
    totLoc.value = fmt(loc.reduce((a, t) => a + t.total, 0)); qtdLoc.value = String(loc.length);

    // para baixa
    const lb = [...naBaixa.values()];
    const num = (x: NaBaixa, campo: 'desconto' | 'multa' | 'juros') => {
      const i = h('input', { class: 'campo bx-cel', value: fmt(x[campo]), inputmode: 'decimal', onclick: (e: Event) => e.stopPropagation() }) as HTMLInputElement;
      i.addEventListener('change', () => { const v = numBR(i.value || '0'); if (Number.isNaN(v) || v < 0) { toast('Valor inválido.', 'erro'); i.value = fmt(x[campo]); return; } x[campo] = v; desenhar(); });
      return h('td', { class: 'd' }, i);
    };
    limpar(areaBaixa).append(lb.length
      ? h('table', { class: 'tabela bx-tab' }, cab(['', 'Recebido em', 'Baixa em']),
        h('tbody', null, ...lb.map((x) => {
          const ck = h('input', { type: 'checkbox', checked: x.marcado, title: 'Marcar para redefinir', onclick: (e: Event) => e.stopPropagation() }) as HTMLInputElement;
          ck.addEventListener('change', () => { x.marcado = ck.checked; });
          return h('tr', { class: 'linha-clicavel', title: 'Clique para devolver para cima', onclick: () => { naBaixa.delete(x.t.chave); desenhar(); } },
            h('td', { class: 'c' }, ck), h('td', null, dataReceb(x.t)), h('td', null, dataBaixa(x.t)),
            ...colunasTitulo(x.t),
            h('td', { class: 'd' }, fmt(x.t.valor)), num(x, 'desconto'), num(x, 'multa'), num(x, 'juros'),
            h('td', { class: 'd' }, h('strong', null, fmt(totalDe(x)))), h('td', { class: 'd' }, x.t.parcial ? fmt(x.t.saldo) : '0,00'),
            h('td', { class: 'bx-obs-cel', title: x.obs || obsPadrao(x.t) }, [x.cheque ? `Cheque ${x.cheque}` : '', x.obs || obsPadrao(x.t)].filter(Boolean).join(' · ')));
        })))
      : h('div', { class: 'vazio' }, 'Clique nos títulos de cima para passar para a baixa (ou use "Passar todos").'));
    totBaixa.value = fmt(lb.reduce((a, x) => a + totalDe(x), 0)); qtdBaixa.value = String(lb.length);
    btBaixar.textContent = lb.length ? `Baixar ${lb.length} título(s)` : 'Baixar';
    btBaixar.disabled = !lb.length;
  };

  const passarTodos = () => { for (const t of localizados()) naBaixa.set(t.chave, { t, desconto: t.desconto, multa: t.multa, juros: t.juros, cheque: '', obs: '', marcado: false, forma: '' }); desenhar(); };
  const voltarTodos = () => { naBaixa.clear(); desenhar(); };
  const atualizar = async () => {
    const d = await comEspera(() => chamar<ListaParaBaixa>('baixa:lista'), 'Atualizando...');
    if (!d) return;
    dados = d;
    for (const k of [...naBaixa.keys()]) { const t = d.titulos.find((x) => x.chave === k); if (t) naBaixa.get(k)!.t = t; else naBaixa.delete(k); }
    if (porEmpresa() && !d.empresas.includes(empresa)) { empresa = empresaInicial(); naBaixa.clear(); }
    opcoesEmpresa();
    opcoesForma();
    desenhar();
  };

  btBaixar.addEventListener('click', async () => {
    const lb = [...naBaixa.values()];
    if (!lb.length) return;
    if (!usarDataDoPag.checked && Number.isNaN(chaveData(dataFixa.value))) { toast('Data do recebimento inválida (dd/mm/aaaa).', 'erro'); dataFixa.focus(); return; }
    if (!baixaIgual.checked && Number.isNaN(chaveData(dataBaixaFixa.value))) { toast('Data da baixa inválida (dd/mm/aaaa).', 'erro'); dataBaixaFixa.focus(); return; }
    const antes = lb.find((x) => chaveData(dataBaixa(x.t)) < chaveData(dataReceb(x.t)));
    if (antes) { toast(`A data da baixa (${dataBaixa(antes.t)}) não pode ser antes da data do recebimento (${dataReceb(antes.t)}) — título ${antes.t.documento}.`, 'erro'); return; }
    if (!forma.value) { forma.classList.add('bx-falta'); toast('Escolha o tipo de recebimento no quadro Pagamento.', 'erro'); forma.focus(); return; }
    if (porEmpresa() && lb.some((x) => x.t.empresa !== empresa)) { toast('A grade tem títulos de outra empresa. Clique em Voltar todos e passe de novo.', 'erro'); return; }
    const itens: ItemBaixa[] = lb.map((x) => ({
      chave: x.t.chave, dataRecebimento: dataReceb(x.t), dataBaixa: dataBaixa(x.t), forma: formaDe(x),
      desconto: x.desconto, multa: x.multa, juros: x.juros, total: totalDe(x), cheque: x.cheque, observacao: x.obs || obsPadrao(x.t),
    }));
    const tot = itens.reduce((a, x) => a + x.total, 0);
    const parc = lb.filter((x) => x.t.parcial).length;
    // cada título vai para a sua empresa (base do ERP): mostra quanto vai para cada uma
    const porEmp = new Map<string, { n: number; v: number }>();
    for (const x of lb) { const e = x.t.empresa || '-'; const o = porEmp.get(e) ?? { n: 0, v: 0 }; o.n++; o.v += totalDe(x); porEmp.set(e, o); }
    const linhasEmp = [...porEmp.entries()].map(([e, o]) => `  • ${e}: ${o.n} título(s), R$ ${fmt(o.v)}`).join('\n');
    if (!(await confirmar(`Baixar ${itens.length} título(s) no ERP, total R$ ${fmt(tot)}?\n\n${dados!.variasEmpresas ? `Empresa (base do ERP):\n${linhasEmp}\n\n` : ''}Os títulos saem do Contas a Receber e vão para o Contas Recebidas da mesma empresa, cada um na data da baixa mostrada na grade, e a entrada é lançada no caixa/banco do tipo de recebimento:\n${[...new Set(lb.map((x) => nomeForma(formaDe(x))))].map((f) => `  • ${f}`).join('\n')}${parc ? `\n${parc} pagamento(s) parcial(is): o saldo continua no Contas a Receber.` : ''}`, 'Baixar no ERP', 'Baixar', 'Cancelar'))) return;
    const r = await comEspera(() => chamar<string>('baixa:executar', itens), 'Baixando no ERP...');
    if (!r) return;
    toast(r, 'ok', 8000);
    naBaixa.clear();
    await atualizar();
  });

  const grupo = (titulo: string, ...filhos: (Node | null)[]) => h('fieldset', { class: 'bx-grupo' }, h('legend', null, titulo), ...filhos);
  const linha = (rot: string, ...el: Node[]) => h('label', { class: 'bx-linha' }, h('span', null, rot), ...el);
  const totais = (rotTot: string, tot: HTMLInputElement, rotQtd: string, qtd: HTMLInputElement) =>
    h('div', { class: 'bx-totais' }, linha(rotTot, tot), linha(rotQtd, qtd));

  m.corpo.append(
    h('div', { class: 'bx-barra' },
      h('button', { class: 'btn btn-mini', type: 'button', onclick: () => void atualizar() }, '⟳ Atualizar'),
      h('button', { class: 'btn btn-mini', type: 'button', title: 'Passa para a baixa todos os títulos localizados', onclick: passarTodos }, '⇩ Passar todos'),
      h('button', { class: 'btn btn-mini', type: 'button', title: 'Devolve para cima todos os títulos da grade de baixa', onclick: voltarTodos }, '⇧ Voltar todos'),
      h('span', { class: 'espaco' }),
      porEmpresa() ? h('label', { class: 'bx-linha bx-empresa-linha', title: 'A baixa é feita uma empresa de cada vez: cada uma tem os seus tipos de recebimento no ERP' }, h('strong', null, 'Empresa:'), selEmpresa) : null,
      h('span', { class: 'cinza' }, 'Só entram os pagamentos confirmados em "Pagos, aguardando baixa" (botão Confirmar pagamento) que ainda estão em aberto no ERP.')),
    grupo('Contas a Receber localizadas', areaLoc),
    h('div', { class: 'bx-meio' },
      grupo('Pagamento',
        h('div', { class: 'bx-datas' },
          h('div', null,
            h('label', { class: 'auto-liga', title: 'Dia em que o cliente pagou' }, usarDataDoPag, h('span', null, 'Recebimento: a data de cada pagamento')),
            linha('Data do recebimento:', dataFixa)),
          h('div', null,
            h('label', { class: 'auto-liga', title: 'Dia em que o dinheiro entrou na conta (PIX e depósito: o mesmo dia; boleto: pode ser D+1)' }, baixaIgual, h('span', null, 'Baixa: a mesma data do recebimento')),
            linha('Data da baixa:', dataBaixaFixa))),
        linha('Tipo de recebimento:', forma), avisoForma),
      totais('Valor total:', totLoc, 'Documentos localizados:', qtdLoc)),
    grupo('Contas a Receber para baixa', areaBaixa),
    h('div', { class: 'bx-meio' },
      grupo('Redefinir baixas',
        h('div', { class: 'bx-redef' },
          linha('Desconto:', rDesc, btRedef('desconto', rDesc)), linha('Juros:', rJuros, btRedef('juros', rJuros)),
          linha('Multa:', rMulta, btRedef('multa', rMulta)), linha('Nro. Cheque:', rCheque, btRedef('cheque', rCheque)),
          h('label', { class: 'bx-linha bx-linha-obs' }, h('span', null, 'Obs.:'), rObs, btRedef('obs', rObs)))),
      totais('Valor total:', totBaixa, 'Documentos a baixar:', qtdBaixa)));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => imprimir('Contas a Receber para baixa', areaBaixa, `${qtdBaixa.value} título(s) · total R$ ${totBaixa.value}`) }, 'Imprimir'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), btBaixar);
  desenhar();
}
