// Supervisão → Modelos de mensagem (e-mail, WhatsApp, lembrete de parcela) e lista de quem não quer receber.
import type { CanalOptOut, ChaveModelo, ModeloMensagem, OptOut } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, h, limpar, modal, perguntar, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

const EXEMPLO: Record<string, string> = {
  nome: 'MERCADO BASTOS MANACAPURU', documento: '006646-A/B', vencimento: '28/11/2026', valor: 'R$ 1.127,21', valor_original: 'R$ 1.080,00',
  nota_fiscal: '55123', dias_atraso: '12', juros_multa: 'R$ 47,21', prazo: '29/11/2026', empresa: 'HAGE ALIMENTOS', link: 'https://cobranca.suaempresa.com.br/pagar/AbC123', total: 'R$ 2.254,42', qtd: '2',
  lista: 'Documento: 006646-A/B | Vencimento: 12/11/2026 | Valor atualizado: R$ 1.127,21\nDocumento: 006646-B/B | Vencimento: 12/12/2026 | Valor atualizado: R$ 1.127,21\n',
  parcela: 'a parcela 2 de 3', acordo: '12', rodape: '--------------------------------------------------\nCONTATO DO FINANCEIRO\nE-mail: financeiro@empresa.com.br\n(dados bancários e PIX, conforme as Configurações)',
};
const preencher = (t: string) => t.replace(/\{([a-z_]+)\}/gi, (m, k: string) => EXEMPLO[k.toLowerCase()] ?? m);

export async function telaModelos(): Promise<void> {
  const lista = await comEspera(() => chamar<ModeloMensagem[]>('modelos:listar'));
  if (!lista) return;
  const m = modal('Modelos de mensagem', { largura: 'min(1180px, 97vw)', classe: 'modal-modelos' });
  let atual: ModeloMensagem = lista[0];
  const abas = h('div', { class: 'hg-operadores' });
  const area = h('div');

  const desenhar = () => {
    limpar(abas).append(...lista.map((x) => h('button', { class: `chip${x.chave === atual.chave ? ' ativo' : ''}`, onclick: () => { atual = x; desenhar(); } },
      x.nome, x.personalizado ? h('span', { class: 'chip-num' }, 'personalizado') : null)));
    const usar = h('input', { type: 'checkbox' }) as HTMLInputElement;
    usar.checked = atual.personalizado;
    const assunto = h('input', { class: 'campo', value: atual.assunto }) as HTMLInputElement;
    const corpo = h('textarea', { class: 'campo mono', rows: 16 }) as HTMLTextAreaElement;
    corpo.value = atual.corpo;
    const previa = h('pre', { class: 'mod-previa' });
    const atualizar = () => {
      const c = preencher(corpo.value);
      previa.textContent = (atual.temAssunto ? `Assunto: ${preencher(assunto.value)}\n\n` : '') + (corpo.value.includes('{rodape}') ? c : `${c}\n\n${EXEMPLO.rodape}`);
      corpo.disabled = assunto.disabled = !usar.checked;
    };
    [assunto, corpo].forEach((x) => x.addEventListener('input', atualizar));
    usar.addEventListener('change', atualizar);
    let ultimo: HTMLInputElement | HTMLTextAreaElement = corpo;
    [assunto, corpo].forEach((x) => x.addEventListener('focus', () => { ultimo = x; }));
    const inserir = (v: string) => {
      if (!usar.checked) return;
      const el = ultimo;
      const ini = el.selectionStart ?? el.value.length, fim = el.selectionEnd ?? ini;
      el.value = `${el.value.slice(0, ini)}{${v}}${el.value.slice(fim)}`;
      el.focus(); el.selectionStart = el.selectionEnd = ini + v.length + 2;
      atualizar();
    };
    limpar(area).append(
      h('p', { class: 'ajuda', style: 'margin:8px 0' }, atual.descricao),
      h('label', { class: 'auto-liga' }, usar, h('span', null, 'Usar este modelo (desmarcado = texto padrão do sistema)')),
      h('div', { class: 'mod-grade' },
        h('div', null,
          atual.temAssunto ? campo('Assunto', assunto) : h('span'),
          campo('Mensagem', corpo),
          h('div', { class: 'mod-vars' }, h('span', { class: 'cinza' }, 'Inserir:'),
            ...atual.variaveis.map((v) => h('button', { class: 'btn btn-mini', title: v === 'rodape' ? 'Contato, dados bancários e PIX (se não usar, vão no fim)' : '', onclick: () => inserir(v) }, `{${v}}`))),
          h('div', { class: 'auto-botoes' },
            h('button', { class: 'btn', onclick: () => { assunto.value = atual.assuntoPadrao; corpo.value = atual.corpoPadrao; usar.checked = true; atualizar(); } }, 'Começar do texto sugerido'),
            h('button', { class: 'btn btn-verde', onclick: async () => {
              const r = await comEspera(() => chamar<string>('modelos:salvar', atual.chave as ChaveModelo, assunto.value, corpo.value, usar.checked), 'Salvando...');
              if (r) { toast(r, 'ok'); Object.assign(atual, { assunto: assunto.value, corpo: corpo.value, personalizado: usar.checked }); desenhar(); }
            } }, 'Salvar este modelo'))),
        h('div', null, h('div', { class: 'ac-tit', style: 'margin-top:0' }, 'Como o cliente vai ver (com dados de exemplo)'), previa)));
    atualizar();
  };
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Os textos entre chaves, como {nome} e {valor}, são trocados pelos dados de cada cliente. O {link} só aparece quando o link de autoatendimento estiver ligado.'),
    abas, area);
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

const CANAL: Record<CanalOptOut, string> = { WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', TODOS: 'Todos os canais' };

export async function telaOptOut(): Promise<void> {
  let lista = await comEspera(() => chamar<OptOut[]>('optout:listar'));
  if (!lista) return;
  const m = modal('Clientes que pediram para não receber', { largura: '980px' });
  const area = h('div', { class: 'rolagem', style: 'max-height:62vh' });
  const desenhar = () => {
    limpar(area).append((lista ?? []).length
      ? h('table', { class: 'tabela' },
          h('thead', null, h('tr', null, ...['Cliente', 'Canal', 'Quem registrou', 'Quando', 'Motivo', ''].map((t) => h('th', null, t)))),
          h('tbody', null, (lista ?? []).map((o) => h('tr', null,
            h('td', { class: 'cli' }, h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(o.codigo, o.cliente) }, `${o.codigo} - ${o.cliente}`)),
            h('td', null, CANAL[o.canal]), h('td', null, o.origem === 'CLIENTE' ? 'O próprio cliente' : o.usuario), h('td', null, o.dataHora), h('td', { class: 'obs' }, o.motivo),
            h('td', null, h('button', { class: 'btn btn-mini', onclick: async () => {
              const r = await comEspera(() => chamar<string>('optout:remover', o.id));
              if (r) { toast(r, 'ok'); lista = await chamar<OptOut[]>('optout:listar').catch(() => lista); desenhar(); }
            } }, 'Voltar a receber'))))))
      : h('div', { class: 'vazio' }, 'Nenhum cliente pediu para não receber.'));
  };
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' },
    'A régua e os lembretes automáticos não enviam para estes clientes no canal marcado. O operador ainda pode enviar manualmente, com aviso. Quem responde SAIR no WhatsApp entra aqui sozinho.'), area);
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}

/** Linha "Preferências de contato" no painel do cliente. */
export function preferenciasContato(codigo: string, nome: string): HTMLElement {
  const el = h('div', { class: 'det-pref' });
  const carregar = async () => {
    const l = await chamar<OptOut[]>('optout:listar', codigo).catch(() => []);
    const tem = (c: 'WHATSAPP' | 'EMAIL') => l.find((o) => o.canal === c || o.canal === 'TODOS');
    limpar(el).append(...(['WHATSAPP', 'EMAIL'] as const).map((c) => {
      const o = tem(c);
      return o
        ? h('span', { class: 'tag-optout', title: `${o.origem === 'CLIENTE' ? 'Pedido do cliente' : `Registrado por ${o.usuario}`} em ${o.dataHora}: ${o.motivo}` },
            `Não quer ${c === 'EMAIL' ? 'e-mail' : 'WhatsApp'}`, ' ',
            h('a', { class: 'link-discreto', onclick: async () => { const r = await comEspera(() => chamar<string>('optout:remover', o.id)); if (r) { toast(r, 'ok'); void carregar(); } } }, '(desfazer)'))
        : h('a', { class: 'link-discreto det-pref-add', onclick: async () => {
            // prompt() não funciona no Cobranca.exe (Electron): usa a janela do próprio sistema
            const motivo = await perguntar(`Registrar que ${nome} não quer receber ${c === 'EMAIL' ? 'e-mails' : 'WhatsApp'} da régua. Motivo:`, `Não quer ${c === 'EMAIL' ? 'e-mail' : 'WhatsApp'}`, 'Cliente pediu por telefone');
            if (motivo === null) return;
            const r = await comEspera(() => chamar<string>('optout:marcar', codigo, nome, c, motivo));
            if (r) { toast(r, 'ok'); void carregar(); }
          } }, `Não quer ${c === 'EMAIL' ? 'e-mail' : 'WhatsApp'}?`);
    }));
  };
  void carregar();
  return el;
}
