// "? Como funciona" em todas as telas: acha no manual (manual-indice.json) a parte que explica a tela
// pelo título da janela e mostra ali mesmo, com o link para o manual completo.
import { h, limpar, modal, registrarComoFunciona } from './ui.js';

interface Trecho { tipo: 'titulo' | 'topico' | 'texto' | 'campo' | 'linha'; texto: string; campo?: string; num?: number; img?: string; secao: string; sub: string; topico: string; ancora: string }
/** Onde está a explicação: subseção (pelo número), tópico (pelo nome) e/ou item de uma lista (pelo nome do campo). */
interface Alvo { secao?: string; sub?: string; topico?: string; campo?: string; topicos?: string[] }

// título da janela (sem acento, minúsculo) -> parte do manual. A primeira que casar vale.
const MAPA: [RegExp, Alvo][] = [
  [/cobertura da carteira/, { sub: '8.5' }],
  [/resultado gerencial/, { sub: '10.2' }],
  [/como a sua lista de tarefas/, { sub: '3.5' }],
  [/editar agendamento|alteracoes do agendamento/, { secao: '6.', topico: 'Editar um agendamento' }],
  [/historico de agendamento|agendamentos alterados pelos operadores/, { sub: '9.1' }],
  [/^biro|endereco dos devedores|^endereco:/, { sub: '9.4', topico: 'Envio ao birô (Serasa, SPC, Boa Vista)' }],
  [/negativa|protesto|carta de anuencia|declaracao de quitacao/, { sub: '9.4', topico: '' }],
  [/assessoria|juridico|escritorio|bordero|prestacao de contas|contrato|assinatura eletronica|dossie|enviar clientes/, { sub: '9.4', topico: 'Assessoria e jurídico' }],
  [/pediram para nao receber/, { sub: '9.4', topico: 'Não querem receber' }],
  [/acordos para aprovar/, { sub: '9.2' }],
  [/simular recebimento/, { sub: '4.3' }],
  [/metas da equipe/, { sub: '10.0' }],
  [/integracao com o erp/, { sub: '12.1' }],
  [/licenca do sistema/, { sub: '12.2' }],
  [/ainda esta ai/, { sub: '2.1' }],
  [/simular acordo|acordo de hoje/, { sub: '5.1' }],
  [/^acordos/, { sub: '9.3' }],
  [/painel de tarefas/, { sub: '8.3' }],
  [/nova tarefa manual/, { sub: '8.1' }],
  [/gerenciar tarefas|tarefas de cobranca|ver tarefas/, { sub: '8.2' }],
  [/classificacao das tarefas|classificacao por atraso/, { sub: '11.1' }],
  [/acompanhamento de agendamentos|agendados por/, { sub: '9.1' }],
  [/resumo dos agendamentos/, { secao: '10.', campo: 'Resumo de agendamentos' }],
  [/resumo das ligacoes|ligacoes da equipe/, { secao: '10.', campo: 'Resumo de ligações' }],
  [/nao atendem ligacao/, { secao: '10.', campo: 'Clientes que não atendem ligação' }],
  [/dias sem cobranca/, { secao: '10.', campo: 'Dias sem cobrança' }],
  [/historico de cobrancas|historico geral/, { secao: '10.', campo: 'Histórico de cobranças' }],
  [/promessas de pagamento/, { secao: '10.', campo: 'Promessas de pagamento' }],
  [/recuperado pela cobranca/, { sub: '10.0a' }],
  [/relatorios gerenciais/, { secao: '10.', campo: 'Relatórios gerenciais' }],
  [/comissao/, { secao: '10.', campo: 'Comissão' }],
  [/clientes sem contato/, { sub: '8.4' }],
  [/comprovantes de pagamento|pagos, aguardando baixa/, { campo: 'Pagos, aguardando baixa' }],
  [/ja pagou/, { sub: '4.3a' }],
  [/comprovante/, { sub: '4.3a' }],
  [/previsao de entrada/, { secao: '10.', campo: 'Previsão de entrada' }],
  [/qualidade das ligacoes|^ligacao ·/, { secao: '10.', campo: 'Qualidade das ligações' }],
  [/recados para a equipe/, { secao: '10.', campo: 'Recados para a equipe' }],
  [/redistribuir tarefas arrastando/, { secao: '8.', campo: 'Quadro de tarefas (arrastar)' }],
  [/meu dia|o seu dia/, { secao: '6.', topico: 'Meu dia' }],
  [/bi da cobranca/, { sub: '10.1' }],
  [/perfis de cobrador/, { sub: '11.2' }],
  [/usuarios/, { sub: '11.3' }],
  [/situacoes|resultados de contato/, { sub: '11.4' }],
  [/vendedores/, { sub: '11.5' }],
  [/modelos de mensagem/, { sub: '11.6' }],
  [/dados da empresa/, { sub: '11.7' }],
  [/textos prontos/, { sub: '11.8' }],
  [/roteiros de abordagem/, { sub: '11.8a' }],
  [/como abordar/, { sub: '4.1a' }],
  [/transcricao de ligacoes/, { sub: '12.3', topicos: ['', 'Transcrição e resumo das ligações (OpenAI)', 'Quem guarda as senhas e chaves'] }],
  [/registrar|registro/, { sub: '4.2' }],
  [/historico do cliente|painel do cliente/, { sub: '4.1' }],
  [/whatsapp \(api\)/, { sub: '12.3', topicos: ['WhatsApp pela API', 'WhatsApp pela Meta (oficial), passo a passo', 'WhatsApp pela Z-API, passo a passo', 'WhatsApp pela Evolution, passo a passo', 'Receber as respostas do WhatsApp no sistema', 'Quem guarda as senhas e chaves'] }],
  [/e-mail \(smtp\)|smtp/, { sub: '12.3', topicos: ['E-mail (SMTP)'] }],
  [/telefonia/, { sub: '12.3', topicos: ['Telefonia (clique para ligar)'] }],
  [/pix e link|autoatendimento/, { sub: '12.3', topicos: ['PIX pela API do banco', 'Receber as respostas do WhatsApp no sistema', 'Quem guarda as senhas e chaves'] }],
  [/funcoes que usam api|passo a passo e custos/, { sub: '12.3' }],
  [/servidor do banco/, { topico: 'Integrações', campo: 'Servidor do banco' }],
  [/retorno do banco/, { campo: 'Retorno do banco' }],
  [/whatsapp|respostas no whatsapp/, { secao: '6.', topico: 'WhatsApp' }],
  [/e-mail de cobranca|disparo de e-mails|enviar e-mail/, { secao: '6.', topico: 'E-mail' }],
  [/pix/, { secao: '6.', topico: 'Gerar PIX e link do cliente' }],
  [/resumo diario|resumos do dia|pagamentos dos seus clientes/, { secao: '6.', topico: 'Resumos do dia' }],
  [/configuracoes/, { topico: 'Sistema', campo: 'Configurações' }],
  [/limpar dados/, { topico: 'Sistema', campo: 'Limpar dados' }],
  [/restaurar/, { topico: 'Sistema', campo: 'Restaurar um backup' }],
  [/automacao|backup/, { topico: 'Sistema', campo: 'Automação e backup' }],
  [/alertas/, { topico: 'Sistema', campo: 'Alertas' }],
  [/privacidade|lgpd/, { topico: 'Sistema', campo: 'Privacidade (LGPD)' }],
  [/auditoria/, { topico: 'Sistema', campo: 'Auditoria' }],
  [/importar/, { topico: 'Sistema', campo: 'Importar planilha' }],
  [/assistente/, { sub: '2.2' }],
  [/cores da tela/, { sub: '2.3' }],
  [/autorizacao do supervisor|liberar acesso/, { sub: '7.2' }],
  [/colunas do painel|lista de clientes/, { sub: '3.3' }],
];

const sem = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
let indice: Trecho[] | null = null;
async function carregar(): Promise<Trecho[]> {
  if (!indice) indice = await fetch('manual-indice.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => []) as Trecho[];
  return indice;
}

/** Trechos do manual para o alvo. */
function trechos(idx: Trecho[], a: Alvo): Trecho[] {
  const daSub = (x: Trecho) => !a.sub || x.sub.startsWith(`${a.sub} `);
  const daSecao = (x: Trecho) => !a.secao || x.secao.startsWith(a.secao);
  const doTopico = (x: Trecho) => (a.topicos ? a.topicos.includes(x.topico) : a.topico === undefined || x.topico === a.topico);
  if (a.campo) {
    const item = idx.find((x) => daSecao(x) && doTopico(x) && (x.tipo === 'linha' || x.tipo === 'campo') && sem(x.campo ?? '') === sem(a.campo!));
    if (item) return [item];
  }
  return idx.filter((x) => daSub(x) && daSecao(x) && doTopico(x) && x.tipo !== 'titulo');
}

/** Sem regra no MAPA: procura o subtítulo, tópico ou item cujo nome mais se parece com o título da janela. */
function parecido(idx: Trecho[], titulo: string): Alvo | null {
  const pal = sem(titulo).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((p) => p.length > 3);
  if (!pal.length) return null;
  let melhor: { alvo: Alvo; nota: number } | null = null;
  const testar = (nome: string, alvo: Alvo) => {
    const n = sem(nome);
    const nota = pal.filter((p) => n.includes(p)).length / pal.length;
    if (nota >= 0.6 && (!melhor || nota > melhor.nota)) melhor = { alvo, nota };
  };
  for (const x of idx) {
    if (x.tipo === 'titulo' && x.sub) testar(x.sub, { sub: x.sub.split(' ')[0] });
    if (x.tipo === 'topico') testar(x.texto, { topico: x.topico });
    if (x.tipo === 'linha' && x.campo) testar(x.campo, { topico: x.topico, campo: x.campo });
  }
  return (melhor as { alvo: Alvo } | null)?.alvo ?? null;
}

/** **negrito** e *itálico* do manual (o texto é nosso, mas escapa antes). */
function rico(t: string): HTMLElement {
  const esc = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
  const p = h('p');
  p.innerHTML = esc;
  return p;
}

function desenhar(lista: Trecho[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  const img = lista.find((x) => x.tipo === 'campo' && x.img)?.img;
  if (img) out.push(h('img', { src: img, alt: '', class: 'como-img' }));
  let tab: HTMLElement | null = null;
  for (const x of lista) {
    if (x.tipo === 'campo' || x.tipo === 'linha') {
      if (!tab) { tab = h('div', { class: 'como-lista' }); out.push(tab); }
      tab.append(h('div', { class: 'como-item' }, h('strong', null, x.num ? `${x.num}. ${x.campo}` : x.campo ?? ''), rico(x.texto)));
      continue;
    }
    tab = null;
    if (x.tipo === 'topico') out.push(h('h4', { class: 'como-topico' }, x.texto));
    else out.push(rico(x.texto));
  }
  return out;
}

async function explicar(titulo: string): Promise<void> {
  const idx = await carregar();
  const t = sem(titulo);
  const alvo = MAPA.find(([re]) => re.test(t))?.[1] ?? parecido(idx, titulo);
  const lista = alvo ? trechos(idx, alvo) : [];
  const m = modal(`Como funciona · ${titulo}`, { largura: 'min(780px, 95vw)', ajuda: false });
  const area = h('div', { class: 'como-funciona' });
  if (lista.length) limpar(area).append(...desenhar(lista));
  else area.append(h('p', null, 'Esta tela ainda não tem explicação própria no manual. Use o assistente (botão ? no alto) e digite o nome da tela ou do botão.'));
  m.corpo.append(area);
  const ancora = lista[0]?.ancora;
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => void window.open(`manual.html${ancora ? `#${ancora}` : ''}`, '_blank') }, 'Abrir no manual completo'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Entendi'));
}

registrarComoFunciona((titulo) => void explicar(titulo));
void carregar();
