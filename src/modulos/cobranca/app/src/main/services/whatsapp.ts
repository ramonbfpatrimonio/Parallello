// ============================================================
// WHATSAPP (EnviarWhatsAppInteligente / AbrirWhatsApp)
// Devolve o link whatsapp:// que o navegador do operador abre
// (WhatsApp Desktop na máquina dele).
// ============================================================
import type { ClientePainel } from '../../shared/types';
import { diasValidadePix, formatarTelefone, moeda, montarRodape, round2, valorPixTitulo } from '../core/regras';
import { mensagemWhatsApp } from '../core/mensagens';
import { lerConfiguracao } from './configuracoes';
import { gravarEnvio } from './historico';
import { exigirSessao } from './usuarios';
import { enviarPelaApi, lerConfigWhats } from './integracoes';
import { varsLista } from './email';
import { aplicarModelo } from './modelos';
import { bloqueado } from './optout';
import { empresa } from './painel';
import { linkCliente } from './portalLink';

function telefoneValido(cli: ClientePainel): string {
  const tel = formatarTelefone(cli.telefone);
  if (!tel || tel.length < 12) throw new Error(`Telefone inválido ou não cadastrado para o cliente: ${cli.nome}`);
  return tel;
}

/** Monta a mensagem (sem enviar) para o operador revisar. Sem documentos marcados = todos os títulos. */
export async function prepararWhatsApp(cli: ClientePainel, documentos: string[]): Promise<{ telefone: string; mensagem: string; qtd: number; modo: 'LINK' | 'API'; aviso?: string }> {
  exigirSessao();
  const tel = telefoneValido(cli);
  const titulos = documentos.length ? cli.titulos.filter((t) => documentos.includes(t.documento)) : cli.titulos;
  if (!titulos.length) throw new Error('Nenhum título selecionado.');
  const cfg = await lerConfiguracao('FINANCEIRO');
  const validade = diasValidadePix(cfg);
  const totalPix = round2(titulos.reduce((s, t) => s + valorPixTitulo(t.valorAtual, t.dias, t.juros, validade), 0));
  const modo = (await lerConfigWhats()).modo;
  const hoje = new Date();
  const emp = await empresa();
  const m = await aplicarModelo('WHATSAPP_COBRANCA', varsLista(cli.nome, titulos, emp.nome, 'WHATSAPP', await linkCliente(cli.codigo)),
    { corpo: mensagemWhatsApp(cli.nome, titulos, cfg, totalPix, hoje) }, '\n' + montarRodape(cfg, 'WHATSAPP', totalPix, hoje));
  return {
    telefone: tel, mensagem: m.corpo, qtd: titulos.length, modo,
    aviso: (await bloqueado(cli.codigo, 'WHATSAPP')) ? 'Este cliente pediu para não receber mensagens de cobrança no WhatsApp. Envie só se ele pediu este contato.' : undefined,
  };
}

function linkWhatsApp(tel: string, texto: string): string {
  return `whatsapp://send?phone=${tel}&text=${encodeURIComponent(texto)}`;
}

/** Registra um envio por título no histórico e devolve o link para abrir o WhatsApp. */
export async function enviarWhatsApp(cli: ClientePainel, documentos: string[], mensagem: string): Promise<{ mensagem: string; url: string }> {
  exigirSessao();
  const tel = telefoneValido(cli);
  const titulos = documentos.length ? cli.titulos.filter((t) => documentos.includes(t.documento)) : cli.titulos;
  const cfg = await lerConfigWhats();
  if (cfg.modo === 'API') {
    // envia direto pela API; só grava no histórico se a API aceitou
    const total = round2(titulos.reduce((s, t) => s + t.valorAtual, 0));
    const id = await enviarPelaApi(tel, mensagem, { nome: cli.nome, valor: moeda(total), qtd: titulos.length, vencimento: titulos[0]?.vencimento ? titulos[0].vencimento.split('-').reverse().join('/') : '' });
    for (const t of titulos) {
      await gravarEnvio('WHATSAPP', cli.codigo, cli.nome, t.documento, moeda(t.valorAtual), t.vendedor, String(t.parcela), `Envio de WhatsApp (API${id ? ` ${id}` : ''})`);
    }
    return { mensagem: `Mensagem enviada pela API para +${tel} (${titulos.length} título(s)).`, url: '' };
  }
  for (const t of titulos) {
    await gravarEnvio('WHATSAPP', cli.codigo, cli.nome, t.documento, moeda(t.valorAtual), t.vendedor, String(t.parcela), 'Envio de WhatsApp');
  }
  return { mensagem: `WhatsApp aberto com ${titulos.length} título(s).`, url: linkWhatsApp(tel, mensagem) };
}

/** Clique no nome do cliente: link da conversa com uma saudação. */
export async function abrirConversa(cli: ClientePainel): Promise<string> {
  exigirSessao();
  const tel = telefoneValido(cli);
  return linkWhatsApp(tel, `Olá, ${cli.nome}! Tudo bem?`);
}
