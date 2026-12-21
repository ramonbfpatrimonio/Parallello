// Tela "Resultado gerencial" (supervisão): o que a cobrança trouxe no mês, em uma página para mostrar
// ao dono da empresa. Também vai por e-mail sozinho todo dia 1º (Automação → resumo ligado).
import type { ResultadoDono } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, card, comEspera, h, imprimir, inteiro, limpar, modal, moeda, secao, selecao, toast } from '../ui.js';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function variacao(a: number, b: number): string {
  if (b <= 0) return 'sem base no mês anterior';
  const p = ((a - b) / b) * 100;
  return `${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toFixed(0)}% vs. mês anterior (${moeda(b)})`;
}

/** Linha "antes → depois" com a seta verde quando melhorou. */
function antesDepois(rotulo: string, antes: number, depois: number, menorEhMelhor: boolean): HTMLElement {
  const melhorou = menorEhMelhor ? depois < antes : depois > antes;
  return h('div', { class: 'dono-ad' },
    h('span', { class: 'dono-ad-rot' }, rotulo),
    h('span', null, moeda(antes)), h('span', { class: 'cinza' }, '→'),
    h('b', { class: antes === depois ? '' : melhorou ? 'dono-bom' : 'dono-ruim' }, moeda(depois)));
}

export async function abrirResultadoDono(): Promise<void> {
  const hoje = new Date();
  const m = modal('Resultado gerencial', { largura: '980px' });
  // últimos 12 meses (o atual aparece como "até hoje")
  const opcoes = Array.from({ length: 12 }, (_, i) => new Date(hoje.getFullYear(), hoje.getMonth() - i, 1))
    .map((d) => `${MESES[d.getMonth()]}/${d.getFullYear()}`);
  const selMes = selecao(opcoes, opcoes[hoje.getDate() <= 5 ? 1 : 0]);
  const area = h('div', { class: 'dono-area' });
  let atual: ResultadoDono | null = null;

  const mesEscolhido = (): [number, number] => {
    const [nome, ano] = selMes.value.split('/');
    return [Number(ano), MESES.indexOf(nome) + 1];
  };

  const desenhar = (d: ResultadoDono) => {
    atual = d;
    const melhorRecuperado = d.recuperado >= d.recuperadoMesAnterior;
    limpar(area).append(
      h('div', { class: 'dono-cab' },
        h('h2', null, `Resultado da cobrança · ${d.rotulo}${d.parcial ? ' (até hoje)' : ''}`),
        d.inicioUso ? h('div', { class: 'cinza' }, `Usando o sistema desde ${d.inicioUso} (${inteiro(d.diasDeUso)} dias).`) : null),
      h('div', { class: 'cards' },
        card('Recuperado pela cobrança', moeda(d.recuperado), melhorRecuperado ? '#1F7A5A' : '#B83B3B', variacao(d.recuperado, d.recuperadoMesAnterior)),
        card('Acordos fechados', inteiro(d.acordos), '#2F6FA8', `${moeda(d.valorAcordos)} a receber`),
        d.custoMensal > 0
          ? card('Retorno sobre o custo', `${d.retorno.toFixed(1)}x`, '#6B4E9B', `cada R$ 1,00 do sistema trouxe ${moeda(d.retorno)}`)
          : card('Recebido no mês', moeda(d.recebido), '#6B4E9B', 'informe o custo do sistema abaixo para ver o retorno'),
        card('Recuperado desde o início', moeda(d.recuperadoTotal), '#1C2B45', 'pagos depois de uma cobrança do sistema')),
      secao('Antes e depois do sistema'),
      h('div', { class: 'dono-bloco' },
        antesDepois('Vencido em aberto (início → hoje)', d.vencidoInicio, d.vencidoHoje, true),
        antesDepois('Vencido há mais de 90 dias (início → hoje)', d.mais90Inicio, d.mais90Hoje, true),
        antesDepois('Recebido de vencidos por mês (antes → depois)', d.recebidoMesAntes, d.recebidoMesDepois, false)),
      secao('Trabalho da equipe no mês'),
      h('div', { class: 'dono-bloco dono-equipe' },
        h('div', null, h('b', null, inteiro(d.registros)), ' cobranças registradas'),
        h('div', null, h('b', null, inteiro(d.clientesContatados)), ' clientes contatados'),
        h('div', null, h('b', null, inteiro(d.promessas)), ` promessas de pagamento (${inteiro(d.promessasCumpridas)} cumpridas, ${inteiro(d.promessasQuebradas)} quebradas)`)),
      d.operadores.length ? secao('Quem mais recuperou') : h('span'),
      d.operadores.length ? h('div', { class: 'dono-bloco' }, ...d.operadores.map((o, i) =>
        h('div', { class: 'dono-op' }, h('span', { class: 'dono-pos' }, `${i + 1}º`), h('span', null, o.operador),
          h('b', null, moeda(o.recuperado)), h('span', { class: 'cinza' }, `${inteiro(o.registros)} registros`)))) : h('span'),
      h('p', { class: 'ajuda' }, 'Recuperado pela cobrança = títulos pagos depois do vencimento e depois de uma cobrança registrada no sistema (a mesma regra da tela Evolução e do relatório da semana). Pagamento em dia não conta.'));
  };

  const carregar = async () => {
    const [ano, mes] = mesEscolhido();
    const d = await comEspera(() => chamar<ResultadoDono>('dono:resultado', ano, mes), 'Calculando o resultado...');
    if (d) { desenhar(d); iCusto.value = d.custoMensal ? String(d.custoMensal).replace('.', ',') : ''; iEmails.value = d.emails; }
  };

  // configuração: custo do sistema (para o retorno) e e-mail do dono (envio automático todo dia 1º)
  const iCusto = h('input', { class: 'campo', placeholder: 'ex.: 1500,00', style: 'width:130px' }) as HTMLInputElement;
  const iEmails = h('input', { class: 'campo', placeholder: 'dono@empresa.com.br', style: 'width:100%' }) as HTMLInputElement;
  const config = h('details', { class: 'dono-config' },
    h('summary', null, 'Configurar custo do sistema e e-mail do dono'),
    h('div', { class: 'barra-acoes' },
      campo('Custo mensal do sistema (R$)', iCusto),
      h('div', { style: 'flex:1;min-width:260px' }, campo('E-mails do dono (recebe todo dia 1º o resultado do mês)', iEmails))),
    h('button', { class: 'btn', onclick: async () => {
      const r = await comEspera(() => chamar<string>('dono:config', iCusto.value, iEmails.value));
      if (r) { toast(r, 'ok'); void carregar(); }
    } }, 'Salvar'),
    h('p', { class: 'ajuda' }, 'O e-mail automático sai no dia 1º, no horário do resumo diário (Supervisão → Automação, com o resumo ligado). Sem e-mail do dono, vai para os destinatários do resumo.'));

  selMes.addEventListener('change', () => void carregar());
  m.corpo.append(h('div', { class: 'barra-acoes' }, campo('Mês', selMes)), area, config);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => { if (atual) imprimir('Resultado da cobrança', area, atual.rotulo); } }, 'Imprimir'),
    h('button', { class: 'btn', onclick: async () => {
      const [ano, mes] = mesEscolhido();
      const r = await comEspera(() => chamar<string>('dono:enviar', ano, mes), 'Enviando...');
      if (r) toast(r, 'ok', 7000);
    } }, 'Enviar por e-mail'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregar();
}
