// WhatsApp com os títulos marcados (ou todos, se nenhum marcado).
import type { ClientePainel } from '../../shared/types.js';
import { abrirExterno, chamar } from '../api.js';
import { comEspera, h, modal, toast } from '../ui.js';

export async function abrirWhatsApp(cli: ClientePainel, documentos: string[], textoInicial?: string, aoEnviar?: () => void): Promise<void> {
  const p = await comEspera(() => chamar<{ telefone: string; mensagem: string; qtd: number; modo?: 'LINK' | 'API'; aviso?: string }>('whats:preparar', cli, documentos));
  if (!p) return;
  const m = modal(`WhatsApp - ${cli.nome}`, { largura: '680px' });
  const texto = h('textarea', { class: 'campo mono', rows: 20 });
  texto.value = textoInicial ?? p.mensagem;
  if (p.aviso) m.corpo.append(h('div', { class: 'auto-aviso' }, p.aviso));
  m.corpo.append(
    h('p', { class: 'ajuda' }, `Telefone: +${p.telefone} · ${p.qtd} título(s) ${documentos.length ? 'marcado(s)' : '(todos do cliente)'}. Revise a mensagem antes de ${p.modo === 'API' ? 'enviar (vai direto pela API)' : 'abrir o WhatsApp'}.`),
    texto);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-whats', onclick: async () => {
      const r = await comEspera(() => chamar<{ mensagem: string; url: string }>('whats:enviar', cli, documentos, texto.value));
      if (r) { if (r.url) abrirExterno(r.url); toast(r.mensagem, 'ok'); m.fechar(); aoEnviar?.(); }
    } }, p.modo === 'API' ? 'Enviar pela API' : 'Abrir no WhatsApp'));
}
