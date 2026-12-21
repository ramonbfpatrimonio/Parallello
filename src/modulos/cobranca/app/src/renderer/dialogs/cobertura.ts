// Supervisão → Tarefas → Cobertura da carteira: quantos inadimplentes, quantos já receberam ligação no ciclo,
// em quantos dias úteis a equipe passa por todos (pela capacidade de cada operador) e quem está esquecido.
import type { CoberturaCarteira } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, card, comEspera, confirmar, h, inteiro, modal, moeda, secao, selecao, tabela, toast } from '../ui.js';

type Esquecido = CoberturaCarteira['esquecidos'][number];

/** Frase do plano, usada também no alerta da Visão do dia. */
export function frasePlano(c: CoberturaCarteira): string {
  const eq = `${inteiro(c.operadores)} operador${c.operadores === 1 ? '' : 'es'}, ${inteiro(c.capacidadeDia)} clientes por dia`;
  if (!c.capacidadeDia) return `Sem capacidade: nenhum operador ativo para cobrir ${inteiro(c.inadimplentes)} inadimplentes.`;
  if (!c.faltam) return `Ciclo cumprido: todos os ${inteiro(c.inadimplentes)} inadimplentes já receberam ligação desde ${c.desde}.`;
  return c.dentroDaMeta
    ? `${eq}: faltam ${inteiro(c.faltam)} clientes no ciclo e ${inteiro(c.diasRestantes)} dias de cobrança até ${c.fimCiclo}. Termina em ${inteiro(c.diasParaCobrir)} dia(s): dentro do ciclo.`
    : `${eq}: faltam ${inteiro(c.faltam)} clientes e só ${inteiro(c.diasRestantes)} dias de cobrança até ${c.fimCiclo}; nesse ritmo precisaria de ${inteiro(c.diasParaCobrir)}. Para fechar o ciclo seriam ${inteiro(c.operadoresNecessarios)} operadores, ou suba o valor mínimo da carteira.`;
}

export async function telaCobertura(): Promise<void> {
  const c = await comEspera(() => chamar<CoberturaCarteira>('dist:cobertura', true), 'Calculando a cobertura da carteira...');
  if (!c) return;
  const m = modal('Cobertura da carteira', { largura: '1050px' });
  m.corpo.append(
    c.ativo ? h('span') : h('div', { class: 'cfg-padrao-aviso', style: 'margin-bottom:10px' },
      'A distribuição está no MANUAL: a lista do dia ainda segue as regras da empresa. Escolha em "Distribuir a lista do dia" (abaixo) para ligar o AUTOMÁTICO. Os números já valem.'),
    h('div', { class: `cob-plano ${c.dentroDaMeta ? 'ok' : 'ruim'}` }, frasePlano(c)),
    h('div', { class: 'cob-ciclo' },
      h('b', null, `Ciclo: ${c.desde} a ${c.fimCiclo}`),
      ` · ${inteiro(c.diasCiclo)} dias de cobrança (tirados ${inteiro(c.diasTirados)}: domingos, sábados se não cobra, feriados e folgas)`,
      ` · restam ${inteiro(c.diasRestantes)} contando hoje`,
      h('span', { class: 'cinza' }, ' · muda em Configurações → Distribuição → Automático · Ciclo da carteira')),
    // a conta da carteira lado a lado com a capacidade da equipe
    h('div', { class: 'cob-conta' },
      h('div', { class: 'cob-conta-item' },
        h('span', { class: 'cinza' }, 'Necessário (pela carteira)'),
        h('b', null, `faltam ${inteiro(c.faltam)} ÷ ${inteiro(Math.max(1, c.operadores))} operador${c.operadores === 1 ? '' : 'es'} ÷ ${inteiro(c.diasRestantes)} dias = ${inteiro(c.necessarioPorOperador)} por dia${c.operadores > 1 ? ' cada' : ''}`)),
      h('div', { class: 'cob-conta-item' },
        h('span', { class: 'cinza' }, 'Capacidade (meta de ligações − agendados)'),
        h('b', null, `${inteiro(c.capacidadeDia)} por dia${c.operadores > 1 ? ' (equipe)' : ''}`)),
      h('div', { class: `cob-conta-item ${c.sobraDia >= 0 ? 'ok' : 'ruim'}` },
        h('span', { class: 'cinza' }, c.sobraDia >= 0 ? 'Sobra por dia' : 'Falta por dia'),
        h('b', null, inteiro(Math.abs(c.sobraDia)))),
      (() => {
        // escolher aqui mesmo como a lista do dia é montada (grava na configuração e liga a regra pela quantidade de operadores)
        const atual = c.ativo ? c.modoQuantidade : '';
        const sel = selecao(['Pela carteira', 'Pela capacidade (meta − agendados)', 'Quantidade fixa'],
          atual === 'CARTEIRA' ? 'Pela carteira' : atual === 'FIXA' ? 'Quantidade fixa' : atual === 'META' ? 'Pela capacidade (meta − agendados)' : '', 'Escolha...');
        sel.addEventListener('change', async () => {
          if (!sel.value) return;
          const modo = sel.value.startsWith('Pela carteira') ? 'CARTEIRA' : sel.value.startsWith('Quantidade') ? 'FIXA' : 'META';
          const r = await comEspera(() => chamar<string>('dist:modoQuantidade', modo), 'Salvando...');
          if (!r) return;
          toast(r, 'ok', 6000);
          // a lista nova só sai na próxima distribuição: oferece distribuir agora
          if (await confirmar('Gravado. A lista do dia nova sai na próxima distribuição (amanhã no horário).\n\nDistribuir agora? Os clientes que já estão na tarefa continuam; o sistema completa a lista de cada operador até a quantidade nova.', 'Distribuir agora')) {
            const d = await comEspera(() => chamar<string>('tarefas:distribuir'), 'Distribuindo tarefas...');
            if (d) await alerta(d, 'Distribuição');
          }
          m.fechar(); void telaCobertura();
        });
        return h('div', { class: 'cob-conta-item' }, h('span', { class: 'cinza' }, 'Distribuir a lista do dia'), sel);
      })()),
    h('div', { class: 'cards' },
      card('Inadimplentes na carteira', inteiro(c.inadimplentes), '#1C2B45', 'clientes vencidos que entram na distribuição'),
      card('Cobertos neste ciclo', `${inteiro(c.cobertos)} (${c.pctCoberto.toFixed(0)}%)`, '#1F7A5A', `com ligação desde ${c.desde}`),
      card('Faltam no ciclo', inteiro(c.faltam), c.faltam ? '#B8860B' : '#1F7A5A', c.capacidadeDia ? `cerca de ${inteiro(Math.ceil(c.faltam / c.capacidadeDia))} dia(s) úteis` : ''),
      card('Nunca contatados', inteiro(c.nuncaContatados), c.nuncaContatados ? '#B83B3B' : '#1F7A5A', 'sem nenhum registro no sistema')),
    h('p', { class: 'ajuda' }, 'A lista do dia mistura os urgentes (maior valor × chance de pagar, atraso começando) com o rodízio (quem está há mais tempo sem contato). Pela carteira, a quantidade do dia é: os que ainda faltam no ciclo ÷ operadores ÷ dias de cobrança que restam. Por isso ela muda um pouco de um dia para o outro.'),
    secao('Há mais tempo sem contato (50 primeiros)'),
    h('div', { class: 'rolagem', style: 'max-height:42vh' }, tabela<Esquecido>([
      { titulo: 'Cliente', valor: (x) => h('div', null, h('b', null, x.cliente), h('div', { class: 'cinza' }, `Cód. ${x.codigo}`)) },
      { titulo: 'Valor vencido', valor: (x) => moeda(x.valor), classe: 'd' },
      { titulo: 'Maior atraso', valor: (x) => `${inteiro(x.diasAtraso)} dias`, classe: 'c' },
      { titulo: 'Sem contato', valor: (x) => (x.diasSemContato === null ? h('b', { style: 'color:#B83B3B' }, 'nunca') : `${inteiro(x.diasSemContato)} dias`), classe: 'c' },
      { titulo: 'Tarefa', valor: (x) => x.tarefaCom || '-' },
    ], c.esquecidos)));
  m.rodape.append(
    h('button', { class: 'btn', title: 'Monta agora a lista do dia de cada operador, com a regra que está valendo', onclick: async () => {
      const d = await comEspera(() => chamar<string>('tarefas:distribuir'), 'Distribuindo tarefas...');
      if (d) { await alerta(d, 'Distribuição'); m.fechar(); void telaCobertura(); }
    } }, 'Distribuir agora'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
