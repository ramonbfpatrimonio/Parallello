// Recados do supervisor, Meu dia do operador, Qualidade das ligações,
// Previsão de entrada e o quadro para redistribuir tarefas arrastando.
import type { DiaPrevisao, LigacaoAvaliada, MeuDia, PainelQualidade, PrevisaoEntrada, Recado, RecadoEnviado, Tarefa } from '../../shared/types.js';
import { chamar } from '../api.js';
import { estado } from '../app.js';
import { anexar, card, comEspera, confirmar, docTela, h, inteiro, limpar, modal, moeda, secao, selecao, tabela, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

const esc = (s: string) => s;
const pctTxt = (v: number) => `${Math.round(v)}%`;
function barraPct(valor: number, cor: string, texto: string): HTMLElement {
  return h('span', { class: 'taxa' },
    h('span', { class: 'taxa-barra' }, h('span', { style: `width:${Math.max(0, Math.min(100, Math.round(valor)))}%;background:${cor}` })), texto);
}
const corNota = (n: number) => (n >= 8 ? '#1F7A5A' : n >= 6 ? '#B98A12' : '#B83B3B');

// ============================================================ recados (tela do operador)
let recadosIniciados = false;
const recadosNaTela = new Set<number>();
let caixaRecados: HTMLElement | null = null;

export function iniciarRecados(): void {
  if (recadosIniciados) return;
  recadosIniciados = true;
  void buscarRecados();
  setInterval(() => { void buscarRecados(); }, 15_000);   // a cada 15 segundos
}

async function buscarRecados(): Promise<void> {
  if (!estado.sessao || document.hidden) return;
  const l = await chamar<Recado[]>('recado:meus').catch(() => null);
  if (!l) return;
  for (const r of l) if (!recadosNaTela.has(r.id)) mostrarRecado(r);
}

function mostrarRecado(r: Recado): void {
  recadosNaTela.add(r.id);
  if (!caixaRecados || !caixaRecados.isConnected) { caixaRecados = h('div', { class: 'recados-caixa', role: 'region', 'aria-label': 'Recados do supervisor' }); document.body.appendChild(caixaRecados); }
  const sair = () => { el.classList.add('saindo'); setTimeout(() => el.remove(), 200); };
  const resp = h('textarea', { class: 'campo recado-resp', rows: 2, maxlength: 600, placeholder: `Responder para ${r.de}...` }) as HTMLTextAreaElement;
  const enviar = h('button', { class: 'btn btn-verde btn-mini', onclick: async () => {
    if (!resp.value.trim()) { resp.focus(); return; }
    enviar.disabled = true;
    const ok = await chamar<string>('recado:responder', r.id, resp.value.trim()).catch((e: Error) => { toast(e.message, 'erro'); return null; });
    enviar.disabled = false;
    if (ok) { toast(ok, 'ok'); sair(); }
  } }, 'Enviar resposta') as HTMLButtonElement;
  const caixaResp = h('div', { class: 'recado-resp-caixa', hidden: true }, resp, h('div', { class: 'recado-pe' }, h('button', { class: 'btn btn-mini', onclick: () => { caixaResp.hidden = true; botoes.hidden = false; } }, 'Cancelar'), enviar));
  resp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); enviar.click(); } });
  const botoes = h('div', { class: 'recado-pe' },
    h('button', { class: 'btn btn-mini', onclick: () => { botoes.hidden = true; caixaResp.hidden = false; resp.focus(); } }, 'Responder'),
    h('button', { class: 'btn btn-verde btn-mini', onclick: async () => { sair(); await chamar('recado:lido', r.id).catch(() => undefined); } }, 'Entendi'));
  const el = h('div', { class: `recado${r.urgente ? ' urgente' : ''}${r.respostaA ? ' resposta' : ''}`, role: 'alert' },
    h('div', { class: 'recado-cab' }, h('span', null, r.respostaA ? `💬 Resposta de ${r.de}` : r.urgente ? '📣 Recado urgente' : '📣 Recado'), h('small', null, `${r.de} · ${r.criadoEm.slice(11, 16) || r.criadoEm}`)),
    r.respostaA && r.textoOriginal ? h('div', { class: 'recado-orig' }, `Seu recado: ${r.textoOriginal}`) : null,
    h('div', { class: 'recado-texto' }, r.texto),
    botoes, caixaResp);
  caixaRecados.appendChild(el);
}

// ============================================================ meu dia (operador)
export async function abrirMeuDia(aoSair?: () => void): Promise<void> {
  const d = await comEspera(() => chamar<MeuDia>('op:meuDia'), 'Montando o seu dia...');
  if (!d) { if (aoSair) aoSair(); return; }
  const m = modal(aoSair ? 'Antes de sair: o seu dia' : 'Meu dia', { largura: '820px' });
  const taxa = d.ligacoes ? (d.atendidas / d.ligacoes) * 100 : 0;
  const grupos: [string, string, typeof d.amanhaItens][] = [
    ['Promessas de pagamento', 'O cliente prometeu pagar nesse dia: confira se pagou', d.amanhaItens.filter((x) => x.tipo === 'PROMESSA')],
    ['Parcelas de acordo', 'Parcelas que vencem: um lembrete ajuda a não quebrar o acordo', d.amanhaItens.filter((x) => x.tipo === 'ACORDO')],
    ['Retornos marcados', 'Clientes que você marcou para ligar de novo', d.amanhaItens.filter((x) => x.tipo === 'RETORNO')],
  ];
  // um cliente por linha em cada grupo
  const porCliente = (l: typeof d.amanhaItens) => {
    const mp = new Map<string, { codigo: string; cliente: string; valor: number; docs: string[]; quando: string }>();
    for (const x of l) {
      const k = x.codigo || x.cliente;
      const o = mp.get(k) ?? { codigo: x.codigo, cliente: x.cliente, valor: 0, docs: [], quando: x.quando };
      o.valor += x.valor; o.docs.push(x.documento.startsWith('Acordo') ? x.documento : docTela(x.documento)); if (x.quando && (!o.quando || x.quando < o.quando)) o.quando = x.quando;
      mp.set(k, o);
    }
    return [...mp.values()];
  };
  m.corpo.append(
    h('div', { class: 'cards' },
      card('Registros hoje', inteiro(d.registros), '#2F6FA8', `${inteiro(d.clientes)} cliente(s) cobrados`),
      card('Ligações', d.metaLigacoes ? `${inteiro(d.ligacoes)} de ${inteiro(d.metaLigacoes)}` : inteiro(d.ligacoes), d.metaLigacoes && d.ligacoes >= d.metaLigacoes ? '#1F7A5A' : '#2F6FA8',
        d.ligacoes ? `${pctTxt(taxa)} atendidas${d.metaLigacoes ? (d.ligacoes >= d.metaLigacoes ? ' · meta batida' : ` · faltaram ${d.metaLigacoes - d.ligacoes}`) : ''}` : 'nenhuma ligação registrada'),
      card('Tarefas concluídas', inteiro(d.tarefasConcluidas), '#B98A12', `${inteiro(d.tarefasPendentes)} ainda pendente(s)`),
      card('Recebido hoje dos seus clientes', moeda(d.recebidoHoje), '#1F7A5A', `${inteiro(d.titulosHoje)} título(s) pago(s) depois da sua cobrança`)),
    d.promessasHoje.feitas ? h('p', { class: 'meudia-frase' }, `Hoje você conseguiu ${d.promessasHoje.feitas} promessa(s) de pagamento${d.promessasHoje.valor ? `, somando ${moeda(d.promessasHoje.valor)}` : ''}.`) : h('span'),
    secao(`Para o próximo dia útil (${d.amanha})`),
    d.amanhaItens.length
      ? h('div', { class: 'meudia-grupos' }, grupos.filter(([, , l]) => l.length).map(([tit, dica, l]) => h('div', { class: 'meudia-grupo' },
          h('div', { class: 'meudia-grupo-tit', title: dica }, tit, h('small', null, ` · ${porCliente(l).length} cliente(s) · ${moeda(l.reduce((a, x) => a + x.valor, 0))}`)),
          tabela<ReturnType<typeof porCliente>[number]>([
            { titulo: 'Cliente', valor: (x) => x.cliente },
            { titulo: 'Hora', classe: 'c', valor: (x) => x.quando || '-' },
            { titulo: 'Títulos', valor: (x) => h('span', { class: 'cinza' }, x.docs.slice(0, 3).join(', ') + (x.docs.length > 3 ? ` +${x.docs.length - 3}` : '')) },
            { titulo: 'Valor', classe: 'd', valor: (x) => moeda(x.valor) },
          ], porCliente(l), { classeLinha: () => 'linha-clicavel', aoClicar: (x) => void abrirHistorico(x.codigo, x.cliente) }))))
      : h('div', { class: 'vazio' }, 'Nada marcado para o próximo dia útil.'));
  m.rodape.append(h('span', { class: 'espaco' }), h('button', { class: aoSair ? 'btn' : 'btn btn-verde', onclick: () => m.fechar() }, aoSair ? 'Voltar ao trabalho' : 'Fechar'));
  if (aoSair) m.rodape.append(h('button', { class: 'btn btn-verde', onclick: () => { m.fechar(); aoSair(); } }, 'Sair do sistema'));
}

// ============================================================ recados (supervisão)
export async function telaRecados(para?: string): Promise<void> {
  const ops = await comEspera(() => chamar<string[]>('tarefas:operadores'));
  if (!ops) return;
  const m = modal(para ? `Recado para ${para}` : 'Recados para a equipe', { largura: '880px' });
  const alvo = para ? ops.find((o) => o.trim().toUpperCase() === para.trim().toUpperCase()) ?? para : '';
  if (alvo && !ops.includes(alvo)) ops.push(alvo);
  const escolhidos = new Set<string>([alvo || '*']);
  const chips = h('div', { class: 'emp-escolha' });
  const desenharChips = () => anexar(limpar(chips), [{ v: '*', r: 'Todos os operadores' }, ...ops.map((o) => ({ v: o, r: o }))].map((o) => h('button', {
    class: `chip${escolhidos.has(o.v) ? ' ativo' : ''}`, type: 'button',
    onclick: () => {
      if (o.v === '*') { escolhidos.clear(); escolhidos.add('*'); }
      else { escolhidos.delete('*'); if (escolhidos.has(o.v)) escolhidos.delete(o.v); else escolhidos.add(o.v); if (!escolhidos.size) escolhidos.add('*'); }
      desenharChips();
    },
  }, o.r)));
  desenharChips();
  const texto = h('textarea', { class: 'campo', rows: 3, maxlength: 600, placeholder: 'Ex.: Hoje a prioridade é a faixa de 31 a 60 dias. Quem fechar acordo me avisa.' }) as HTMLTextAreaElement;
  const urgente = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const lista = h('div');
  const carregar = async () => {
    const r = await chamar<RecadoEnviado[]>('recado:enviados', 7).catch(() => null);
    if (!r) return;
    anexar(limpar(lista), r.length ? h('div', { class: 'tabela-caixa' }, tabela<RecadoEnviado>([
      { titulo: 'Enviado', valor: (x) => h('span', null, x.criadoEm, h('br'), h('small', { class: 'cinza' }, `por ${x.de}`)) },
      { titulo: 'Recado', valor: (x) => h('span', { class: x.urgente ? 'recado-lista urgente' : 'recado-lista' }, x.urgente ? '📣 ' : '', esc(x.texto)) },
      { titulo: 'Quem já leu', valor: (x) => {
        const lidos = x.para.filter((p) => p.lidoEm);
        return h('span', { title: x.para.map((p) => `${p.operador}: ${p.lidoEm ? `leu ${p.lidoEm}` : 'ainda não leu'}`).join('\n') },
          barraPct((lidos.length / x.para.length) * 100, lidos.length === x.para.length ? '#1F7A5A' : '#B98A12', `${lidos.length} de ${x.para.length}`),
          x.para.length <= 3 ? h('small', { class: 'cinza', style: 'display:block' }, x.para.map((p) => `${p.operador}${p.lidoEm ? ' ✓' : ''}`).join(', ')) : null);
      } },
      { titulo: 'Respostas', valor: (x) => {
        const rs = x.para.filter((p) => p.resposta);
        return rs.length ? h('div', null, ...rs.map((p) => h('div', { class: 'recado-resp-lista' }, h('strong', null, `${p.operador}: `), p.resposta ?? '', h('small', { class: 'cinza' }, ` · ${(p.respondidoEm ?? '').slice(0, 16)}`)))) : h('span', { class: 'cinza' }, '-');
      } },
      { titulo: '', valor: (x) => h('button', { class: 'btn btn-mini', title: 'Apaga o recado (quem ainda não leu não vai ver)', onclick: async (e: Event) => {
        e.stopPropagation();
        if (!(await confirmar('Apagar este recado? Quem ainda não leu não vai mais ver.', 'Apagar recado', 'Apagar', 'Cancelar'))) return;
        if (await comEspera(() => chamar('recado:apagar', x.grupo).then(() => true))) void carregar();
      } }, 'Apagar') },
    ], r)) : h('div', { class: 'vazio' }, 'Nenhum recado nos últimos 7 dias.'));
  };
  m.corpo.append(
    h('p', { class: 'ajuda' }, 'O recado aparece no alto da tela do operador em até 15 segundos e fica lá até ele clicar em "Entendi". Aqui embaixo você vê quem já leu.'),
    h('div', { class: 'rot-rot', style: 'margin-top:8px' }, 'Para'), chips,
    h('div', { class: 'rot-rot', style: 'margin-top:10px' }, 'Recado'), texto,
    h('div', { class: 'recado-envio' },
      h('label', { class: 'rot-sozinho' }, urgente, ' Urgente (aparece em vermelho)'),
      h('span', { class: 'espaco' }),
      h('button', { class: 'btn btn-verde', onclick: async () => {
        const r = await comEspera(() => chamar<string>('recado:enviar', [...escolhidos], texto.value, urgente.checked), 'Enviando...');
        if (r) { toast(r, 'ok'); texto.value = ''; urgente.checked = false; void carregar(); }
      } }, 'Enviar recado')),
    secao('Enviados nos últimos 7 dias'), lista);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  void carregar();
  setTimeout(() => texto.focus(), 50);
}

// ============================================================ qualidade das ligações (supervisão)
const minSeg = (s: number) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '-');

export async function telaQualidade(): Promise<void> {
  const m = modal('Qualidade das ligações', { largura: '1120px' });
  const per = selecao(['7', '30', '90'], '7');
  Array.from(per.options).forEach((o) => { o.textContent = `Últimos ${o.value} dias`; });
  const op = selecao([], '', 'Todos os operadores');
  const corpo = h('div');
  let opsCarregados = false;
  const carregar = async () => {
    const p = await comEspera(() => chamar<PainelQualidade>('qual:painel', Number(per.value), op.value), 'Carregando as ligações...');
    if (!p) return;
    if (!opsCarregados) { opsCarregados = true; p.operadores.forEach((o) => op.appendChild(h('option', { value: o.operador }, o.operador))); }
    const av = p.ligacoes.filter((l) => l.nota !== null);
    const media = av.length ? av.reduce((a, l) => a + (l.nota ?? 0), 0) / av.length : null;
    const pend = p.ligacoes.filter((l) => !l.avaliada).length;
    anexar(limpar(corpo),
      !p.ligadaAvaliacao ? h('div', { class: 'auto-aviso' }, 'A avaliação está desligada. Ligue em Integrações → Transcrição de ligações.') : null,
      h('div', { class: 'cards' },
        card('Ligações transcritas', inteiro(p.ligacoes.length), '#2F6FA8', `${inteiro(av.length)} avaliada(s)${pend ? ` · ${pend} esperando` : ''}`),
        card('Nota média', media === null ? '-' : media.toFixed(1).replace('.', ','), media === null ? '#5B6B7F' : corNota(media), 'de 0 a 10: parte dos itens que o operador fez'),
        card('Item mais esquecido', p.itens[0] && p.itens[0].falhou ? `${p.itens[0].perc}%` : '-', '#B83B3B', p.itens[0] && p.itens[0].falhou ? `${p.itens[0].item} (feito nesta parte das ligações)` : 'nenhum item esquecido')),
      pend ? h('div', { class: 'acoes-esq' }, h('button', { class: 'btn btn-mini', onclick: async () => {
        const r = await comEspera(() => chamar<string>('qual:pendentes'), 'Avaliando as ligações...');
        if (r) { toast(r, 'ok', 7000); void carregar(); }
      } }, `Avaliar as ${pend} ligação(ões) que estão esperando`)) : null,
      h('div', { class: 'qual-dupla' },
        h('div', null, secao('Por operador'), p.operadores.length ? h('div', { class: 'tabela-caixa' }, tabela<PainelQualidade['operadores'][number]>([
          { titulo: 'Operador', valor: (o) => o.operador },
          { titulo: 'Ligações', classe: 'c', valor: (o) => `${o.avaliadas}/${o.ligacoes}` },
          { titulo: 'Nota', valor: (o) => (o.nota === null ? h('span', { class: 'cinza' }, '-') : barraPct(o.nota * 10, corNota(o.nota), o.nota.toFixed(1).replace('.', ','))) },
          { titulo: 'Mais esquece', valor: (o) => h('small', null, o.maisEsquecido || '-') },
        ], p.operadores, { classeLinha: () => 'linha-clicavel', aoClicar: (o) => { op.value = o.operador; void carregar(); } })) : h('div', { class: 'vazio' }, 'Nenhuma ligação transcrita no período.')),
        h('div', null, secao('O que a equipe faz nas ligações'), p.itens.length ? h('div', { class: 'qual-itens' }, p.itens.map((i) => h('div', { class: 'qual-item', title: `Feito em ${i.aplicavel - i.falhou} de ${i.aplicavel} ligação(ões) em que se aplicava` },
          h('span', { class: 'qual-item-rot' }, i.item), barraPct(i.perc, i.perc >= 80 ? '#1F7A5A' : i.perc >= 50 ? '#B98A12' : '#B83B3B', `${i.perc}%`)))) : h('div', { class: 'vazio' }, 'Sem avaliações ainda.'))),
      secao('Ligações'),
      p.ligacoes.length ? h('div', { class: 'tabela-caixa' }, tabela<LigacaoAvaliada>([
        { titulo: 'Data', valor: (l) => l.dataHora.slice(0, 16) },
        { titulo: 'Operador', valor: (l) => l.operador },
        { titulo: 'Cliente', valor: (l) => l.cliente },
        { titulo: 'Faixa', valor: (l) => h('small', null, l.faixa || '-') },
        { titulo: 'Duração', classe: 'c', valor: (l) => minSeg(l.segundos) },
        { titulo: 'Nota', classe: 'c', valor: (l) => (l.nota !== null ? h('strong', { style: `color:${corNota(l.nota)}` }, l.nota.toFixed(1).replace('.', ',')) : h('span', { class: 'cinza', title: l.erro || 'Esperando avaliação' }, l.erro ? 'erro' : '...')) },
        { titulo: 'Faltou', valor: (l) => h('small', { class: 'cinza' }, l.itens.filter((i) => i.ok === false).map((i) => i.item).slice(0, 2).join(' · ') + (l.itens.filter((i) => i.ok === false).length > 2 ? ' …' : '')) },
      ], p.ligacoes, { classeLinha: () => 'linha-clicavel', aoClicar: (l) => void detalheLigacao(l.id, carregar) })) : h('div', { class: 'vazio' }, 'Nenhuma ligação. As ligações aparecem aqui quando o operador usa o 🎤 Transcrever ligação e salva o registro.'));
  };
  per.addEventListener('change', () => void carregar());
  op.addEventListener('change', () => void carregar());
  m.corpo.append(h('div', { class: 'filtros-linha' }, per, op, h('span', { class: 'espaco' }), h('span', { class: 'ajuda' }, 'Clique numa ligação para ver o que foi dito e cada item conferido.')), corpo);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  void carregar();
}

async function detalheLigacao(id: number, aoMudar: () => void): Promise<void> {
  const l = await comEspera(() => chamar<LigacaoAvaliada>('qual:detalhe', id));
  if (!l) return;
  const m = modal(`Ligação · ${l.cliente}`, { largura: '900px' });
  const desenhar = (x: LigacaoAvaliada) => {
    anexar(limpar(m.corpo),
      h('div', { class: 'qual-cab' },
        h('div', null, h('strong', null, x.cliente), h('div', { class: 'cinza' }, `${x.dataHora} · ${x.operador} · ${x.faixa || 'faixa não informada'} · ${minSeg(x.segundos)}`)),
        x.nota !== null ? h('div', { class: 'qual-nota', style: `--tom:${corNota(x.nota)}` }, x.nota.toFixed(1).replace('.', ','), h('small', null, 'de 10')) : null),
      x.erro ? h('div', { class: 'auto-aviso' }, `Não foi possível avaliar: ${x.erro}`) : null,
      x.itens.length ? h('ul', { class: 'qual-check' }, x.itens.map((i) => h('li', { class: i.ok === true ? 'ok' : i.ok === false ? 'nao' : 'na' },
        h('span', { class: 'qual-marca' }, i.ok === true ? '✓' : i.ok === false ? '✗' : '–'),
        h('span', null, i.item, i.trecho ? h('small', null, ` "${i.trecho}"`) : i.ok === null ? h('small', null, ' não se aplica nesta ligação') : null)))) : null,
      x.pontoForte || x.melhorar ? h('div', { class: 'qual-dica' },
        x.pontoForte ? h('p', null, h('strong', null, 'Ponto forte: '), x.pontoForte) : null,
        x.melhorar ? h('p', null, h('strong', null, 'Para melhorar: '), x.melhorar) : null) : null,
      x.resumo ? h('div', null, secao('Resumo usado no registro'), h('p', null, x.resumo)) : null,
      secao('Conversa'),
      h('pre', { class: 'qual-conversa' }, x.texto));
  };
  desenhar(l);
  m.rodape.append(
    h('button', { class: 'btn', title: 'Confere a ligação de novo com os itens atuais', onclick: async () => {
      const r = await comEspera(() => chamar<LigacaoAvaliada>('qual:reavaliar', id), 'Avaliando...');
      if (r) { desenhar(r); aoMudar(); }
    } }, 'Avaliar de novo'),
    h('span', { class: 'espaco' }),
    h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
}

// ============================================================ previsão de entrada (supervisão)
export async function telaPrevisao(): Promise<void> {
  const m = modal('Previsão de entrada', { largura: '1100px' });
  const per = selecao(['15', '30', '60'], '30');
  Array.from(per.options).forEach((o) => { o.textContent = `Próximos ${o.value} dias`; });
  const corpo = h('div');
  const carregar = async () => {
    const p = await comEspera(() => chamar<PrevisaoEntrada>('sup:previsao', Number(per.value)), 'Calculando a previsão...');
    if (!p) return;
    const max = Math.max(1, ...p.dias.map((d) => d.promessas + d.acordos));
    const detalhe = h('div');
    let marcado: HTMLElement | null = null;
    const mostrarDia = (d: DiaPrevisao, el: HTMLElement | null) => {
      marcado?.classList.remove('ativo'); marcado = el; el?.classList.add('ativo');
      anexar(limpar(detalhe), secao(`${d.diaSemana} ${d.data} · previsto ${moeda(d.promessas + d.acordos)} · deve entrar ${moeda(d.esperado)}`),
        d.itens.length ? h('div', { class: 'tabela-caixa' }, tabela<DiaPrevisao['itens'][number]>([
          { titulo: 'Tipo', valor: (i) => h('span', { class: `prev-tipo ${i.tipo === 'PROMESSA' ? 'p' : 'a'}` }, i.tipo === 'PROMESSA' ? 'Promessa' : 'Acordo') },
          { titulo: 'Cliente', valor: (i) => i.cliente },
          { titulo: 'Operador', valor: (i) => i.operador },
          { titulo: 'Título', valor: (i) => h('small', null, i.tipo === 'ACORDO' ? i.documento : docTela(i.documento)) },
          { titulo: 'Detalhe', valor: (i) => h('small', { class: 'cinza' }, i.obs) },
          { titulo: 'Valor', classe: 'd', valor: (i) => moeda(i.valor) },
        ], d.itens, { classeLinha: () => 'linha-clicavel', aoClicar: (i) => void abrirHistorico(i.codigo, i.cliente) })) : h('div', { class: 'vazio' }, 'Nada previsto para este dia.'));
    };
    const colunas = p.dias.map((d) => {
      const tot = d.promessas + d.acordos;
      const fds = d.diaSemana === 'sáb' || d.diaSemana === 'dom';
      const el = h('button', { class: `prev-dia${fds ? ' fds' : ''}${tot ? '' : ' vazio'}`, type: 'button',
        title: `${d.diaSemana} ${d.data}\nPromessas: ${moeda(d.promessas)}\nParcelas de acordo: ${moeda(d.acordos)}\nDeve entrar: ${moeda(d.esperado)}` },
        h('span', { class: 'prev-trilho' },
          h('span', { class: 'prev-total', style: `height:${((tot / max) * 100).toFixed(1)}%` }),
          h('span', { class: 'prev-esperado', style: `height:${((d.esperado / max) * 100).toFixed(1)}%` })),
        h('span', { class: 'prev-rot' }, d.data.slice(0, 2)),
        h('span', { class: 'prev-sem' }, d.diaSemana.slice(0, 1).toUpperCase()));
      el.addEventListener('click', () => mostrarDia(d, el));
      return el;
    });
    anexar(limpar(corpo),
      h('div', { class: 'herois herois-3' },
        h('div', { class: 'heroi', style: '--tom:#2F6FA8' }, h('div', { class: 'heroi-tit' }, 'Promessas com data marcada'), h('div', { class: 'heroi-valor' }, moeda(p.totalPromessas)),
          h('div', { class: 'heroi-extra' }, `costumam ser cumpridas ${pctTxt(p.taxaPromessa)} (${p.amostraPromessa} promessa(s) nos últimos 90 dias)`)),
        h('div', { class: 'heroi', style: '--tom:#5B8FC2' }, h('div', { class: 'heroi-tit' }, 'Parcelas de acordo'), h('div', { class: 'heroi-valor' }, moeda(p.totalAcordos)),
          h('div', { class: 'heroi-extra' }, `costumam ser pagas ${pctTxt(p.taxaAcordo)} (${p.amostraAcordo} parcela(s) nos últimos 90 dias)`)),
        h('div', { class: 'heroi', style: '--tom:#1F7A5A' }, h('div', { class: 'heroi-tit' }, 'Deve entrar de verdade'), h('div', { class: 'heroi-valor' }, moeda(p.totalEsperado)),
          h('div', { class: 'heroi-extra' }, 'previsto × o quanto costuma ser cumprido'))),
      p.atrasadas.promessas || p.atrasadas.acordos ? h('div', { class: 'auto-aviso', style: 'margin-top:10px' },
        `Fora do calendário: ${moeda(p.atrasadas.promessas)} em promessas que já venceram sem pagamento (últimos 30 dias) e ${moeda(p.atrasadas.acordos)} em parcelas de acordo atrasadas. Vale cobrar de novo.`) : null,
      h('div', { class: 'prev-grafico' },
        h('div', { class: 'prev-legenda' }, h('span', { class: 'prev-leg total' }, 'Previsto (promessas + parcelas)'), h('span', { class: 'prev-leg esperado' }, 'Deve entrar'), h('span', { class: 'cinza' }, 'Clique num dia para ver os clientes.')),
        h('div', { class: 'prev-dias' }, colunas)),
      detalhe);
    const primeiro = p.dias.findIndex((d) => d.itens.length);
    mostrarDia(p.dias[Math.max(0, primeiro)], colunas[Math.max(0, primeiro)]);
  };
  per.addEventListener('change', () => void carregar());
  m.corpo.append(h('div', { class: 'filtros-linha' }, per, h('span', { class: 'espaco' }),
    h('span', { class: 'ajuda' }, 'Promessas de pagamento e parcelas de acordo com vencimento em cada dia. Para os títulos a vencer da carteira, veja o BI.')), corpo);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  void carregar();
}

// ============================================================ quadro: redistribuir arrastando (supervisão)
export async function quadroTarefas(aoMudar?: () => void): Promise<void> {
  const m = modal('Redistribuir tarefas arrastando', { largura: '96vw', classe: 'quadro-modal' });
  const busca = h('input', { class: 'campo', type: 'search', placeholder: 'Procurar cliente', style: 'max-width:260px' }) as HTMLInputElement;
  const info = h('span', { class: 'ajuda' });
  const quadro = h('div', { class: 'quadro' });
  const selecionadas = new Set<number>();
  let tarefas: Tarefa[] = [];
  let ops: string[] = [];
  let mudou = false;
  const desenhar = () => {
    const t = busca.value.trim().toUpperCase();
    const pend = tarefas.filter((x) => x.status === 'PENDENTE');
    const nomes = [...new Set([...ops, ...pend.map((x) => x.operador).filter(Boolean)])];
    info.textContent = selecionadas.size ? `${selecionadas.size} selecionada(s): arraste uma delas para mover todas.` : 'Clique nos cartões para selecionar vários; arraste para outro operador.';
    anexar(limpar(quadro), nomes.map((op) => {
      const minhas = pend.filter((x) => x.operador.toUpperCase() === op.toUpperCase()).sort((a, b) => b.valorVencido - a.valorVencido);
      const vis = t ? minhas.filter((x) => x.cliente.toUpperCase().includes(t) || x.codigo.includes(t)) : minhas;
      const ativo = ops.some((o) => o.toUpperCase() === op.toUpperCase());
      const col = h('div', { class: `quadro-col${ativo ? '' : ' inativo'}`, 'data-op': op },
        h('div', { class: 'quadro-cab' }, h('strong', null, op), h('small', null, `${minhas.length} · ${moeda(minhas.reduce((a, x) => a + x.valorVencido, 0))}`),
          ativo ? null : h('small', { class: 'quadro-aviso' }, 'operador inativo: mova as tarefas')),
        h('div', { class: 'quadro-lista' }, vis.map((x) => {
          const c = h('div', { class: `quadro-cartao${selecionadas.has(x.id) ? ' sel' : ''}`, draggable: 'true', 'data-id': String(x.id), title: `${x.cliente}\n${x.qtdTitulos} título(s) · ${x.maiorAtraso} dias de atraso${x.prazo ? `\nPrazo: ${x.prazo}` : ''}` },
            h('div', { class: 'quadro-cli' }, x.cliente),
            h('div', { class: 'quadro-info' }, h('span', null, moeda(x.valorVencido)), h('span', null, `${x.maiorAtraso}d`), h('span', null, x.faixa)));
          c.addEventListener('click', () => { if (selecionadas.has(x.id)) selecionadas.delete(x.id); else selecionadas.add(x.id); desenhar(); });
          c.addEventListener('dragstart', (e) => {
            if (!selecionadas.has(x.id)) { selecionadas.clear(); selecionadas.add(x.id); }
            e.dataTransfer?.setData('text/plain', [...selecionadas].join(','));
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
            setTimeout(() => quadro.querySelectorAll('.quadro-cartao.sel, .quadro-cartao[data-id="' + x.id + '"]').forEach((el) => el.classList.add('arrastando')), 0);
          });
          c.addEventListener('dragend', () => quadro.querySelectorAll('.arrastando').forEach((el) => el.classList.remove('arrastando')));
          return c;
        }), vis.length ? null : h('div', { class: 'quadro-vazio' }, t ? 'Nenhum cliente com esse nome.' : 'Sem tarefas pendentes. Solte aqui.')));
      if (ativo) {
        col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('alvo'); });
        col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget as Node)) col.classList.remove('alvo'); });
        col.addEventListener('drop', async (e) => {
          e.preventDefault(); col.classList.remove('alvo');
          const ids = String(e.dataTransfer?.getData('text/plain') ?? '').split(',').map(Number).filter((n) => n && tarefas.some((x) => x.id === n && x.operador.toUpperCase() !== op.toUpperCase()));
          if (!ids.length) return;
          const r = await comEspera(() => chamar<string>('tarefas:acao', ids, 'REATRIBUIR', op, 'Movida no quadro de redistribuição'), 'Movendo...');
          if (r) {
            toast(`${ids.length} tarefa(s) movida(s) para ${op}.`, 'ok');
            tarefas.forEach((x) => { if (ids.includes(x.id)) x.operador = op; });
            selecionadas.clear(); mudou = true; desenhar();
          }
        });
      }
      return col;
    }));
  };
  const carregar = async () => {
    const r = await comEspera(() => Promise.all([chamar<Tarefa[]>('tarefas:listar'), chamar<string[]>('tarefas:operadores')]), 'Carregando as tarefas...');
    if (!r) return;
    [tarefas, ops] = r;
    desenhar();
  };
  busca.addEventListener('input', desenhar);
  m.corpo.append(h('div', { class: 'filtros-linha' }, busca, info, h('span', { class: 'espaco' }),
    h('button', { class: 'btn btn-mini', onclick: () => { selecionadas.clear(); desenhar(); } }, 'Limpar seleção')), quadro);
  m.rodape.append(h('button', { class: 'btn', onclick: () => void carregar() }, 'Atualizar'), h('span', { class: 'espaco' }), h('button', { class: 'btn btn-verde', onclick: () => m.fechar() }, 'Fechar'));
  m.aoFechar(() => { if (mudou) aoMudar?.(); });
  void carregar();
}
