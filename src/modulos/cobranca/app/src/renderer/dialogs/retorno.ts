// Retorno do banco: importar o arquivo CNAB e acompanhar os boletos pagos que faltam baixar no ERP.
import type { LinhaRetorno, ResultadoRetorno } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, baixarCsv, comEspera, confirmar, h, inteiro, limpar, modal, moeda, perguntar, tabela, toast, docEl } from '../ui.js';
import { abrirHistorico } from './historico.js';

const lerArquivo = (f: File) => new Promise<string>((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result ?? ''));
  r.onerror = () => erro(new Error('Não consegui ler o arquivo.'));
  r.readAsText(f, 'ISO-8859-1');
});

export async function telaRetorno(): Promise<void> {
  let lista = await comEspera(() => chamar<LinhaRetorno[]>('retorno:listar', 60), 'Buscando os pagamentos...');
  if (!lista) return;
  const m = modal('Retorno do banco (boletos pagos)', { largura: 'min(1250px, 97vw)' });
  let filtro: LinhaRetorno['situacao'] | '' = 'FALTA_BAIXAR';
  const chips = h('div', { class: 'hg-operadores' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:56vh' });
  const info = h('div', { class: 'total-linha' });
  const grupos: [LinhaRetorno['situacao'] | '', string][] = [['FALTA_BAIXAR', 'Pagos, falta baixar no ERP'], ['NAO_ENCONTRADO', 'Título não encontrado'], ['BAIXADO', 'Já baixados no ERP'], ['', 'Todos']];
  let arqSel = '';
  const selArq = h('select', { class: 'campo', style: 'max-width:260px', title: 'Mostrar só os pagamentos de um arquivo' }) as HTMLSelectElement;
  selArq.addEventListener('change', () => { arqSel = selArq.value; desenhar(); });
  const btExcArq = h('button', { class: 'btn btn-mini', title: 'Apaga tudo o que veio deste arquivo, para poder importar de novo' }, 'Excluir este arquivo') as HTMLButtonElement;
  btExcArq.addEventListener('click', async () => {
    if (!arqSel) return;
    const ls = (lista ?? []).filter((x) => x.arquivo === arqSel);
    if (!(await confirmar(`Excluir os ${ls.length} pagamento(s) importados do arquivo ${arqSel} (${moeda(ls.reduce((a, x) => a + x.valorPago, 0))})?\n\nOs títulos voltam a ser cobrados e o arquivo pode ser importado de novo. Fica registrado no histórico dos clientes e na auditoria.`, 'Excluir arquivo de retorno', 'Excluir', 'Cancelar'))) return;
    const r = await comEspera(() => chamar<string>('retorno:excluir', [], arqSel));
    if (r) { toast(r, 'ok', 7000); arqSel = ''; await recarregar(); }
  });
  const excluirUm = async (x: LinhaRetorno) => {
    if (!(await confirmar(`Excluir o pagamento de ${moeda(x.valorPago)} em ${x.dataPagamento}${x.documento ? ` do título ${x.documento}` : ''} (arquivo ${x.arquivo})?\n\n${x.documento ? 'O título volta a ser cobrado. ' : ''}Fica registrado no histórico do cliente e na auditoria.`, 'Excluir pagamento', 'Excluir', 'Cancelar'))) return;
    const r = await comEspera(() => chamar<string>('retorno:excluir', [x.id]));
    if (r) { toast(r, 'ok', 6000); await recarregar(); }
  };
  const recarregar = async () => { lista = (await chamar<LinhaRetorno[]>('retorno:listar', 60).catch(() => lista)) ?? lista; desenhar(); };
  const desenhar = () => {
    const ls = lista ?? [];
    limpar(chips).append(...grupos.map(([k, rot]) => {
      const n = ls.filter((x) => !k || x.situacao === k).length;
      return h('button', { class: `chip${filtro === k ? ' ativo' : ''}${k && k !== 'BAIXADO' && n ? ' chip-alerta' : ''}`, onclick: () => { filtro = k; desenhar(); } }, rot, h('span', { class: 'chip-num' }, inteiro(n)));
    }));
    const arqs = [...new Set(ls.map((x) => x.arquivo))];
    if (arqSel && !arqs.includes(arqSel)) arqSel = '';
    limpar(selArq).append(h('option', { value: '' }, `Todos os arquivos (${arqs.length})`), ...arqs.map((a) => h('option', { value: a, selected: a === arqSel }, `${a} (${ls.filter((x) => x.arquivo === a).length})`)));
    btExcArq.hidden = !arqSel;
    const v = ls.filter((x) => (!filtro || x.situacao === filtro) && (!arqSel || x.arquivo === arqSel));
    limpar(area).append(v.length ? tabela<LinhaRetorno>([
      { titulo: 'Pago em', valor: (x) => x.dataPagamento },
      { titulo: 'Crédito', valor: (x) => x.dataCredito || '-' },
      { titulo: 'Cliente', classe: 'cli', valor: (x) => (x.codigo ? h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`) : '-') },
      { titulo: 'Título', valor: (x) => (x.documento ? docEl(x.documento) : h('span', { class: 'cinza' }, `seu nº ${x.seuNumero || '-'}`)) },
      { titulo: 'Nosso nº', valor: (x) => x.nossoNumero },
      { titulo: 'Vencimento', valor: (x) => x.vencimento || '-' },
      { titulo: 'Valor do título', classe: 'd', valor: (x) => moeda(x.valorTitulo) },
      { titulo: 'Valor pago', classe: 'd', valor: (x) => h('strong', null, moeda(x.valorPago)) },
      { titulo: 'Situação', classe: 'c', valor: (x) => x.situacao === 'FALTA_BAIXAR' ? h('span', { class: 'status st-erro' }, 'falta baixar')
        : x.situacao === 'BAIXADO' ? h('span', { class: 'status st-ok' }, 'baixado')
        : h('button', { class: 'btn-mini', onclick: async () => {
            const doc = await perguntar(`Pagamento de ${moeda(x.valorPago)} em ${x.dataPagamento} (seu número ${x.seuNumero || '-'}, nosso número ${x.nossoNumero || '-'}).\n\nDigite o documento do título no ERP:`, 'Ligar ao título', x.seuNumero);
            if (!doc) return;
            const r = await comEspera(() => chamar<string>('retorno:vincular', x.id, doc));
            if (r) { toast(r, 'ok'); await recarregar(); }
          } }, 'Ligar ao título') },
      { titulo: 'Arquivo', valor: (x) => h('span', { class: 'cinza', title: `importado em ${x.importadoEm}` }, x.arquivo) },
      { titulo: '', classe: 'c', valor: (x) => h('button', { class: 'btn-mini btn-perigo-texto', title: 'Excluir este pagamento (o título volta a ser cobrado)', onclick: () => void excluirUm(x) }, '✕') },
    ], v) : h('div', { class: 'vazio' }, 'Nada aqui.'));
    info.textContent = `${inteiro(v.length)} pagamento(s) · ${moeda(v.reduce((a, x) => a + x.valorPago, 0))}`;
  };
  const arquivo = h('input', { type: 'file', accept: '.ret,.txt,.RET,.TXT,.crt,.CRT', multiple: true, style: 'display:none' }) as HTMLInputElement;
  arquivo.addEventListener('change', async () => {
    const fs = [...(arquivo.files ?? [])];
    arquivo.value = '';
    const msgs: string[] = [];
    for (const f of fs) {
      const txt = await lerArquivo(f).catch(() => '');
      const r = await comEspera(() => chamar<ResultadoRetorno>('retorno:importar', f.name, txt), `Lendo ${f.name}...`);
      if (!r) continue;
      msgs.push(`${f.name} (CNAB ${r.layout}, banco ${r.banco}): ${r.pagos} pagamento(s) no arquivo, ${r.novos} novo(s)${r.repetidos ? `, ${r.repetidos} já importado(s) antes` : ''}. `
        + `${r.encontrados} título(s) encontrados.${r.naoEncontrados.length ? `\nNão encontrados: ${r.naoEncontrados.slice(0, 10).join('; ')}${r.naoEncontrados.length > 10 ? '…' : ''}` : ''}`);
    }
    if (msgs.length) await alerta(msgs.join('\n\n'), 'Retorno importado');
    filtro = 'FALTA_BAIXAR';
    await recarregar();
  });
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Baixe no site ou no aplicativo do banco o arquivo de retorno de cobrança (CNAB 240 ou 400, costuma ter a extensão .RET) e importe aqui. Os boletos pagos param de ser cobrados na hora, aparecem no histórico do cliente e ficam nesta lista até a baixa ser feita no ERP. Importar o mesmo arquivo duas vezes não duplica nada. Importou errado? O ✕ exclui um pagamento; escolha o arquivo ao lado e use Excluir este arquivo para apagar tudo o que veio dele e importar de novo.'),
    h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between' }, chips,
      h('div', { style: 'display:flex;gap:8px;align-items:center' }, selArq, btExcArq)), area, info, arquivo);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('retorno-banco.csv', ['Pago em', 'Crédito', 'Código', 'Cliente', 'Título', 'Seu número', 'Nosso número', 'Vencimento', 'Valor título', 'Valor pago', 'Situação'],
      (lista ?? []).map((x) => [x.dataPagamento, x.dataCredito, x.codigo, x.cliente, x.documento, x.seuNumero, x.nossoNumero, x.vencimento, x.valorTitulo.toFixed(2).replace('.', ','), x.valorPago.toFixed(2).replace('.', ','), x.situacao])) }, 'Exportar CSV'),
    h('button', { class: 'btn btn-verde', onclick: () => arquivo.click() }, 'Importar arquivo de retorno'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
