// Assessoria de cobrança e jurídico: enviar cliente, acompanhar o que foi recuperado, devolver e dossiê.
import type { ClienteCarteira, DossieCliente, Escritorio, LinhaTerceirizacao, ModeloEscritorio, RepasseTerc, TituloDoc, TituloTerc } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, baixarCsv, campo, comEspera, confirmar, docTela, h, imprimir, inteiro, limpar, modal, moeda, perguntar, selecao, tabela, toast, docEl } from '../ui.js';
import { abrirBordero } from './documentos.js';
import { abrirHistorico } from './historico.js';

/** Clientes com o escritório que já não têm nada em aberto no ERP (pagaram tudo). */
export const quitadosNoEscritorio = (l: LinhaTerceirizacao[]) => l.filter((x) => x.status === 'ATIVO' && x.emAberto <= 0.01);

/** Atalho do alerta "Precisa de atenção": encerra no sistema os casos já quitados no ERP. */
export async function encerrarQuitados(aoTerminar: () => void): Promise<void> {
  const lista = await comEspera(() => chamar<LinhaTerceirizacao[]>('terc:listar', false), 'Buscando...');
  if (!lista) return;
  let pend = quitadosNoEscritorio(lista);
  const m = modal('Clientes do escritório com tudo baixado no ERP', { largura: 'min(1000px, 96vw)' });
  const area = h('div', { class: 'rolagem', style: 'max-height:55vh' });
  const encerrar = async (x: LinhaTerceirizacao) => chamar<string>('terc:encerrar', x.id, 'ENCERRADO', `BAIXADO NO ERP${x.ultimoPagamento ? ` (última baixa em ${x.ultimoPagamento})` : ''}`);
  const desenhar = () => {
    limpar(area).append(pend.length ? tabela<LinhaTerceirizacao>([
      { titulo: 'Cliente', valor: (x) => `${x.codigo} - ${x.cliente}` },
      { titulo: 'Empresa', valor: (x) => h('span', null, ...(x.empresas ?? []).map((e) => h('span', { class: 'tag-base', style: 'margin-right:4px' }, e))) },
      { titulo: 'Escritório', valor: (x) => h('span', null, x.escritorio, h('br'), h('small', { class: 'cinza' }, x.destino === 'JURIDICO' ? 'Jurídico' : 'Assessoria')) },
      { titulo: 'Enviado em', valor: (x) => x.enviadoEm },
      { titulo: 'Recuperado', classe: 'd', valor: (x) => moeda(x.recuperado) },
      { titulo: 'Último pagamento', classe: 'c', valor: (x) => x.ultimoPagamento || '-' },
      { titulo: 'Custo (comissão)', classe: 'd', valor: (x) => (x.comissao ? moeda(x.comissao) : '-') },
      { titulo: 'Conferência', classe: 'c', valor: (x) => (x.conferencia === 'DIFERENCA' ? h('span', { class: 'status st-erro' }, `Diferença ${moeda(x.diferenca)}`) : x.conferencia === 'CONFERE' ? h('span', { class: 'status st-ok' }, 'Confere') : h('small', { class: 'cinza' }, 'sem prestação')) },
      { titulo: '', valor: (x) => h('button', { class: 'btn btn-mini', onclick: async () => {
        const r = await comEspera(() => encerrar(x));
        if (r) { toast(`${x.cliente}: caso encerrado.`, 'ok'); pend = pend.filter((y) => y.id !== x.id); desenhar(); aoTerminar(); }
      } }, 'Encerrar') },
    ], pend) : h('div', { class: 'vazio' }, 'Nenhum cliente do escritório pendente de encerramento.'));
  };
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' },
    'Estes clientes estão com assessoria ou jurídico, mas todos os títulos enviados já foram baixados no ERP. Avise o escritório e encerre o caso aqui: o motivo fica "BAIXADO NO ERP".'), area);
  m.rodape.append(
    h('button', { class: 'btn btn-verde', onclick: async () => {
      if (!pend.length) return;
      const r = await comEspera(async () => { for (const x of pend) await encerrar(x); return `${pend.length} caso(s) encerrado(s).`; }, 'Encerrando...');
      if (r) { toast(r, 'ok'); pend = []; desenhar(); aoTerminar(); }
    } }, 'Encerrar todos'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

/** Supervisão: marca um ou mais clientes da carteira e envia todos juntos (um borderô só). */
async function escolherClienteParaEnviar(aoTerminar: () => void): Promise<void> {
  const cart = await comEspera(() => chamar<ClienteCarteira[]>('painel:carteira'), 'Lendo a carteira...');
  if (!cart) return;
  const m = modal('Enviar clientes para assessoria ou jurídico', { largura: 'min(900px, 95vw)' });
  const busca = h('input', { class: 'campo', placeholder: 'Digite o código ou parte do nome do cliente...', style: 'width:100%' }) as HTMLInputElement;
  const area = h('div', { class: 'rolagem', style: 'max-height:50vh;margin-top:8px' });
  const marcados = new Map<string, ClienteCarteira>();
  const resumoSel = h('div', { class: 'envio-sel' });
  const btEnviar = h('button', { class: 'btn btn-verde' }, 'Enviar selecionados') as HTMLButtonElement;
  const semAcento = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const atualizarSel = () => {
    const v = [...marcados.values()];
    limpar(resumoSel).append(v.length ? `${v.length} cliente(s) selecionado(s) · ${moeda(v.reduce((a, c) => a + c.valorAtual, 0))}` : h('span', { class: 'cinza', style: 'font-weight:400' }, 'Marque os clientes que vão para o mesmo escritório.'),
      v.length ? h('a', { class: 'link-discreto', style: 'font-weight:400', onclick: () => { marcados.clear(); desenhar(); } }, 'limpar') : '');
    btEnviar.disabled = !v.length;
    btEnviar.textContent = v.length ? `Enviar selecionados (${v.length})` : 'Enviar selecionados';
  };
  const desenhar = () => {
    const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
    const lista = (termos.length ? cart.filter((c) => { const a = semAcento(`${c.codigo} ${c.nome}`); return termos.every((t) => a.includes(t)); }) : [...cart].sort((a, b) => b.valorAtual - a.valorAtual)).slice(0, 80);
    const marca = (c: ClienteCarteira) => { const k = h('input', { type: 'checkbox' }) as HTMLInputElement; k.checked = marcados.has(c.codigo);
      k.addEventListener('change', () => { k.checked ? marcados.set(c.codigo, c) : marcados.delete(c.codigo); atualizarSel(); }); return k; };
    limpar(area).append(lista.length ? tabela<ClienteCarteira>([
      { titulo: '', valor: marca, largura: '28px' },
      { titulo: 'Código', valor: (c) => c.codigo, classe: 'c' },
      { titulo: 'Cliente', valor: (c) => c.nome },
      { titulo: 'Títulos', valor: (c) => inteiro(c.qtdTitulos), classe: 'c' },
      { titulo: 'Valor atual', valor: (c) => moeda(c.valorAtual), classe: 'd' },
      { titulo: 'Última cobrança', valor: (c) => c.ultCobranca ?? 'nunca', classe: 'c' },
    ], lista, { aoClicar: (c, tr) => { if ((tr.ownerDocument.activeElement as HTMLElement)?.tagName === 'INPUT') return; const k = tr.querySelector('input') as HTMLInputElement; k.checked = !k.checked; k.dispatchEvent(new Event('change')); } })
      : h('div', { class: 'vazio' }, 'Nenhum cliente com essas palavras.'));
    atualizarSel();
  };
  btEnviar.addEventListener('click', () => { const v = [...marcados.values()]; if (!v.length) return; m.fechar(); void telaEnvioLote(v.map((c) => ({ codigo: c.codigo, nome: c.nome })), aoTerminar); });
  busca.addEventListener('input', desenhar);
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Marque os clientes (pode buscar vários nomes: os marcados continuam marcados). Sem filtro, aparecem os 80 clientes com maior valor em aberto.'), busca, area);
  m.rodape.append(resumoSel, h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'), btEnviar);
  desenhar();
  setTimeout(() => busca.focus(), 50);
}

// ---------------- contrato ----------------
const NOME_MODELO: Record<ModeloEscritorio, string> = {
  COMISSAO: 'Comissão paga pela empresa (desconta do recuperado)',
  HONORARIOS: 'Honorários pagos pelo devedor (empresa recebe 100%)',
  MISTO: 'Misto: honorários do devedor + comissão da empresa',
};
const MODELO_CURTO: Record<ModeloEscritorio, string> = { COMISSAO: 'Comissão', HONORARIOS: 'Honorários do devedor', MISTO: 'Misto' };

export function resumoContrato(e: Pick<Escritorio, 'modelo' | 'percComissao' | 'percComissaoJud' | 'percHonorarios'>): string {
  const com = `${e.percComissao}%${e.percComissaoJud && e.percComissaoJud !== e.percComissao ? ` (judicial ${e.percComissaoJud}%)` : ''}`;
  if (e.modelo === 'HONORARIOS') return `Honorários de ${e.percHonorarios}% cobrados do devedor. Sem custo para a empresa.`;
  if (e.modelo === 'MISTO') return `Honorários de ${e.percHonorarios}% cobrados do devedor + comissão de ${com} sobre o recuperado.`;
  return `Comissão de ${com} sobre o recuperado, paga pela empresa.`;
}
const dataBr = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Cadastro dos escritórios e das condições do contrato. */
export async function cadastroEscritorios(aoMudar: () => void = () => {}): Promise<void> {
  let lista = await comEspera(() => chamar<Escritorio[]>('terc:escritorios'), 'Buscando...');
  if (!lista) return;
  const m = modal('Escritórios e contratos', { largura: 'min(1200px, 97vw)' });
  const area = h('div', { class: 'rolagem', style: 'max-height:60vh' });
  const desenhar = () => {
    limpar(area).append((lista ?? []).length ? tabela<Escritorio>([
      { titulo: 'Escritório', valor: (e) => h('span', null, h('strong', null, e.nome), h('br'), h('small', { class: 'cinza' }, [e.tipo === 'AMBOS' ? 'Assessoria e jurídico' : e.tipo === 'JURIDICO' ? 'Jurídico' : 'Assessoria', e.documento].filter(Boolean).join(' · '))) },
      { titulo: 'Contrato', valor: (e) => h('span', null, e.nroContrato || '-', h('br'), h('small', { class: e.contratoVencido ? 'pior' : 'cinza' },
        e.vigenciaFim ? `${e.contratoVencido ? 'venceu' : 'até'} ${dataBr(e.vigenciaFim)}` : 'sem prazo')) },
      { titulo: 'Remuneração', valor: (e) => h('span', null, MODELO_CURTO[e.modelo], h('br'), h('small', { class: 'cinza', style: 'white-space:normal' }, resumoContrato(e))) },
      { titulo: 'Prazos', valor: (e) => h('small', null, `Repasse: ${e.prazoRepasseDias ? `${e.prazoRepasseDias} d` : '-'}`, h('br'), `Prest. contas: ${e.prestacaoContasDias ? `a cada ${e.prestacaoContasDias} d` : '-'}`, h('br'), `Devolução: ${e.prazoDevolucaoDias ? `${e.prazoDevolucaoDias} d sem resultado` : '-'}`) },
      { titulo: 'Casos', classe: 'c', valor: (e) => inteiro(e.casosAtivos ?? 0) },
      { titulo: 'Situação', classe: 'c', valor: (e) => h('span', { class: `status ${!e.ativo ? '' : e.contratoVencido ? 'st-pendente' : 'st-ok'}` }, !e.ativo ? 'Inativo' : e.contratoVencido ? 'Contrato vencido' : 'Ativo') },
      { titulo: '', valor: (e) => h('button', { class: 'btn-mini', onclick: () => void editar(e) }, 'Editar') },
    ], lista ?? []) : h('div', { class: 'vazio' }, 'Nenhum escritório cadastrado. Clique em "+ Novo escritório".'));
  };
  const editar = (e?: Escritorio) => formEscritorio(e, async () => { lista = (await chamar<Escritorio[]>('terc:escritorios').catch(() => lista)) ?? lista; desenhar(); aoMudar(); });
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' },
    'Cadastre cada escritório com as condições do contrato. No envio, o caso guarda as condições da época: mudar o contrato depois vale só para os próximos envios.'), area);
  m.rodape.append(h('button', { class: 'btn btn-verde', onclick: () => editar() }, '+ Novo escritório'), h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

function formEscritorio(e: Escritorio | undefined, aoSalvar: () => void): void {
  const m = modal(e ? `Contrato · ${e.nome}` : 'Novo escritório', { largura: 'min(900px, 96vw)' });
  const inp = (v: string | number, extra: Record<string, string> = {}) => { const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement; i.value = String(v ?? ''); return i; };
  const num = (v: number, w = '100px', step = '0.5') => inp(v || 0, { type: 'number', min: '0', step, style: `width:${w}` });
  const sel = (ops: [string, string][], v: string) => { const s = h('select', { class: 'campo' }, ops.map(([k, r]) => h('option', { value: k }, r))) as HTMLSelectElement; s.value = v; return s; };
  const nome = inp(e?.nome ?? ''); const docu = inp(e?.documento ?? '', { placeholder: 'CNPJ ou OAB' });
  const tipo = sel([['AMBOS', 'Assessoria e jurídico'], ['ASSESSORIA', 'Assessoria de cobrança'], ['JURIDICO', 'Jurídico']], e?.tipo ?? 'AMBOS');
  const contato = inp(e?.contato ?? ''); const tel = inp(e?.telefone ?? ''); const email = inp(e?.email ?? '', { type: 'email' });
  const ctr = inp(e?.nroContrato ?? ''); const vi = inp(e?.vigenciaInicio ?? '', { type: 'date' }); const vf = inp(e?.vigenciaFim ?? '', { type: 'date' });
  const modelo = sel((Object.keys(NOME_MODELO) as ModeloEscritorio[]).map((k) => [k, NOME_MODELO[k]]), e?.modelo ?? 'COMISSAO');
  const pc = num(e?.percComissao ?? 0); const pcj = num(e?.percComissaoJud ?? 0); const ph = num(e?.percHonorarios ?? 10);
  const jm = sel([['CREDOR', 'da empresa (repassa para nós)'], ['ESCRITORIO', 'do escritório']], e?.jurosMultaDe ?? 'CREDOR');
  const dm = num(e?.descontoMaxPerc ?? 0); const ds = sel([['HONORARIOS', 'dos honorários do escritório'], ['PRINCIPAL', 'do valor da dívida (nosso)']], e?.descontoSaiDe ?? 'HONORARIOS');
  const pr = num(e?.prazoRepasseDias ?? 5, '90px', '1'); const pcd = num(e?.prestacaoContasDias ?? 30, '90px', '1'); const pd = num(e?.prazoDevolucaoDias ?? 180, '90px', '1');
  const cu = sel([['CREDOR', 'a empresa adianta / reembolsa'], ['ESCRITORIO', 'o escritório assume']], e?.custasPor ?? 'CREDOR');
  const ativo = h('input', { type: 'checkbox' }) as HTMLInputElement; ativo.checked = e?.ativo ?? true;
  const obs = h('textarea', { class: 'campo', rows: '2', style: 'width:100%' }) as HTMLTextAreaElement; obs.value = e?.observacao ?? '';
  const exemplo = h('div', { class: 'aviso-pago', style: 'margin:6px 0 0' });
  const boxCom = h('div', { class: 'integ-linha' }, campo('Comissão extrajudicial (%)', pc, 'sobre o recuperado'), campo('Comissão judicial (%)', pcj, 'quando o caso vira processo'));
  const boxHon = h('div', { class: 'integ-linha' }, campo('Honorários cobrados do devedor (%)', ph, 'por cima da dívida; extrajudicial costuma ser até 10%'));
  const atualizar = () => {
    const mo = modelo.value as ModeloEscritorio;
    boxCom.style.display = mo === 'HONORARIOS' ? 'none' : ''; boxHon.style.display = mo === 'COMISSAO' ? 'none' : '';
    const d = 10000; const h1 = mo === 'COMISSAO' ? 0 : d * (Number(ph.value) || 0) / 100; const c1 = mo === 'HONORARIOS' ? 0 : d * (Number(pc.value) || 0) / 100;
    limpar(exemplo).append(`Exemplo: dívida de ${moeda(d)}. O devedor paga ${moeda(d + h1)}`, h1 ? ` (${moeda(h1)} de honorários ficam com o escritório)` : '',
      `. O escritório repassa ${moeda(d - c1)}`, c1 ? ` e fica com ${moeda(c1)} de comissão (custo da empresa)` : ' (sem custo para a empresa)', '.');
  };
  [modelo, pc, ph].forEach((x) => x.addEventListener('input', atualizar));
  m.corpo.append(
    h('h3', { style: 'margin:0 0 6px' }, 'Escritório'),
    h('div', { class: 'integ-linha' }, campo('Nome', nome), campo('Atua em', tipo), campo('CNPJ / OAB', docu)),
    h('div', { class: 'integ-linha' }, campo('Contato', contato), campo('Telefone', tel), campo('E-mail', email)),
    h('h3', { style: 'margin:12px 0 6px' }, 'Contrato'),
    h('div', { class: 'integ-linha' }, campo('Nº do contrato', ctr), campo('Vigência: início', vi), campo('Vigência: fim', vf, 'vazio = sem prazo')),
    campo('Como o escritório é remunerado', modelo), boxCom, boxHon, exemplo,
    h('div', { class: 'integ-linha' }, campo('Juros e multa recebidos são', jm), campo('Desconto máximo sem consultar (%)', dm), campo('O desconto sai', ds)),
    h('div', { class: 'integ-linha' }, campo('Repasse em até (dias)', pr, 'após o devedor pagar'), campo('Prestação de contas a cada (dias)', pcd), campo('Devolver se sem resultado em (dias)', pd), campo('Custas judiciais', cu)),
    campo('Observações do contrato', obs),
    h('label', { class: 'auto-liga' }, ativo, h('span', null, 'Escritório ativo (aparece no envio)')));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), h('button', { class: 'btn btn-verde', onclick: async () => {
    const dados: Escritorio = {
      id: e?.id ?? 0, nome: nome.value, tipo: tipo.value as Escritorio['tipo'], documento: docu.value, contato: contato.value, telefone: tel.value, email: email.value,
      nroContrato: ctr.value, vigenciaInicio: vi.value, vigenciaFim: vf.value, modelo: modelo.value as ModeloEscritorio,
      percComissao: Number(pc.value) || 0, percComissaoJud: Number(pcj.value) || 0, percHonorarios: Number(ph.value) || 0,
      jurosMultaDe: jm.value as Escritorio['jurosMultaDe'], descontoMaxPerc: Number(dm.value) || 0, descontoSaiDe: ds.value as Escritorio['descontoSaiDe'],
      prazoRepasseDias: Number(pr.value) || 0, prestacaoContasDias: Number(pcd.value) || 0, prazoDevolucaoDias: Number(pd.value) || 0, custasPor: cu.value as Escritorio['custasPor'],
      ativo: ativo.checked, observacao: obs.value,
    };
    const r = await comEspera(() => chamar<string>('terc:salvarEscritorio', dados), 'Salvando...');
    if (r) { toast(r, 'ok', 6000); m.fechar(); aoSalvar(); }
  } }, 'Salvar'));
  atualizar();
  nome.focus();
}

/** Envia o cliente para um escritório externo (painel do cliente, só supervisor). */
export async function enviarParaTerceiro(codigo: string, nome: string, aoTerminar: () => void): Promise<void> {
  await telaEnvioLote([{ codigo, nome }], aoTerminar);
}

type TitEnvio = TituloDoc & { dias: number };
/** Escolhe o escritório e os títulos de cada cliente, envia todos e gera um borderô só. */
async function telaEnvioLote(clientes: { codigo: string; nome: string }[], aoTerminar: () => void): Promise<void> {
  const [dados, escs0] = await comEspera(() => Promise.all([
    chamar<Record<string, { nome: string; jaNoEscritorio: boolean; titulos: TitEnvio[] }>>('terc:titulosEnvio', clientes.map((c) => c.codigo)),
    chamar<Escritorio[]>('terc:escritorios').catch(() => [] as Escritorio[]),
  ]), 'Buscando os títulos vencidos...') ?? [null, null];
  if (!dados) return;
  let escs = (escs0 ?? []).filter((e) => e.ativo);
  const m = modal(clientes.length === 1 ? `Enviar ${clientes[0].nome} para assessoria ou jurídico` : `Enviar ${clientes.length} clientes para assessoria ou jurídico`, { largura: 'min(1000px, 96vw)' });
  // títulos marcados por cliente (começa com todos)
  const marc = new Map<string, Set<string>>();
  for (const c of clientes) { const d = dados[c.codigo]; marc.set(c.codigo, new Set(d && !d.jaNoEscritorio ? d.titulos.map((t) => t.documento) : [])); }
  const destino = selecao(['Assessoria de cobrança', 'Jurídico'], 'Assessoria de cobrança');
  const esc = h('select', { class: 'campo' }) as HTMLSelectElement;
  const fase = selecao(['Extrajudicial', 'Judicial (já ajuizado)'], 'Extrajudicial');
  const proc = h('input', { class: 'campo', placeholder: 'nº do processo (se já tiver)' }) as HTMLInputElement;
  const boxFase = h('div', { class: 'integ-linha' }, campo('Fase', fase), clientes.length === 1 ? campo('Processo', proc) : '');
  const info = h('div', { class: 'aviso-pago', style: 'margin:4px 0 8px' });
  const obs = h('input', { class: 'campo', style: 'width:100%', placeholder: 'opcional: vai no borderô e no histórico' }) as HTMLInputElement;
  const area = h('div', { class: 'rolagem', style: 'max-height:38vh' });
  const resumo = h('div', { class: 'envio-sel' });
  const abertos = new Set<string>(clientes.length === 1 ? [clientes[0].codigo] : []);
  const montar = () => {
    const jur = destino.value === 'Jurídico';
    boxFase.style.display = jur ? '' : 'none';
    const ok = escs.filter((e) => e.tipo === 'AMBOS' || e.tipo === (jur ? 'JURIDICO' : 'ASSESSORIA'));
    const atual = esc.value;
    limpar(esc).append(h('option', { value: '' }, ok.length ? 'escolha o escritório...' : 'nenhum escritório cadastrado para isso'), ...ok.map((e) => h('option', { value: String(e.id) }, `${e.nome}${e.contratoVencido ? ' (contrato vencido)' : ''}`)));
    if (ok.some((e) => String(e.id) === atual)) esc.value = atual;
    mostrar();
  };
  const mostrar = () => {
    const e = escs.find((x) => String(x.id) === esc.value);
    limpar(info);
    if (!e) { info.style.display = 'none'; return; }
    info.style.display = '';
    info.className = e.contratoVencido ? 'aviso-promessa quebrada' : 'aviso-pago';
    info.append(h('strong', null, `Contrato ${e.nroContrato || 'sem número'}${e.vigenciaFim ? ` · até ${dataBr(e.vigenciaFim)}` : ''}`), h('br'), resumoContrato(e),
      e.prazoRepasseDias ? ` Repasse em até ${e.prazoRepasseDias} dias.` : '', e.prazoDevolucaoDias ? ` Devolve se não recuperar nada em ${e.prazoDevolucaoDias} dias.` : '',
      e.contratoVencido ? h('div', null, h('strong', null, 'Contrato vencido: atualize a vigência antes de enviar.')) : '');
  };
  const totais = () => {
    let nc = 0; let nt = 0; let v = 0;
    for (const c of clientes) { const s2 = marc.get(c.codigo)!; if (!s2.size) continue; nc++; nt += s2.size; v += (dados[c.codigo]?.titulos ?? []).filter((t) => s2.has(t.documento)).reduce((a, t) => a + t.valor, 0); }
    return { nc, nt, v };
  };
  const desenhar = () => {
    const linhas: HTMLElement[] = [];
    for (const c of clientes) {
      const d = dados[c.codigo] ?? { nome: c.nome, jaNoEscritorio: false, titulos: [] };
      const s2 = marc.get(c.codigo)!;
      const kc = h('input', { type: 'checkbox', disabled: d.jaNoEscritorio || !d.titulos.length }) as HTMLInputElement;
      kc.checked = !!s2.size && s2.size === d.titulos.length; kc.indeterminate = !!s2.size && s2.size < d.titulos.length;
      kc.addEventListener('change', () => { s2.clear(); if (kc.checked) d.titulos.forEach((t) => s2.add(t.documento)); desenhar(); });
      const aberto = abertos.has(c.codigo);
      const valorSel = d.titulos.filter((t) => s2.has(t.documento)).reduce((a, t) => a + t.valor, 0);
      linhas.push(h('tr', { class: `env-cli${d.jaNoEscritorio ? ' ja' : ''}` }, h('td', null, kc),
        h('td', null, h('button', { class: 'neg-seta', onclick: () => { aberto ? abertos.delete(c.codigo) : abertos.add(c.codigo); desenhar(); } }, aberto ? '▾' : '▸'), ` ${c.codigo} - ${d.nome || c.nome}`),
        h('td', { colspan: '3' }, d.jaNoEscritorio ? 'já está com um escritório: não será enviado' : !d.titulos.length ? 'sem títulos vencidos em aberto' : `${s2.size} de ${d.titulos.length} título(s)`),
        h('td', { class: 'd' }, moeda(valorSel))));
      if (aberto) for (const t of d.titulos) {
        const kt = h('input', { type: 'checkbox', disabled: d.jaNoEscritorio }) as HTMLInputElement;
        kt.checked = s2.has(t.documento);
        kt.addEventListener('change', () => { kt.checked ? s2.add(t.documento) : s2.delete(t.documento); desenhar(); });
        linhas.push(h('tr', { class: 'env-tit' }, h('td', null, kt), h('td', null, docEl(t.documento), ' ', h('span', { class: 'tag-base' }, t.empresa)),
          h('td', null, t.nf ? `NF ${t.nf}` : '-'), h('td', null, `venc. ${t.vencimento}`), h('td', { class: 'c' }, `${t.dias} d`), h('td', { class: 'd' }, moeda(t.valor))));
      }
    }
    limpar(area).append(h('table', { class: 'tabela envio-lote' },
      h('thead', null, h('tr', null, ...['', 'Cliente / título', 'NF', 'Vencimento', 'Atraso', 'Valor'].map((t, i) => h('th', { class: i === 5 ? 'd' : i === 4 ? 'c' : '' }, t)))),
      h('tbody', null, ...linhas)));
    const t = totais();
    limpar(resumo).append(`${t.nc} cliente(s) · ${t.nt} título(s) · ${moeda(t.v)}`);
  };
  destino.addEventListener('change', montar); esc.addEventListener('change', mostrar);
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Vão os títulos vencidos marcados (clique na seta para ver e desmarcar títulos). Enquanto estiverem com o escritório, os clientes saem da fila, da régua, das tarefas e da negativação. A baixa continua sendo feita no ERP.'),
    h('div', { class: 'integ-linha' }, campo('Para', destino), campo('Escritório', esc)), boxFase, info, campo('Observação', obs), area);
  m.rodape.append(resumo,
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn', onclick: () => void cadastroEscritorios(async () => { escs = ((await chamar<Escritorio[]>('terc:escritorios').catch(() => escs)) ?? escs).filter((e) => e.ativo); montar(); }) }, 'Escritórios e contratos'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      if (!esc.value) { toast('Escolha o escritório.', 'erro'); return; }
      const lista = clientes.map((c) => ({ codigo: c.codigo, documentos: [...marc.get(c.codigo)!] })).filter((c) => c.documentos.length);
      if (!lista.length) { toast('Marque pelo menos um título.', 'erro'); return; }
      const t = totais();
      if (!(await confirmar(`Enviar ${t.nc} cliente(s), ${t.nt} título(s), ${moeda(t.v)} para ${esc.selectedOptions[0]?.textContent}?`, 'Enviar', 'Enviar e gerar borderô', 'Voltar'))) return;
      const jur = destino.value === 'Jurídico';
      const r = await comEspera(() => chamar<{ borderoId: number; enviados: number; erros: string[] }>('terc:enviarLote', { clientes: lista, destino: jur ? 'JURIDICO' : 'ASSESSORIA',
        escritorioId: Number(esc.value), fase: jur && fase.value.startsWith('Judicial') ? 'JUDICIAL' : 'EXTRAJUDICIAL', processo: proc.value, observacao: obs.value }), 'Enviando...');
      if (!r) return;
      m.fechar(); aoTerminar();
      toast(`${r.enviados} cliente(s) enviado(s). Borderô nº ${String(r.borderoId).padStart(6, '0')}.`, 'ok', 7000);
      if (r.erros.length) await alerta(`Não foram enviados:\n${r.erros.join('\n')}`, 'Atenção');
      void abrirBordero(0, r.borderoId, true);
    } }, 'Enviar e gerar borderô'));
  montar();
  desenhar();
}

/** Prestação de contas do caso: títulos baixados no ERP, repasses do escritório e conferência. */
async function prestacaoContas(x: LinhaTerceirizacao, aoMudar: () => void): Promise<void> {
  const [reps0, escs] = await Promise.all([chamar<RepasseTerc[]>('terc:repasses', x.id).catch(() => []), chamar<Escritorio[]>('terc:escritorios').catch(() => [])]);
  let reps = reps0 ?? [];
  const esc = (escs ?? []).find((e) => e.id === x.escritorioId);
  const jurosDoEscritorio = esc?.jurosMultaDe === 'ESCRITORIO';
  const m = modal(`Prestação de contas · ${x.codigo} - ${x.cliente}`, { largura: 'min(1250px, 97vw)' });
  const topo = h('div'); const areaTit = h('div'); const areaRep = h('div');
  const desenhar = () => {
    const repassado = reps.reduce((s, r) => s + r.repassado, 0); const comDesc = reps.reduce((s, r) => s + r.comissao, 0);
    const dif = reps.length ? Math.round((x.recuperado - repassado - comDesc) * 100) / 100 : 0;
    limpar(topo).append(
      h('div', { class: 'aviso-pago', style: 'margin:0 0 10px;background:#F2F4F8;border-color:#D5DBE6;color:#28324A' },
        h('strong', null, `${x.escritorio} · ${x.destino === 'JURIDICO' ? 'Jurídico' : 'Assessoria'} · ${x.fase === 'JUDICIAL' ? `Judicial desde ${x.faseJudicialEm}${x.processo ? ` · processo ${x.processo}` : ''}` : 'Extrajudicial'}`), h('br'),
        resumoContrato({ modelo: x.modelo, percComissao: x.comissaoPerc, percComissaoJud: x.comissaoPercJud, percHonorarios: x.percHonorarios }),
        x.prazoRepasseDias ? ` Repasse em até ${x.prazoRepasseDias} dias.` : '', jurosDoEscritorio ? ' Juros e multa ficam com o escritório.' : ' Juros e multa são da empresa.'),
      h('div', { class: 'rel-resumo', style: 'margin-bottom:10px' },
        h('div', null, h('span', null, 'Enviado'), h('strong', null, moeda(x.valorEnviado)), h('small', null, `${x.titulos.length} título(s) em ${x.enviadoEm}`)),
        h('div', null, h('span', null, 'Baixado no ERP'), h('strong', null, moeda(x.recuperado)), h('small', null, `${moeda(x.emAberto)} ainda em aberto`)),
        h('div', null, h('span', null, 'Repassado pelo escritório'), h('strong', null, moeda(repassado)), h('small', null, `${reps.length} repasse(s)`)),
        h('div', null, h('span', null, 'Custo para a empresa'), h('strong', null, moeda(x.comissao)), h('small', null, comDesc ? `${moeda(comDesc)} já descontado nos repasses` : 'comissão sobre o baixado')),
        h('div', null, h('span', null, 'Honorários pagos pelo devedor'), h('strong', null, moeda(reps.reduce((s, r) => s + r.honorarios, 0))), h('small', null, 'ficaram com o escritório')),
        h('div', { class: reps.length && Math.abs(dif) > 1 ? 'pior' : '' }, h('span', null, 'Conferência ERP × repasses'),
          h('strong', null, !reps.length ? (x.recuperado ? 'Sem prestação' : '-') : Math.abs(dif) <= 1 ? 'Confere' : moeda(dif)),
          h('small', null, !reps.length ? 'registre os repasses' : Math.abs(dif) <= 1 ? 'baixado = repassado + comissão' : dif > 0 ? 'baixado a mais no ERP do que repassado' : 'repassado a mais do que baixado no ERP'))));
    limpar(areaTit).append(h('h3', { style: 'margin:4px 0 6px' }, 'Títulos enviados (situação no ERP)'), tabela<TituloTerc>([
      { titulo: 'Documento', valor: (t) => docEl(t.documento) }, { titulo: 'Empresa', valor: (t) => h('span', { class: 'tag-base' }, t.empresa) },
      { titulo: 'Em aberto no ERP', classe: 'd', valor: (t) => (t.emAberto > 0.01 ? moeda(t.emAberto) : '-') },
      { titulo: 'Baixado no ERP', classe: 'd', valor: (t) => (t.pago ? h('strong', { class: 'melhor' }, moeda(t.pago)) : '-') },
      { titulo: 'Data da baixa', classe: 'c', valor: (t) => t.dataPagamento || '-' },
      { titulo: 'Situação', classe: 'c', valor: (t) => h('span', { class: `status ${t.emAberto <= 0.01 ? 'st-ok' : t.pago ? 'st-pendente' : ''}` }, t.emAberto <= 0.01 ? 'Baixado' : t.pago ? 'Baixado em parte' : 'Em aberto') },
    ], x.titulos));
    limpar(areaRep).append(h('h3', { style: 'margin:14px 0 6px' }, 'Repasses informados pelo escritório'), reps.length ? tabela<RepasseTerc>([
      { titulo: 'Devedor pagou em', classe: 'c', valor: (r) => dataBr(r.dataPagamento) || '-' },
      { titulo: 'Repassado em', classe: 'c', valor: (r) => h('span', null, dataBr(r.dataRepasse), r.atrasoDias ? h('small', { class: 'pior', style: 'display:block' }, `${r.atrasoDias} d fora do prazo`) : '') },
      { titulo: 'Devedor pagou', classe: 'd', valor: (r) => moeda(r.pagoDevedor) }, { titulo: 'Principal', classe: 'd', valor: (r) => moeda(r.principal) },
      { titulo: 'Juros/multa', classe: 'd', valor: (r) => (r.jurosMulta ? moeda(r.jurosMulta) : '-') }, { titulo: 'Honorários', classe: 'd', valor: (r) => (r.honorarios ? moeda(r.honorarios) : '-') },
      { titulo: 'Comissão', classe: 'd', valor: (r) => (r.comissao ? moeda(r.comissao) : '-') }, { titulo: 'Desconto', classe: 'd', valor: (r) => (r.desconto ? moeda(r.desconto) : '-') },
      { titulo: 'Repassado', classe: 'd', valor: (r) => h('strong', null, moeda(r.repassado)) },
      { titulo: 'Obs.', classe: 'obs', valor: (r) => r.observacao },
      { titulo: '', valor: (r) => h('span', { class: 'acoes-linha' }, h('button', { class: 'btn-mini', onclick: () => formRepasse(r) }, 'Editar'),
        h('button', { class: 'btn-mini', onclick: async () => {
          const ok = await perguntar(`Excluir o repasse de ${moeda(r.repassado)} de ${dataBr(r.dataRepasse)}? Digite SIM para confirmar.`, 'Excluir', '');
          if (ok?.trim().toUpperCase() !== 'SIM') return;
          if (await comEspera(() => chamar<string>('terc:excluirRepasse', r.id))) await recarregar();
        } }, 'Excluir')) },
    ], reps) : h('div', { class: 'vazio' }, 'Nenhum repasse registrado. Quando o escritório mandar a prestação de contas, clique em "+ Registrar repasse".'));
  };
  const recarregar = async () => { reps = (await chamar<RepasseTerc[]>('terc:repasses', x.id).catch(() => reps)) ?? reps; desenhar(); aoMudar(); };
  const formRepasse = (r?: RepasseTerc) => {
    const f = modal(r ? 'Editar repasse' : 'Registrar repasse do escritório', { largura: 'min(760px, 95vw)' });
    const d = (v: string) => { const i = h('input', { class: 'campo', type: 'date' }) as HTMLInputElement; i.value = v; return i; };
    const v = (n: number) => { const i = h('input', { class: 'campo', type: 'number', min: '0', step: '0.01', style: 'width:130px' }) as HTMLInputElement; i.value = n ? String(n) : ''; return i; };
    const agora = new Date();
    const hoje = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000).toISOString().slice(0, 10);   // dia local (não UTC)
    const dp = d(r?.dataPagamento ?? ''); const dr = d(r?.dataRepasse ?? hoje);
    const pago = v(r?.pagoDevedor ?? 0); const juros = v(r?.jurosMulta ?? 0); const hon = v(r?.honorarios ?? 0); const desc = v(r?.desconto ?? 0);
    const com = v(r?.comissao ?? 0); const princ = v(r?.principal ?? 0); const rep = v(r?.repassado ?? 0);
    const obs = h('input', { class: 'campo', style: 'width:100%' }) as HTMLInputElement; obs.value = r?.observacao ?? '';
    const mexidos = new Set<HTMLInputElement>(r ? [com, princ, rep, hon] : []);
    [com, princ, rep, hon].forEach((i) => i.addEventListener('input', () => mexidos.add(i)));
    const n = (i: HTMLInputElement) => Number(i.value) || 0; const r2 = (k: number) => Math.round(k * 100) / 100;
    const perc = x.fase === 'JUDICIAL' ? x.comissaoPercJud : x.comissaoPerc;
    const calc = () => {
      // honorários do devedor: a dívida paga é o que o devedor pagou sem os honorários (honorários = % sobre a dívida)
      if (!mexidos.has(hon) && x.percHonorarios) hon.value = String(r2(n(pago) - n(pago) / (1 + x.percHonorarios / 100)));
      const semHon = n(pago) - n(hon);
      if (!mexidos.has(princ)) princ.value = String(r2(semHon - n(juros)));
      const base = jurosDoEscritorio ? semHon - n(juros) : semHon;
      if (!mexidos.has(com)) com.value = String(r2(base * perc / 100));
      if (!mexidos.has(rep)) rep.value = String(r2(base - n(com)));
    };
    [pago, juros, hon, com].forEach((i) => i.addEventListener('input', calc));
    f.corpo.append(
      h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Copie os valores da prestação de contas do escritório. O sistema sugere honorários, comissão e valor a repassar pelo contrato; ajuste se o escritório informou diferente. Depois faça a baixa no ERP.'),
      h('div', { class: 'integ-linha' }, campo('Devedor pagou em', dp), campo('Repassado em', dr)),
      h('div', { class: 'integ-linha' }, campo('Total pago pelo devedor', pago), campo('Juros e multa (dentro do total)', juros), campo('Desconto dado ao devedor', desc)),
      h('div', { class: 'integ-linha' }, campo(`Honorários do escritório${x.percHonorarios ? ` (${x.percHonorarios}% pago pelo devedor)` : ''}`, hon), campo(`Comissão descontada${perc ? ` (${perc}%)` : ''}`, com)),
      h('div', { class: 'integ-linha' }, campo('Principal (dívida)', princ), campo('Valor repassado para a empresa', rep)),
      campo('Observação', obs));
    f.rodape.append(h('button', { class: 'btn', onclick: () => f.fechar() }, 'Cancelar'), h('button', { class: 'btn btn-verde', onclick: async () => {
      const dados: RepasseTerc = { id: r?.id, tercId: x.id, dataPagamento: dp.value, dataRepasse: dr.value, pagoDevedor: n(pago), principal: n(princ), jurosMulta: n(juros),
        honorarios: n(hon), comissao: n(com), desconto: n(desc), repassado: n(rep), observacao: obs.value };
      const ok = await comEspera(() => chamar<string>('terc:salvarRepasse', dados), 'Salvando...');
      if (ok) { toast(ok, 'ok', 7000); f.fechar(); await recarregar(); }
    } }, 'Salvar'));
    pago.focus();
  };
  m.corpo.append(h('div', { class: 'rolagem', style: 'max-height:68vh' }, topo, areaTit, areaRep));
  m.rodape.append(h('button', { class: 'btn btn-verde', onclick: () => formRepasse() }, '+ Registrar repasse'), h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

async function marcarFase(x: LinhaTerceirizacao, aoMudar: () => void): Promise<void> {
  if (x.fase === 'JUDICIAL') {
    const ok = await perguntar(`${x.cliente} está na fase judicial${x.processo ? ` (processo ${x.processo})` : ''}. Voltar para extrajudicial? Digite SIM.`, 'Voltar', '');
    if (ok?.trim().toUpperCase() !== 'SIM') return;
    const r = await comEspera(() => chamar<string>('terc:fase', x.id, 'EXTRAJUDICIAL', ''));
    if (r) { toast(r, 'ok'); aoMudar(); }
    return;
  }
  const proc = await perguntar(`O escritório entrou com a ação contra ${x.cliente}? Informe o nº do processo (pode deixar vazio). A partir de hoje, os pagamentos usam a comissão judicial do contrato (${x.comissaoPercJud}%).`, 'Marcar como judicial', '');
  if (proc === null) return;
  const r = await comEspera(() => chamar<string>('terc:fase', x.id, 'JUDICIAL', proc));
  if (r) { toast(r, 'ok', 7000); aoMudar(); }
}

const CONF: Record<LinhaTerceirizacao['conferencia'], [string, string]> = {
  SEM_RECEBIMENTO: ['', '-'], SEM_PRESTACAO: ['st-pendente', 'Sem prestação'], CONFERE: ['st-ok', 'Confere'], DIFERENCA: ['st-erro', 'Diferença'],
};

export async function telaTerceirizacao(): Promise<void> {
  // sempre traz o histórico completo (com o escritório, encerrados e devolvidos); os botões filtram
  let lista = await comEspera(() => chamar<LinhaTerceirizacao[]>('terc:listar', true), 'Buscando...');
  if (!lista) return;
  let escs = (await chamar<Escritorio[]>('terc:escritorios').catch(() => [])) ?? [];
  const m = modal('Assessoria e jurídico', { largura: 'min(1500px, 98vw)' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:52vh' });
  const resumo = h('div', { class: 'rel-resumo', style: 'margin-bottom:8px' });
  const avisos = h('div');
  type Aba = 'ATIVO' | 'ENCERRADO' | 'DEVOLVIDO' | 'TODOS';
  let aba: Aba = (lista ?? []).some((x) => x.status === 'ATIVO') ? 'ATIVO' : 'TODOS';
  const abas = h('div', { class: 'hg-operadores' });
  const recarregar = async () => {
    lista = (await chamar<LinhaTerceirizacao[]>('terc:listar', true).catch(() => lista)) ?? lista;
    escs = (await chamar<Escritorio[]>('terc:escritorios').catch(() => escs)) ?? escs;
    desenhar();
  };
  const desenhar = () => {
    const todosCasos = lista ?? [];
    const ativos = todosCasos.filter((x) => x.status === 'ATIVO');
    const conta = (a: Aba) => (a === 'TODOS' ? todosCasos : todosCasos.filter((x) => x.status === a));
    const rot: [Aba, string][] = [['ATIVO', 'Com o escritório'], ['ENCERRADO', 'Recuperados / encerrados'], ['DEVOLVIDO', 'Devolvidos'], ['TODOS', 'Histórico completo']];
    limpar(abas).append(...rot.map(([a, r]) => h('button', { class: `chip${aba === a ? ' ativo' : ''}`, onclick: () => { aba = a; desenhar(); } },
      r, h('span', { class: 'chip-num' }, `${inteiro(conta(a).length)}${a !== 'ATIVO' && a !== 'DEVOLVIDO' ? ` · ${moeda(conta(a).reduce((s2, x) => s2 + x.recuperado, 0))}` : ''}`))));
    const ls = conta(aba);
    const soma = (l: LinhaTerceirizacao[], f: (x: LinhaTerceirizacao) => number) => l.reduce((s, x) => s + f(x), 0);
    const comDif = todosCasos.filter((x) => x.conferencia === 'DIFERENCA');
    const semPrest = todosCasos.filter((x) => x.conferencia === 'SEM_PRESTACAO');
    limpar(resumo).append(
      h('div', null, h('span', null, 'Clientes com escritórios'), h('strong', null, inteiro(ativos.length)), h('small', null, `${moeda(soma(ativos, (x) => x.emAberto))} em aberto · ${inteiro(ativos.filter((x) => x.fase === 'JUDICIAL').length)} judicial`)),
      h('div', null, h('span', null, 'Recuperado (baixado no ERP)'), h('strong', null, moeda(soma(todosCasos, (x) => x.recuperado))), h('small', null, `de ${moeda(soma(todosCasos, (x) => x.valorEnviado))} enviados`)),
      h('div', null, h('span', null, 'Custo para a empresa'), h('strong', null, moeda(soma(todosCasos, (x) => x.comissao))), h('small', null, 'comissões dos escritórios')),
      h('div', null, h('span', null, 'Honorários pagos pelos devedores'), h('strong', null, moeda(soma(todosCasos, (x) => x.honorariosDevedor))), h('small', null, 'ficaram com os escritórios, sem custo')),
      h('div', { class: comDif.length ? 'pior' : '' }, h('span', null, 'Conferência ERP × repasses'), h('strong', null, comDif.length ? `${comDif.length} com diferença` : 'Tudo confere'),
        h('small', null, `${semPrest.length} sem prestação de contas`)));
    // avisos do contrato
    const vencidos = escs.filter((e) => e.ativo && e.contratoVencido && (e.casosAtivos ?? 0) > 0);
    const semResultado = ativos.filter((x) => x.semResultadoVencido);
    const pagos = quitadosNoEscritorio(todosCasos);
    limpar(avisos).append(...[
      pagos.length ? h('div', { class: 'aviso-pago', style: 'margin:0 0 6px' }, `${pagos.length} cliente(s) com tudo baixado no ERP: encerre o caso. `,
        h('a', { class: 'link-discreto', onclick: () => void encerrarQuitados(() => void recarregar()) }, 'Encerrar casos')) : null,
      comDif.length ? h('div', { class: 'aviso-promessa quebrada', style: 'margin:0 0 6px' }, `${comDif.length} caso(s) em que o valor baixado no ERP não bate com os repasses do escritório: ${comDif.slice(0, 4).map((x) => `${x.cliente} (${moeda(x.diferenca)})`).join(', ')}${comDif.length > 4 ? '...' : ''}`) : null,
      semResultado.length ? h('div', { class: 'aviso-promessa', style: 'margin:0 0 6px' }, `${semResultado.length} caso(s) passaram do prazo de devolução do contrato sem recuperar nada: ${semResultado.slice(0, 4).map((x) => x.cliente).join(', ')}${semResultado.length > 4 ? '...' : ''}. Avalie devolver.`) : null,
      vencidos.length ? h('div', { class: 'aviso-promessa', style: 'margin:0 0 6px' }, `Contrato vencido com casos ativos: ${vencidos.map((e) => `${e.nome} (${dataBr(e.vigenciaFim)})`).join(', ')}. `,
        h('a', { class: 'link-discreto', onclick: () => void cadastroEscritorios(() => void recarregar()) }, 'Atualizar contrato')) : null,
      !escs.length ? h('div', { class: 'aviso-promessa', style: 'margin:0 0 6px' }, 'Cadastre os escritórios e as condições do contrato antes de enviar clientes. ',
        h('a', { class: 'link-discreto', onclick: () => void cadastroEscritorios(() => void recarregar()) }, 'Escritórios e contratos')) : null,
    ].filter(Boolean) as HTMLElement[]);
    limpar(area).append(ls.length ? tabela<LinhaTerceirizacao>([
      { titulo: 'Cliente / empresa', classe: 'cli', valor: (x) => h('span', null, h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`),
        h('div', { style: 'margin-top:3px' }, ...(x.empresas ?? []).map((e) => h('span', { class: 'tag-base', style: 'margin-right:4px' }, e)))) },
      { titulo: 'Escritório', valor: (x) => h('span', null, x.escritorio, h('br'), h('small', { class: 'cinza' }, `${x.destino === 'JURIDICO' ? 'Jurídico' : 'Assessoria'} · ${MODELO_CURTO[x.modelo]}`),
        x.observacao ? h('small', { class: 'cinza', style: 'display:block;white-space:normal;max-width:240px', title: 'observação do envio' }, `Obs.: ${x.observacao}`) : '',
        x.fase === 'JUDICIAL' ? h('div', null, h('span', { class: 'tag-reag', style: 'display:inline-block;margin-top:3px;margin-left:0', title: x.processo ? `processo ${x.processo}` : '' }, `⚖ Judicial${x.processo ? ` · ${x.processo}` : ''}`)) : '') },
      { titulo: 'Enviado em', valor: (x) => h('span', { title: `por ${x.enviadoPor}` }, x.enviadoEm, h('br'), h('small', { class: x.semResultadoVencido ? 'pior' : 'cinza' }, `${x.dias} dias`)) },
      { titulo: 'Títulos', classe: 'c', valor: (x) => h('span', { title: x.titulos.map((t) => `${docTela(t.documento)}: ${t.emAberto <= 0.01 ? `baixado ${t.dataPagamento}` : t.pago ? 'baixado em parte' : 'em aberto'}`).join('\n') },
        `${inteiro(x.titulos.filter((t) => t.emAberto <= 0.01).length)}/${inteiro(x.documentos.length)}`, h('br'), h('small', { class: 'cinza' }, 'baixados')) },
      { titulo: 'Enviado', classe: 'd', valor: (x) => moeda(x.valorEnviado) },
      { titulo: 'Baixado no ERP', classe: 'd', valor: (x) => h('span', null, x.recuperado ? h('strong', { class: 'melhor', title: `última baixa em ${x.ultimoPagamento}` }, moeda(x.recuperado)) : '-',
        h('br'), h('small', { class: 'cinza' }, x.emAberto > 0.01 ? `${moeda(x.emAberto)} em aberto` : 'nada em aberto')) },
      { titulo: 'Repassado / conferência', classe: 'd', valor: (x) => h('span', null, x.qtdRepasses ? moeda(x.repassado) : '-', h('br'),
        x.conferencia === 'SEM_RECEBIMENTO' ? '' : h('span', { class: `status ${CONF[x.conferencia][0]}`, style: 'margin-top:3px;display:inline-block', title: 'Baixado no ERP comparado com repassado + comissão' },
          x.conferencia === 'DIFERENCA' ? `Diferença ${moeda(x.diferenca)}` : CONF[x.conferencia][1])) },
      { titulo: 'Custo', classe: 'd', valor: (x) => (x.comissao ? h('span', { title: `comissão ${x.comissaoPerc}%${x.comissaoPercJud !== x.comissaoPerc ? ` / judicial ${x.comissaoPercJud}%` : ''}` }, moeda(x.comissao)) : x.modelo === 'HONORARIOS' ? h('small', { class: 'cinza' }, 'sem custo') : '-') },
      { titulo: 'Situação', classe: 'c', valor: (x) => h('div', null,
        h('span', { class: `status ${x.status === 'ATIVO' ? (x.emAberto <= 0.01 ? 'st-ok' : 'st-pendente') : x.status === 'ENCERRADO' ? 'st-ok' : ''}`, title: x.observacao ? `Observação do envio: ${x.observacao}` : '' },
          x.status === 'ATIVO' ? (x.emAberto <= 0.01 ? 'Baixado no ERP · encerrar' : 'Com o escritório') : x.status === 'DEVOLVIDO' ? `Devolvido ${x.encerradoEm}` : `Encerrado ${x.encerradoEm}`),
        x.status !== 'ATIVO' && x.motivoEncerramento ? h('small', { class: 'cinza', style: 'display:block;white-space:normal;max-width:220px;margin:3px auto 0' }, `Motivo: ${x.motivoEncerramento}`) : '') },
      { titulo: '', valor: (x) => h('span', { style: 'display:grid;grid-template-columns:auto auto;gap:4px;justify-content:start' },
        h('button', { class: 'btn-mini', title: 'Títulos baixados no ERP, repasses do escritório e conferência', onclick: () => void prestacaoContas(x, () => void recarregar()) }, 'Contas'),
        h('button', { class: 'btn-mini', onclick: () => void dossie(x.codigo) }, 'Dossiê'),
        h('button', { class: 'btn-mini', title: 'Relação dos títulos entregues ao escritório, para assinar', onclick: () => void abrirBordero(x.id) }, x.borderoId ? `Borderô ${String(x.borderoId).padStart(6, '0')}` : 'Borderô'),
        x.status === 'ATIVO' ? h('button', { class: 'btn-mini', title: x.fase === 'JUDICIAL' ? 'Voltar para extrajudicial' : 'O escritório entrou com a ação', onclick: () => void marcarFase(x, () => void recarregar()) }, x.fase === 'JUDICIAL' ? 'Extrajud.' : 'Judicial') : null,
        x.status === 'ATIVO' ? h('button', { class: 'btn-mini', title: 'O escritório devolveu: o cliente volta para a fila', onclick: () => void fechar(x, 'DEVOLVIDO') }, 'Devolver') : null,
        x.status === 'ATIVO' ? h('button', { class: 'btn-mini', title: 'Caso encerrado (pago, acordo judicial ou perda)', onclick: () => void fechar(x, 'ENCERRADO') }, 'Encerrar') : null) },
    ], ls) : h('div', { class: 'vazio' }, aba === 'ATIVO' ? 'Nenhum cliente com o escritório agora. Veja "Recuperados / encerrados" para o histórico, ou clique em "+ Enviar cliente".'
      : aba === 'ENCERRADO' ? 'Nenhum caso encerrado ainda.' : aba === 'DEVOLVIDO' ? 'Nenhum caso devolvido.' : 'Nenhum cliente enviado para assessoria ou jurídico ainda. Clique em "+ Enviar cliente".'));
  };
  const fechar = async (x: LinhaTerceirizacao, st: 'DEVOLVIDO' | 'ENCERRADO') => {
    const pend = st === 'ENCERRADO' && x.conferencia === 'DIFERENCA' ? ` Atenção: o baixado no ERP não bate com os repasses (diferença de ${moeda(x.diferenca)}).` : '';
    const mot = await perguntar(st === 'DEVOLVIDO' ? `${x.cliente} volta para a cobrança interna. Motivo/observação:` : `Encerrar o caso de ${x.cliente}?${pend} Motivo (ex.: pago, acordo judicial, perda):`, st === 'DEVOLVIDO' ? 'Devolver' : 'Encerrar', '');
    if (mot === null) return;
    const r = await comEspera(() => chamar<string>('terc:encerrar', x.id, st, mot));
    if (r) { toast(r, 'ok'); await recarregar(); }
  };
  m.corpo.append(resumo, avisos,
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:12px;margin-bottom:6px;flex-wrap:wrap' },
      h('button', { class: 'btn btn-verde', onclick: () => void escolherClienteParaEnviar(() => void recarregar()) }, '+ Enviar clientes'),
      h('button', { class: 'btn', onclick: () => void cadastroEscritorios(() => void recarregar()) }, 'Escritórios e contratos'),
      abas),
    area);
  const n2 = (v: number) => v.toFixed(2).replace('.', ',');
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('assessoria.csv', ['Código', 'Cliente', 'Empresa', 'Destino', 'Escritório', 'Modelo', 'Fase', 'Processo', 'Enviado em', 'Títulos', 'Enviado', 'Baixado no ERP', 'Em aberto',
      'Repassado', 'Honorários do devedor', 'Custo (comissão)', 'Diferença ERP x repasses', 'Situação', 'Encerrado em', 'Motivo', 'Observação do envio'],
      conta2(aba).map((x) => [x.codigo, x.cliente, (x.empresas ?? []).join(' / '), x.destino, x.escritorio, MODELO_CURTO[x.modelo], x.fase, x.processo, x.enviadoEm, x.documentos.join(' '),
        n2(x.valorEnviado), n2(x.recuperado), n2(x.emAberto), n2(x.repassado), n2(x.honorariosDevedor), n2(x.comissao), n2(x.diferenca), x.status, x.encerradoEm, x.motivoEncerramento, x.observacao])) }, 'Exportar CSV'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  const conta2 = (a: Aba) => (a === 'TODOS' ? lista ?? [] : (lista ?? []).filter((x) => x.status === a));
  desenhar();
}

/** Dossiê para o escritório: imprimir/salvar em PDF ou exportar CSV. */
export async function dossie(codigo: string): Promise<void> {
  const d = await comEspera(() => chamar<DossieCliente>('terc:dossie', codigo), 'Montando o dossiê...');
  if (!d) return;
  const m = modal(`Dossiê · ${d.cliente}`, { largura: 'min(1100px, 96vw)' });
  const total = d.titulos.reduce((s, t) => s + t.valor, 0);
  const corpo = h('div', null,
    h('div', { class: 'dos-cab' }, h('strong', null, `${d.codigo} - ${d.cliente}`), h('div', null, `CNPJ/CPF ${d.cnpj || '-'} · tel. ${d.telefone || '-'} · ${d.email || 'sem e-mail'}`), h('div', { class: 'cinza' }, `Gerado em ${d.geradoEm}`)),
    h('h3', null, `Títulos em aberto (${d.titulos.length}) · ${moeda(total)}`),
    tabela([
      { titulo: 'Documento', valor: (t) => docEl(t.documento) }, { titulo: 'Empresa', valor: (t) => t.empresa }, { titulo: 'NF', valor: (t) => t.nf },
      { titulo: 'Emissão', valor: (t) => t.emissao }, { titulo: 'Vencimento', valor: (t) => t.vencimento }, { titulo: 'Atraso', classe: 'c', valor: (t) => `${t.dias} d` },
      { titulo: 'Valor', classe: 'd', valor: (t) => moeda(t.valor) }, { titulo: 'Vendedor', valor: (t) => t.vendedor },
    ], d.titulos),
    d.acordos.length ? h('h3', null, 'Acordos') : h('span'),
    d.acordos.length ? tabela([
      { titulo: 'Nº', valor: (a) => a.id }, { titulo: 'Data', valor: (a) => a.data }, { titulo: 'Por', valor: (a) => a.usuario },
      { titulo: 'Valor', classe: 'd', valor: (a) => moeda(a.valor) }, { titulo: 'Parcelas', classe: 'c', valor: (a) => a.parcelas }, { titulo: 'Situação', valor: (a) => a.status },
    ], d.acordos) : h('span'),
    h('h3', null, `Histórico de cobrança (${d.historico.length})`),
    tabela([
      { titulo: 'Data', valor: (x) => x.dataHora }, { titulo: 'Usuário', valor: (x) => x.usuario }, { titulo: 'Título', valor: (x) => docEl(x.documento) },
      { titulo: 'Situação', valor: (x) => x.situacao }, { titulo: 'Observação', classe: 'obs', valor: (x) => x.observacao },
    ], d.historico));
  m.corpo.append(h('div', { class: 'rolagem', style: 'max-height:66vh' }, corpo));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv(`dossie-${d.codigo}.csv`, ['Tipo', 'Data', 'Documento', 'Valor/Usuário', 'Detalhe'], [
      ...d.titulos.map((t) => ['TÍTULO', t.vencimento, t.documento, t.valor.toFixed(2).replace('.', ','), `NF ${t.nf} · emissão ${t.emissao} · ${t.dias} dias`]),
      ...d.acordos.map((a) => ['ACORDO', a.data, String(a.id), a.valor.toFixed(2).replace('.', ','), `${a.parcelas}x · ${a.status} · ${a.usuario}`]),
      ...d.historico.map((x) => ['COBRANÇA', x.dataHora, x.documento, x.usuario, `${x.situacao} · ${x.observacao}`]),
    ]) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(`Dossiê de cobrança · ${d.cliente}`, corpo) }, 'Imprimir / salvar PDF'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
