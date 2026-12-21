// Relatórios gerenciais (carteira, vencimentos x recebimentos, prazo médio, concentração), comissão e auditoria.
import type { LinhaAuditoria, RelatorioComissao, RelatorioGerencial } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, campo, comEspera, h, hojeBR, imprimir, inteiro, limpar, mascaraData, modal, moeda, moedaCurta, selecao, tabela, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

const pct1 = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const COR_FAIXA: Record<string, string> = {
  'A VENCER': '#8BB4D9', 'PRÓXIMOS 7': '#5B93C7', 'VENCE HOJE': '#2F6FA8', 'VENCIDO 1-30': '#E0B84C', 'VENCIDO 31-60': '#D48A3A', 'VENCIDO 61-90': '#C4622D', 'VENCIDO +90': '#A63A3A',
};

function barras(itens: { rot: string; valor: number; cor: string; extra?: string }[]): HTMLElement {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  return h('div', { class: 'rel-barras' }, itens.map((i) => h('div', { class: 'rel-barra' },
    h('span', { class: 'rel-rot' }, i.rot),
    h('span', { class: 'rel-trilho' }, h('span', { style: `width:${(i.valor / max) * 100}%;background:${i.cor}` })),
    h('span', { class: 'rel-val' }, moeda(i.valor), i.extra ? h('small', null, ` ${i.extra}`) : null))));
}

export async function telaRelatorios(): Promise<void> {
  let r = await comEspera(() => chamar<RelatorioGerencial>('rel:gerencial', ''), 'Montando os relatórios...');
  if (!r) return;
  const m = modal('Relatórios gerenciais', { largura: 'min(1250px, 97vw)' });
  const conteudo = h('div', { class: 'rel-conteudo' });
  const emp = selecao(['Todas as empresas', ...r.empresas], 'Todas as empresas');
  emp.addEventListener('change', async () => {
    const n = await comEspera(() => chamar<RelatorioGerencial>('rel:gerencial', emp.value === 'Todas as empresas' ? '' : emp.value), 'Atualizando...');
    if (n) { r = n; desenhar(); }
  });
  const desenhar = () => {
    const d = r!;
    const vencidas = d.aging.filter((f) => f.faixa.startsWith('VENCIDO'));
    const antesVenc = d.dataComparacao ? vencidas.reduce((s, f) => s + (f.antes ?? 0), 0) : null;
    const variacao = antesVenc ? ((d.totalVencido - antesVenc) / antesVenc) * 100 : null;
    const sec = (titulo: string, ...corpo: (HTMLElement | string)[]) => h('section', { class: 'rel-sec' }, h('h3', null, titulo), ...corpo);
    const maxMes = Math.max(1, ...d.meses.map((x) => Math.max(x.venceu, x.recebidoTotal)));
    limpar(conteudo).append(
      h('div', { class: 'rel-resumo' },
        h('div', null, h('span', null, 'Vencido hoje'), h('strong', null, moeda(d.totalVencido)),
          variacao === null ? h('small', null, 'sem foto de 30 dias atrás ainda') : h('small', { class: variacao > 0 ? 'pior' : 'melhor' }, `${variacao > 0 ? '+' : ''}${pct1(variacao)} desde ${d.dataComparacao}`)),
        h('div', null, h('span', null, 'A vencer'), h('strong', null, moeda(d.totalAVencer))),
        h('div', null, h('span', null, 'Prazo médio de atraso (último mês)'), h('strong', null, `${(d.meses[d.meses.length - 2]?.prazoMedio ?? 0).toLocaleString('pt-BR')} dias`), h('small', null, 'dos títulos pagos com atraso')),
        h('div', null, h('span', null, 'Top 10 devedores'), h('strong', null, pct1(d.concentracao[d.concentracao.length - 1]?.acumulado ?? 0)), h('small', null, 'do vencido'))),
      sec('Carteira por faixa', d.dataComparacao ? `Hoje comparado com a foto de ${d.dataComparacao}.` : 'A comparação com o mês anterior aparece depois de 30 dias de fotos diárias (tiradas sozinhas às 06:00).',
        tabela([
          { titulo: 'Faixa', valor: (f) => h('span', null, h('span', { class: 'rel-ponto', style: `background:${COR_FAIXA[f.faixa] ?? '#888'}` }), f.faixa) },
          { titulo: 'Títulos', classe: 'c', valor: (f) => inteiro(f.qtd) },
          { titulo: 'Clientes', classe: 'c', valor: (f) => inteiro(f.clientes) },
          { titulo: 'Valor hoje', classe: 'd', valor: (f) => moeda(f.valor) },
          { titulo: d.dataComparacao ? `Em ${d.dataComparacao}` : 'Mês anterior', classe: 'd', valor: (f) => (f.antes === null ? '-' : moeda(f.antes)) },
          { titulo: 'Variação', classe: 'd', valor: (f) => {
            if (f.antes === null) return '-';
            const dv = f.valor - f.antes;
            const ruim = f.faixa.startsWith('VENCIDO') ? dv > 0 : false;
            return h('span', { class: ruim ? 'pior' : dv < 0 && f.faixa.startsWith('VENCIDO') ? 'melhor' : '' }, `${dv > 0 ? '+' : dv < 0 ? '−' : ''}${moeda(Math.abs(dv))}`);
          } },
        ], d.aging),
        barras(d.aging.map((f) => ({ rot: f.faixa, valor: f.valor, cor: COR_FAIXA[f.faixa] ?? '#888' })))),
      sec('Vencimentos x recebimentos (12 meses)',
        h('div', { class: 'rel-meses' }, d.meses.map((x) => h('div', { class: 'rel-mes', title: `${x.mes}\nVenceu: ${moeda(x.venceu)}\nRecebido: ${moeda(x.recebidoTotal)} (em dia ${moeda(x.pagoEmDia)}, com atraso ${moeda(x.recebidoVencido)})` },
          h('div', { class: 'rel-colunas' },
            h('span', { class: 'c-venc', style: `height:${(x.venceu / maxMes) * 100}%` }),
            h('span', { class: 'c-emdia', style: `height:${(x.pagoEmDia / maxMes) * 100}%` }),
            h('span', { class: 'c-atraso', style: `height:${(x.recebidoVencido / maxMes) * 100}%` })),
          h('div', { class: 'rel-mes-rot' }, x.mes.slice(0, 2) + '/' + x.mes.slice(5))))),
        h('div', { class: 'rel-legenda' }, h('span', { class: 'c-venc' }), 'Venceu no mês', h('span', { class: 'c-emdia' }), 'Recebido em dia', h('span', { class: 'c-atraso' }), 'Recebido com atraso'),
        tabela([
          { titulo: 'Mês', valor: (x) => x.mes },
          { titulo: 'Venceu', classe: 'd', valor: (x) => moeda(x.venceu) },
          { titulo: 'Recebido', classe: 'd', valor: (x) => moeda(x.recebidoTotal) },
          { titulo: 'Em dia', classe: 'd', valor: (x) => moeda(x.pagoEmDia) },
          { titulo: 'Com atraso', classe: 'd', valor: (x) => moeda(x.recebidoVencido) },
          { titulo: '% em dia', classe: 'c', valor: (x) => pct1(x.pctEmDia) },
          { titulo: 'Atraso médio', classe: 'c', valor: (x) => (x.prazoMedio ? `${x.prazoMedio.toLocaleString('pt-BR')} dias` : '-') },
        ], [...d.meses].reverse())),
      d.evolucao.length > 1 ? sec('Evolução do vencido (fotos diárias, 90 dias)', linhaEvolucao(d.evolucao)) : h('span'),
      sec('Concentração: 10 maiores devedores do vencido',
        tabela([
          { titulo: 'Cliente', classe: 'cli', valor: (x) => h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`) },
          { titulo: 'Vencido', classe: 'd', valor: (x) => moeda(x.valor) },
          { titulo: '% do vencido', classe: 'c', valor: (x) => pct1(x.pct) },
          { titulo: 'Acumulado', classe: 'c', valor: (x) => pct1(x.acumulado) },
          { titulo: 'Maior atraso', classe: 'c', valor: (x) => `${x.maiorAtraso} dias` },
        ], d.concentracao)),
    );
  };
  m.corpo.append(h('div', { class: 'integ-linha', style: 'margin-bottom:8px' }, r.empresas.length > 1 ? campo('Empresa', emp) : h('span'), h('span', { class: 'cinza' }, `Gerado em ${r.geradoEm}`)), conteudo);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => {
      const d = r!;
      baixarCsv('relatorio-meses.csv', ['Mês', 'Venceu', 'Recebido', 'Em dia', 'Com atraso', '% em dia', 'Atraso médio (dias)'],
        d.meses.map((x) => [x.mes, x.venceu.toFixed(2).replace('.', ','), x.recebidoTotal.toFixed(2).replace('.', ','), x.pagoEmDia.toFixed(2).replace('.', ','), x.recebidoVencido.toFixed(2).replace('.', ','), String(x.pctEmDia).replace('.', ','), String(x.prazoMedio).replace('.', ',')]));
    } }, 'Exportar meses (CSV)'),
    h('button', { class: 'btn', onclick: () => imprimir('Relatórios gerenciais', conteudo, r!.empresa || 'Todas as empresas') }, 'Imprimir'),
    h('button', { class: 'btn', onclick: async () => { const t = await comEspera(() => chamar<string>('rel:foto'), 'Tirando a foto da carteira...'); if (t) toast(t, 'ok'); } }, 'Tirar foto de hoje'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

function linhaEvolucao(pts: { dia: string; vencido: number }[]): HTMLElement {
  const W = 900, H = 160, pad = 30;
  const max = Math.max(1, ...pts.map((p) => p.vencido)), min = Math.min(...pts.map((p) => p.vencido));
  const fx = (i: number) => pad + (i / Math.max(1, pts.length - 1)) * (W - pad * 2);
  const fy = (v: number) => H - 20 - ((v - min * 0.95) / Math.max(1, max - min * 0.95)) * (H - 40);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${fx(i).toFixed(1)},${fy(p.vencido).toFixed(1)}`).join(' ');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'rel-linha'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Vencido de ${moeda(pts[0].vencido)} em ${pts[0].dia} para ${moeda(pts[pts.length - 1].vencido)} em ${pts[pts.length - 1].dia}`);
  const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.appendChild(path);
  for (const [i, al] of [[0, 'start'], [pts.length - 1, 'end']] as [number, string][]) {
    const t = document.createElementNS(ns, 'text'); t.setAttribute('x', String(fx(i))); t.setAttribute('y', String(H - 4)); t.setAttribute('text-anchor', al); t.textContent = pts[i].dia; svg.appendChild(t);
    const v = document.createElementNS(ns, 'text'); v.setAttribute('x', String(fx(i))); v.setAttribute('y', String(fy(pts[i].vencido) - 6)); v.setAttribute('text-anchor', al); v.setAttribute('class', 'val'); v.textContent = moedaCurta(pts[i].vencido); svg.appendChild(v);
  }
  return h('div', null, svg as unknown as HTMLElement);
}

// ---------------------------------------------------------------- comissão
export async function telaComissao(): Promise<void> {
  const hoje = new Date();
  const opcoesMes = Array.from({ length: 12 }, (_, i) => { const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1); return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; });
  let r = await comEspera(() => chamar<RelatorioComissao>('rel:comissao', opcoesMes[0]), 'Calculando a comissão...');
  const cfg = await chamar<{ faixas: string; janelaDias: number }>('rel:comissaoConfig').catch(() => null);
  if (!r || !cfg) return;
  const m = modal('Comissão da cobrança', { largura: 'min(1100px, 97vw)' });
  const mes = selecao(opcoesMes, opcoesMes[0]);
  mes.style.maxWidth = '220px';
  const editor = editorFaixas(cfg.faixas);
  const area = h('div', { class: 'rolagem', style: 'max-height:55vh' });
  const desenhar = () => {
    const d = r!;
    const rotulos = d.faixas.map((f) => (f.ate === null ? `${f.de}+ dias` : `${f.de} a ${f.ate} dias`));
    limpar(area).append(d.linhas.length ? tabela([
      { titulo: 'Operador', valor: (l) => l.operador },
      ...rotulos.map((rot, i) => ({ titulo: `${rot} (${d.faixas[i].perc.toLocaleString('pt-BR')}%)`, classe: 'd', valor: (l: RelatorioComissao['linhas'][number]) => (l.faixas[i].valor ? h('span', { title: `${l.faixas[i].qtd} título(s)` }, moeda(l.faixas[i].valor), h('br'), h('small', { class: 'cinza' }, moeda(l.faixas[i].comissao))) : '-') })),
      { titulo: 'Recuperado', classe: 'd', valor: (l) => moeda(l.recuperado) },
      { titulo: 'Comissão', classe: 'd', valor: (l) => h('strong', null, moeda(l.comissao)) },
    ], d.linhas) : h('div', { class: 'vazio' }, 'Nenhum recebimento atribuído a operadores neste mês.'),
    h('div', { class: 'total-linha' }, `Recuperado: ${moeda(d.total)} · Comissão total: ${moeda(d.totalComissao)}`));
  };
  const recalcular = async () => { const n = await comEspera(() => chamar<RelatorioComissao>('rel:comissao', mes.value), 'Calculando...'); if (n) { r = n; desenhar(); } };
  mes.addEventListener('change', () => void recalcular());
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, `Cada título pago no mês vai para o último operador que registrou cobrança nele nos ${cfg.janelaDias} dias antes do pagamento (mesma regra do "Recuperado por operador"). O percentual depende de quantos dias o título estava atrasado quando foi pago. Títulos pagos em dia não geram comissão.`),
    h('div', { class: 'integ-linha' }, campo('Mês', mes)),
    h('details', { class: 'com-faixas-caixa' },
      h('summary', null, 'Faixas de comissão (dias de atraso e percentual) · clique para ver ou mudar'),
      editor.el,
      h('div', { class: 'barra-acoes', style: 'margin-top:8px' },
        h('button', { class: 'btn btn-verde', onclick: async () => {
          const txt = editor.texto();
          if (txt === null) return;
          const t = await comEspera(() => chamar<string>('rel:comissaoSalvar', txt));
          if (t) { toast(t, 'ok'); await recalcular(); }
        } }, 'Salvar faixas'))),
    area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => {
      const d = r!;
      const rot = d.faixas.map((f) => (f.ate === null ? `${f.de}+` : `${f.de}-${f.ate}`));
      baixarCsv(`comissao-${d.mes.replace('/', '-')}.csv`, ['Operador', ...rot.flatMap((x) => [`${x} recuperado`, `${x} comissão`]), 'Recuperado', 'Comissão'],
        d.linhas.map((l) => [l.operador, ...l.faixas.flatMap((f) => [f.valor.toFixed(2).replace('.', ','), f.comissao.toFixed(2).replace('.', ',')]), l.recuperado.toFixed(2).replace('.', ','), l.comissao.toFixed(2).replace('.', ',')]));
    } }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir(`Comissão ${r!.mes}`, area) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

// ---------------------------------------------------------------- auditoria
export async function telaAuditoria(): Promise<void> {
  const m = modal('Auditoria: quem fez o quê', { largura: 'min(1300px, 97vw)' });
  const de = h('input', { class: 'campo', style: 'width:110px' }) as HTMLInputElement; de.value = hojeBR(-7); mascaraData(de);
  const ate = h('input', { class: 'campo', style: 'width:110px' }) as HTMLInputElement; ate.value = hojeBR(); mascaraData(ate);
  const usuario = h('select', { class: 'campo', style: 'min-width:180px' }, h('option', { value: '' }, 'Todos os usuários')) as HTMLSelectElement;
  void chamar<string[]>('aud:usuarios').then((us) => { for (const u of us ?? []) usuario.appendChild(h('option', { value: u }, u)); }).catch(() => undefined);
  usuario.addEventListener('change', () => void buscar());
  const texto = h('input', { class: 'campo', placeholder: 'ação, cliente, documento...' }) as HTMLInputElement;
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:58vh' });
  const info = h('div', { class: 'total-linha' });
  let linhas: LinhaAuditoria[] = [];
  const NOMES: Record<string, string> = {
    'auth:login': 'Entrou no sistema', 'auth:sair': 'Saiu', 'reg:registrar': 'Registrou cobrança', 'acordo:registrar': 'Fechou acordo', 'acordo:cancelar': 'Cancelou acordo',
    'cfg:salvar': 'Alterou configurações', 'empresa:salvar': 'Alterou os dados da empresa', 'usu:salvar': 'Salvou usuário', 'usu:excluir': 'Excluiu usuário', 'usu:limparSenha': 'Limpou senha', 'titulo:protestar': 'Protestou título',
    'email:enviar': 'Enviou e-mail', 'whats:enviar': 'Enviou WhatsApp', 'tarefas:distribuir': 'Distribuiu tarefas', 'backup:restaurar': 'Restaurou backup', 'neg:mover': 'Negativação: mudou etapa',
    'neg:notificar': 'Negativação: aviso prévio', 'pix:gerar': 'Gerou PIX', 'banco:salvar': 'Alterou o servidor do banco',
    'auto:salvar': 'Alterou automação e backup', 'limpeza:limpar': 'Limpou dados', 'reg:registrarVarios': 'Registrou cobrança (vários títulos)',
  };
  const buscar = async () => {
    const r = await comEspera(() => chamar<LinhaAuditoria[]>('aud:listar', de.value, ate.value, usuario.value, texto.value), 'Buscando...');
    if (!r) return;
    linhas = r;
    limpar(area).append(r.length ? tabela<LinhaAuditoria>([
      { titulo: 'Quando', valor: (x) => x.dataHora },
      { titulo: 'Usuário', valor: (x) => x.usuario || '-' },
      { titulo: 'Máquina', valor: (x) => x.maquina },
      { titulo: 'Ação', valor: (x) => h('span', { title: x.acao }, NOMES[x.acao] ?? x.acao) },
      { titulo: 'Resultado', classe: 'c', valor: (x) => h('span', { class: `status ${x.ok ? 'st-ok' : 'st-erro'}`, title: x.erro }, x.ok ? 'OK' : 'Falhou') },
      { titulo: 'Detalhes', classe: 'obs', valor: (x) => h('span', { class: 'aud-det', title: x.detalhe }, (x.erro ? `${x.erro} · ` : '') + x.detalhe) },
    ], r) : h('div', { class: 'vazio' }, 'Nada registrado no período.'));
    info.textContent = `${inteiro(r.length)} registro(s)${r.length >= 3000 ? ' (mostrando os 3.000 mais recentes)' : ''}`;
  };
  m.corpo.append(h('div', { class: 'integ-linha' }, campo('De', de), campo('Até', ate), campo('Usuário', usuario), campo('Procurar', texto),
    h('button', { class: 'btn btn-primario', style: 'align-self:end', onclick: () => void buscar() }, 'Buscar')), area, info);
  texto.addEventListener('keydown', (e) => { if (e.key === 'Enter') void buscar(); });
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('auditoria.csv', ['Quando', 'Usuário', 'Máquina', 'Ação', 'OK', 'Erro', 'Detalhes'], linhas.map((x) => [x.dataHora, x.usuario, x.maquina, x.acao, x.ok ? 'SIM' : 'NÃO', x.erro, x.detalhe])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  await buscar();
}


// ---------- editor das faixas de comissão ----------
interface FaixaEd { de: string; ate: string; perc: string }
/** Converte "1-30:1; 31-60:2; 181+:5" em linhas editáveis (e de volta), com validação e exemplo. */
function editorFaixas(textoInicial: string): { el: HTMLElement; texto: () => string | null } {
  const linhas: FaixaEd[] = String(textoInicial || '').split(';').map((x) => x.trim()).filter(Boolean).map((p) => {
    const m = /^(\d+)\s*(?:-\s*(\d+)|\+)\s*:\s*([\d.,]+)$/.exec(p);
    return m ? { de: m[1], ate: m[2] ?? '', perc: m[3].replace('.', ',') } : { de: '', ate: '', perc: '' };
  });
  if (!linhas.length) linhas.push({ de: '1', ate: '30', perc: '1' });
  const corpo = h('tbody');
  const aviso = h('div', { class: 'com-aviso' });
  const exemplo = h('div', { class: 'ajuda' });
  const n = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));

  /** Confere as faixas: devolve os erros (bloqueiam) e os avisos (buracos entre faixas). */
  const conferir = (): { erros: string[]; avisos: string[]; ok: { de: number; ate: number | null; perc: number }[] } => {
    const erros: string[] = [], avisos: string[] = [];
    const ok = linhas.map((l, i) => {
      const de = n(l.de), ate = n(l.ate), perc = n(l.perc);
      if (de === null || !Number.isInteger(de) || de < 1) erros.push(`Linha ${i + 1}: "De" precisa ser um número de dias a partir de 1.`);
      if (ate !== null && (!Number.isInteger(ate) || (de !== null && ate < de))) erros.push(`Linha ${i + 1}: "Até" precisa ser maior ou igual a "De" (ou vazio para "ou mais").`);
      if (perc === null || !Number.isFinite(perc) || perc < 0 || perc > 100) erros.push(`Linha ${i + 1}: o percentual precisa ser de 0 a 100.`);
      return { de: de ?? 0, ate, perc: perc ?? 0 };
    }).sort((a, b) => a.de - b.de);
    for (let i = 1; i < ok.length; i++) {
      const a = ok[i - 1], b = ok[i];
      if (a.ate === null) erros.push(`A faixa de ${a.de} dias "ou mais" precisa ser a última.`);
      else if (b.de <= a.ate) erros.push(`As faixas ${a.de} a ${a.ate} e ${b.de}${b.ate === null ? '+' : ` a ${b.ate}`} se sobrepõem.`);
      else if (b.de > a.ate + 1) avisos.push(`De ${a.ate + 1} a ${b.de - 1} dias não há comissão.`);
    }
    if (ok.length && ok[0].de > 1) avisos.push(`Títulos pagos com 1 a ${ok[0].de - 1} dias de atraso não geram comissão.`);
    if (ok.length && ok[ok.length - 1].ate !== null) avisos.push(`Acima de ${ok[ok.length - 1].ate} dias não há comissão (deixe "Até" vazio na última faixa para valer "ou mais").`);
    return { erros, avisos, ok };
  };

  const atualizarAviso = () => {
    const { erros, avisos, ok } = conferir();
    aviso.className = `com-aviso${erros.length ? ' erro' : avisos.length ? ' alerta' : ''}`;
    aviso.replaceChildren(...[...erros, ...avisos].map((t) => h('div', null, t)));
    // exemplo com a faixa do meio
    const f = ok[Math.min(1, ok.length - 1)];
    if (!erros.length && f) {
      const dias = f.ate === null ? f.de + 10 : Math.round((f.de + f.ate) / 2);
      exemplo.textContent = `Exemplo: título de R$ 1.000,00 pago com ${dias} dias de atraso → ${f.perc.toLocaleString('pt-BR')}% = ${moeda(10 * f.perc)} de comissão para o operador.`;
    } else exemplo.textContent = '';
  };

  const desenhar = () => {
    corpo.replaceChildren(...linhas.map((l, i) => {
      const inp = (k: keyof FaixaEd, ph: string, larg: string) => {
        const e = h('input', { class: 'campo', value: l[k], placeholder: ph, inputmode: 'decimal', style: `width:${larg}` }) as HTMLInputElement;
        e.addEventListener('input', () => { l[k] = e.value; atualizarAviso(); });
        return e;
      };
      return h('tr', null,
        h('td', null, inp('de', '1', '80px')),
        h('td', null, inp('ate', 'ou mais', '90px')),
        h('td', null, h('span', { class: 'com-perc' }, inp('perc', '0', '80px'), ' %')),
        h('td', null, h('button', { class: 'btn btn-mini', title: 'Remover esta faixa', onclick: () => { linhas.splice(i, 1); desenhar(); } }, '✕')));
    }));
    atualizarAviso();
  };

  const adicionar = () => {
    const { ok } = conferir();
    const ult = ok[ok.length - 1];
    const de = ult ? (ult.ate === null ? ult.de + 30 : ult.ate + 1) : 1;
    linhas.push({ de: String(de), ate: String(de + 29), perc: '' });
    desenhar();
    (corpo.querySelector('tr:last-child td:nth-child(3) input') as HTMLInputElement | null)?.focus();
  };

  const el = h('div', { class: 'com-faixas' },
    h('p', { class: 'ajuda', style: 'margin:6px 0' }, 'Cada faixa diz quantos dias o título estava atrasado quando foi pago e o percentual de comissão sobre o valor pago. Deixe "Até" vazio na última faixa para valer "ou mais".'),
    h('table', { class: 'tabela com-tabela' },
      h('thead', null, h('tr', null, h('th', null, 'De (dias)'), h('th', null, 'Até (dias)'), h('th', null, 'Comissão'), h('th', null, ''))),
      corpo),
    h('button', { class: 'btn', style: 'margin-top:6px', onclick: adicionar }, '+ Adicionar faixa'),
    aviso, exemplo);
  desenhar();

  return {
    el,
    texto: () => {
      const { erros, ok } = conferir();
      if (erros.length) { aviso.scrollIntoView({ block: 'nearest' }); return null; }
      if (!ok.length) { aviso.className = 'com-aviso erro'; aviso.textContent = 'Cadastre pelo menos uma faixa.'; return null; }
      return ok.map((f) => `${f.de}${f.ate === null ? '+' : `-${f.ate}`}:${String(f.perc).replace('.', ',')}`).join('; ');
    },
  };
}
