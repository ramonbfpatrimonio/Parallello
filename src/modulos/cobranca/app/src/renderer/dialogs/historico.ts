// Histórico do cliente (antigo frmHistorico).
import type { EdicaoRegistro, LinhaHistorico } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, docTela, h, mascaraData, mascaraHora, modal, selecao, tabela, docEl, imprimir, toast } from '../ui.js';

/**
 * Corrigir um registro de cobrança já gravado (errou a data/hora do agendamento, a situação ou a observação).
 * O operador corrige o próprio registro no mesmo dia; o supervisor, qualquer um. Só o último registro do título.
 */
export async function editarRegistro(l: LinhaHistorico, aoGravar: () => void, titulo = 'Corrigir registro'): Promise<void> {
  const listas = await comEspera(() => Promise.all([chamar<string[]>('painel:situacoes'), chamar<string[]>('painel:resultados')]));
  if (!listas) return;
  const [situacoes, resultados] = listas;
  const res = selecao(resultados.includes(l.resultado) || !l.resultado ? resultados : [l.resultado, ...resultados], l.resultado, 'Selecione...');
  const m = modal(`${titulo} · ${docTela(l.documento)}`, { largura: '560px' });
  const sit = selecao(situacoes.includes(l.situacao) || !l.situacao ? situacoes : [l.situacao, ...situacoes], l.situacao, 'Selecione...');
  const prox = selecao(['SIM', 'NÃO'], l.proxima === 'NÃO' ? 'NÃO' : l.dataPrevista ? 'SIM' : l.proxima === 'SIM' ? 'SIM' : '', '');
  const data = h('input', { class: 'campo', placeholder: 'dd/mm/aaaa', maxlength: 10, value: l.dataPrevista }) as HTMLInputElement;
  const hora = h('input', { class: 'campo', placeholder: 'hh:mm', maxlength: 5, value: l.horaPrevista }) as HTMLInputElement;
  mascaraData(data); mascaraHora(hora);
  const travar = () => { const nao = prox.value === 'NÃO'; data.disabled = nao; hora.disabled = nao; if (nao) { data.value = ''; hora.value = ''; } };
  prox.addEventListener('change', travar);
  data.addEventListener('input', () => { if (data.value && prox.value !== 'SIM') { prox.value = 'SIM'; travar(); } });
  travar();
  const obs = h('textarea', { class: 'campo', rows: 4, maxlength: 2000 }, l.observacao) as HTMLTextAreaElement;
  const conta = h('small', { class: 'cinza' });
  const contar = () => { const n = obs.value.replace(/[\r\n]+/g, ' ').trim().length; conta.textContent = n < 20 ? `${n} de 20 caracteres (mínimo)` : `${n} caracteres`; };
  obs.addEventListener('input', contar); contar();
  m.corpo.append(
    h('p', { class: 'ajuda' }, `Registro de ${l.usuario} em ${l.dataHora}. Mudando a data, o título sai do dia antigo e passa a seguir a nova data. Mudando o resultado do contato, a contagem de ligações e a taxa de atendimento acompanham. Se o registro foi feito em vários títulos de uma vez, a correção vale para todos.`),
    campo('Resultado do contato', res),
    campo('Situação', sit),
    h('div', { class: 'campo-linha' }, h('label', { class: 'rotulo' }, 'Próxima cobrança'),
      h('div', { class: 'linha-flex', style: 'display:flex;gap:8px' }, prox, data, hora)),
    campo('Observação', obs), conta);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      if (!res.value) { toast('Escolha o resultado do contato.', 'erro'); res.focus(); return; }
      const e: EdicaoRegistro = { resultado: res.value, situacao: sit.value, proxima: prox.value as EdicaoRegistro['proxima'], dataPrevista: data.value.trim(), horaPrevista: hora.value.trim(), observacao: obs.value };
      const r = await comEspera(() => chamar<string>('hist:editar', l.id, e), 'Gravando...');
      if (!r) return;
      toast(r, 'ok');
      m.fechar();
      aoGravar();
    } }, 'Gravar'));
}

export async function abrirHistorico(codigo: string, nome: string, aoMudar?: () => void): Promise<void> {
  const linhas = await comEspera(() => chamar<LinhaHistorico[]>('hist:cliente', codigo));
  if (!linhas) return;
  const m = modal(`Histórico do cliente ${codigo} - ${nome}`, { largura: '1100px' });
  const t = tabela<LinhaHistorico>([
    { titulo: 'Data / Hora', valor: (l) => l.dataHora, largura: '120px' },
    { titulo: 'Tipo', valor: (l) => l.tipo === 'REGISTRO' ? 'Registro' : l.tipo === 'AGENDA' ? 'Reagendado (supervisão)' : l.tipo === 'WHATSAPP' ? 'WhatsApp' : l.tipo === 'RESPOSTA' ? 'Resposta do cliente' : 'E-mail' },
    { titulo: 'Origem', valor: (l) => l.origem?.startsWith('AGENDAMENTO')
      ? h('span', { class: 'tag-agenda', title: `Ligação feita pelo reagendamento de ${l.origem.slice(12)}` }, `Reagendamento ${l.origem.slice(12)}`)
      : '' },
    { titulo: 'Documento', valor: (l) => docEl(l.documento) },
    { titulo: 'Valor', valor: (l) => l.valor },
    { titulo: 'Observação', valor: (l) => h('div', { class: 'obs-texto' }, l.observacao), classe: 'quebra' },
    { titulo: 'Resultado', valor: (l) => l.resultado },
    { titulo: 'Próx.', valor: (l) => l.dataPrevista ? `${l.dataPrevista} ${l.horaPrevista}` : l.proxima },
    { titulo: 'Situação', valor: (l) => l.situacao },
    { titulo: 'Usuário', valor: (l) => h('span', null, l.usuario,
      l.editadoPor ? h('small', { class: 'cinza', style: 'display:block', title: 'O registro foi corrigido depois de gravado' }, `corrigido por ${l.editadoPor} em ${l.editadoEm}`) : null) },
  ], linhas, { classeLinha: (l) => (l.origem?.startsWith('AGENDAMENTO') ? 'linha-reag' : '') });
  m.corpo.append(linhas.length ? h('div', { class: 'rolagem' }, t) : h('div', { class: 'vazio' }, 'Nenhum registro para este cliente.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => imprimir(`Histórico - ${codigo} ${nome}`, t) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
