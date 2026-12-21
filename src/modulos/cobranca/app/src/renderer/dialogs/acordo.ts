// Simulador de acordo: escolhe títulos, descontos, entrada e parcelas; copia/envia a proposta e registra o acordo.
import type { ClientePainel, ContatoAcordo, NovoAcordo, ParametrosAcordo, Titulo } from '../../shared/types.js';
import { chamar } from '../api.js';
import { calcularAcordo, datasParcelas } from '../acordoCalc.js';
import { alerta, campo, comEspera, h, hojeBR, limpar, mascaraData, modal, moeda, selecao, toast, docEl, docNum } from '../ui.js';
import { abrirWhatsApp } from './whatsapp.js';
import { estado as estadoApp } from '../app.js';
import { MSG_FORA_DA_TAREFA } from './registro.js';

const lerBR = (s: string): Date | null => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  return d.getMonth() === +m[2] - 1 ? d : null;
};
const br = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
const numero = (s: string) => { const t = s.trim().replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''); const x = Number(t); return Number.isFinite(x) ? x : 0; };
const pctTxt = (v: number) => `${String(Math.round(v * 100) / 100).replace('.', ',')}%`;

/** Chave de um título na tela: documento + vencimento (dois títulos podem ter o mesmo número). */
export const chaveTit = (t: Titulo) => `${t.documento}#${t.vencimento}`;

export async function simuladorAcordo(c: ClientePainel, marcados: Set<string>, situacoes: string[], aoGravar: () => void, opcoes: { viaTarefa?: boolean } = {}): Promise<void> {
  // cliente da tarefa do próprio operador: acordo só pela lista "Minhas tarefas"
  const eu = (estadoApp.sessao?.nome ?? '').trim().toUpperCase();
  if (estadoApp.travaTarefa && !opcoes.viaTarefa && eu && (c.tarefaCom ?? '').trim().toUpperCase() === eu) {
    await alerta(MSG_FORA_DA_TAREFA.replace('registrar a cobrança', 'fazer acordo'), 'Cliente na lista de tarefa');
    return;
  }
  const dados = await comEspera(() => Promise.all([
    chamar<ParametrosAcordo>('acordo:parametros'), chamar<string[]>('painel:resultados'),
  ]), 'Abrindo o simulador...');
  if (!dados) return;
  const [p, resultados] = dados;

  const m = modal(`Simular acordo · ${c.nome}`, { largura: 'min(1180px, 97vw)', classe: 'modal-acordo' });

  // ---------- títulos ----------
  const escolhidos = new Set<string>(marcados.size ? [...marcados] : c.titulos.map(chaveTit));
  const linhasTit = c.titulos.map((t) => {
    const ck = h('input', { type: 'checkbox' }) as HTMLInputElement;
    ck.checked = escolhidos.has(chaveTit(t));
    ck.addEventListener('change', () => { if (ck.checked) escolhidos.add(chaveTit(t)); else escolhidos.delete(chaveTit(t)); recalcular(); });
    return h('tr', null,
      h('td', null, ck), h('td', null, t.base ? h('span', { class: 'tag-base' }, t.base) : '-'), h('td', null, docEl(t.documento)),
      h('td', { class: 'c' }, t.vencimento ? t.vencimento.split('-').reverse().join('/') : ''), h('td', { class: 'c' }, t.dias > 0 ? `${t.dias} d` : 'a vencer'),
      h('td', { class: 'd' }, moeda(t.valor)), h('td', { class: 'd' }, moeda(t.juros)), h('td', { class: 'd' }, moeda(t.multa)),
      h('td', { class: 'd forte' }, moeda(t.valorAtual)));
  });

  // ---------- condições ----------
  const inPerc = (max: number) => {
    const i = h('input', { class: 'campo', type: 'number', min: '0', max: '100', step: '1', value: '0', style: 'width:90px' }) as HTMLInputElement;
    i.addEventListener('input', recalcularDepois);
    return { i, dica: `até ${pctTxt(max)}` };
  };
  const dJ = inPerc(p.maxDescJuros), dM = inPerc(p.maxDescMulta), dP = inPerc(p.maxDescPrincipal);
  const entrada = h('input', { class: 'campo', value: '0,00', style: 'width:120px' }) as HTMLInputElement;
  const dataEnt = h('input', { class: 'campo', value: hojeBR(), style: 'width:110px' }) as HTMLInputElement;
  mascaraData(dataEnt);
  const qtd = h('select', { class: 'campo', style: 'width:110px' },
    h('option', { value: '0' }, 'À vista'),
    ...Array.from({ length: Math.max(p.maxParcelas, 24) }, (_, k) =>
      h('option', { value: String(k + 1) }, `${k + 1}x${k + 1 > p.maxParcelas ? ' (acima do limite)' : ''}`))) as HTMLSelectElement;
  qtd.value = '1';
  const primeira = h('input', { class: 'campo', value: hojeBR(30 > p.prazoPrimeira ? p.prazoPrimeira : 30), style: 'width:110px' }) as HTMLInputElement;
  mascaraData(primeira);
  const intervalo = selecao(['Mensal', 'A cada 15 dias', 'Semanal'], 'Mensal');
  const taxa = h('input', { class: 'campo', type: 'number', min: '0', step: '0.1', value: String(p.taxaMes), style: 'width:90px' }) as HTMLInputElement;
  if (!p.podePassarLimite) { taxa.disabled = true; taxa.title = 'Definido pela supervisão em Configurações'; }
  [entrada, dataEnt, primeira, taxa].forEach((x) => x.addEventListener('input', recalcularDepois));
  [qtd, intervalo].forEach((x) => x.addEventListener('change', recalcular));
  const botoesEntrada = h('span', { class: 'ac-atalhos' },
    ...[0, 10, 20, 30, 50].map((pc) => h('button', { class: 'btn btn-mini', onclick: () => {
      const r = calcAtual();
      entrada.value = (Math.round(r.valorAcordo * pc) / 100).toFixed(2).replace('.', ',');
      recalcular();
    } }, pc ? `${pc}%` : 'sem')));

  // ---------- resultado ----------
  const elResumo = h('div', { class: 'ac-resumo' });
  const elParcelas = h('div', { class: 'ac-parcelas' });
  const elAlertas = h('div', { class: 'ac-alertas' });

  // ---------- registro ----------
  const resultado = selecao(resultados, resultados.find((r) => r.startsWith(p.codigoResultado)) ?? '', 'Selecione...');
  const situacao = selecao(situacoes, situacoes.find((s) => s.toUpperCase().includes('ACORDO')) ?? '', 'Selecione...');
  const OP_LIG: Record<string, ContatoAcordo> = {
    'Ligação atendida': 'ATENDIDA', 'Ligação não atendida': 'NAO_ATENDIDA', 'WhatsApp': 'WHATSAPP', 'E-mail': 'EMAIL', 'Presencial': 'PRESENCIAL',
  };
  const ligacao = selecao(Object.keys(OP_LIG), '', 'Selecione...');
  const obs = h('textarea', { class: 'campo', rows: 3 }) as HTMLTextAreaElement;
  let obsEditada = false;
  obs.addEventListener('input', () => { obsEditada = true; });

  const titulosEscolhidos = (): Titulo[] => c.titulos.filter((t) => escolhidos.has(chaveTit(t)));
  const calcAtual = () => {
    const ts = titulosEscolhidos();
    return calcularAcordo({
      original: ts.reduce((x, t) => x + t.valor, 0), juros: ts.reduce((x, t) => x + t.juros, 0), multa: ts.reduce((x, t) => x + t.multa, 0),
      descPrincipal: Math.max(0, Math.min(100, +dP.i.value || 0)), descJuros: Math.max(0, Math.min(100, +dJ.i.value || 0)), descMulta: Math.max(0, Math.min(100, +dM.i.value || 0)),
      entrada: numero(entrada.value), parcelas: +qtd.value, taxaMes: Math.max(0, +taxa.value || 0),
    });
  };
  let estado: { acordo: NovoAcordo; problemas: string[]; texto: string } | null = null;

  let tmr = 0;
  function recalcularDepois() { clearTimeout(tmr); tmr = window.setTimeout(recalcular, 150); }
  function recalcular() {
    const ts = titulosEscolhidos();
    const r = calcAtual();
    const ent = Math.min(numero(entrada.value), r.valorAcordo);
    const n = +qtd.value;
    const passo = intervalo.value === 'Semanal' ? 7 : intervalo.value === 'A cada 15 dias' ? 15 : 0;
    const d1 = lerBR(primeira.value);
    const datas = d1 && n > 0 ? datasParcelas(d1, n, passo) : [];
    const parcelas = r.parcelas.map((v, k) => ({ vencimento: datas[k] ? br(datas[k]) : '', valor: v }));
    const dEnt = lerBR(dataEnt.value);

    // limites
    const problemas: string[] = [];
    const bloqueios: string[] = [];
    if (!ts.length) bloqueios.push('Marque pelo menos um título.');
    if (n === 0 && ent < r.valorAcordo - 0.009) bloqueios.push('À vista: a entrada precisa ser o valor total do acordo.');
    if (n > 0 && !d1) bloqueios.push('Informe a data da primeira parcela (dd/mm/aaaa).');
    if (ent > 0 && !dEnt) bloqueios.push('Informe a data da entrada (dd/mm/aaaa).');
    if (ent > 0 && dEnt && d1 && n > 0 && d1 <= dEnt) bloqueios.push('A primeira parcela precisa vencer depois da entrada.');
    const hoje = lerBR(hojeBR())!;
    const prim = ent > 0 ? dEnt : d1;
    if (prim && prim < hoje) bloqueios.push('O primeiro pagamento não pode ficar para antes de hoje.');
    if (+dJ.i.value > p.maxDescJuros) problemas.push(`Desconto em juros acima de ${pctTxt(p.maxDescJuros)}.`);
    if (+dM.i.value > p.maxDescMulta) problemas.push(`Desconto em multa acima de ${pctTxt(p.maxDescMulta)}.`);
    if (+dP.i.value > p.maxDescPrincipal) problemas.push(p.maxDescPrincipal > 0 ? `Desconto no valor original acima de ${pctTxt(p.maxDescPrincipal)}.` : 'Desconto no valor original não é permitido.');
    if (n > p.maxParcelas) problemas.push(`Mais de ${p.maxParcelas} parcelas.`);
    if (parcelas.some((x) => x.valor < p.parcelaMinima)) problemas.push(`Parcela menor que o mínimo de ${moeda(p.parcelaMinima)}.`);
    if (Math.abs((+taxa.value || 0) - p.taxaMes) > 0.0001) problemas.push(`Juros do parcelamento diferente de ${pctTxt(p.taxaMes)} ao mês.`);
    if (prim) {
      const dias = Math.round((prim.getTime() - hoje.getTime()) / 86400000);
      if (dias > p.prazoPrimeira) problemas.push(`Primeiro pagamento para daqui a ${dias} dias (máximo ${p.prazoPrimeira}).`);
    }

    // resumo
    const linha = (rot: string, val: string, cls = '') => h('div', { class: `ac-linha ${cls}` }, h('span', null, rot), h('strong', null, val));
    const orig = ts.reduce((x, t) => x + t.valor, 0), jur = ts.reduce((x, t) => x + t.juros, 0), mul = ts.reduce((x, t) => x + t.multa, 0);
    limpar(elResumo).append(...[
      linha(`Valor original (${ts.length} título${ts.length === 1 ? '' : 's'})`, moeda(orig)),
      linha('Juros', moeda(jur)), linha('Multa', moeda(mul)),
      linha('Valor atualizado', moeda(r.atualizado), 'ac-sub'),
      r.desconto > 0 ? linha('Desconto', `- ${moeda(r.desconto)}`, 'ac-desc') : null,
      linha('Valor do acordo', moeda(r.valorAcordo), 'ac-total'),
      ent > 0 ? linha(`Entrada${dEnt ? ` em ${br(dEnt)}` : ''}`, moeda(ent)) : null,
      n > 0 ? linha(`Saldo em ${n}x${+taxa.value > 0 ? ` com juros de ${pctTxt(+taxa.value)} a.m.` : ' sem juros'}`, moeda(r.saldo)) : null,
      n > 0 && r.totalPagar - r.valorAcordo > 0.009 ? linha('Total a pagar com juros', moeda(r.totalPagar)) : null,
    ].filter((x): x is HTMLDivElement => !!x));
    limpar(elParcelas).append(n > 0 || ent > 0
      ? h('table', { class: 'tabela ac-tab' },
          h('thead', null, h('tr', null, h('th', null, 'Pagamento'), h('th', { class: 'c' }, 'Vencimento'), h('th', { class: 'd' }, 'Valor'))),
          h('tbody', null,
            ent > 0 ? h('tr', null, h('td', null, 'Entrada'), h('td', { class: 'c' }, dEnt ? br(dEnt) : '-'), h('td', { class: 'd' }, moeda(ent))) : null,
            parcelas.map((x, k) => h('tr', null, h('td', null, `Parcela ${k + 1} de ${n}`), h('td', { class: 'c' }, x.vencimento || '-'), h('td', { class: 'd' }, moeda(x.valor))))))
      : h('div', { class: 'vazio' }, 'Escolha a entrada ou o número de parcelas.'));

    limpar(elAlertas).append(
      ...bloqueios.map((b) => h('div', { class: 'ac-alerta erro' }, b)),
      ...problemas.map((b) => h('div', { class: `ac-alerta ${p.podePassarLimite ? 'aviso' : 'erro'}` },
        b, p.podePassarLimite ? ' Você é supervisor: pode registrar assim mesmo.' : ' O acordo vai para o supervisor aprovar.')));

    // texto da proposta e observação do registro
    const variasEmpresas = new Set(ts.map((t) => t.base).filter(Boolean)).size > 1;
    const docs = ts.map((t) => `${docNum(t.documento)}${variasEmpresas && t.base ? ` (${t.base})` : ''}`).join(', ');
    const linhasPg = [
      ...(ent > 0 ? [`Entrada: ${moeda(ent)}${dEnt ? ` em ${br(dEnt)}` : ''}`] : []),
      ...parcelas.map((x, k) => `${k + 1}ª parcela: ${moeda(x.valor)}${x.vencimento ? ` em ${x.vencimento}` : ''}`),
    ];
    const texto = [
      `Olá! Segue a proposta de acordo para ${c.nome}:`, '',
      `Títulos: ${docs}`,
      `Valor atualizado: ${moeda(r.atualizado)}`,
      ...(r.desconto > 0 ? [`Desconto: ${moeda(r.desconto)}`] : []),
      `Valor do acordo: ${moeda(r.valorAcordo)}`, '',
      ...linhasPg,
      ...(r.totalPagar - r.valorAcordo > 0.009 ? ['', `Total a pagar: ${moeda(r.totalPagar)}`] : []),
      '', 'Podemos confirmar?',
    ].join('\n');
    if (!obsEditada) {
      obs.value = `ACORDO ${n > 0 ? `EM ${ent > 0 ? 'ENTRADA + ' : ''}${n}X` : 'À VISTA'}: VALOR ${moeda(r.valorAcordo)}`
        + `${r.desconto > 0 ? ` (DESCONTO ${moeda(r.desconto)})` : ''}. `
        + linhasPg.join('; ').toUpperCase() + `. TÍTULOS ${docs}.`;
    }
    estado = bloqueios.length ? null : {
      problemas, texto,
      acordo: {
        codigo: c.codigo, nome: c.nome,
        titulos: ts.map((t) => ({ documento: t.documento, vencimento: t.vencimento, valorTexto: moeda(t.valorAtual), vendedor: t.vendedor, parcela: String(t.parcela), original: t.valor, juros: t.juros, multa: t.multa })),
        descPrincipal: +dP.i.value || 0, descJuros: +dJ.i.value || 0, descMulta: +dM.i.value || 0,
        entrada: ent, dataEntrada: ent > 0 && dEnt ? br(dEnt) : '', parcelas, taxaMes: +taxa.value || 0,
        resultadoContato: '', situacao: '', observacao: '',
      },
    };
    btnGravar.disabled = !estado;
    btnGravar.textContent = problemas.length > 0 && !p.podePassarLimite ? 'Enviar para aprovação' : 'Registrar acordo';
    btnCopiar.disabled = btnWhats.disabled = !estado;
  }

  const btnCopiar = h('button', { class: 'btn', onclick: async () => {
    if (!estado) return;
    try { await navigator.clipboard.writeText(estado.texto); toast('Proposta copiada. Cole no WhatsApp ou no e-mail.', 'ok'); }
    catch { toast('Não foi possível copiar. Selecione o texto da proposta manualmente.', 'erro'); }
  } }, 'Copiar proposta') as HTMLButtonElement;
  const btnWhats = h('button', { class: 'btn btn-whats', onclick: () => {
    if (!estado) return;
    void abrirWhatsApp(c, estado.acordo.titulos.map((t) => t.documento), estado.texto);
  } }, 'Enviar proposta no WhatsApp') as HTMLButtonElement;
  const btnGravar = h('button', { class: 'btn btn-verde', onclick: async () => {
    if (!estado) return;
    if (!resultado.value) { toast('Escolha o resultado do contato.', 'erro'); resultado.focus(); return; }
    if (!situacao.value) { toast('Escolha a situação.', 'erro'); situacao.focus(); return; }
    if (!ligacao.value) { toast('Informe como foi o contato com o cliente.', 'erro'); ligacao.focus(); return; }
    if (obs.value.trim().length < 20) { toast('A observação precisa ter pelo menos 20 caracteres.', 'erro'); obs.focus(); return; }
    const a: NovoAcordo = { ...estado.acordo, resultadoContato: resultado.value, situacao: situacao.value, observacao: obs.value, ligacao: OP_LIG[ligacao.value], viaTarefa: !!opcoes.viaTarefa };
    const msg = await comEspera(() => chamar<string>('acordo:registrar', a), 'Registrando o acordo...');
    if (msg) { toast(msg, 'ok', 7000); m.fechar(); aoGravar(); }
  } }, 'Registrar acordo') as HTMLButtonElement;

  m.corpo.append(h('div', { class: 'ac-grade' },
    h('div', { class: 'ac-esq' },
      h('div', { class: 'ac-tit' }, 'Títulos do acordo'),
      h('div', { class: 'rolagem ac-titulos' }, h('table', { class: 'tabela ac-tab' },
        h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Empresa'), h('th', null, 'Documento'), h('th', { class: 'c' }, 'Vencimento'), h('th', { class: 'c' }, 'Atraso'),
          h('th', { class: 'd' }, 'Original'), h('th', { class: 'd' }, 'Juros'), h('th', { class: 'd' }, 'Multa'), h('th', { class: 'd' }, 'Atualizado'))),
        h('tbody', null, linhasTit))),
      h('div', { class: 'ac-tit' }, 'Descontos'),
      h('div', { class: 'ac-campos' },
        campo('Nos juros (%)', dJ.i, dJ.dica), campo('Na multa (%)', dM.i, dM.dica), campo('No valor original (%)', dP.i, p.maxDescPrincipal > 0 ? dP.dica : 'não permitido')),
      h('div', { class: 'ac-tit' }, 'Pagamento'),
      h('div', { class: 'ac-campos' },
        campo('Entrada (R$)', entrada), campo('Data da entrada', dataEnt),
        h('div', { class: 'ac-ent-rapida' }, h('span', { class: 'cinza' }, 'Entrada rápida:'), botoesEntrada)),
      h('div', { class: 'ac-campos' },
        campo('Parcelas', qtd, `até ${p.maxParcelas}x · mínimo ${moeda(p.parcelaMinima)}`), campo('1º vencimento', primeira, `até ${p.prazoPrimeira} dias`),
        campo('Intervalo', intervalo), campo('Juros (% a.m.)', taxa))),
    h('div', { class: 'ac-dir' },
      h('div', { class: 'ac-tit' }, 'Resumo da proposta'), elResumo, elParcelas, elAlertas,
      h('div', { class: 'ac-tit' }, 'Registrar no histórico'),
      h('div', { class: 'ac-campos ac-reg' }, campo('Resultado do contato', resultado), campo('Situação', situacao),
        campo('Como foi o contato?', ligacao, 'Ligação atendida ou não atendida conta 1 ligação em "Ligações".')),
      campo('Observação (vai para cada título do acordo)', obs))));
  const btnCalc = h('button', { class: 'btn', title: 'Mostra a conta passo a passo com os números deste acordo', onclick: () => explicarCalculo() }, '🧮 Como é calculado');
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), btnCalc, h('span', { class: 'espaco' }), btnCopiar, btnWhats, btnGravar);

  /** Explica a conta do acordo com os números da tela (título a título, descontos, entrada e parcelas). */
  function explicarCalculo(): void {
    const ts = titulosEscolhidos();
    const r = calcAtual();
    const n = +qtd.value;
    const ent = Math.min(numero(entrada.value), r.valorAcordo);
    const tx = Math.max(0, +taxa.value || 0);
    const dJv = Math.max(0, Math.min(100, +dJ.i.value || 0)), dMv = Math.max(0, Math.min(100, +dM.i.value || 0)), dPv = Math.max(0, Math.min(100, +dP.i.value || 0));
    const orig = ts.reduce((x, t) => x + t.valor, 0), jur = ts.reduce((x, t) => x + t.juros, 0), mul = ts.reduce((x, t) => x + t.multa, 0);
    const taxaDe = (t: Titulo): number | null => (t.taxaJuros !== undefined && t.taxaJuros !== null && t.taxaJuros > 0 ? t.taxaJuros : t.dias > 0 && t.valor > 0 && t.juros > 0 ? (t.juros / (t.valor * t.dias)) * 100 : null);
    const pct = (v: number) => `${String(Math.round(v * 10000) / 10000).replace('.', ',')}%`;
    const e = modal('Como o acordo é calculado', { largura: 'min(980px, 96vw)', ajuda: false });
    const passo = (num: string, titulo: string, ...corpo: (Node | string | null)[]) => h('div', { class: 'calc-passo' }, h('div', { class: 'calc-num' }, num), h('div', null, h('strong', null, titulo), ...corpo));
    e.corpo.append(
      passo('1', 'Juros e multa de cada título (calculados até hoje)',
        h('p', { class: 'ajuda' }, 'Juros = valor original × taxa de juros ao dia do título (vem do ERP) × dias de atraso. A multa é o valor fixo do título no ERP, cobrada uma vez quando atrasa.'),
        h('table', { class: 'tabela' },
          h('thead', null, h('tr', null, h('th', null, 'Título'), h('th', { class: 'd' }, 'Original'), h('th', { class: 'd' }, 'Taxa ao dia'), h('th', { class: 'c' }, 'Dias'), h('th', null, 'Conta dos juros'), h('th', { class: 'd' }, 'Juros'), h('th', { class: 'd' }, 'Multa'), h('th', { class: 'd' }, 'Atualizado'))),
          h('tbody', null, ...ts.map((t) => h('tr', null, h('td', null, docEl(t.documento)), h('td', { class: 'd' }, moeda(t.valor)),
            h('td', { class: 'd' }, taxaDe(t) !== null ? pct(taxaDe(t)!) : '-'), h('td', { class: 'c' }, String(t.dias)),
            h('td', { class: 'cinza' }, taxaDe(t) !== null && t.dias > 0 ? `${moeda(t.valor)} × ${pct(taxaDe(t)!)} × ${t.dias} dias` : '-'),
            h('td', { class: 'd' }, moeda(t.juros)), h('td', { class: 'd' }, moeda(t.multa)), h('td', { class: 'd' }, h('strong', null, moeda(t.valor + t.juros + t.multa))))),
            h('tr', { class: 'calc-tot' }, h('td', null, 'Total'), h('td', { class: 'd' }, moeda(orig)), h('td'), h('td'), h('td'), h('td', { class: 'd' }, moeda(jur)), h('td', { class: 'd' }, moeda(mul)), h('td', { class: 'd' }, moeda(r.atualizado)))))),
      passo('2', 'Descontos',
        h('p', null, `Juros: ${moeda(jur)} × ${pct(dJv)} = ${moeda(jur * dJv / 100)}`), h('p', null, `Multa: ${moeda(mul)} × ${pct(dMv)} = ${moeda(mul * dMv / 100)}`),
        h('p', null, `Valor original: ${moeda(orig)} × ${pct(dPv)} = ${moeda(orig * dPv / 100)}`),
        h('p', null, h('strong', null, `Desconto total: ${moeda(r.desconto)}`)),
        h('p', { class: 'ajuda' }, `Limites sem aprovação: até ${pctTxt(p.maxDescJuros)} nos juros, ${pctTxt(p.maxDescMulta)} na multa e ${pctTxt(p.maxDescPrincipal)} no original (Configurações → Promessas e acordos). Acima disso, o acordo vai para o supervisor aprovar.`)),
      passo('3', 'Valor do acordo', h('p', null, `${moeda(r.atualizado)} (atualizado) − ${moeda(r.desconto)} (desconto) = `, h('strong', null, moeda(r.valorAcordo)))),
      passo('4', 'Entrada e parcelas',
        h('p', null, ent > 0 ? `Entrada: ${moeda(ent)}. Saldo para parcelar: ${moeda(r.valorAcordo)} − ${moeda(ent)} = ${moeda(r.saldo)}.` : `Sem entrada. Saldo para parcelar: ${moeda(r.saldo)}.`),
        n === 0 ? h('p', null, 'À vista: o cliente paga o valor do acordo de uma vez.')
          : tx > 0 ? h('div', null,
              h('p', null, `${n} parcela(s) com juros de ${pctTxt(tx)} ao mês, pela Tabela Price (parcelas iguais, juros compostos sobre o saldo):`),
              h('p', { class: 'calc-formula' }, `parcela = saldo × i ÷ (1 − (1 + i)^−n) = ${moeda(r.saldo)} × ${pct(tx)} ÷ (1 − (1 + ${pct(tx)})^−${n}) = ${moeda(r.valorParcela)}`),
              h('p', null, `Total a pagar: ${ent > 0 ? `${moeda(ent)} + ` : ''}${n} × ${moeda(r.valorParcela)} = `, h('strong', null, moeda(r.totalPagar)), ` (${moeda(r.totalPagar - r.valorAcordo)} de juros do parcelamento).`))
            : h('p', null, `${n} parcela(s) sem juros: ${moeda(r.saldo)} ÷ ${n} = ${moeda(r.valorParcela)}${n > 1 ? ' (a última acerta os centavos)' : ''}. Total a pagar: `, h('strong', null, moeda(r.totalPagar)), '.')),
      h('div', { class: 'calc-obs' },
        h('strong', null, 'Importante: '),
        'os juros dos títulos são calculados até hoje e o valor do acordo fica fixo: as parcelas não mudam até o vencimento delas. ',
        tx > 0 ? `O parcelamento tem juros de ${pctTxt(tx)} ao mês, definidos pela supervisão.` : 'O parcelamento está sem juros (taxa 0% ao mês em Configurações → Promessas e acordos). Mesmo que a primeira parcela vença daqui a algumas semanas, o valor não aumenta.',
        ' Se uma parcela atrasar além do prazo de tolerância, o acordo é marcado como quebrado e a cobrança volta a considerar os títulos originais, com juros desde o vencimento.'));
    e.rodape.append(h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => e.fechar() }, 'Entendi'));
  }
  recalcular();
}
