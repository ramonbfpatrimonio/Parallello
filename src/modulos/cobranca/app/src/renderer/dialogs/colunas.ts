// Colunas do painel e escolha de quais aparecem (antiga aba CONFIG_COLUNAS).
// A escolha fica guardada nesta máquina.
import { h, modal } from '../ui.js';

export interface DefColuna { chave: string; titulo: string; fixa?: boolean; padrao?: boolean; classe?: string }

export const COLUNAS: DefColuna[] = [
  { chave: 'codigo', titulo: 'Código', fixa: true },
  { chave: 'cliente', titulo: 'Cliente', fixa: true, classe: 'col-cliente' },
  { chave: 'base', titulo: 'Empresa', padrao: true },
  { chave: 'cnpj', titulo: 'CPF/CNPJ' },
  { chave: 'telefone', titulo: 'Telefone' },
  { chave: 'documento', titulo: 'Documento' },
  { chave: 'tipoDoc', titulo: 'Tipo Doc' },
  { chave: 'nf', titulo: 'NF' },
  { chave: 'parcela', titulo: 'Parcela', classe: 'c' },
  { chave: 'vendedor', titulo: 'Vendedor' },
  { chave: 'emissao', titulo: 'Emissão', classe: 'c' },
  { chave: 'vencimento', titulo: 'Vencimento', classe: 'c' },
  { chave: 'valor', titulo: 'Valor Original', classe: 'd' },
  { chave: 'juros', titulo: 'Juros', classe: 'd' },
  { chave: 'multa', titulo: 'Multa', classe: 'd' },
  { chave: 'valorAtual', titulo: 'Valor Atual', classe: 'd' },
  { chave: 'dias', titulo: 'Dias Atraso', classe: 'c' },
  { chave: 'faixa', titulo: 'Faixa', classe: 'c' },
  { chave: 'acao', titulo: 'Ação Recomendada' },
  { chave: 'registrar', titulo: 'Ação', classe: 'c' },
  { chave: 'ultCobranca', titulo: 'Últ. Cobrança', classe: 'c' },
  { chave: 'semCob', titulo: 'Dias s/ Cobrança', classe: 'c' },
  { chave: 'proxContato', titulo: 'Próximo Contato', classe: 'c' },
  { chave: 'ultUsuario', titulo: 'Últ. Usuário', classe: 'c' },
  { chave: 'situacao', titulo: 'Situação', classe: 'c' },
  { chave: 'protestar', titulo: 'Protestar', classe: 'c' },
  { chave: 'email', titulo: 'E-mail' },
  { chave: 'ultEmail', titulo: 'Último E-mail', classe: 'c', padrao: false },
  { chave: 'hora', titulo: 'Hora Cobrança', classe: 'c' },
  { chave: 'whatsCount', titulo: 'Envios WhatsApp', classe: 'c', padrao: false },
  { chave: 'obsAg', titulo: 'Histórico (agendado)' },
  { chave: 'historico', titulo: 'Histórico', classe: 'c' },
  { chave: 'whatsapp', titulo: 'WhatsApp', classe: 'c' },
  { chave: 'emailTodos', titulo: 'Email (Todos)', classe: 'c' },
];

const CHAVE = 'cobranca.colunas';

export function colunasVisiveis(): Set<string> {
  let salvas: Record<string, boolean> = {};
  try { salvas = JSON.parse(localStorage.getItem(CHAVE) ?? '{}'); } catch { salvas = {}; }
  const s = new Set<string>();
  for (const c of COLUNAS) {
    const v = c.fixa ? true : salvas[c.chave] ?? c.padrao ?? true;
    if (v) s.add(c.chave);
  }
  return s;
}

function gravar(m: Record<string, boolean>): void {
  try { localStorage.setItem(CHAVE, JSON.stringify(m)); } catch { /* sem armazenamento: vale só nesta sessão */ }
}

export function escolherColunas(aoAplicar: () => void): void {
  const vis = colunasVisiveis();
  const m = modal('Colunas do painel', { largura: '520px' });
  const caixas: { c: DefColuna; chk: HTMLInputElement }[] = [];
  const grade = h('div', { class: 'grade-colunas' });
  for (const c of COLUNAS) {
    const chk = h('input', { type: 'checkbox', checked: vis.has(c.chave), disabled: !!c.fixa });
    caixas.push({ c, chk });
    grade.appendChild(h('label', { class: 'check' }, chk, ` ${c.titulo}${c.fixa ? ' (fixa)' : ''}`));
  }
  m.corpo.append(h('p', { class: 'ajuda' }, 'Marque as colunas que deseja exibir. Código e Cliente são fixos.'), grade);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => caixas.forEach((x) => { if (!x.c.fixa) x.chk.checked = true; }) }, 'Marcar todas'),
    h('button', { class: 'btn', onclick: () => caixas.forEach((x) => { if (!x.c.fixa) x.chk.checked = false; }) }, 'Desmarcar todas'),
    h('button', { class: 'btn btn-primario', onclick: () => {
      const r: Record<string, boolean> = {};
      for (const x of caixas) r[x.c.chave] = x.chk.checked;
      gravar(r);
      m.fechar();
      aoAplicar();
    } }, 'Aplicar'),
  );
}
