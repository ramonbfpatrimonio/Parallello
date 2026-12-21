// Supervisão → Acordos para aprovar: propostas dos operadores que passaram dos limites.
import type { AcordoPendente } from '../../shared/types.js';
import { chamar } from '../api.js';
import { comEspera, docTela, h, limpar, modal, moeda, perguntar, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

export async function telaAprovacao(aoMudar: () => void): Promise<void> {
  let lista = await comEspera(() => chamar<AcordoPendente[]>('acordo:pendentes'), 'Buscando as propostas...');
  if (!lista) return;
  const m = modal('Acordos para aprovar', { largura: 'min(1000px, 96vw)' });
  const area = h('div', { class: 'rolagem', style: 'max-height:66vh' });
  const pc = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
  const desenhar = () => {
    const ls = lista ?? [];
    limpar(area).append(...(ls.length ? ls.map((a) => h('section', { class: 'apr-card' },
      h('div', { class: 'apr-topo' },
        h('div', null,
          h('a', { class: 'link-discreto apr-cli', onclick: () => void abrirHistorico(a.codigo, a.cliente) }, `${a.codigo} - ${a.cliente}`),
          h('div', { class: 'cinza' }, `Nº ${a.id} · proposto por ${a.usuario} em ${a.dataHora} · títulos ${a.documentos.map(docTela).join(', ')}`)),
        h('div', { class: 'apr-total' }, h('span', null, 'Total a pagar'), h('strong', null, moeda(a.totalPagar)))),
      h('div', { class: 'apr-fora' }, h('strong', null, 'Fora do limite: '), a.problemas.join(' · ')),
      h('div', { class: 'apr-linha' },
        h('span', null, `Original ${moeda(a.valorOriginal)} + juros ${moeda(a.juros)} + multa ${moeda(a.multa)}`),
        h('span', null, `Descontos: original ${pc(a.descPrincipal)}, juros ${pc(a.descJuros)}, multa ${pc(a.descMulta)} = ${moeda(a.desconto)}`)),
      h('div', { class: 'apr-linha' }, a.parcelas.map((p) => h('span', { class: 'apr-parc' }, `${p.numero === 0 ? 'Entrada' : `${p.numero}ª`} ${p.vencimento} · ${moeda(p.valor)}`))),
      a.observacao ? h('div', { class: 'cinza apr-obs' }, a.observacao) : null,
      h('div', { class: 'apr-botoes' },
        h('button', { class: 'btn btn-vermelho', onclick: async () => {
          const mot = await perguntar(`Por que recusar o acordo de ${a.cliente}? (o operador vai ver o motivo)`, 'Recusar acordo', '');
          if (mot === null) return;
          const r = await comEspera(() => chamar<string>('acordo:recusar', a.id, mot));
          if (r) { toast(r, 'ok'); lista = lista!.filter((x) => x.id !== a.id); desenhar(); aoMudar(); }
        } }, 'Recusar'),
        h('button', { class: 'btn btn-verde', onclick: async () => {
          const com = await perguntar(`Aprovar o acordo de ${a.cliente} (${moeda(a.totalPagar)})?\n\nComentário (opcional):`, 'Aprovar acordo', '');
          if (com === null) return;
          const r = await comEspera(() => chamar<string>('acordo:aprovar', a.id, com), 'Aprovando...');
          if (r) { toast(r, 'ok', 7000); lista = lista!.filter((x) => x.id !== a.id); desenhar(); aoMudar(); }
        } }, 'Aprovar')))) : [h('div', { class: 'vazio' }, 'Nenhum acordo aguardando aprovação.')]));
  };
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Quando o operador monta um acordo que passa dos limites (desconto, parcelas, valor mínimo, prazo), ele não é registrado na hora: fica aqui até um supervisor decidir. Ao aprovar, os títulos são registrados em nome do operador. Ao recusar, ele recebe o motivo.'), area);
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
