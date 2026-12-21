// Acompanhamento dos acordos: situação de cada parcela, quanto foi pago e o que está atrasado.
import type { AcordoAcompanhado, StatusAcordo } from '../../shared/types.js';
import { chamar } from '../api.js';
import { estado } from '../app.js';
import { alerta, baixarCsv, comEspera, docTela, h, imprimir, inteiro, limpar, modal, moeda, perguntar, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

const CLASSE: Record<StatusAcordo, string> = { 'EM DIA': 'st-ok', ATRASADO: 'st-pendente', QUEBRADO: 'st-erro', QUITADO: 'st-azul', CANCELADO: '' };

export async function telaAcordos(inicial: StatusAcordo | '' = ''): Promise<void> {
  let encerrados = false;
  let lista = await comEspera(() => chamar<AcordoAcompanhado[]>('acordo:lista', false), 'Calculando os acordos...');
  if (!lista) return;
  const m = modal('Acordos', { largura: 'min(1280px, 97vw)' });
  let filtro: StatusAcordo | '' = inicial;
  const aberto = new Set<number>();
  const chips = h('div', { class: 'hg-operadores' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:60vh' });
  const info = h('div', { class: 'total-linha' });
  const ckEnc = h('input', { type: 'checkbox' }) as HTMLInputElement;
  ckEnc.addEventListener('change', async () => {
    encerrados = ckEnc.checked;
    const l = await comEspera(() => chamar<AcordoAcompanhado[]>('acordo:lista', encerrados), 'Carregando...');
    if (l) { lista = l; desenhar(); }
  });
  let tab: HTMLElement = h('div');
  const supervisor = !!estado.sessao?.ehSupervisor;

  const desenhar = () => {
    const todos = lista ?? [];
    const conta = (s: StatusAcordo | '') => todos.filter((a) => !s || a.status === s).length;
    const ordem: (StatusAcordo | '')[] = ['', 'QUEBRADO', 'ATRASADO', 'EM DIA', 'QUITADO', 'CANCELADO'];
    limpar(chips).append(...ordem.filter((s) => !s || conta(s)).map((s) =>
      h('button', { class: `chip${filtro === s ? ' ativo' : ''}${s === 'QUEBRADO' || s === 'ATRASADO' ? ' chip-alerta' : ''}`, onclick: () => { filtro = s; desenhar(); } },
        s ? s.charAt(0) + s.slice(1).toLowerCase() : 'Todos', h('span', { class: 'chip-num' }, inteiro(conta(s))))));
    const ls = todos.filter((a) => !filtro || a.status === filtro);
    tab = h('table', { class: 'tabela ac-lista' },
      h('thead', null, h('tr', null, ...['', 'Acordo', 'Cliente', 'Operador', 'Valor', 'Pago', 'Próxima parcela', 'Situação', ''].map((t, i) => h('th', { class: i >= 4 && i <= 5 ? 'd' : '' }, t)))),
      h('tbody', null, ls.flatMap((a) => {
        const perc = a.totalPagar > 0 ? Math.min(100, (a.pago / a.totalPagar) * 100) : 0;
        const linha = h('tr', { class: 'ac-linha-acordo', onclick: () => { if (aberto.has(a.id)) aberto.delete(a.id); else aberto.add(a.id); desenhar(); } },
          h('td', { class: 'c' }, aberto.has(a.id) ? '▾' : '▸'),
          h('td', null, h('div', null, `nº ${a.id}`), h('div', { class: 'cinza' }, a.dataHora)),
          h('td', { class: 'cli' }, h('a', { class: 'link-discreto', onclick: (e: Event) => { e.stopPropagation(); void abrirHistorico(a.codigo, a.cliente); } }, `${a.codigo} - ${a.cliente}`),
            a.empresa ? h('span', { class: 'tag-base', style: 'margin-left:6px' }, a.empresa) : null),
          h('td', null, a.usuario),
          h('td', { class: 'd' }, moeda(a.totalPagar)),
          h('td', { class: 'd' }, h('div', null, moeda(a.pago)), h('div', { class: 'meta-barra', style: 'margin-top:4px' }, h('span', { style: `width:${perc.toFixed(1)}%;background:${a.status === 'QUEBRADO' ? '#B83B3B' : '#1F7A5A'}` }))),
          h('td', null, a.proxima ? `${a.proxima.numero === 0 ? 'Entrada' : `${a.proxima.numero}ª`} · ${a.proxima.vencimento} · ${moeda(a.proxima.valor)}` : '-'),
          h('td', null, h('span', { class: `status ${CLASSE[a.status]}` }, a.status), a.diasAtraso > 0 ? h('div', { class: 'cinza' }, `${a.diasAtraso} dia(s) de atraso`) : null),
          h('td', null, supervisor && a.status !== 'CANCELADO' && a.status !== 'QUITADO'
            ? h('button', { class: 'btn btn-mini', onclick: (e: Event) => { e.stopPropagation(); void cancelar(a); } }, 'Cancelar') : null));
        if (!aberto.has(a.id)) return [linha];
        const det = h('tr', { class: 'ac-detalhe' }, h('td', { colspan: '9' },
          h('div', { class: 'ac-det-grade' },
            h('table', { class: 'tabela ac-tab' },
              h('thead', null, h('tr', null, h('th', null, 'Pagamento'), h('th', { class: 'c' }, 'Vencimento'), h('th', { class: 'd' }, 'Valor'), h('th', { class: 'd' }, 'Pago'), h('th', { class: 'c' }, 'Situação'))),
              h('tbody', null, a.parcelas.map((p) => h('tr', null,
                h('td', null, p.numero === 0 ? 'Entrada' : `Parcela ${p.numero}`), h('td', { class: 'c' }, p.vencimento), h('td', { class: 'd' }, moeda(p.valor)), h('td', { class: 'd' }, moeda(p.pago)),
                h('td', { class: 'c' }, h('span', { class: `status ${p.status === 'PAGA' ? 'st-ok' : p.status === 'ATRASADA' ? 'st-erro' : p.status === 'VENCE HOJE' || p.status === 'PARCIAL' ? 'st-pendente' : ''}` },
                  p.status === 'ATRASADA' ? `Atrasada ${p.diasAtraso} d` : p.status.charAt(0) + p.status.slice(1).toLowerCase())))))),
            h('div', { class: 'ac-det-info' },
              h('div', null, h('strong', null, 'Títulos: '), a.documentos.map(docTela).join(', ')),
              h('div', null, h('strong', null, 'Ainda em aberto no ERP: '), `${a.docsAbertos} de ${a.documentos.length}`),
              a.desconto > 0 ? h('div', null, h('strong', null, 'Desconto concedido: '), moeda(a.desconto)) : null,
              a.acimaDoLimite ? h('div', { class: 'st-pendente status', style: 'display:inline-block;margin:4px 0' }, 'Fechado acima do limite') : null,
              h('div', { class: 'cinza ac-det-obs' }, ...String(a.observacao ?? '').split(/;\s*/).filter(Boolean).map((t) => h('div', null, t.trim())))))));
        return [linha, det];
      })));
    limpar(area).append(ls.length ? tab : h('div', { class: 'vazio' }, 'Nenhum acordo nesta situação.'));
    const saldo = ls.reduce((s, a) => s + a.saldo, 0);
    info.textContent = `${inteiro(ls.length)} acordo(s) · total ${moeda(ls.reduce((s, a) => s + a.totalPagar, 0))} · pago ${moeda(ls.reduce((s, a) => s + a.pago, 0))} · saldo ${moeda(saldo)}`;
  };

  async function cancelar(a: AcordoAcompanhado) {
    // prompt() não existe no aplicativo desktop (Electron): usa a janela própria do sistema.
    let motivo: string | null = '';
    for (;;) {
      motivo = await perguntar(`Cancelar o acordo nº ${a.id} de ${a.cliente}?\nInforme o motivo (mínimo 10 caracteres):`, 'Cancelar acordo', motivo ?? '');
      if (motivo === null) return;
      if (motivo.trim().length >= 10) break;
      await alerta('Explique o motivo do cancelamento (pelo menos 10 caracteres).', 'Cancelar acordo');
    }
    const r = await comEspera(() => chamar<string>('acordo:cancelar', a.id, motivo), 'Cancelando...');
    if (!r) return;
    toast(r, 'ok');
    const l = await chamar<AcordoAcompanhado[]>('acordo:lista', encerrados).catch(() => null);
    if (l) { lista = l; desenhar(); }
  }

  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;gap:12px;margin-bottom:6px' }, chips, h('span', { class: 'espaco' }),
      h('label', { class: 'auto-liga' }, ckEnc, h('span', null, 'Mostrar quitados e cancelados'))),
    h('p', { class: 'ajuda', style: 'margin:0 0 8px' }, 'O pago vem das baixas dos títulos do acordo no ERP a partir da data do acordo, aplicado às parcelas em ordem. Clique numa linha para ver as parcelas.'),
    area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('acordos.csv', ['Acordo', 'Data', 'Código', 'Cliente', 'Empresa', 'Operador', 'Total', 'Pago', 'Saldo', 'Situação', 'Dias de atraso', 'Próxima parcela'],
      (lista ?? []).filter((a) => !filtro || a.status === filtro).map((a) => [a.id, a.dataHora, a.codigo, a.cliente, a.empresa, a.usuario, a.totalPagar.toFixed(2).replace('.', ','), a.pago.toFixed(2).replace('.', ','),
        a.saldo.toFixed(2).replace('.', ','), a.status, a.diasAtraso, a.proxima ? `${a.proxima.vencimento} ${a.proxima.valor.toFixed(2).replace('.', ',')}` : ''])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: () => imprimir('Acordos', tab, info.textContent ?? '') }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
