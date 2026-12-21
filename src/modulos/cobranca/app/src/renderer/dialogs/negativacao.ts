// Negativação e protesto: funil com aviso prévio, prazo, envio, efetivação e baixa depois do pagamento.
import type { ConfigNegativacao, LinhaNegativacao, StatusNegativacao } from '../../shared/types.js';
import { chamar } from '../api.js';
import { contarTipos, filtroTipoDoc, passaTipo, alerta, baixarCsv, campo, comEspera, confirmar, h, hojeBR, inteiro, limpar, modal, moeda, perguntar, selecao, tabela, toast, docEl } from '../ui.js';
import { abrirAnuencia, cartaAvulsa } from './documentos.js';
import { abrirHistorico } from './historico.js';
import { enviarAoBiro, importarRetornoBiro, telaBiro } from './biro.js';

/** 14 dígitos = CNPJ, 11 = CPF; o resto fica como veio. */
const fmtCnpj = (v: string) => {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return v;
};
/** dd/mm/aaaa -> número para comparar datas. */
const dataNum = (br: string) => { const [d, m, a] = String(br ?? '').split('/'); return Number(`${a ?? ''}${m ?? ''}${d ?? ''}`) || 0; };

const ETAPAS: { k: StatusNegativacao; rot: string; dica: string }[] = [
  { k: 'BAIXAR', rot: 'Pagou: tirar o nome', dica: 'Já pagaram e continuam negativados/protestados. Retire no birô; no protesto, emita a carta de anuência para o cliente levar ao cartório. Depois marque como baixado.' },
  { k: 'CANDIDATO', rot: 'Candidatos', dica: 'Títulos que passaram das regras (dias de atraso e valor) e ainda não receberam aviso.' },
  { k: 'NOTIFICADO', rot: 'Avisados, no prazo', dica: 'Receberam o aviso prévio e ainda estão dentro do prazo para pagar.' },
  { k: 'PRONTO', rot: 'Prazo vencido', dica: 'O prazo do aviso acabou sem pagamento: já podem ser enviados ao birô ou ao cartório.' },
  { k: 'ENVIADO', rot: 'Enviados', dica: 'Enviados ao birô ou cartório, aguardando confirmação.' },
  { k: 'NEGATIVADO', rot: 'Negativados', dica: 'Registrados no Serasa/SPC/Boa Vista e ainda em aberto.' },
  { k: 'PROTESTADO', rot: 'Protestados', dica: 'Protestados em cartório e ainda em aberto.' },
  { k: 'BAIXADO', rot: 'Baixados', dica: 'Nome retirado ou pago depois do aviso (últimos 60 dias).' },
];


export async function telaNegativacao(): Promise<void> {
  let d = await comEspera(() => chamar<{ linhas: LinhaNegativacao[]; config: ConfigNegativacao }>('neg:funil'), 'Montando o funil...');
  if (!d) return;
  const m = modal('Negativação e protesto', { largura: 'min(1300px, 97vw)', classe: 'modal-cheia' });
  let etapa: StatusNegativacao = d.linhas.some((l) => l.status === 'BAIXAR') ? 'BAIXAR' : d.linhas.some((l) => l.status === 'PRONTO') ? 'PRONTO' : 'CANDIDATO';
  const marcados = new Set<string>();
  const chips = h('div', { class: 'hg-operadores' });
  const dica = h('div', { class: 'ajuda neg-dica' });
  const area = h('div', { class: 'rolagem hg-tabela neg-area' });
  const acoes = h('div', { class: 'neg-acoes' });
  const info = h('div', { class: 'total-linha' });
  const regras = h('div', { class: 'cinza neg-regras' });

  const recarregar = async () => {
    const n = await comEspera(() => chamar<{ linhas: LinhaNegativacao[]; config: ConfigNegativacao }>('neg:funil'), 'Atualizando...');
    if (n) { d = n; marcados.clear(); desenhar(); }
  };
  const tipos = new Set<string>();
  const naTela = (l: LinhaNegativacao) => l.status === etapa && passaTipo(l.documento, tipos);
  const chaveL = (l: LinhaNegativacao) => (l.id ? `#${l.id}` : l.documento);
  const abertosG = new Set<string>();   // CNPJs com os títulos abertos na tela
  const sel = () => (d?.linhas ?? []).filter((l) => naTela(l) && marcados.has(chaveL(l)));
  const mover = async (para: 'ENVIADO' | 'NEGATIVADO' | 'PROTESTADO' | 'BAIXADO' | 'CANCELADO', pergunta: string) => {
    const s = sel();
    if (!s.length) { toast('Marque os títulos primeiro.', 'info'); return; }
    const obs = await perguntar(`${pergunta}\n\n${s.length} título(s), ${moeda(s.reduce((a, x) => a + x.valor, 0))}.\n\nObservação (opcional, ex.: nº do protocolo):`, 'Confirmar', '');
    if (obs === null) return;
    const r = await comEspera(() => chamar<string>('neg:mover', s.map((x) => x.id), para, '', obs), 'Gravando...');
    if (r) { toast(r, 'ok'); await recarregar(); }
  };

  const desenhar = () => {
    const ls = d?.linhas ?? [];
    const cfg = d!.config;
    regras.textContent = `Regras: ${cfg.diasMinimos}+ dias e ${moeda(cfg.valorMinimo)}+ · prazo ${cfg.prazoDias} dias · aviso por ${cfg.canal === 'AMBOS' ? 'e-mail e WhatsApp' : cfg.canal === 'EMAIL' ? 'e-mail' : 'WhatsApp'}`;
    limpar(chips).append(...ETAPAS.map((e) => {
      const n = ls.filter((l) => l.status === e.k).length;
      return h('button', { class: `chip${etapa === e.k ? ' ativo' : ''}${(e.k === 'BAIXAR' || e.k === 'PRONTO') && n ? ' chip-alerta' : ''}`, title: e.dica, onclick: () => { etapa = e.k; marcados.clear(); abertosG.clear(); desenhar(); } },
        e.rot, h('span', { class: 'chip-num' }, inteiro(n)));
    }));
    dica.textContent = ETAPAS.find((e) => e.k === etapa)!.dica;
    // agrupa por CNPJ/CPF (o mesmo cliente pode ter mais de um código ou títulos de mais de uma empresa)
    const chaveG = (l: LinhaNegativacao) => (l.cnpj.replace(/\D/g, '') || `COD:${l.codigo}`);
    const grupos = new Map<string, LinhaNegativacao[]>();
    for (const l of ls.filter(naTela)) grupos.set(chaveG(l), [...(grupos.get(chaveG(l)) ?? []), l]);
    // dentro do CNPJ: por empresa e, em cada empresa, pelo vencimento
    for (const g of grupos.values()) g.sort((a, b) => a.empresa.localeCompare(b.empresa) || dataNum(a.vencimento) - dataNum(b.vencimento));
    const ordemG = [...grupos.values()].sort((a, b) => Math.max(...b.map((x) => x.dias)) - Math.max(...a.map((x) => x.dias)) || a[0].cliente.localeCompare(b[0].cliente));
    const v = ordemG.flat();
    const todos = h('input', { type: 'checkbox', title: 'Marcar todos' }) as HTMLInputElement;
    todos.checked = v.length > 0 && v.every((l) => marcados.has(chaveL(l)));
    todos.addEventListener('change', () => { for (const l of v) todos.checked ? marcados.add(chaveL(l)) : marcados.delete(chaveL(l)); desenhar(); });
    const marca = (l: LinhaNegativacao) => {
      const c = h('input', { type: 'checkbox' }) as HTMLInputElement;
      c.checked = marcados.has(chaveL(l));
      c.addEventListener('change', () => { c.checked ? marcados.add(chaveL(l)) : marcados.delete(chaveL(l)); atualizarInfo(); });
      return c;
    };
    // colunas conforme a etapa: só aparece o que tem informação naquela etapa
    type Col = { k: string; titulo: string; classe?: string; valor: (x: LinhaNegativacao) => Node | string; grupo: (g: LinhaNegativacao[]) => Node | string };
    const contato = (l: LinhaNegativacao[]) => (l.some((x) => x.email) ? h('span', { class: 'cinza' }, 'e-mail') : l.some((x) => x.telefone) ? h('span', { class: 'cinza' }, 'só telefone') : h('span', { class: 'status st-erro' }, 'sem contato'));
    const efet = (x: LinhaNegativacao) => h('span', null, x.efetivadoEm ? `${x.efetivadoEm}${x.tipo ? ` · ${x.tipo === 'PROTESTO' ? 'protesto' : 'negativação'}` : ''}` : '-',
      x.anuenciaEm ? h('small', { class: 'melhor', style: 'display:block' }, `${x.tipo === 'PROTESTO' ? 'carta de anuência' : 'quitação'} ${x.anuenciaEm}`) : '');
    const TODAS: Col[] = [
      { k: 'cnpj', titulo: 'CNPJ/CPF', valor: (x) => (x.cnpj ? fmtCnpj(x.cnpj) : h('span', { class: 'status st-erro' }, 'falta')), grupo: (g) => (g[0].cnpj ? fmtCnpj(g[0].cnpj) : h('span', { class: 'status st-erro' }, 'falta')) },
      { k: 'empresa', titulo: 'Empresa', valor: (x) => (x.empresa ? h('span', { class: 'tag-base' }, x.empresa) : '-'),
        grupo: (g) => h('span', null, ...[...new Set(g.map((x) => x.empresa).filter(Boolean))].map((e) => h('span', { class: 'tag-base', style: 'margin-right:4px' }, `${e} (${g.filter((x) => x.empresa === e).length})`))) },
      { k: 'titulo', titulo: 'Título', valor: (x) => docEl(x.documento), grupo: (g) => `${g.length} títulos` },
      { k: 'venc', titulo: 'Vencimento', valor: (x) => x.vencimento, grupo: (g) => g.reduce((a, x) => (dataNum(x.vencimento) < dataNum(a.vencimento) ? x : a), g[0]).vencimento },
      { k: 'atraso', titulo: 'Atraso', classe: 'c', valor: (x) => (x.emAberto ? `${x.dias} d` : 'pago'), grupo: (g) => (g.some((x) => x.emAberto) ? `${Math.max(...g.map((x) => x.dias))} d` : 'pago') },
      { k: 'valor', titulo: 'Valor', classe: 'd', valor: (x) => moeda(x.valor), grupo: (g) => h('strong', null, moeda(g.reduce((a, x) => a + x.valor, 0))) },
      { k: 'contato', titulo: 'Contato', valor: (x) => contato([x]), grupo: contato },
      { k: 'aviso', titulo: 'Aviso', valor: (x) => (x.notificadoEm ? `${x.notificadoEm} · ${x.notificadoPor.toLowerCase()}` : '-'), grupo: (g) => (g[0].notificadoEm ? `${g[0].notificadoEm} · ${g[0].notificadoPor.toLowerCase()}` : '-') },
      { k: 'prazo', titulo: 'Prazo até', valor: (x) => x.prazoAte || '-', grupo: (g) => g[0].prazoAte || '-' },
      { k: 'efet', titulo: 'Efetivado', valor: efet, grupo: (g) => efet(g[0]) },
      { k: 'obs', titulo: 'Obs.', classe: 'obs', valor: (x) => h('span', null, x.observacao || '',
          x.exclusaoEnviadaEm ? h('small', { class: 'neg-retorno' }, `exclusão enviada em ${x.exclusaoEnviadaEm}, aguardando retorno`) : '',
          x.retornoBiro ? h('small', { class: `neg-retorno${/recusad/.test(x.retornoBiro) ? ' erro' : ''}` }, `birô: ${x.retornoBiro}`) : ''),
        grupo: (g) => (g.some((x) => /recusad/.test(x.retornoBiro ?? '')) ? h('small', { class: 'neg-retorno erro' }, 'birô recusou (abra para ver)') : g.some((x) => x.exclusaoEnviadaEm) ? h('small', { class: 'neg-retorno' }, 'exclusão enviada') : '') },
    ];
    const VISIVEIS: Record<string, string[]> = {
      CANDIDATO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'contato'],
      NOTIFICADO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'aviso', 'prazo'],
      PRONTO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'aviso', 'prazo', 'obs'],
      ENVIADO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'aviso', 'obs'],
      NEGATIVADO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'efet', 'obs'],
      PROTESTADO: ['cnpj', 'empresa', 'titulo', 'venc', 'atraso', 'valor', 'efet', 'obs'],
      BAIXAR: ['cnpj', 'empresa', 'titulo', 'venc', 'valor', 'efet', 'obs'],
      BAIXADO: ['cnpj', 'empresa', 'titulo', 'venc', 'valor', 'efet', 'obs'],
    };
    const cols = (VISIVEIS[etapa] ?? VISIVEIS.CANDIDATO).map((k) => TODAS.find((c) => c.k === k)!);
    const tab = tabela<LinhaNegativacao>([
      { titulo: '', valor: marca, largura: '28px' },
      { titulo: 'Cliente', classe: 'cli', valor: (x) => h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`) },
      ...cols.map((c) => ({ titulo: c.titulo, classe: c.classe, valor: c.valor })),
    ], v);
    tab.classList.add('tabela-neg');
    (tab.querySelector('th') as HTMLElement).appendChild(todos);
    // um CNPJ com vários títulos vira UMA linha (com os totais); a seta abre os títulos dele
    const trs = Array.from(tab.querySelectorAll('tbody tr')) as HTMLTableRowElement[];
    let i = 0;
    for (const g of ordemG) {
      const filhos = trs.slice(i, i + g.length);
      i += g.length;
      if (g.length < 2) continue;
      const chave = chaveG(g[0]);
      const aberto = abertosG.has(chave);
      const cg = h('input', { type: 'checkbox', title: 'Marcar todos os títulos deste CNPJ' }) as HTMLInputElement;
      cg.checked = g.every((l) => marcados.has(chaveL(l)));
      cg.indeterminate = !cg.checked && g.some((l) => marcados.has(chaveL(l)));
      cg.addEventListener('change', () => { for (const l of g) cg.checked ? marcados.add(chaveL(l)) : marcados.delete(chaveL(l)); desenhar(); });
      const seta = h('button', { class: 'neg-seta', title: aberto ? 'Esconder os títulos' : 'Ver os títulos', onclick: () => { aberto ? abertosG.delete(chave) : abertosG.add(chave); desenhar(); } }, aberto ? '▾' : '▸');
      const nomes = [...new Set(g.map((x) => `${x.codigo} - ${x.cliente}`))];
      const linha = h('tr', { class: `neg-grupo${aberto ? ' aberto' : ''}` },
        h('td', null, cg),
        h('td', { class: 'cli', title: nomes.join('\n') }, seta, ' ', h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(g[0].codigo, g[0].cliente) }, nomes[0]),
          nomes.length > 1 ? h('small', { class: 'cinza' }, ` +${nomes.length - 1} cód.`) : ''),
        ...cols.map((c) => h('td', { class: c.classe ?? '' }, c.k === 'titulo' ? h('a', { class: 'link-discreto', onclick: () => seta.click() }, `${g.length} títulos`) : c.grupo(g))));
      filhos[0].before(linha);
      for (const f of filhos) { f.classList.add('neg-filho'); if (!aberto) f.style.display = 'none'; }
      // aberto: uma linha por empresa antes dos títulos dela, com o subtotal
      if (aberto) {
        let k = 0;
        while (k < g.length) {
          const emp = g[k].empresa;
          let n = 0;
          while (k + n < g.length && g[k + n].empresa === emp) n++;
          const doEmp = g.slice(k, k + n);
          const ce = h('input', { type: 'checkbox', title: `Marcar os títulos de ${emp || 'sem empresa'}` }) as HTMLInputElement;
          ce.checked = doEmp.every((l) => marcados.has(chaveL(l)));
          ce.addEventListener('change', () => { for (const l of doEmp) ce.checked ? marcados.add(chaveL(l)) : marcados.delete(chaveL(l)); desenhar(); });
          filhos[k].before(h('tr', { class: 'neg-sub' },
            h('td', null, ce),
            h('td', { colspan: String(cols.length + 1) }, h('span', { class: 'tag-base' }, emp || 'sem empresa'),
              h('span', { class: 'cinza' }, `  ${n} título${n > 1 ? 's' : ''} · ${moeda(doEmp.reduce((a, x) => a + x.valor, 0))} · maior atraso ${Math.max(...doEmp.map((x) => x.dias))} d`))));
          k += n;
        }
      }
    }
    limpar(area).append(v.length ? tab : h('div', { class: 'vazio' }, 'Nenhum título nesta etapa.'));

    const b = (rot: string, fn: () => void, primario = false) => h('button', { class: `btn${primario ? ' btn-primario' : ''}`, onclick: fn }, rot);
    limpar(acoes);
    if (etapa === 'CANDIDATO') acoes.append(
      b('Enviar aviso prévio', async () => {
        const s = sel();
        if (!s.length) { toast('Marque os títulos primeiro.', 'info'); return; }
        const cli = new Set(s.map((x) => x.codigo)).size;
        if (!(await confirmar(`Enviar o aviso prévio para ${cli} cliente(s) (${s.length} título(s))?\n\nO prazo para pagar será de ${d!.config.prazoDias} dias. Depois disso os títulos aparecem em "Prazo vencido".`, 'Aviso prévio', 'Enviar', 'Voltar'))) return;
        const r = await comEspera(() => chamar<string>('neg:notificar', s.map((x) => x.documento)), 'Enviando os avisos...');
        if (r) { await alerta(r, 'Aviso prévio'); await recarregar(); }
      }, true),
      b('Já avisei por carta/AR', async () => {
        const s = sel();
        if (!s.length) { toast('Marque os títulos primeiro.', 'info'); return; }
        const meio = await perguntar('Como o cliente foi avisado? (ex.: CARTA, AR, CARTÓRIO)', 'Aviso feito por fora', 'CARTA');
        if (!meio) return;
        const r = await comEspera(() => chamar<string>('neg:avisoManual', s.map((x) => x.documento), meio));
        if (r) { toast(r, 'ok'); await recarregar(); }
      }));
    const idsSel = () => { const s = sel().filter((x) => x.id); if (!s.length) toast('Marque os títulos primeiro.', 'info'); return s.map((x) => x.id); };
    if (etapa === 'PRONTO') acoes.append(
      b('Enviar ao birô', () => { const ids = idsSel(); if (ids.length) void enviarAoBiro('I', ids, () => void recarregar()); }, true),
      b('Planilha para o birô/cartório', () => {
        const s = sel().length ? sel() : v;
        baixarCsv(`negativacao_${hojeBR().split('/').reverse().join('-')}.csv`, ['CNPJ/CPF', 'Nome', 'Código', 'Empresa credora', 'Documento', 'Vencimento', 'Valor', 'Dias de atraso', 'Aviso em', 'Aviso por'],
          s.map((x) => [x.cnpj.replace(/\D/g, ''), x.cliente, x.codigo, x.empresa, x.documento, x.vencimento, x.valor.toFixed(2).replace('.', ','), x.dias, x.notificadoEm, x.notificadoPor]));
      }),
      b('Marcar como enviados', () => void mover('ENVIADO', 'Marcar como enviados ao birô/cartório?')),
      b('Negativados', () => void mover('NEGATIVADO', 'Confirmar que foram negativados?')),
      b('Protestados', () => void mover('PROTESTADO', 'Confirmar que foram protestados? (o título também é marcado como protestado no ERP)')),
      b('Cancelar', () => void mover('CANCELADO', 'Cancelar e tirar do funil?')));
    if (etapa === 'ENVIADO') acoes.append(
      b('Importar retorno do birô', () => void importarRetornoBiro(() => void recarregar())),
      b('Negativados', () => void mover('NEGATIVADO', 'Confirmar que foram negativados?'), true),
      b('Protestados', () => void mover('PROTESTADO', 'Confirmar que foram protestados?')),
      b('Cancelar envio', () => void mover('CANCELADO', 'Cancelar? Lembre de retirar no birô/cartório, se já estiver lá.')));
    if (etapa === 'NOTIFICADO') acoes.append(b('Cancelar aviso', () => void mover('CANCELADO', 'Cancelar e tirar do funil?')));
    if (etapa === 'BAIXAR' || etapa === 'NEGATIVADO') acoes.append(
      b('Tirar o nome no birô', () => { const ids = idsSel(); if (ids.length) void enviarAoBiro('E', ids, () => void recarregar()); }, etapa === 'BAIXAR'),
      b('Importar retorno do birô', () => void importarRetornoBiro(() => void recarregar())));
    if (etapa === 'BAIXAR' || etapa === 'NEGATIVADO' || etapa === 'PROTESTADO') acoes.append(
      b(etapa === 'BAIXAR' ? 'Nome retirado: marcar como baixado' : 'Marcar como baixado', () => void mover('BAIXADO', 'Confirmar que o nome já foi retirado no birô/cartório?')));
    // carta de anuência: sempre disponível. Nos pagos, usa os marcados; senão escolhe o cliente e os títulos pagos no ERP
    if (etapa === 'BAIXAR') acoes.append(h('button', { class: 'btn btn-primario', title: 'Marque os títulos da lista, ou clique sem marcar para buscar qualquer cliente com título pago no ERP (protesto feito por fora do sistema)', onclick: () => {
      const s = sel().filter((x) => x.id);
      if (s.length) void abrirAnuencia(s.map((x) => x.id), () => void recarregar());
      else void cartaAvulsa(() => void recarregar());
    } }, '📄 Carta de anuência'));
    atualizarInfo();
  };
  const atualizarInfo = () => {
    const v = (d?.linhas ?? []).filter(naTela);
    const s = sel();
    info.textContent = `${inteiro(v.length)} título(s) · ${moeda(v.reduce((a, x) => a + x.valor, 0))}${s.length ? ` · ${s.length} marcado(s): ${moeda(s.reduce((a, x) => a + x.valor, 0))}` : ''}`;
  };

  m.corpo.classList.add('neg-corpo');
  m.corpo.append(chips, h('div', { class: 'neg-linha' }, dica,
    filtroTipoDoc(() => contarTipos((d?.linhas ?? []).filter((l) => l.status === etapa).map((l) => l.documento)), tipos, () => { marcados.clear(); desenhar(); }), regras), h('div', { class: 'neg-linha' }, acoes, info), area);
  m.rodape.append(
    h('button', { class: 'btn', title: 'O que a lei exige para negativar, protestar e tirar o nome', onclick: () => explicarLeis() }, '⚖ O que diz a lei'),
    h('button', { class: 'btn', title: 'Birô contratado, layout do arquivo, retorno e webservice', onclick: () => void telaBiro() }, 'Birô (Serasa/SPC)'),
    h('button', { class: 'btn', onclick: () => void regrasNegativacao(d!.config).then(async (ok) => { if (ok) await recarregar(); }) }, 'Regras'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

async function regrasNegativacao(c: ConfigNegativacao): Promise<boolean> {
  return new Promise((resolve) => {
    const m = modal('Regras de negativação e protesto', { largura: 'min(560px, 95vw)' });
    const num = (v: number, min = '0') => { const i = h('input', { class: 'campo', type: 'number', min, style: 'width:120px' }) as HTMLInputElement; i.value = String(v); return i; };
    const dias = num(c.diasMinimos, '1'), valor = num(c.valorMinimo), prazo = num(c.prazoDias, '10');
    const canal = selecao(['E-mail', 'WhatsApp', 'E-mail e WhatsApp'], c.canal === 'EMAIL' ? 'E-mail' : c.canal === 'WHATSAPP' ? 'WhatsApp' : 'E-mail e WhatsApp');
    m.corpo.append(
      campo('Entrar no funil a partir de (dias de atraso)', dias),
      campo('Valor mínimo do título (R$)', valor),
      campo('Prazo para pagar depois do aviso (dias)', prazo, 'Mínimo de 10 dias.'),
      campo('Aviso prévio por', canal));
    let salvo = false;
    m.rodape.append(
      h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
      h('button', { class: 'btn btn-primario', onclick: async () => {
        const r = await comEspera(() => chamar<string>('neg:salvarConfig', {
          diasMinimos: Number(dias.value) || 60, valorMinimo: Number(valor.value) || 0, prazoDias: Number(prazo.value) || 10,
          canal: canal.value === 'E-mail' ? 'EMAIL' : canal.value === 'WhatsApp' ? 'WHATSAPP' : 'AMBOS',
        } as ConfigNegativacao));
        if (r) { toast(r, 'ok'); salvo = true; m.fechar(); }
      } }, 'Salvar'));
    m.aoFechar(() => resolve(salvo));
  });
}

/** Resumo das regras legais da negativação e do protesto (para o supervisor consultar antes de agir). */
function explicarLeis(): void {
  const m = modal('Negativação e protesto: o que diz a lei', { largura: 'min(860px, 96vw)' });
  const item = (titulo: string, lei: string, texto: string, naPratica: string) => h('div', { class: 'lei-item' },
    h('div', { class: 'lei-tit' }, h('strong', null, titulo), h('span', { class: 'lei-ref' }, lei)),
    h('p', null, texto), h('p', { class: 'lei-pratica' }, h('strong', null, 'No sistema: '), naPratica));
  m.corpo.append(h('div', { class: 'rolagem lei-area' },
    h('div', { class: 'aviso-info' }, 'Resumo para consulta rápida. Não substitui a orientação do jurídico da empresa. Em caso de dúvida num caso concreto, consulte o advogado antes de negativar ou protestar.'),
    h('h4', null, 'Antes de negativar'),
    item('O devedor precisa ser avisado antes', 'CDC, art. 43, § 2º',
      'A abertura de cadastro com dados do consumidor tem de ser comunicada a ele por escrito, antes do registro. A lei não fixa quantos dias: o prazo usado pelos birôs fica, em geral, entre 10 e 15 dias depois da carta.',
      'o aviso prévio da empresa (mínimo de 10 dias) vem antes do envio ao birô. Depois, o birô manda o comunicado oficial e espera o prazo dele.'),
    item('Quem manda o comunicado oficial é o birô', 'STJ, Súmula 359',
      'Cabe ao órgão que mantém o cadastro (Serasa, SPC, Boa Vista) notificar o devedor antes da inscrição. O credor informa a dívida; o birô avisa.',
      'o aviso da empresa é um cuidado a mais, não substitui o do birô. Por isso o birô exige o endereço do devedor.'),
    item('A carta não precisa de AR', 'STJ, Súmula 404',
      'Basta o birô provar que enviou a carta ao endereço informado; não é preciso aviso de recebimento.',
      'o endereço precisa estar certo e atualizado: carta em endereço errado é um motivo frequente de negativação discutida na Justiça.'),
    item('A dívida precisa ser certa e estar vencida', 'CDC, art. 43 e art. 42',
      'Só se negativa dívida existente, vencida e não paga, no valor correto. Negativar dívida paga, contestada ou com valor errado gera dano moral.',
      'o funil só mostra títulos em aberto no ERP, acima dos dias e do valor mínimos. Título em acordo não entra. Confira os casos com pagamento ainda não baixado (Já pagou, comprovantes).'),
    h('h4', null, 'Depois de negativar'),
    item('Pagou: tirar o nome em até 5 dias úteis', 'STJ, Súmula 548',
      'Cabe ao credor pedir a exclusão do registro em até 5 dias úteis depois do pagamento integral. Passou do prazo, o devedor pode pedir indenização.',
      'o título pago aparece sozinho em "Pagou: tirar o nome". Use "Tirar o nome no birô" no mesmo dia.'),
    item('Prazo máximo do registro: 5 anos', 'CDC, art. 43, § 1º e STJ, Súmula 323',
      'A informação negativa pode ficar no cadastro por no máximo 5 anos, contados do vencimento da dívida.',
      'títulos vencidos há mais de 5 anos não devem ir ao birô; o birô costuma recusar.'),
    item('Registro irregular com outro registro anterior', 'STJ, Súmula 385',
      'Se o devedor já tinha outra negativação legítima, uma anotação irregular não gera dano moral, mas tem de ser cancelada.',
      'não dispensa o cuidado: o registro errado precisa ser retirado do mesmo jeito.'),
    h('h4', null, 'Cobrança'),
    item('Cobrar sem constranger', 'CDC, art. 42 e art. 71',
      'Na cobrança, o devedor não pode ser exposto ao ridículo nem sofrer constrangimento ou ameaça. Também não se pode falar da dívida com terceiros (vizinhos, clientes, funcionários que não cuidam do assunto).',
      'o aviso prévio vai só para o e-mail ou WhatsApp do cadastro do cliente. Os textos prontos e modelos não devem ter ameaça ou exposição.'),
    item('Dados pessoais', 'LGPD, art. 7º, X',
      'A proteção do crédito é base legal para tratar os dados do devedor e enviá-los ao birô, sem precisar do consentimento dele.',
      'Privacidade (LGPD) controla o prazo de guarda e a anonimização.'),
    h('h4', null, 'Protesto'),
    item('Protesto em cartório', 'Lei 9.492/1997',
      'O protesto prova a inadimplência de um título (duplicata, boleto, cheque). O cartório intima o devedor e dá prazo para pagar antes de lavrar o protesto. Duplicata sem aceite precisa do comprovante de entrega da mercadoria.',
      'o protesto é feito no cartório ou pelo portal da CENPROT; o sistema controla as etapas.'),
    item('Cancelar o protesto depois do pagamento', 'Lei 9.492/1997, art. 26',
      'Quem cancela o protesto é o devedor, no cartório, levando a carta de anuência do credor.',
      'botão "📄 Carta de anuência" em "Pagou: tirar o nome". Entregue a carta ao cliente logo depois do pagamento.'),
    h('h4', null, 'Cliente empresa (CNPJ)'),
    h('div', { class: 'lei-item' }, h('p', null, 'O CDC protege o consumidor. Empresa que compra para revender (supermercado, por exemplo) em geral não é considerada consumidora pelos tribunais. Mesmo assim, os birôs aplicam as mesmas regras (comunicado prévio, retirada em 5 dias úteis) para todo devedor, e os juízes costumam usar o mesmo critério. Por segurança, o sistema trata todos do mesmo jeito.')),
    h('p', { class: 'cinza', style: 'font-size:12px;margin-top:12px' }, 'Resumo revisado em dezembro de 2026.')));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
