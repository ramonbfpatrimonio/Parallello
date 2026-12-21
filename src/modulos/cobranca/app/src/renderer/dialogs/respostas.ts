// Respostas dos clientes no WhatsApp (chegam pelo webhook da API).
import type { MensagemRecebida } from '../../shared/types.js';
import { chamar } from '../api.js';
import { estado } from '../app.js';
import { comEspera, h, inteiro, limpar, modal, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';

export async function telaRespostas(aoMudar?: () => void): Promise<void> {
  let soNaoLidas = true;
  let lista = await comEspera(() => chamar<MensagemRecebida[]>('whats:recebidas', true), 'Buscando as mensagens...');
  if (!lista) return;
  const m = modal('Respostas no WhatsApp', { largura: '900px' });
  const area = h('div', { class: 'rolagem', style: 'max-height:62vh' });
  const ck = h('input', { type: 'checkbox' }) as HTMLInputElement;
  ck.checked = true;
  const recarregar = async () => {
    const l = await chamar<MensagemRecebida[]>('whats:recebidas', soNaoLidas).catch(() => null);
    if (l) { lista = l; desenhar(); }
  };
  ck.addEventListener('change', () => { soNaoLidas = ck.checked; void recarregar(); });
  const marcar = async (ids: number[]) => {
    const r = await comEspera(() => chamar<string>('whats:marcarLidas', ids));
    if (r) { toast(r, 'ok'); await recarregar(); aoMudar?.(); }
  };
  const desenhar = () => {
    const ls = lista ?? [];
    limpar(area).append(ls.length
      ? h('div', { class: 'resp-lista' }, ls.map((x) => h('div', { class: `resp-item${x.lida ? ' lida' : ''}` },
          h('div', { class: 'resp-cab' },
            x.codigo ? h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`) : h('strong', null, x.cliente),
            h('span', { class: 'cinza' }, ` · +${x.telefone} · ${x.dataHora}`),
            x.operador ? h('span', { class: 'tag-base', style: 'margin-left:8px' }, x.operador) : null,
            h('span', { class: 'espaco' }),
            x.lida ? h('span', { class: 'cinza' }, `lida por ${x.lidaPor}`) : h('button', { class: 'btn btn-mini', onclick: () => void marcar([x.id]) }, 'Marcar como lida')),
          h('div', { class: 'resp-texto' }, x.texto))))
      : h('div', { class: 'vazio' }, soNaoLidas ? 'Nenhuma resposta nova.' : 'Nenhuma mensagem recebida ainda.'));
  };
  m.corpo.append(
    h('div', { class: 'barra-acoes', style: 'align-items:center;margin-bottom:8px' },
      h('label', { class: 'auto-liga' }, ck, h('span', null, 'Só as não lidas')), h('span', { class: 'espaco' }),
      h('span', { class: 'cinza' }, estado.sessao?.ehSupervisor ? 'Mostrando as mensagens de todos os clientes.' : 'Mostrando as respostas dos seus clientes.')),
    area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => { const ids = (lista ?? []).filter((x) => !x.lida).map((x) => x.id); if (ids.length) void marcar(ids); } }, 'Marcar todas como lidas'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
  void inteiro;
}
