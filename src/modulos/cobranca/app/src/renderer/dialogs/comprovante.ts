// Comprovantes de pagamento: anexar (operador), ver e conferir (supervisor).
import type { CanalPagamento, ClientePainel, Comprovante, StatusComprovante, Titulo } from '../../shared/types.js';
import { chamar } from '../api.js';
import { estado } from '../app.js';
import { anexar, baixarCsv, card, comEspera, confirmar, docTela, h, hojeBR, imprimir, inteiro, limpar, mascaraData, modal, moeda, perguntar, secao, selecao, tabela, toast } from '../ui.js';

const ROT: Record<StatusComprovante, [string, string]> = {
  AGUARDANDO: ['Aguardando baixa', 'st-aviso'],
  BAIXADO: ['Baixado no ERP', 'st-ok'],
  SEM_BAIXA: ['Sem baixa no prazo', 'st-erro'],
  COBRAR: ['Voltou a cobrar', 'st-erro'],
};
const ORIGEM: Record<Comprovante['origem'], [string, string]> = {
  COMPROVANTE: ['📎 Comprovante', ''], EXTRATO: ['🏦 Conferido no extrato', 'o-extrato'], PIX: ['PIX do sistema', 'o-pix'], RETORNO: ['Retorno do banco', 'o-retorno'],
};
const origemEl = (x: Comprovante) => h('span', { class: `jp-origem ${ORIGEM[x.origem ?? 'COMPROVANTE'][1]}`, title: x.origem === 'RETORNO' ? 'Conta no Recuperado só se foi pago em atraso e um operador cobrou antes' : '' }, ORIGEM[x.origem ?? 'COMPROVANTE'][0]);
/** soma da composição dos títulos (null = lançamento antigo, sem a composição gravada) */
const compo = (x: Comprovante) => {
  const com = x.documentos.filter((d) => d.original !== null && d.original !== undefined);
  if (!com.length) return null;
  const s = (f: (d: Comprovante['documentos'][number]) => number) => com.reduce((a, d) => a + f(d), 0);
  // pagamento parcial: o que entrou de fato (juros, multa e principal abatido) e o saldo que fica
  const parc = (d: Comprovante['documentos'][number]) => d.pagoPrincipal !== null && d.pagoPrincipal !== undefined;
  return { original: s((d) => (parc(d) ? d.pagoPrincipal ?? 0 : d.original ?? 0)), juros: s((d) => (parc(d) ? d.pagoJuros ?? 0 : d.juros ?? 0)), multa: s((d) => (parc(d) ? d.pagoMulta ?? 0 : d.multa ?? 0)),
    saldo: com.some(parc) ? s((d) => d.saldo ?? 0) : null };
};
/** pagamento confirmado pelo supervisor e ainda não baixado: sem prazo, não volta para a cobrança, vai para "Baixar contas a receber" */
const confirmado = (x: Comprovante) => x.status === 'AGUARDANDO' && !!x.confirmadoEm;
/** conciliado com o extrato (OFX) mas ninguém confirmou ainda: não volta para a cobrança, mas falta confirmar para ir para a baixa */
const soConciliado = (x: Comprovante) => x.status === 'AGUARDANDO' && !x.confirmadoEm && !!x.conciliadoEm;
/** situação para mostrar */
const situacao = (x: Comprovante): [string, string] => confirmado(x) ? ['Falta baixar no ERP', 'st-azul']
  : soConciliado(x) ? ['Conciliado · falta confirmar', 'st-aviso'] : ROT[x.status];
const tamanho = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
/** Por onde o cliente avisou do pagamento (vira a ocorrência no histórico). */
export const ROT_CANAL: Record<CanalPagamento, string> = {
  LIGACAO: '📞 Ligação', WHATSAPP: '💬 WhatsApp', EMAIL: '✉ E-mail',
  COMPROVANTE: '📎 Só mandou o comprovante', EXTRATO: '🏦 Ninguém avisou: conferi no extrato',
};
const numBR = (s: string) => { const v = Number(String(s).replace(/\s|R\$/g, '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) ? v : NaN; };

/** Lê o arquivo; imagem grande é reduzida (até 1800 px, JPEG) para não pesar o banco. */
async function prepararArquivo(f: File): Promise<{ nome: string; tipo: string; base64: string; previa: string; bytes: number }> {
  const lerUrl = (b: Blob) => new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => erro(new Error('Não foi possível ler o arquivo.')); r.readAsDataURL(b); });
  const ehPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  if (!ehPdf && !f.type.startsWith('image/')) throw new Error('Anexe uma imagem (foto ou print) ou um PDF.');
  if (ehPdf) {
    if (f.size > 6 * 1024 * 1024) throw new Error('PDF grande demais (máximo 6 MB).');
    const url = await lerUrl(f);
    return { nome: f.name || 'comprovante.pdf', tipo: 'application/pdf', base64: url.split(',')[1], previa: '', bytes: f.size };
  }
  const url = await lerUrl(f);
  const img = await new Promise<HTMLImageElement>((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => erro(new Error('Imagem inválida.')); i.src = url; });
  const max = 1800;
  const esc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  if (esc === 1 && f.size <= 700 * 1024) return { nome: f.name || 'comprovante.png', tipo: f.type || 'image/png', base64: url.split(',')[1], previa: url, bytes: f.size };
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.naturalWidth * esc); cv.height = Math.round(img.naturalHeight * esc);
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(img, 0, 0, cv.width, cv.height);
  const jpg = cv.toDataURL('image/jpeg', 0.85);
  const b64 = jpg.split(',')[1];
  return { nome: (f.name || 'comprovante').replace(/\.[a-z0-9]+$/i, '') + '.jpg', tipo: 'image/jpeg', base64: b64, previa: jpg, bytes: Math.round(b64.length * 0.75) };
}

/** Operador: "Já pagou". Anexa o comprovante, ou informa que conferiu no extrato (sem arquivo), e marca os títulos
 *  como pagos, aguardando baixa no ERP. */
export async function anexarComprovante(c: ClientePainel, marcados: string[], aoAnexar?: (msg: string, valor: number | null, extrato?: { meio: string; data: string }, info?: { documentos: string[]; canal: CanalPagamento }) => void): Promise<void> {
  const titulos = c.titulos.filter((t) => !t.comprovante && !t.pixPago);
  if (!titulos.length) { toast('Todos os títulos deste cliente já estão como pagos, aguardando baixa.', 'info'); return; }
  const m = modal(`Já pagou · ${c.nome}`, { largura: '820px' });
  const limites = await chamar<{ jurosMax: number; multaMax: number; origMax: number; extratoConferir: number }>('comp:limites').catch(() => null);
  // duas formas: com o comprovante do cliente ou conferido no extrato da empresa
  let porExtrato = false;
  const abaArq = h('button', { type: 'button', class: 'jp-aba ativa' }, h('strong', null, '📎 Tenho o comprovante'), h('small', null, 'O cliente mandou foto, print ou PDF'));
  const abaExt = h('button', { type: 'button', class: 'jp-aba' }, h('strong', null, '🏦 Conferi no extrato'), h('small', null, 'Sem comprovante: o pagamento já aparece na conta da empresa'));
  // obrigatório: por onde o cliente avisou. O "já pagou" grava junto a ocorrência no histórico
  let canal: CanalPagamento | '' = '';
  const canaisArq: CanalPagamento[] = ['LIGACAO', 'WHATSAPP', 'EMAIL', 'COMPROVANTE'];
  const canaisExt: CanalPagamento[] = ['LIGACAO', 'WHATSAPP', 'EMAIL', 'EXTRATO'];
  const chipsCanal = h('div', { class: 'jp-canais', role: 'radiogroup', 'aria-label': 'Como o cliente avisou do pagamento' });
  const desenharCanais = () => {
    const lista = porExtrato ? canaisExt : canaisArq;
    if (canal && !lista.includes(canal)) canal = '';
    limpar(chipsCanal).append(...lista.map((k) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(canal === k),
      class: `chip${canal === k ? ' ativo' : ''}`, onclick: () => { canal = k; blocoCanal.classList.remove('jp-canal-falta'); desenharCanais(); } }, ROT_CANAL[k])));
  };
  const blocoCanal = h('div', { class: 'jp-canal' },
    h('span', { class: 'rot-rot' }, 'Como o cliente avisou do pagamento? *'), chipsCanal,
    h('small', { class: 'cinza' }, 'Fica registrado no histórico do cliente como ocorrência, em seu nome. Não precisa registrar de novo.'));
  const meio = selecao(['PIX', 'TED', 'DEPÓSITO', 'BOLETO', 'OUTRO'], 'PIX');
  const ident = h('input', { class: 'campo', maxlength: 80, placeholder: 'ID do PIX, nome do pagador, final da conta (obrigatório nos valores maiores)' }) as HTMLInputElement;
  const blocoExt = h('div', { class: 'comp-campos', hidden: true },
    h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'Como pagou'), meio),
    h('label', { class: 'rot-campo comp-obs' }, h('span', { class: 'rot-rot' }, 'Identificação no extrato'), ident));
  let arquivo: Awaited<ReturnType<typeof prepararArquivo>> | null = null;
  const escolher = h('input', { type: 'file', accept: 'image/*,application/pdf,.pdf', hidden: true }) as HTMLInputElement;
  const previa = h('div', { class: 'comp-previa' });
  const zona = h('div', { class: 'comp-zona', tabindex: '0', role: 'button', 'aria-label': 'Escolher o arquivo do comprovante' },
    h('strong', null, 'Arraste o comprovante aqui'),
    h('span', null, 'ou cole com Ctrl+V (print do WhatsApp) ou clique para escolher. Foto, print ou PDF, até 6 MB.'));
  const mostrarArquivo = () => {
    if (!arquivo) { limpar(previa); zona.hidden = porExtrato; return; }
    zona.hidden = true;
    anexar(limpar(previa),
      arquivo.previa ? h('img', { src: arquivo.previa, alt: 'Comprovante' }) : h('div', { class: 'comp-pdf' }, 'PDF'),
      h('div', { class: 'comp-arq' }, h('strong', null, arquivo.nome), h('span', { class: 'cinza' }, tamanho(arquivo.bytes)),
        h('button', { class: 'btn btn-mini', type: 'button', onclick: () => { arquivo = null; mostrarArquivo(); } }, 'Trocar arquivo')));
  };
  const usar = async (f: File | null | undefined) => {
    if (!f) return;
    try { arquivo = await prepararArquivo(f); mostrarArquivo(); }
    catch (e) { toast((e as Error).message, 'erro'); }
  };
  zona.addEventListener('click', () => escolher.click());
  zona.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); escolher.click(); } });
  escolher.addEventListener('change', () => void usar(escolher.files?.[0]));
  m.fundo.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('alvo'); });
  m.fundo.addEventListener('dragleave', () => zona.classList.remove('alvo'));
  m.fundo.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('alvo'); void usar(e.dataTransfer?.files?.[0]); });
  const colar = (e: ClipboardEvent) => {
    const it = [...(e.clipboardData?.items ?? [])].find((x) => x.kind === 'file');
    if (it) { e.preventDefault(); void usar(it.getAsFile()); }
  };
  document.addEventListener('paste', colar);
  m.aoFechar(() => document.removeEventListener('paste', colar));

  // títulos: já vêm marcados os que estavam marcados no painel (ou os vencidos)
  const pre = new Set(marcados.length ? marcados : titulos.filter((t) => t.dias > 0).map((t) => t.documento));
  const valor = h('input', { class: 'campo', inputmode: 'decimal', placeholder: '0,00' }) as HTMLInputElement;
  let valorMexido = false;
  valor.addEventListener('input', () => { valorMexido = true; });
  // cada título: original + juros + multa = total. Juros e multa podem ser mexidos ou isentados (o Contas a Receber
  // do ERP tem um campo só para juros + multa na baixa: a lista mostra a soma pronta para quem baixa)
  const fmt = (v: number) => v.toFixed(2).replace('.', ',');
  const data = h('input', { class: 'campo', placeholder: 'dd/mm/aaaa', value: hojeBR(), maxlength: 10 }) as HTMLInputElement;
  const isentarMulta = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const isentarJuros = h('input', { type: 'checkbox' }) as HTMLInputElement;
  /** juros até a data do pagamento informada (proporcional ao que o sistema calculou para hoje) */
  const jurosNaData = (t: Titulo): number => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(data.value.trim());
    if (!m) return t.juros;
    const pago = new Date(+m[3], +m[2] - 1, +m[1]);
    const venc = new Date(`${t.vencimento}T00:00:00`);
    const dias = Math.max(0, Math.round((pago.getTime() - venc.getTime()) / 86400000));
    if (!dias) return 0;
    // mesma conta da tela: pago hoje = os juros do título; outra data = proporcional aos dias de atraso
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const diasHoje = Math.round((hoje.getTime() - venc.getTime()) / 86400000);
    if (dias === diasHoje || diasHoje <= 0) return t.juros;
    return Math.round((t.juros / diasHoje) * dias * 100) / 100;
  };
  const multaNaData = (t: Titulo): number => (jurosNaData(t) > 0 || t.dias > 0 ? t.multa : 0);
  const chks = titulos.map((t) => {
    const el = h('input', { type: 'checkbox', checked: pre.has(t.documento) }) as HTMLInputElement;
    const juros = h('input', { class: 'campo comp-num', inputmode: 'decimal', title: 'Juros cobrados deste título (pode mudar ou zerar)' }) as HTMLInputElement;
    const multa = h('input', { class: 'campo comp-num', inputmode: 'decimal', title: 'Multa cobrada deste título (pode mudar ou zerar)' }) as HTMLInputElement;
    const total = h('strong', { class: 'comp-tit-v' });
    return { t, el, juros, multa, total, mexido: false };
  });
  const totalEl = h('strong');
  const jmEl = h('span', { class: 'cinza' });
  const lerNum = (i: HTMLInputElement) => { const v = numBR(i.value || '0'); return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0; };
  // isentar vale só para os títulos marcados; os desmarcados ficam com o valor calculado
  const preencherUm = (x: typeof chks[number]) => {
    x.juros.value = fmt(x.el.checked && isentarJuros.checked ? 0 : jurosNaData(x.t));
    x.multa.value = fmt(x.el.checked && isentarMulta.checked ? 0 : multaNaData(x.t));
  };
  const preencher = () => {
    for (const x of chks) if (!x.mexido) preencherUm(x);
    somar();
  };
  // ---- pagamento menor que o total: parcial (com a divisão em juros, multa e principal) ou quitação com desconto
  type Divisao = { documento: string; pj: number; pm: number; pp: number; saldo: number };
  const tipoParcial = h('input', { type: 'radio', name: 'jp-tipo', value: 'PARCIAL' }) as HTMLInputElement;
  const tipoQuitar = h('input', { type: 'radio', name: 'jp-tipo', value: 'QUITAR' }) as HTMLInputElement;
  const regra = h('select', { class: 'campo', style: 'width:auto' },
    h('option', { value: 'ENCARGOS' }, 'Juros e multa primeiro, depois o principal (padrão)'),
    h('option', { value: 'PROPORCIONAL' }, 'Proporcional (combinado com o cliente)')) as HTMLSelectElement;
  const tabDiv = h('div');
  const blocoRegra = h('div', { class: 'jp-div-regra' }, h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'Como abater'), regra), tabDiv);
  const avisoQuitar = h('p', { class: 'ajuda' }, 'A diferença é desconto no valor original: os títulos param de ser cobrados. Acima do limite de desconto, precisa do supervisor.');
  const resumoDiv = h('div', { class: 'jp-div-cab' });
  const caixaDiv = h('div', { class: 'jp-divisao', hidden: true }, resumoDiv,
    h('div', { class: 'jp-div-tipos' },
      h('label', { class: 'auto-liga' }, tipoParcial, h('span', null, h('strong', null, 'Pagamento parcial'), ' · continua cobrando o saldo')),
      h('label', { class: 'auto-liga' }, tipoQuitar, h('span', null, h('strong', null, 'Quitar assim mesmo'), ' · a diferença foi negociada'))),
    blocoRegra, avisoQuitar);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const dividir = (v: number): Divisao[] => {
    const itens = chks.filter((x) => x.el.checked).map((x) => ({ x, j: lerNum(x.juros), m: lerNum(x.multa), p: x.t.valor }))
      .sort((a, b) => a.x.t.vencimento.localeCompare(b.x.t.vencimento));
    const out = itens.map((i) => ({ documento: i.x.t.documento, pj: 0, pm: 0, pp: 0, saldo: 0, i }));
    if (regra.value === 'PROPORCIONAL') {
      const tot = itens.reduce((a, i) => a + i.j + i.m + i.p, 0);
      const f = tot > 0 ? Math.min(1, v / tot) : 0;
      let resto = r2(v);
      out.forEach((o, k) => { o.pj = r2(o.i.j * f); o.pm = r2(o.i.m * f); o.pp = r2(o.i.p * f); resto = r2(resto - o.pj - o.pm - o.pp); if (k === out.length - 1 && Math.abs(resto) < 0.05) o.pp = r2(o.pp + resto); });
    } else {
      let r = r2(v);
      for (const o of out) { o.pj = r2(Math.min(r, o.i.j)); r = r2(r - o.pj); o.pm = r2(Math.min(r, o.i.m)); r = r2(r - o.pm); }   // encargos de todos primeiro
      for (const o of out) { o.pp = r2(Math.min(r, o.i.p)); r = r2(r - o.pp); }                                                     // depois o principal, do mais antigo
    }
    return out.map((o) => ({ documento: o.documento, pj: o.pj, pm: o.pm, pp: o.pp, saldo: r2(o.i.p - o.pp + o.i.j - o.pj + o.i.m - o.pm) }));
  };
  const atualizarDiv = () => {
    const tot = chks.filter((x) => x.el.checked).reduce((a, x) => a + x.t.valor + lerNum(x.juros) + lerNum(x.multa), 0);
    const v = valor.value.trim() ? numBR(valor.value) : NaN;
    const menor = Number.isFinite(v) && v > 0 && v + 0.01 < tot;
    caixaDiv.hidden = !menor;
    if (!menor) return;
    resumoDiv.textContent = `Recebeu ${moeda(v)} de ${moeda(tot)}: faltam ${moeda(tot - v)}. O que aconteceu?`;
    blocoRegra.hidden = !tipoParcial.checked; avisoQuitar.hidden = !tipoQuitar.checked;
    if (!tipoParcial.checked) return;
    const d = dividir(v);
    const soma = (k: 'pj' | 'pm' | 'pp' | 'saldo') => d.reduce((a, x) => a + x[k], 0);
    while (tabDiv.firstChild) tabDiv.removeChild(tabDiv.firstChild);
    tabDiv.append(h('table', { class: 'tabela jp-div-tab' },
      h('thead', null, h('tr', null, h('th', null, 'Título'), h('th', { class: 'd' }, 'Juros pagos'), h('th', { class: 'd' }, 'Multa paga'), h('th', { class: 'd' }, 'Principal abatido'), h('th', { class: 'd' }, 'Recebido'), h('th', { class: 'd' }, 'Saldo que fica'))),
      h('tbody', null, ...d.map((x) => h('tr', null, h('td', null, docTela(x.documento)), h('td', { class: 'd' }, moeda(x.pj)), h('td', { class: 'd' }, moeda(x.pm)), h('td', { class: 'd' }, moeda(x.pp)), h('td', { class: 'd' }, moeda(x.pj + x.pm + x.pp)), h('td', { class: 'd' }, h('strong', null, moeda(x.saldo))))),
        d.length > 1 ? h('tr', { class: 'jp-div-tot' }, h('td', null, 'Total'), h('td', { class: 'd' }, moeda(soma('pj'))), h('td', { class: 'd' }, moeda(soma('pm'))), h('td', { class: 'd' }, moeda(soma('pp'))), h('td', { class: 'd' }, moeda(soma('pj') + soma('pm') + soma('pp'))), h('td', { class: 'd' }, h('strong', null, moeda(soma('saldo'))))) : null)),
      h('p', { class: 'ajuda' }, `Na baixa parcial do ERP: recebido ${moeda(v)}, sendo ${moeda(soma('pj') + soma('pm'))} de juros + multa e ${moeda(soma('pp'))} de principal. O saldo volta a ter juros a partir de agora; a multa já paga não é cobrada de novo.`));
  };
  for (const e of [tipoParcial, tipoQuitar, regra]) e.addEventListener('change', atualizarDiv);
  valor.addEventListener('input', atualizarDiv);
  const somar = () => {
    let tot = 0, jm = 0;
    for (const x of chks) {
      const j = lerNum(x.juros), mu = lerNum(x.multa);
      x.total.textContent = moeda(x.t.valor + j + mu);
      x.juros.disabled = x.multa.disabled = !x.el.checked;
      if (x.el.checked) { tot += x.t.valor + j + mu; jm += j + mu; }
    }
    totalEl.textContent = moeda(tot);
    jmEl.textContent = jm ? ` (juros + multa: ${moeda(jm)})` : ' (sem juros e multa)';
    if (!valorMexido) valor.value = tot ? fmt(tot) : '';
    atualizarDiv();
  };
  // marcar/desmarcar todos
  const todos = h('input', { type: 'checkbox', title: 'Marcar ou desmarcar todos os títulos' }) as HTMLInputElement;
  const atualizarTodos = () => { const n = chks.filter((x) => x.el.checked).length; todos.checked = n === chks.length && n > 0; todos.indeterminate = n > 0 && n < chks.length; };
  todos.addEventListener('change', () => { for (const x of chks) { x.el.checked = todos.checked; if (!x.mexido) preencherUm(x); } somar(); atualizarTodos(); });
  atualizarTodos();
  for (const x of chks) {
    x.el.addEventListener('change', atualizarTodos);
    x.el.addEventListener('change', () => { if (!x.mexido) preencherUm(x); somar(); });
    for (const i of [x.juros, x.multa]) i.addEventListener('input', () => { x.mexido = true; somar(); });
  }
  isentarMulta.addEventListener('change', () => { chks.forEach((x) => { if (x.el.checked) x.mexido = false; }); preencher(); });
  isentarJuros.addEventListener('change', () => { chks.forEach((x) => { if (x.el.checked) x.mexido = false; }); preencher(); });
  data.addEventListener('change', preencher);
  data.addEventListener('blur', preencher);
  preencher();
  desenharCanais();
  const obs = h('input', { class: 'campo', maxlength: 300, placeholder: 'Ex.: pagou pelo Banco do Brasil, mandou pelo WhatsApp' }) as HTMLInputElement;
  const btnOk = h('button', { class: 'btn btn-verde' }, 'Anexar e marcar como pago') as HTMLButtonElement;
  const trocar = (ext: boolean) => {
    porExtrato = ext;
    abaArq.classList.toggle('ativa', !ext); abaExt.classList.toggle('ativa', ext);
    zona.hidden = ext || !!arquivo; previa.hidden = ext; blocoExt.hidden = !ext;
    btnOk.textContent = ext ? 'Marcar como pago (conferido no extrato)' : 'Anexar e marcar como pago';
    valor.placeholder = ext ? 'valor do extrato' : '0,00';
    desenharCanais();
  };
  abaArq.addEventListener('click', () => trocar(false));
  abaExt.addEventListener('click', () => trocar(true));
  m.corpo.append(
    h('div', { class: 'jp-abas' }, abaArq, abaExt),
    blocoCanal,
    zona, escolher, previa, blocoExt,
    secao('Títulos que o cliente pagou'),
    h('div', { class: 'comp-isentar' },
      h('label', { class: 'auto-liga' }, isentarMulta, h('span', null, 'Isentar a multa')),
      h('label', { class: 'auto-liga' }, isentarJuros, h('span', null, 'Isentar os juros')),
      h('span', { class: 'cinza' }, 'Isentar vale só para os títulos marcados. Juros e multa são calculados até a data do pagamento; dá para mudar o valor de cada título.')),
    h('div', { class: 'comp-titulos comp-titulos-jm' },
      h('div', { class: 'comp-tit comp-tit-cab' }, todos, h('span', null, 'Título'), h('span', null, 'Original'), h('span', null, 'Juros'), h('span', null, 'Multa'), h('span', null, 'Total')),
      chks.map(({ t, el, juros, multa, total }) => h('div', { class: 'comp-tit' }, el,
        h('span', null, h('strong', null, docTela(t.documento)), h('small', { class: 'cinza', style: 'display:block' }, `venc. ${t.vencimento.split('-').reverse().join('/')}${t.dias > 0 ? ` · ${t.dias} dias de atraso` : ''}`)),
        h('span', { class: 'comp-tit-o' }, moeda(t.valor)), juros, multa, total))),
    h('div', { class: 'comp-tot' }, 'Total marcado: ', totalEl, jmEl),
    h('div', { class: 'comp-campos' },
      h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'Valor pago (R$)'), valor),
      h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'Data do pagamento'), data),
      h('label', { class: 'rot-campo comp-obs' }, h('span', { class: 'rot-rot' }, 'Observação'), obs)),
    caixaDiv,
    h('p', { class: 'ajuda' }, 'Os títulos marcados ficam apagados na fila e param de ser cobrados (tarefas e régua automática) e entram na lista Pagos, aguardando baixa da supervisão, que vai para quem faz a baixa no ERP. Se não baixar no prazo, voltam a ser cobrados e o supervisor é avisado.'));
  btnOk.addEventListener('click', async () => {
      if (!canal) { toast('Escolha como o cliente avisou do pagamento (ligação, WhatsApp, e-mail...).', 'erro'); blocoCanal.scrollIntoView({ block: 'center' }); blocoCanal.classList.add('jp-canal-falta'); return; }
      if (!porExtrato && !arquivo) { toast('Anexe o comprovante (arraste, cole ou escolha o arquivo), ou use "Conferi no extrato".', 'erro'); return; }
      if (porExtrato && !valor.value.trim()) { toast('Informe o valor que aparece no extrato.', 'erro'); valor.focus(); return; }
      if (porExtrato && !data.value.trim()) { toast('Informe a data do pagamento que aparece no extrato.', 'erro'); data.focus(); return; }
      const docs = chks.filter((x) => x.el.checked).map((x) => {
        const j = lerNum(x.juros), mu = lerNum(x.multa);
        return { documento: x.t.documento, valor: Math.round((x.t.valor + j + mu) * 100) / 100, original: x.t.valor, juros: j, multa: mu,
          jurosCalc: Math.round(jurosNaData(x.t) * 100) / 100, multaCalc: Math.round(multaNaData(x.t) * 100) / 100,
          vencimento: x.t.vencimento, vendedor: String(x.t.vendedor ?? ''), parcela: String(x.t.parcela ?? '') };
      });
      if (!docs.length) { toast('Marque os títulos que o cliente pagou.', 'erro'); return; }
      const v = valor.value.trim() ? numBR(valor.value) : null;
      if (v !== null && (Number.isNaN(v) || v <= 0)) { toast('Valor pago inválido.', 'erro'); valor.focus(); return; }
      const tot = docs.reduce((a, d) => a + d.valor, 0);
      const lim = limites ?? { jurosMax: 100, multaMax: 100, origMax: 0, extratoConferir: 3000 };
      if (porExtrato && (v ?? 0) >= lim.extratoConferir && !ident.value.trim()) { toast(`A partir de ${moeda(lim.extratoConferir)}, informe a identificação no extrato (ID do PIX, nome do pagador).`, 'erro'); ident.focus(); return; }
      // pagou menos que o total: parcial (os títulos continuam sendo cobrados pelo saldo) ou quita assim mesmo
      let parcial = false;
      if (v !== null && v + 0.01 < tot) {
        if (!tipoParcial.checked && !tipoQuitar.checked) { toast('O valor é menor que o total: escolha "Pagamento parcial" ou "Quitar assim mesmo".', 'erro'); caixaDiv.scrollIntoView({ block: 'center' }); return; }
        parcial = tipoParcial.checked;
        if (parcial) {
          const d = new Map(dividir(v).map((x) => [x.documento, x]));
          for (const doc of docs) { const x = d.get(doc.documento); if (x) Object.assign(doc, { pagoJuros: x.pj, pagoMulta: x.pm, pagoPrincipal: x.pp, saldo: x.saldo }); }
        }
      }
      // alçada: isenção de juros/multa ou desconto na quitação acima do limite do acordo: aprovação do supervisor
      let senhaSupervisor = '';
      let pedirAprovacao = false;
      const acima = docs.filter((d) => (d.jurosCalc > 0 && ((d.jurosCalc - d.juros) / d.jurosCalc) * 100 > lim.jurosMax + 0.01) || (d.multaCalc > 0 && ((d.multaCalc - d.multa) / d.multaCalc) * 100 > lim.multaMax + 0.01));
      const somaOrig = docs.reduce((a, d) => a + d.original, 0);
      const descQuit = !parcial && v !== null && v + 0.01 < tot ? tot - v : 0;
      const quitAcima = descQuit > 0 && somaOrig > 0 && (descQuit / somaOrig) * 100 > lim.origMax + 0.01;
      if ((acima.length || quitAcima) && !estado.sessao?.ehSupervisor) {
        const motivo = [acima.length ? `a isenção passa do limite (até ${lim.jurosMax}% nos juros e ${lim.multaMax}% na multa) em ${acima.length} título(s)` : '', quitAcima ? `a quitação dá ${moeda(descQuit)} de desconto no valor original (limite ${lim.origMax}%)` : ''].filter(Boolean).join(' e ');
        const e = await escolherOpcao(`Precisa do supervisor: ${motivo}.`, 'Acima do limite', [
          ['APROVACAO', 'Pedir aprovação do supervisor', 'Vai para a supervisão aprovar. Até aprovar, os títulos continuam na cobrança'],
          ['SENHA', 'O supervisor digita a senha aqui', 'Para quando ele está do seu lado'],
        ]);
        if (!e) return;
        if (e === 'APROVACAO') pedirAprovacao = true;
        else {
          const sen = await perguntar('Senha do SUPERVISOR:', 'Autorizar', '', true);
          if (sen === null) return;
          senhaSupervisor = sen;
        }
      }
      const r = await comEspera(() => chamar<string>('comp:anexar', porExtrato ? {
        codigo: c.codigo, cliente: c.nome, documentos: docs, valor: v, dataPagamento: data.value.trim(), obs: obs.value.trim(),
        nomeArquivo: '', tipo: '', base64: '', semArquivo: true, meio: meio.value, identificacao: ident.value.trim(), senhaSupervisor, parcial, pedirAprovacao, regraParcial: regra.value, canal,
      } : {
        codigo: c.codigo, cliente: c.nome, documentos: docs, valor: v, dataPagamento: data.value.trim(), obs: obs.value.trim(),
        nomeArquivo: arquivo!.nome, tipo: arquivo!.tipo, base64: arquivo!.base64, senhaSupervisor, parcial, pedirAprovacao, regraParcial: regra.value, canal,
      }), porExtrato ? 'Registrando o pagamento...' : 'Guardando o comprovante...');
      if (!r) return;
      toast(r, 'ok', 6000);
      m.fechar();
      aoAnexar?.(r, v, porExtrato ? { meio: meio.value, data: data.value.trim() } : undefined, { documentos: docs.map((d) => d.documento), canal });
  });
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), btnOk);
}

/** Pergunta com opções (cada uma com uma explicação). Devolve a chave escolhida ou null. */
function escolherOpcao(msg: string, titulo: string, opcoes: [string, string, string][]): Promise<string | null> {
  return new Promise((resolve) => {
    let r: string | null = null;
    const m = modal(titulo, { largura: '520px', ajuda: false });
    m.corpo.append(h('p', null, msg), ...opcoes.map(([k, rot, exp]) => h('button', { class: 'jp-aba', style: 'display:block;width:100%;margin-bottom:8px', onclick: () => { r = k; m.fechar(); } }, h('strong', null, rot), h('small', null, exp))));
    m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Voltar'));
    m.aoFechar(() => resolve(r));
  });
}

/** Abre o arquivo do comprovante: imagem na tela; PDF é baixado para abrir no leitor. */
export async function verComprovante(id: number, titulo = 'Comprovante'): Promise<void> {
  const a = await comEspera(() => chamar<{ nome: string; tipo: string; base64: string }>('comp:arquivo', id), 'Abrindo o comprovante...');
  if (!a) return;
  if (a.tipo === 'application/pdf') {
    const bin = Uint8Array.from(atob(a.base64), (ch) => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bin], { type: 'application/pdf' }));
    const link = h('a', { href: url, download: a.nome.endsWith('.pdf') ? a.nome : `${a.nome}.pdf` }) as HTMLAnchorElement;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    toast('O PDF foi baixado: abra pela barra de downloads ou pela pasta Downloads.', 'info', 6000);
    return;
  }
  const m = modal(titulo, { largura: '900px' });
  const src = `data:${a.tipo};base64,${a.base64}`;
  m.corpo.append(h('div', { class: 'comp-ver' }, h('img', { src, alt: 'Comprovante de pagamento' })));
  m.rodape.append(
    h('a', { class: 'btn', href: src, download: a.nome }, 'Baixar'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
}

// ============================================================ supervisão: relatório
export async function telaComprovantes(): Promise<void> {
  const m = modal('Pagos, aguardando baixa no ERP', { largura: 'min(1400px, 98vw)' });
  const st = selecao(['TODOS', 'AGUARDANDO', 'SEM_BAIXA', 'BAIXADO', 'COBRAR'], 'AGUARDANDO');
  const nomes: Record<string, string> = { SEM_BAIXA: 'Sem baixa no prazo', AGUARDANDO: 'Aguardando baixa', BAIXADO: 'Baixados no ERP', COBRAR: 'Voltaram a cobrar', TODOS: 'Todas as situações' };
  Array.from(st.options).forEach((o) => { o.textContent = nomes[o.value]; });
  const hoje = new Date();
  const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const de = h('input', { class: 'campo', value: ini.toLocaleDateString('pt-BR'), style: 'width:115px', title: 'Anexados a partir de' }) as HTMLInputElement;
  const ate = h('input', { class: 'campo', value: hojeBR(), style: 'width:115px', title: 'Anexados até' }) as HTMLInputElement;
  mascaraData(de); mascaraData(ate);
  const op = selecao([], '', 'Todos os operadores');
  const busca = h('input', { class: 'campo', type: 'search', placeholder: 'Filtrar cliente ou título', style: 'min-width:200px' }) as HTMLInputElement;
  const corpo = h('div');
  let lista: Comprovante[] = [];
  let visiveis: Comprovante[] = [];
  let area: HTMLElement = h('div');
  const opsConhecidos = new Set<string>();
  const soma = (l: Comprovante[]) => l.reduce((a, x) => a + (x.valor ?? 0), 0);
  const desenhar = () => {
    const f = busca.value.trim().toUpperCase();
    visiveis = f ? lista.filter((x) => `${x.codigo} ${x.cliente} ${x.documentos.map((d) => d.documento).join(' ')}`.toUpperCase().includes(f)) : lista;
    const por = (s: StatusComprovante) => visiveis.filter((x) => x.status === s);
    const naoBaixou = [...por('SEM_BAIXA'), ...por('COBRAR')];
    // por operador: quem anexa e quanto realmente baixa no ERP
    const ops = new Map<string, { op: string; n: number; valor: number; baixados: number; aguardando: number; semBaixa: number; cobrar: number; extrato: number; isento: number }>();
    for (const x of visiveis) {
      if (x.id < 0) continue;   // PIX do sistema e retorno do banco não são de operador
      const o = ops.get(x.usuario) ?? { op: x.usuario, n: 0, valor: 0, baixados: 0, aguardando: 0, semBaixa: 0, cobrar: 0, extrato: 0, isento: 0 };
      o.n++; o.valor += x.valor ?? 0;
      if (x.origem === 'EXTRATO') o.extrato++;
      o.isento += (x.descontoQuitacao ?? 0) + x.documentos.reduce((a, d) => a + Math.max(0, (d.jurosCalc ?? 0) - (d.juros ?? d.jurosCalc ?? 0)) + Math.max(0, (d.multaCalc ?? 0) - (d.multa ?? d.multaCalc ?? 0)), 0);
      if (x.status === 'BAIXADO') o.baixados++; else if (x.status === 'AGUARDANDO') o.aguardando++; else if (x.status === 'SEM_BAIXA') o.semBaixa++; else o.cobrar++;
      ops.set(x.usuario, o);
    }
    const linhasOp = [...ops.values()].sort((a, b) => b.n - a.n);
    const tabOps = linhasOp.length ? tabela<typeof linhasOp[number]>([
      { titulo: 'Operador', valor: (o) => o.op },
      { titulo: 'Lançados', classe: 'c', valor: (o) => inteiro(o.n) },
      { titulo: 'Valor informado', classe: 'd', valor: (o) => moeda(o.valor) },
      { titulo: 'Baixados', classe: 'c', valor: (o) => inteiro(o.baixados) },
      { titulo: 'Aguardando', classe: 'c', valor: (o) => inteiro(o.aguardando) },
      { titulo: 'Sem baixa no prazo', classe: 'c', valor: (o) => (o.semBaixa ? h('strong', { style: 'color:#B83B3B' }, inteiro(o.semBaixa)) : '0') },
      { titulo: 'Recusados', classe: 'c', valor: (o) => (o.cobrar ? h('strong', { style: 'color:#B83B3B' }, inteiro(o.cobrar)) : '0') },
      { titulo: 'Sem comprovante', classe: 'c', valor: (o) => h('span', { title: 'Lançados como "Conferi no extrato" (sem arquivo)', style: o.extrato / o.n > 0.5 && o.n >= 4 ? 'color:#B83B3B;font-weight:600' : '' }, `${inteiro(o.extrato)} (${Math.round((o.extrato / o.n) * 100)}%)`) },
      { titulo: 'Juros/multa isentados', classe: 'd', valor: (o) => (o.isento > 0.009 ? h('span', { title: 'Soma do que foi tirado de juros e multa nos lançamentos' }, moeda(o.isento)) : '-') },
      { titulo: 'Confirmados pelo ERP', valor: (o) => {
        const fechados = o.baixados + o.semBaixa + o.cobrar;
        if (!fechados) return h('span', { class: 'cinza', title: 'Nenhum comprovante com resultado ainda (todos aguardando)' }, '-');
        const p = (o.baixados / fechados) * 100;
        return h('span', { title: `${o.baixados} de ${fechados} comprovante(s) com resultado viraram baixa no ERP` }, barraTaxa(p, p >= 90 ? '#1F7A5A' : p >= 70 ? '#B98A12' : '#B83B3B'));
      } },
    ], linhasOp, { classeLinha: (o) => { const f = o.baixados + o.semBaixa + o.cobrar; return f >= 3 && o.baixados / f < 0.9 ? 'linha-clicavel linha-alerta' : 'linha-clicavel'; }, aoClicar: (o) => { op.value = o.op; void carregar(); } }) : h('div', { class: 'vazio' }, 'Nenhum comprovante no período.');
    const tabLista = visiveis.length ? tabela<Comprovante>([
      { titulo: 'Lançado', valor: (x) => h('span', null, x.criadoEm.slice(0, 16), h('br'), h('small', { class: 'cinza' }, x.usuario),
        x.canal && x.canal in ROT_CANAL ? h('small', { class: 'cinza', style: 'display:block' }, `avisou: ${ROT_CANAL[x.canal as CanalPagamento].replace(/^\S+ /, '')}`) : null) },
      { titulo: 'Como foi confirmado', valor: (x) => h('span', null, origemEl(x), x.meio && x.origem === 'EXTRATO' ? h('small', { class: 'cinza', style: 'display:block' }, x.meio) : null,
        x.conciliadoEm ? h('small', { style: 'display:block;color:#1F7A5A', title: x.conciliadoCom }, '✓ conciliado no extrato') : null,
        x.conferir ? h('small', { style: 'display:block;color:#B83B3B;font-weight:600', title: 'Pago sem comprovante acima do valor: clique para confirmar' }, '🔎 supervisor confirmar') : null,
        x.parcial ? h('small', { style: 'display:block;color:#8a6d00;font-weight:600', title: 'Os títulos continuam sendo cobrados pelo saldo' }, 'pagamento parcial') : null,
        x.aprovar ? h('small', { style: 'display:block;color:#B83B3B;font-weight:600', title: 'Isenção ou desconto acima do limite: clique para aprovar ou recusar' }, '⏳ aguardando sua aprovação') : null,
        x.descontoQuitacao ? h('small', { style: 'display:block;color:#5B6B7F' }, `desconto na quitação ${moeda(x.descontoQuitacao)}`) : null,
        x.autorizadoPor ? h('small', { style: 'display:block;color:#5B6B7F', title: 'Isenção de juros/multa acima da alçada' }, `isenção autorizada: ${x.autorizadoPor}`) : null) },
      { titulo: 'Cliente', valor: (x) => h('span', null, x.cliente, h('br'), h('small', { class: 'cinza' }, x.codigo)) },
      { titulo: 'Empresa', valor: (x) => { const e = [...new Set(x.documentos.map((d) => d.empresa ?? ''))].filter(Boolean); return e.length ? h('span', null, ...e.map((n) => h('span', { class: 'tag-base', style: 'margin:0 4px 2px 0;display:inline-block' }, n))) : '-'; } },
      { titulo: 'Títulos', valor: (x) => h('small', null, x.documentos.map((d) => `${docTela(d.documento)}${x.documentos.some((o) => o.empresa !== d.empresa) && d.empresa ? ` (${d.empresa})` : ''}${d.aberto ? '' : ' ✓'}`).join(', ')) },
      { titulo: 'Original', classe: 'd', valor: (x) => { const c = compo(x); if (!c) return '-'; return c.saldo === null ? moeda(c.original) : h('span', { title: 'Pagamento parcial: principal abatido e o saldo que continua em aberto' }, moeda(c.original), h('small', { class: 'cinza', style: 'display:block' }, 'principal abatido'), h('small', { style: 'display:block;color:#8a6d00;font-weight:600' }, `saldo ${moeda(c.saldo)}`)); } },
      { titulo: 'Juros + multa', classe: 'd', valor: (x) => {
        const c = compo(x);
        if (!c) return '-';
        return h('span', { title: 'Valor para o campo de juros/multa na baixa do Contas a Receber' }, h('strong', null, moeda(c.juros + c.multa)),
          h('small', { class: 'cinza', style: 'display:block' }, x.origem === 'RETORNO' ? 'informado pelo banco' : `juros ${moeda(c.juros)} · multa ${moeda(c.multa)}`));
      } },
      { titulo: 'Valor pago', classe: 'd', valor: (x) => {
        const erp = x.documentos.filter((d) => d.erpPago !== null && d.erpPago !== undefined);
        const dif = erp.length ? erp.reduce((a, d) => a + (d.erpPago ?? 0) - (d.valor ?? 0), 0) : 0;
        return h('span', null, x.valor ? h('strong', null, moeda(x.valor)) : '-', x.dataPagamento ? h('small', { class: 'cinza', style: 'display:block' }, `pago em ${x.dataPagamento}`) : null,
          erp.length && Math.abs(dif) > 1 ? h('small', { style: 'display:block;color:#B83B3B;font-weight:600', title: 'O valor baixado no ERP é diferente do informado: confira juros, multa ou desconto na baixa' }, `⚠ ERP baixou ${moeda(erp.reduce((a, d) => a + (d.erpPago ?? 0), 0))} (${dif > 0 ? '+' : ''}${moeda(dif)})`) : null);
      } },
      { titulo: 'Situação', valor: (x) => h('span', null, h('span', { class: `status ${situacao(x)[1]}` }, situacao(x)[0]),
        confirmado(x) ? h('small', { class: 'cinza', style: 'display:block' }, `confirmado${x.confirmadoPor ? ` por ${x.confirmadoPor}` : ''}`)
          : soConciliado(x) ? h('small', { class: 'cinza', style: 'display:block' }, 'achado no extrato do banco')
          : x.status === 'AGUARDANDO' && x.limite ? h('small', { class: 'cinza', style: 'display:block' }, `até ${x.limite}`) : null,
        x.status !== 'AGUARDANDO' && x.conferidoPor ? h('small', { class: 'cinza', style: 'display:block' }, `${x.conferidoPor === 'ERP' ? 'baixa no ERP' : x.conferidoPor} · ${x.conferidoEm.slice(0, 10)}`) : null,
        x.motivo ? h('small', { class: 'cinza', style: 'display:block' }, x.motivo) : null) },
    ], visiveis, { classeLinha: (x) => `linha-clicavel${x.status === 'SEM_BAIXA' && !x.conferidoEm ? ' linha-abaixo' : ''}`, aoClicar: (x) => void detalhe(x, carregar) })
      : h('div', { class: 'vazio' }, 'Nenhum comprovante com esses filtros.');
    area = h('div', null,
      h('div', { class: 'cards' },
        card('Pagamentos na lista', inteiro(visiveis.length), '#2F6FA8', `${moeda(soma(visiveis))} · comprovante, extrato, PIX e retorno`),
        card('Baixados no ERP', moeda(soma(por('BAIXADO'))), '#1F7A5A', `${inteiro(por('BAIXADO').length)} pagamento(s) baixados`),
        card('Aguardando baixa', moeda(soma(por('AGUARDANDO'))), '#B98A12', `${inteiro(por('AGUARDANDO').length)} pagamento(s) para baixar no ERP`),
        card('Não baixaram', moeda(soma(naoBaixou)), '#B83B3B', `${inteiro(por('SEM_BAIXA').length)} sem baixa no prazo · ${inteiro(por('COBRAR').length)} recusado(s)`)),
      secao('Por operador'), h('div', { class: 'tabela-caixa' }, tabOps),
      secao(`Pagamentos (${inteiro(visiveis.length)})`), h('div', { class: 'tabela-caixa' }, tabLista),
      h('p', { class: 'ajuda' }, 'Imprima com a situação "Aguardando baixa" e passe para quem faz a baixa no ERP. Feita a baixa, o pagamento muda sozinho para "Baixado no ERP" e entra no Recuperado pela cobrança se foi pago em atraso e um operador cobrou antes (pago em dia nunca conta). ✓ ao lado do título: já foi baixado. PIX do sistema e Retorno do banco entram sozinhos. "Confirmados pelo ERP": dos lançamentos que já têm resultado, quantos viraram baixa; muito abaixo de 100% pede conferência. Clique num operador para filtrar e numa linha para ver o detalhe.'));
    anexar(limpar(corpo), area);
  };
  const carregar = async () => {
    const l = await comEspera(() => chamar<Comprovante[]>('comp:listar', { status: st.value, de: de.value.trim(), ate: ate.value.trim(), operador: op.value }), 'Carregando...');
    if (!l) return;
    lista = l;
    for (const x of l) if (!opsConhecidos.has(x.usuario)) { opsConhecidos.add(x.usuario); op.appendChild(h('option', { value: x.usuario }, x.usuario)); }
    desenhar();
  };
  const subtitulo = () => `Lançados de ${de.value} a ${ate.value} · ${nomes[st.value]}${op.value ? ` · ${op.value}` : ''}`;
  st.addEventListener('change', () => void carregar());
  op.addEventListener('change', () => void carregar());
  busca.addEventListener('input', desenhar);
  [de, ate].forEach((c) => c.addEventListener('keydown', (e) => { if (e.key === 'Enter') void carregar(); }));
  m.corpo.append(h('div', { class: 'filtros-linha' },
    h('span', { class: 'cinza' }, 'Lançados de'), de, h('span', { class: 'cinza' }, 'até'), ate,
    h('button', { class: 'btn btn-mini', onclick: () => void carregar() }, 'Ver'), st, op, busca), corpo);
  m.rodape.append(
    h('button', { class: 'btn', title: 'Planilha para abrir no Excel (conferir com o extrato do banco)', onclick: () => baixarCsv(`comprovantes-${de.value.replace(/\//g, '-')}-a-${ate.value.replace(/\//g, '-')}.csv`,
      ['Lançado em', 'Operador', 'Como foi confirmado', 'Cliente avisou por', 'Meio', 'Identificação', 'Código', 'Cliente', 'Empresa', 'Títulos', 'Valor dos títulos', 'Original', 'Juros', 'Multa', 'Juros + multa (baixa)', 'Valor pago', 'Pago em', 'Situação', 'Prazo da baixa', 'Conferido por', 'Conferido em', 'Motivo', 'Observação'],
      visiveis.map((x) => [x.criadoEm.slice(0, 16), x.usuario, ORIGEM[x.origem ?? 'COMPROVANTE'][0].replace(/^\S+ /, ''), x.canal && x.canal in ROT_CANAL ? ROT_CANAL[x.canal as CanalPagamento].replace(/^\S+ /, '') : '', x.meio, x.identificacao, x.codigo, x.cliente, [...new Set(x.documentos.map((d) => d.empresa ?? ''))].filter(Boolean).join(', '), x.documentos.map((d) => `${docTela(d.documento)}${d.empresa ? ` (${d.empresa})` : ''}`).join(', '),
        x.documentos.reduce((a, d) => a + (d.valor ?? 0), 0).toFixed(2).replace('.', ','),
        ...((c) => (c ? [c.original, c.juros, c.multa, c.juros + c.multa].map((v) => v.toFixed(2).replace('.', ',')) : ['', '', '', '']))(compo(x)),
        x.valor === null ? '' : x.valor.toFixed(2).replace('.', ','),
        x.dataPagamento, situacao(x)[0], x.status === 'AGUARDANDO' && !confirmado(x) ? x.limite : '', x.conferidoPor === 'ERP' ? 'baixa no ERP' : x.conferidoPor, x.conferidoEm.slice(0, 16), x.motivo, x.obs])) }, 'Exportar para Excel'),
    h('button', { class: 'btn', title: 'Busca de novo os lançamentos e as baixas do ERP', onclick: () => void carregar() }, '⟳ Atualizar'),
    h('button', { class: 'btn', onclick: () => imprimir('Pagos, aguardando baixa no ERP', area, subtitulo()) }, 'Visualizar e imprimir'),
    h('button', { class: 'btn', title: 'Importe o extrato da conta (arquivo OFX do internet banking): o sistema liga cada crédito ao pagamento lançado de mesmo valor e data', onclick: () => void conciliarExtrato(carregar) }, 'Conciliar extrato (OFX)'),
    h('button', { class: 'btn', title: 'Créditos do extrato que ficaram sem lançamento: ligue à mão', onclick: () => void creditosSemPar(carregar) }, 'Créditos sem lançamento'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
  void carregar();
}

function barraTaxa(p: number, cor: string): HTMLElement {
  return h('span', { class: 'taxa' }, h('span', { class: 'taxa-barra' }, h('span', { style: `width:${Math.round(Math.max(0, Math.min(100, p)))}%;background:${cor}` })), `${Math.round(p)}%`);
}

async function detalhe(x: Comprovante, aoMudar: () => void): Promise<void> {
  const auto = x.origem === 'PIX' || x.origem === 'RETORNO';
  const m = modal(`${x.origem === 'EXTRATO' ? 'Pagamento conferido no extrato' : auto ? ORIGEM[x.origem][0] : 'Comprovante'} · ${x.cliente}`, { largura: '760px' });
  const fazer = async (acao: string, motivo = '', dias = 0) => {
    const r = await comEspera(() => chamar<string>('comp:acao', x.id, acao, motivo, dias));
    if (r) { toast(r, 'ok'); m.fechar(); aoMudar(); }
  };
  m.corpo.append(
    h('div', { class: 'comp-det' },
      h('div', null, h('span', { class: `status ${situacao(x)[1]}` }, situacao(x)[0]),
        confirmado(x) ? h('span', { class: 'cinza' }, ` · pagamento confirmado${x.confirmadoPor ? ` por ${x.confirmadoPor} em ${(x.confirmadoEm ?? '').slice(0, 16)}` : ''}: não volta para a cobrança e está em "Baixar contas a receber"`)
          : soConciliado(x) ? h('span', { class: 'cinza' }, ' · o crédito foi achado no extrato do banco. Confirme o pagamento para ele ir para "Baixar contas a receber".')
          : x.status === 'AGUARDANDO' && x.limite ? h('span', { class: 'cinza' }, ` até ${x.limite}`) : null),
      h('dl', { class: 'comp-dl' },
        h('dt', null, 'Cliente'), h('dd', null, `${x.cliente} (${x.codigo})`),
        h('dt', null, 'Valor pago'), h('dd', null, x.valor ? moeda(x.valor) : 'não informado'),
        h('dt', null, 'Pago em'), h('dd', null, x.dataPagamento || 'não informado'),
        h('dt', null, 'Como foi confirmado'), h('dd', null, origemEl(x)),
        x.meio ? h('dt', null, 'Meio') : null, x.meio ? h('dd', null, x.meio) : null,
        x.identificacao ? h('dt', null, 'Identificação') : null, x.identificacao ? h('dd', null, x.identificacao) : null,
        x.canal && x.canal in ROT_CANAL ? h('dt', null, 'Cliente avisou por') : null, x.canal && x.canal in ROT_CANAL ? h('dd', null, ROT_CANAL[x.canal as CanalPagamento].replace(/^\S+ /, '')) : null,
        h('dt', null, auto ? 'Entrou em' : 'Lançado por'), h('dd', null, auto ? `${x.criadoEm.slice(0, 16)} (${x.usuario})` : `${x.usuario} em ${x.criadoEm.slice(0, 16)}`),
        x.obs ? h('dt', null, 'Observação') : null, x.obs ? h('dd', null, x.obs) : null,
        x.conciliadoEm ? h('dt', null, 'Conciliado') : null, x.conciliadoEm ? h('dd', null, `${x.conciliadoEm.slice(0, 16)} · ${x.conciliadoCom}`) : null,
        x.aprovar ? h('dt', null, 'Aprovação') : null, x.aprovar ? h('dd', { style: 'color:#B83B3B' }, 'Isenção ou desconto acima do limite, esperando o supervisor. Até aprovar, os títulos continuam na cobrança. Para não aprovar, use Recusar e voltar a cobrar.') : null,
        x.descontoQuitacao ? h('dt', null, 'Desconto') : null, x.descontoQuitacao ? h('dd', null, `quitou pagando ${moeda(x.descontoQuitacao)} a menos que o total dos títulos`) : null,
        x.parcial ? h('dt', null, 'Parcial') : null, x.parcial ? h('dd', null, 'Pagamento parcial: os títulos continuam sendo cobrados pelo saldo') : null,
        x.autorizadoPor ? h('dt', null, 'Isenção') : null, x.autorizadoPor ? h('dd', null, `juros/multa abaixo da alçada, autorizado por ${x.autorizadoPor}`) : null,
        x.conferidoPor ? h('dt', null, 'Conferido') : null, x.conferidoPor ? h('dd', null, `${x.conferidoPor} em ${x.conferidoEm.slice(0, 16)}${x.motivo ? ` · ${x.motivo}` : ''}`) : null),
      secao('Títulos'),
      h('ul', { class: 'comp-docs' }, x.documentos.map((d) => h('li', null, `${docTela(d.documento)}${d.empresa ? ` · empresa ${d.empresa}` : ''}`,
        d.original !== null && d.original !== undefined
          ? d.pagoPrincipal !== null && d.pagoPrincipal !== undefined
            ? ` · PARCIAL${x.regraParcial === 'PROPORCIONAL' ? ' (proporcional)' : ' (juros e multa primeiro)'}: recebido ${moeda((d.pagoJuros ?? 0) + (d.pagoMulta ?? 0) + d.pagoPrincipal)} = juros ${moeda(d.pagoJuros ?? 0)} + multa ${moeda(d.pagoMulta ?? 0)} + principal ${moeda(d.pagoPrincipal)} (na baixa: juros + multa ${moeda((d.pagoJuros ?? 0) + (d.pagoMulta ?? 0))}, principal ${moeda(d.pagoPrincipal)}) · saldo que fica ${moeda(d.saldo ?? 0)}${d.erpPago !== null && d.erpPago !== undefined ? ` · ERP baixou ${moeda(d.erpPago)}` : ''} · `
          : ` · original ${moeda(d.original)} + juros ${moeda(d.juros ?? 0)}${d.jurosCalc && (d.juros ?? 0) < d.jurosCalc ? ` (de ${moeda(d.jurosCalc)})` : ''} + multa ${moeda(d.multa ?? 0)}${d.multaCalc && (d.multa ?? 0) < d.multaCalc ? ` (de ${moeda(d.multaCalc)})` : ''} = ${moeda(d.valor ?? 0)} (juros + multa na baixa: ${moeda((d.juros ?? 0) + (d.multa ?? 0))})${d.erpPago !== null && d.erpPago !== undefined ? ` · ERP baixou ${moeda(d.erpPago)}` : ''} · `
          : `${d.valor ? ` · ${moeda(d.valor)}` : ''} · `,
        h('strong', { style: `color:${d.aberto ? '#B83B3B' : '#1F7A5A'}` }, d.aberto ? 'ainda em aberto no ERP' : 'baixado no ERP')))),
      x.origem === 'COMPROVANTE' ? h('button', { class: 'btn', onclick: () => void verComprovante(x.id, `Comprovante · ${x.cliente}`) }, x.tipo === 'application/pdf' ? 'Baixar o PDF do comprovante' : 'Ver o comprovante')
        : auto ? h('p', { class: 'ajuda' }, x.origem === 'PIX' ? 'Entrou sozinho: PIX gerado pelo sistema e confirmado pelo banco. Para mexer, use Hoje → PIX recebidos.' : 'Entrou sozinho: boleto pago no arquivo de retorno do banco. Conta no Recuperado pela cobrança só se foi pago em atraso e um operador cobrou antes. Para tirar da lista, use Excluir do retorno (o título volta a ser cobrado).')
        : h('p', { class: 'ajuda' }, 'Sem arquivo: o operador conferiu o pagamento no extrato da empresa.')));
  if (auto) {
    if (x.origem === 'RETORNO' && x.origemId && estado.sessao?.ehSupervisor) m.rodape.append(h('button', { class: 'btn', title: 'Tira este pagamento do retorno importado: o título volta a ser cobrado e o arquivo pode ser importado de novo', onclick: async () => {
      if (!(await confirmar(`Excluir este pagamento do retorno do banco (${x.identificacao})?\n\nO título volta a ser cobrado e fica registrado no histórico do cliente.`, 'Excluir do retorno', 'Excluir', 'Cancelar'))) return;
      const r = await comEspera(() => chamar<string>('retorno:excluir', [x.origemId]), 'Excluindo...');
      if (!r) return;
      toast(r, 'ok'); m.fechar(); aoMudar();
    } }, 'Excluir do retorno'));
    m.rodape.append(h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
    return;
  }
  const supervisor = !!estado.sessao?.ehSupervisor;
  m.rodape.append(h('button', { class: 'btn', onclick: async () => {
    if (await confirmar('Excluir este lançamento? Os títulos voltam a ser cobrados.', 'Excluir', 'Excluir', 'Cancelar')) void fazer('EXCLUIR');
  } }, 'Excluir'));
  if (supervisor && x.aprovar) m.rodape.append(h('button', { class: 'btn btn-verde', title: 'Autoriza a isenção/desconto: os títulos saem da cobrança e aguardam a baixa', onclick: () => void fazer('APROVAR') }, 'Aprovar isenção/desconto'));
  // confirmar: o pagamento é verdadeiro. Sai do prazo de espera e não volta mais para a cobrança; só falta a baixa no ERP
  const jaConfirmado = !!x.confirmadoEm;
  if (supervisor && !x.aprovar && !jaConfirmado && (x.status === 'AGUARDANDO' || x.status === 'SEM_BAIXA')) m.rodape.append(h('button', { class: 'btn btn-verde',
    title: 'Conferi o pagamento (comprovante ou crédito na conta): os títulos não voltam mais para a cobrança, ficam como "Falta baixar no ERP" e vão para "Baixar contas a receber"', onclick: () => void fazer('CONFIRMAR') }, 'Confirmar pagamento'));
  if (supervisor && (x.status === 'AGUARDANDO' || x.status === 'SEM_BAIXA')) {
    m.rodape.append(
      h('button', { class: 'btn', title: 'O comprovante não vale (falso, de outro cliente, valor errado): os títulos voltam a ser cobrados', onclick: async () => {
        const mot = await perguntar('Por que o comprovante não vale? (fica registrado)', 'Voltar a cobrar');
        if (mot !== null) void fazer('COBRAR', mot);
      } }, 'Recusar e voltar a cobrar'),
      ...(jaConfirmado || x.conciliadoEm ? [] : [h('button', { class: 'btn', title: 'Os títulos ficam sem cobrança por mais 2 dias', onclick: () => void fazer('PRAZO', '', 2) }, 'Esperar mais 2 dias')]));
    if (x.status === 'SEM_BAIXA' && !x.conferidoEm) m.rodape.append(h('button', { class: 'btn', title: 'Tira o aviso da Visão do dia (os títulos continuam sendo cobrados)', onclick: () => void fazer('CIENTE') }, 'Já vi'));
  }
  m.rodape.append(h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
}

/** Comprovantes do cliente (aviso no painel do operador). */
export async function comprovantesDoCliente(codigo: string): Promise<Comprovante[]> {
  return (await chamar<Comprovante[]>('comp:doCliente', codigo).catch(() => null)) ?? [];
}
export { detalhe as detalheComprovante };

/** Importa o extrato OFX e concilia com os pagamentos lançados. */
async function conciliarExtrato(aoTerminar: () => void): Promise<void> {
  const inp = h('input', { type: 'file', accept: '.ofx,.OFX,application/x-ofx', hidden: true }) as HTMLInputElement;
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    inp.remove();
    if (!f) return;
    const texto = await new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => erro(new Error('Não foi possível ler o arquivo.')); r.readAsText(f, 'windows-1252'); });
    const r = await comEspera(() => chamar<{ lidos: number; novos: number; conciliados: number; semPar: { data: string; valor: number; descricao: string }[] }>('comp:extrato', f.name, texto), 'Conciliando com o extrato...');
    if (!r) return;
    const m = modal('Conciliação com o extrato', { largura: '760px', ajuda: false });
    m.corpo.append(
      h('p', null, `${inteiro(r.lidos)} crédito(s) no arquivo · ${inteiro(r.novos)} novo(s) · `, h('strong', { style: 'color:#1F7A5A' }, `${inteiro(r.conciliados)} pagamento(s) conciliado(s)`), '.'),
      h('p', { class: 'ajuda' }, 'Cada crédito do extrato foi ligado ao pagamento lançado de mesmo valor, pago até 3 dias antes ou depois. Os conciliados mostram "✓ conciliado no extrato" e não precisam da confirmação do supervisor.'),
      r.semPar.length ? secao(`Créditos dos últimos 15 dias sem lançamento (${r.semPar.length})`) : h('span'),
      r.semPar.length ? h('div', { class: 'tabela-caixa', style: 'max-height:40vh;overflow:auto' }, tabela<typeof r.semPar[number]>([
        { titulo: 'Data', valor: (x) => x.data }, { titulo: 'Valor', classe: 'd', valor: (x) => moeda(x.valor) }, { titulo: 'Descrição no extrato', valor: (x) => x.descricao || '-' },
      ], r.semPar)) : h('span'),
      r.semPar.length ? h('p', { class: 'ajuda' }, 'Créditos sem par podem ser: cliente que pagou e ninguém lançou o Já pagou, dois lançamentos de mesmo valor (o sistema não adivinha), ou entradas que não são de clientes. Confira e, se for de cliente, lance o ✓ Já pagou no painel dele; na próxima importação o sistema liga sozinho.') : h('span'));
    m.rodape.append(r.semPar.length ? h('button', { class: 'btn', onclick: () => { m.fechar(); void creditosSemPar(aoTerminar); } }, 'Ligar à mão') : h('span'), h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
    aoTerminar();
  });
  inp.click();
}

const limparEl = (el: HTMLElement) => { while (el.firstChild) el.removeChild(el.firstChild); };
type CreditoExt = { id: number; data: string; valor: number; descricao: string; arquivo: string; candidatos: { id: number; cliente: string; valor: number; data: string; usuario: string; forma: string }[] };
/** Créditos do extrato sem lançamento (60 dias): ligar à mão a um lançamento. */
async function creditosSemPar(aoMudar: () => void): Promise<void> {
  const m = modal('Créditos do extrato sem lançamento', { largura: 'min(1100px, 96vw)' });
  const corpo = h('div');
  m.corpo.append(h('p', { class: 'ajuda' }, 'Créditos dos últimos 60 dias que a conciliação não ligou. Em "Pode ser" estão os lançamentos de valor parecido (até 2%) de até 10 dias antes ou depois. Escolha e clique em Ligar. Sem candidato: pode ser cliente que pagou e ninguém lançou o ✓ Já pagou, ou uma entrada que não é de cliente.'), corpo);
  m.rodape.append(h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
  const carregar = async () => {
    const lista = await comEspera(() => chamar<CreditoExt[]>('comp:creditos', 60), 'Carregando...');
    if (!lista) return;
    limparEl(corpo);
    if (!lista.length) { corpo.append(h('div', { class: 'vazio' }, 'Nenhum crédito sem lançamento nos últimos 60 dias.')); return; }
    corpo.append(h('div', { class: 'tabela-caixa', style: 'max-height:60vh;overflow:auto' }, tabela<CreditoExt>([
      { titulo: 'Data', valor: (x) => x.data },
      { titulo: 'Valor', classe: 'd', valor: (x) => h('strong', null, moeda(x.valor)) },
      { titulo: 'Descrição no extrato', valor: (x) => h('span', null, x.descricao || '-', x.arquivo ? h('small', { class: 'cinza', style: 'display:block' }, x.arquivo) : null) },
      { titulo: 'Pode ser', valor: (x) => {
        if (!x.candidatos.length) return h('span', { class: 'cinza' }, 'nenhum lançamento parecido');
        const sel = h('select', { class: 'campo', style: 'max-width:420px' }, ...x.candidatos.map((c) => h('option', { value: String(c.id) }, `${c.cliente} · ${moeda(c.valor)} · ${c.data} · ${c.forma} · ${c.usuario}`))) as HTMLSelectElement;
        return h('span', { style: 'display:flex;gap:6px;align-items:center' }, sel, h('button', { class: 'btn btn-mini', onclick: async () => {
          const r = await comEspera(() => chamar<string>('comp:ligarCredito', x.id, Number(sel.value)), 'Ligando...');
          if (!r) return;
          toast(r, 'ok'); aoMudar(); void carregar();
        } }, 'Ligar'));
      } },
    ], lista)));
  };
  await carregar();
}
