// ============================================================
// PAINEL DA SUPERVISÃO (antiga aba DASHBOARD_SUPERVISAO)
// Menu lateral agrupado + área principal na ordem de uso:
// o que precisa de atenção, números de hoje, equipe, agendamentos
// e, por último, carteira e financeiro.
// ============================================================
import { telaIntegracaoErp } from '../dialogs/integracaoErp.js';
import { telaMetas } from '../dialogs/metas.js';
import { abrirAjuda } from '../dialogs/ajuda.js';
import type { RitmoDia, RitmoOperador, DesempenhoMes, KpisPainel, TipoDetalhe, LinhaOperadorSup, PainelAgendamentos, PainelSupervisao, NaoAtendido, LinhaTerceirizacao } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, anexar, card as cardBase, comEspera, confirmar, h, hojeBR, inteiro, limpar, moeda, num, pct, secao, tabela, toast } from '../ui.js';
import { CARDS, liberado, protegido, telaLiberarAcesso } from '../permissoes.js';
import { estado, marcarTela, marcaTopo, menuNovaJanela, novaJanela, querNovaJanela, raiz, sair, telaPedida } from '../app.js';
import { trocarSenha } from './login.js';
import { abrirLembrete, iniciais, telaOperador } from './operador.js';
import { iniciarLembretes } from '../lembretes.js';
import { menuUsuario } from '../menuUsuario.js';
import { telaComprovantes } from '../dialogs/comprovante.js';
import { telaBaixaReceber } from '../dialogs/baixaReceber.js';
import { telaSemContato } from '../dialogs/semContato.js';
import { iniciarRecados, quadroTarefas, telaPrevisao, telaQualidade, telaRecados } from '../dialogs/equipe.js';
import { alteracoesOperadores, cartoesAgenda, painelAgendamentos } from '../dialogs/agendamentos.js';
import { dialogoBanco } from './banco.js';
import { ligacoesDoOperador, resumoAgendamentos, resumoLigacoes } from '../dialogs/resumos.js';
import { historicoCobrancas } from '../dialogs/historicoGeral.js';
import { listaPromessas } from '../dialogs/promessas.js';
import { integracaoEmail, integracaoWhatsApp } from '../dialogs/integracoes.js';
import { detalheCarteira } from '../dialogs/detalheCarteira.js';
import { automacao } from '../dialogs/automacao.js';
import { telaAcordos } from '../dialogs/acordos.js';
import { telaRespostas } from '../dialogs/respostas.js';
import { telaModelos, telaOptOut } from '../dialogs/modelos.js';
import { configPixPortal, telaPixRecebidos } from '../dialogs/pix.js';
import { telaNegativacao } from '../dialogs/negativacao.js';
import { telaVendedores } from '../dialogs/vendedores.js';
import { telaRetorno } from '../dialogs/retorno.js';
import { telaAprovacao } from '../dialogs/aprovacao.js';
import { encerrarQuitados, quitadosNoEscritorio, telaTerceirizacao } from '../dialogs/terceirizacao.js';
import { configAlertas, configTelefonia, telaLgpd } from '../dialogs/sistema.js';
import { telaAuditoria, telaComissao, telaRelatorios } from '../dialogs/relatorios.js';
import { diasSemCobranca, gerenciarTarefas, novaTarefaManual, painelTarefas, verTarefas } from '../dialogs/tarefas.js';
import { configuracoes, importarPlanilha, naoAtendidos, usuarios } from '../dialogs/supervisor.js';
import { cadastroResultados, cadastroSituacoes } from '../dialogs/cadastros.js';
import { cadastroTextosProntos } from '../dialogs/textosProntos.js';
import { cadastroRoteiros } from '../dialogs/roteiro.js';
import { configTranscricao } from '../dialogs/transcricao.js';
import { listaRecuperados } from '../dialogs/recuperados.js';
import { abrirBI } from '../dialogs/bi.js';
import { abrirEvolucao } from '../dialogs/evolucao.js';
import { abrirResultadoDono } from '../dialogs/resultadoDono.js';
import { frasePlano, telaCobertura } from '../dialogs/cobertura.js';
import type { CoberturaCarteira } from '../../shared/types.js';
import { telaDadosEmpresa } from '../dialogs/empresa.js';
import { cadastroClassesAtraso, cadastroNiveis } from '../dialogs/classAtraso.js';

/** Card da supervisão: o clique que abre outra tela passa pela autorização do supervisor. */
function card(titulo: string, valor: string, cor: string, extra?: string, onclick?: () => void): HTMLElement {
  return cardBase(titulo, valor, cor, extra, onclick ? protegido(CARDS, onclick) : undefined);
}

let elConteudo: HTMLElement;
let elSeloAgenda: HTMLElement;
let elSeloNeg: HTMLElement;
let elSeloApr: HTMLElement;
let empresaCarteira = '';   // '' = todas as empresas
type AbaSup = 'HOJE' | 'MES' | 'CARTEIRA';
let abaSup: AbaSup = (() => { try { const v = localStorage.getItem('cob.supAba'); return v === 'MES' || v === 'CARTEIRA' ? v : 'HOJE'; } catch { return 'HOJE'; } })();
let irParaEquipe: () => void = () => undefined;

type ItemMenu = { rotulo: string; acao: () => void; dica?: string; destaque?: boolean; selo?: HTMLElement };

export async function telaSupervisao(): Promise<void> {
  const s = estado.sessao!;
  if (!s.ehSupervisor) { await alerta('Seu acesso é somente à tela do operador.', 'Acesso'); return; }
  // quem também cobra recebe os lembretes dos seus agendamentos, promessas e acordos aqui também
  if (s.ehOperador) iniciarLembretes((d, c) => void abrirLembrete(d, c));
  iniciarRecados();   // respostas da equipe aparecem aqui também
  elConteudo = h('div', { class: 'sup-principal' });
  elSeloAgenda = h('span', { class: 'menu-selo', hidden: true });
  elSeloNeg = h('span', { class: 'menu-selo', hidden: true });
  elSeloApr = h('span', { class: 'menu-selo', hidden: true });
  const atualizar = () => void carregar();

  const grupos: [string, ItemMenu[]][] = [
    ['Tarefas', [
      { rotulo: 'Distribuir agora', destaque: true, dica: 'Cria tarefas para os operadores pelas regras de distribuição', acao: async () => {
        const r = await comEspera(() => chamar<string>('tarefas:distribuir'), 'Distribuindo tarefas...');
        if (r) { await alerta(r, 'Distribuição de tarefas'); atualizar(); }
      } },
      { rotulo: 'Redistribuir pendentes', dica: 'Devolve as tarefas automáticas pendentes e distribui de novo', acao: async () => {
        if (!(await confirmar('Devolver TODAS as tarefas pendentes da distribuição automática e distribuir de novo?\n(tarefas manuais não são alteradas)', 'Redistribuir'))) return;
        const r = await comEspera(() => chamar<string>('tarefas:redistribuir'), 'Redistribuindo...');
        if (r) { await alerta(r, 'Distribuição de tarefas'); atualizar(); }
      } },
      { rotulo: 'Clientes sem contato', dica: 'Vencidos sem telefone: não vão para os operadores. Peça o telefone ao vendedor', acao: () => void telaSemContato() },
      { rotulo: 'Cobertura da carteira', destaque: true, dica: 'Quantos inadimplentes, quantos já receberam ligação no ciclo, em quantos dias a equipe passa por todos e quem está há mais tempo sem contato', acao: () => void telaCobertura() },
      { rotulo: 'Nova tarefa manual', acao: () => void novaTarefaManual(atualizar) },
      { rotulo: 'Ver tarefas', acao: () => void verTarefas() },
      { rotulo: 'Painel de tarefas', dica: 'Concluídas por operador no dia: por registro, por quitação ou manual; mais as pendentes', acao: () => void painelTarefas() },
      { rotulo: 'Quadro de tarefas (arrastar)', dica: 'Uma coluna por operador: arraste os clientes de um operador para outro (ex.: alguém faltou)', acao: () => void quadroTarefas(atualizar) },
      { rotulo: 'Reatribuir tarefas', acao: () => void gerenciarTarefas('REATRIBUIR', atualizar) },
      { rotulo: 'Concluir tarefas', acao: () => void gerenciarTarefas('CONCLUIR', atualizar) },
      { rotulo: 'Cancelar tarefas', acao: () => void gerenciarTarefas('CANCELAR', atualizar) },
    ]],
    ['Hoje', [
      { rotulo: 'Agendamentos', dica: 'Agendados, executados e não executados; reagendar ou direcionar', selo: elSeloAgenda, acao: () => void painelAgendamentos(atualizar) },
      { rotulo: 'Acordos para aprovar', dica: 'Propostas dos operadores que passaram dos limites', selo: elSeloApr, acao: () => void telaAprovacao(atualizar) },
      { rotulo: 'Respostas no WhatsApp', dica: 'Mensagens que os clientes mandaram de volta', acao: () => void telaRespostas() },
      { rotulo: 'PIX recebidos', dica: 'PIX gerados, pagos e os que faltam baixar no ERP', acao: () => void telaPixRecebidos() },
      { rotulo: 'Pagos, aguardando baixa', dica: 'Tudo o que já foi pago e falta baixar no ERP: comprovantes, pagamentos conferidos no extrato, PIX do sistema e boletos do retorno do banco. Lista para imprimir e passar a quem faz a baixa', acao: () => void telaComprovantes() },
      { rotulo: 'Baixar contas a receber', dica: 'Pagamentos confirmados que faltam baixar no ERP: passe os títulos para a baixa e baixe tudo de uma vez, cada um na data do seu pagamento', acao: () => void telaBaixaReceber() },
      { rotulo: 'Retorno do banco', dica: 'Importar o arquivo de retorno (CNAB) com os boletos pagos', acao: () => void telaRetorno() },
    ]],
    ['Recuperação', [
      { rotulo: 'Acordos', dica: 'Parcelas dos acordos: pagas, atrasadas e quebradas', acao: () => void telaAcordos() },
      { rotulo: 'Negativação e protesto', dica: 'Aviso prévio, prazo, envio ao birô/cartório e retirada do nome depois do pagamento', selo: elSeloNeg, acao: () => void telaNegativacao() },
      { rotulo: 'Assessoria e jurídico', dica: 'Clientes com escritórios externos: recuperado, comissão, devolução e dossiê', acao: () => void telaTerceirizacao() },
      { rotulo: 'Não querem receber', dica: 'Clientes que pediram para não receber mensagens', acao: () => void telaOptOut() },
    ]],
    ['Equipe e relatórios', [
      { rotulo: 'Resultado gerencial', destaque: true, dica: 'O que a cobrança trouxe no mês: recuperado, acordos, retorno sobre o custo, antes e depois do sistema. Vai por e-mail para a gerência todo dia 1º', acao: () => void abrirResultadoDono() },
      { rotulo: 'Evolução desde o início', destaque: true, dica: 'Como a cobrança estava antes do sistema e como está hoje: vencido, +90, recebido, recuperado e o trabalho da equipe. Para mostrar ao dono da empresa', acao: () => void abrirEvolucao() },
      { rotulo: 'BI da cobrança', destaque: true, dica: 'Carteira por faixa, inadimplência no tempo, recebido x recuperado, previsão de recebimento e maiores devedores', acao: () => void abrirBI() },
      { rotulo: 'Histórico de cobranças', dica: 'Quem foi cobrado no dia ou no período, por qual operador e com qual resultado', acao: () => void historicoCobrancas() },
      { rotulo: 'Resumo de ligações', acao: () => void resumoLigacoes() },
      { rotulo: 'Resumo de agendamentos', acao: () => void resumoAgendamentos() },
      { rotulo: 'Clientes que não atendem ligação', dica: 'Clientes com várias ligações sem atendimento: direcione para outro operador ou tente WhatsApp/e-mail', acao: () => void naoAtendidos(atualizar) },
      { rotulo: 'Dias sem cobrança', acao: () => void diasSemCobranca() },
      { rotulo: 'Relatórios gerenciais', dica: 'Carteira por faixa x mês anterior, vencimentos x recebimentos, prazo médio e maiores devedores', acao: () => void telaRelatorios() },
      { rotulo: 'Previsão de entrada', dica: 'Promessas e parcelas de acordo dia a dia, e quanto deve entrar de verdade pelo que costuma ser cumprido', acao: () => void telaPrevisao() },
      { rotulo: 'Qualidade das ligações', dica: 'Nota de cada ligação transcrita pelo checklist: quem segue o roteiro e o que a equipe mais esquece', acao: () => void telaQualidade() },
      { rotulo: 'Recados para a equipe', dica: 'Mensagem que aparece na tela do operador até ele clicar em Entendi; mostra quem já leu', acao: () => void telaRecados() },
      { rotulo: 'Metas da equipe', destaque: true, dica: 'Meta de recuperação do mês e de ligações por dia de cada operador: ranking, quanto falta, projeção e edição das metas', acao: () => void telaMetas() },
      { rotulo: 'Comissão', dica: 'Comissão de cada operador pelo valor recuperado, por faixa de atraso', acao: () => void telaComissao() },
    ]],
    ['Cadastros', [
      { rotulo: 'Dados da empresa', dica: 'Nome e logotipo que aparecem no topo, no login e nos e-mails', acao: () => void telaDadosEmpresa() },
      { rotulo: 'Usuários', acao: () => void usuarios() },
      { rotulo: 'Perfis de cobrador', dica: 'Júnior, pleno, sênior: quais faixas de atraso cada perfil recebe na distribuição automática', acao: () => void cadastroNiveis() },
      { rotulo: 'Vendedores', dica: 'Cadastro dos vendedores (nome, e-mail, código em cada empresa, ativo) e o e-mail diário com os clientes deles em atraso', acao: () => void telaVendedores() },
      { rotulo: 'Classificação por atraso', dica: 'Nome de cada faixa de atraso nas tarefas (ex.: 1 a 30 dias = PRIORIDADE, 31 a 60 = URGENTE)', acao: () => void cadastroClassesAtraso() },
      { rotulo: 'Situações', dica: 'Cadastro das situações usadas ao registrar a cobrança', acao: () => void cadastroSituacoes() },
      { rotulo: 'Resultados de contato', dica: 'Cadastro dos resultados usados ao registrar a cobrança', acao: () => void cadastroResultados() },
      { rotulo: 'Textos prontos', dica: 'Frases padrão que o operador clica para preencher a Observação do registro', acao: () => void cadastroTextosProntos() },
      { rotulo: 'Roteiros de abordagem', dica: 'O que o operador fala em cada faixa de atraso (botão Como abordar no painel do cliente)', acao: () => void cadastroRoteiros() },
      { rotulo: 'Modelos de mensagem', dica: 'Textos do e-mail, WhatsApp e lembrete de parcela', acao: () => void telaModelos() },
    ]],
    ['Integrações', [
      { rotulo: 'E-mail (SMTP)', dica: 'Servidor de e-mail próprio do sistema de cobrança', acao: () => void integracaoEmail() },
      { rotulo: 'WhatsApp (API)', dica: 'Enviar WhatsApp direto pela API (Meta, Evolution, Z-API ou webhook)', acao: () => void integracaoWhatsApp() },
      { rotulo: 'Telefonia', dica: 'Clique para ligar: softphone do computador ou API do PABX, ramal de cada operador', acao: () => void configTelefonia() },
      { rotulo: 'Transcrição de ligações', dica: 'Botão 🎤 na Observação: escreve a conversa da ligação (só com ligação pelo computador e fone de ouvido)', acao: () => void configTranscricao() },
      { rotulo: 'PIX e autoatendimento', dica: 'PIX dinâmico pela API do banco e link para o cliente pagar sozinho', acao: () => void configPixPortal() },
      { rotulo: 'Servidor do banco', acao: () => void dialogoBanco() },
      { rotulo: 'Integração com o ERP', dica: 'De onde vêm clientes e títulos: direto do ERP ou tabelas padrão com carga de qualquer banco (SQL Server, Oracle, PostgreSQL, MySQL, Firebird), de-para e situação da carga', acao: () => void telaIntegracaoErp() },
    ]],
    ['Sistema', [
      { rotulo: 'Manual do sistema', dica: 'Abre o manual do operador e do supervisor, com as telas explicadas campo a campo', acao: () => void window.open('manual.html', '_blank') },
      // só o usuário SUPERVISOR vê e usa o "Liberar acesso"
      ...(s.nome.trim().toUpperCase() === 'SUPERVISOR' ? [{ rotulo: 'Liberar acesso', dica: 'Quais funções cada supervisor abre sem pedir a senha do SUPERVISOR', acao: () => void telaLiberarAcesso(
        grupos.map(([g, it]) => [g, it.map((x) => x.rotulo).filter((r) => r !== 'Manual do sistema' && r !== 'Liberar acesso')] as [string, string[]])) }] : []),
      { rotulo: 'Configurações', acao: () => void configuracoes() },
      { rotulo: 'Automação e backup', dica: 'Régua automática, lembrete de parcela, resumo diário e backup', acao: () => void automacao() },
      { rotulo: 'Alertas', dica: 'E-mail quando o banco cair, o backup falhar ou algo parar de funcionar', acao: () => void configAlertas() },
      { rotulo: 'Privacidade (LGPD)', dica: 'Exportar ou anonimizar os dados de um cliente e prazo de guarda', acao: () => void telaLgpd() },
      { rotulo: 'Auditoria', dica: 'Quem fez o quê: registros, acordos, configurações, envios, logins', acao: () => void telaAuditoria() },
      { rotulo: 'Importar planilha', acao: () => void importarPlanilha(atualizar) },
      { rotulo: 'Recalcular perfil de pagamento', dica: 'Refaz agora a nota de chance de receber de cada cliente (roda sozinho todo dia às 05:00)', acao: async () => {
        const r = await comEspera(() => chamar<string>('perfil:recalcular'), 'Calculando o perfil de pagamento dos clientes...');
        if (r) { toast(r, 'ok'); atualizar(); }
      } },
    ]],
  ];

  // menu em grupos que abrem e fecham (o sistema lembra), com contador no grupo fechado e busca
  const ABERTOS_PADRAO = ['Tarefas', 'Hoje'];
  const lerAbertos = (): string[] => { try { const v = JSON.parse(localStorage.getItem('cob.menuAbertos') ?? 'null'); return Array.isArray(v) ? v : ABERTOS_PADRAO; } catch { return ABERTOS_PADRAO; } };
  const abertos = new Set(lerAbertos());
  const guardar = () => { try { localStorage.setItem('cob.menuAbertos', JSON.stringify([...abertos])); } catch { /* sem armazenamento: só não lembra */ } };
  const busca = h('input', { class: 'menu-busca', type: 'search', placeholder: 'Procurar no menu', 'aria-label': 'Procurar no menu', autocomplete: 'off', name: 'filtro-menu-supervisao', 'data-lpignore': 'true' }) as HTMLInputElement;
  // o navegador joga o nome do usuário salvo neste campo quando abre qualquer janela de senha (e o menu some).
  // Travado ele não é preenchido; destrava só quando a pessoa clica ou entra nele para digitar.
  busca.readOnly = true;
  busca.addEventListener('pointerdown', () => { busca.readOnly = false; });
  busca.addEventListener('focus', () => { busca.readOnly = false; });
  busca.addEventListener('blur', () => { busca.readOnly = true; });
  const blocos = grupos.map(([titulo, itens]) => {
    const botoes = itens.map((i) => {
      const b = h('button', { class: `menu-item${i.destaque ? ' destaque' : ''}`, 'data-rotulo': i.rotulo,
        title: `${i.dica ? `${i.dica}\n` : ''}Ctrl+clique ou rodinha do mouse: abrir numa janela nova`,
        onclick: (e: MouseEvent) => { if (querNovaJanela(e)) novaJanela('supervisao', i.rotulo); else if (i.rotulo === 'Manual do sistema') i.acao(); else void liberado(i.rotulo).then((ok) => { if (ok) i.acao(); }); } },
        h('span', null, i.rotulo), i.selo ?? null,
        h('span', { class: 'menu-janela', role: 'button', 'aria-label': `Abrir ${i.rotulo} numa janela nova`, title: 'Abrir numa janela nova',
          onclick: (e: MouseEvent) => { e.stopPropagation(); novaJanela('supervisao', i.rotulo); } }, '⧉'));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); novaJanela('supervisao', i.rotulo); } });
      return b;
    });
    const selosDoGrupo = itens.map((i) => i.selo).filter((x): x is HTMLElement => !!x);
    const seloGrupo = h('span', { class: 'menu-selo-grupo', hidden: true });
    const corpo = h('div', { class: 'menu-itens' }, ...botoes);
    const cab = h('button', { class: 'menu-titulo', 'aria-expanded': String(abertos.has(titulo)) },
      h('span', { class: 'menu-seta', 'aria-hidden': 'true' }, '›'), iconeGrupo(titulo), h('span', { class: 'menu-titulo-txt' }, titulo), seloGrupo);
    const bloco = h('div', { class: `menu-grupo${abertos.has(titulo) ? ' aberto' : ''}` }, cab, corpo);
    cab.addEventListener('click', () => {
      const ab = !bloco.classList.contains('aberto');
      bloco.classList.toggle('aberto', ab); cab.setAttribute('aria-expanded', String(ab));
      ab ? abertos.add(titulo) : abertos.delete(titulo); guardar();
    });
    // total do grupo fechado = soma dos selos dos itens
    const somar = () => {
      const t = selosDoGrupo.filter((x) => !x.hidden).reduce((a, x) => a + (parseInt(x.textContent ?? '0', 10) || 0), 0);
      seloGrupo.hidden = t === 0; seloGrupo.textContent = String(t);
    };
    selosDoGrupo.forEach((x) => new MutationObserver(somar).observe(x, { attributes: true, childList: true, characterData: true, subtree: true }));
    somar();
    return { bloco, botoes, itens, titulo };
  });
  busca.addEventListener('input', () => {
    const t = busca.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const b of blocos) {
      let algum = false;
      b.itens.forEach((i, k) => {
        const ok = !t || i.rotulo.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(t);
        b.botoes[k].hidden = !ok; if (ok) algum = true;
      });
      b.bloco.hidden = !algum;
      b.bloco.classList.toggle('buscando', !!t);
    }
  });
  const menu = h('nav', { class: 'sup-menu', 'aria-label': 'Ações da supervisão' }, busca, ...blocos.map((b) => b.bloco));

  const topo = h('div', { class: 'topo topo-sup' },
    marcaTopo('Supervisão'),
    h('div', { class: 'topo-acoes' },
      s.ehOperador ? h('button', { class: 'btn btn-roxo', title: 'Ctrl+clique: abrir numa janela nova', onclick: (e: MouseEvent) => (querNovaJanela(e) ? novaJanela('operador') : void telaOperador()) }, 'Painel do operador') : null,
      h('button', { class: 'btn btn-fantasma', title: 'Abre outra janela do sistema: com este usuário ou com outro (ex.: operador)', onclick: (e: MouseEvent) => menuNovaJanela(e.currentTarget as HTMLElement, 'supervisao') }, '⧉ Nova janela ▾'),
      h('button', { class: 'btn btn-fantasma btn-ajuda', title: 'Tire dúvidas sobre o sistema (F1)', onclick: () => void abrirAjuda() }, '? Ajuda'),
      menuUsuario(s.nome)));

  limpar(raiz()).appendChild(h('div', { class: 'tela' }, topo, h('div', { class: 'conteudo sup-layout' }, menu, elConteudo)));
  // janela aberta direto numa opção do menu (#supervisao:Agendamentos)
  const pedido = telaPedida();
  marcarTela('supervisao', 'Supervisão');
  if (pedido.tela === 'supervisao' && pedido.item) {
    const alvo = Array.from(menu.querySelectorAll<HTMLElement>('.menu-item')).find((b) => b.dataset.rotulo === pedido.item);
    if (alvo) { document.title = `${pedido.item} · ${estado.empresa.nome || 'Cobrança'}`; setTimeout(() => alvo.click(), 300); }
  }
  await carregar();
}

// ---------- pequenos componentes ----------
function barra(valor: number, cor: string, texto: string): HTMLElement {
  return h('span', { class: 'taxa' },
    h('span', { class: 'taxa-barra' }, h('span', { style: `width:${Math.max(0, Math.min(100, Math.round(valor)))}%;background:${cor}` })),
    texto);
}

function corTaxa(t: number): string {
  return t >= 70 ? '#1F7A5A' : t >= 45 ? '#B98A12' : '#B83B3B';
}

function corOcupacao(o: number): string {
  return o >= 1 ? '#B83B3B' : o >= 0.8 ? '#B98A12' : '#2F6FA8';
}

function dataExtensa(): string {
  const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function cartoesResultado(d: DesempenhoMes, recarregar: () => void): HTMLElement {
  const metas = d.metas.filter((m, i) => i === 0 || m.meta > 0);
  const cartaoMeta = (m: DesempenhoMes['metas'][number]) => {
    const titulo = m.empresa ? `Meta ${m.empresa}` : 'Meta do mês';
    const semMeta = m.meta <= 0;
    const batida = !semMeta && m.falta <= 0;
    const tom = batida ? '#1F7A5A' : '#2F6FA8';
    const fig = (rot: string, valor: string, cls = '') => h('div', { class: `mc-fig ${cls}` }, h('span', null, rot), h('strong', null, valor));
    const c = h('div', { class: `card meta-card clicavel${m.empresa ? '' : ' meta-geral'}`, style: `--tom:${tom}`, tabindex: '0', title: 'Abrir as metas da equipe', onclick: protegido('Metas da equipe', () => void telaMetas().then(recarregar)) },
      h('div', { class: 'mc-topo' }, h('span', { class: 'mc-titulo' }, titulo),
        semMeta ? h('span', { class: 'mc-selo sem' }, 'sem meta') : h('span', { class: `mc-selo${batida ? ' ok' : ''}` }, batida ? 'meta batida' : `${pct(m.perc, 0)} atingido`)),
      h('div', { class: 'mc-meta' }, h('span', null, 'Meta'), h('strong', null, semMeta ? 'não definida' : moeda(m.meta))),
      h('div', { class: 'mc-figs' },
        fig('Recebido', moeda(m.realizado), 'rec'),
        semMeta ? null : fig('Falta', batida ? 'R$ 0,00' : moeda(m.falta), batida ? '' : 'falta'),
        semMeta || batida ? null : fig(`Por dia útil (${d.diasUteisRestantes})`, moeda(m.porDiaUtil)),
        // recuperado pela cobrança (só no card geral): abre a lista dos títulos pagos depois de cobrados
        m.empresa ? null : h('div', { class: 'mc-fig recup clicavel', title: 'Ver os títulos pagos depois de cobrados',
          onclick: (e: Event) => { e.stopPropagation(); protegido(CARDS, () => void listaRecuperados())(); } },
          h('span', null, 'Recuperado pela cobrança'), h('strong', null, moeda(d.recuperado.valor)),
          h('small', null, `${inteiro(d.recuperado.titulos)} título(s) pagos em atraso depois de cobrados`),
          d.recuperadoRegua?.titulos ? h('small', { title: 'Pago em atraso sem cobrança de operador, depois de um envio da régua automática. Não entra no total da equipe' }, `+ ${moeda(d.recuperadoRegua.valor)} pela régua automática`) : null),
        // pago e confirmado, falta só a baixa no ERP: vira recebido/recuperado quando o financeiro baixar
        m.empresa || !d.pagoAguardando ? null : h('div', { class: 'mc-fig aguard clicavel', title: 'Pago (comprovante, extrato, PIX ou retorno do banco) e ainda sem baixa no ERP: entra no Recebido quando o financeiro baixar, e no Recuperado se foi pago em atraso depois de uma cobrança de operador',
          onclick: (e: Event) => { e.stopPropagation(); protegido('Pagos, aguardando baixa', () => void telaComprovantes())(); } },
          h('span', null, 'Pago, aguardando baixa'), h('strong', null, moeda(d.pagoAguardando.valor)),
          h('small', null, `${inteiro(d.pagoAguardando.qtd)} pagamento(s) para baixar no ERP`))),
      semMeta ? h('div', { class: 'mc-proj' }, 'Clique para definir a meta do mês.')
        : h('div', { class: 'meta-barra mc-barra' }, h('span', { style: `width:${Math.min(100, Math.max(0, m.perc)).toFixed(1)}%;background:${tom}` })));
    if (!semMeta && !batida && m.projecao > 0) {
      const ok = m.projecao >= m.meta;
      c.appendChild(h('div', { class: `mc-proj ${ok ? 'ok' : 'baixo'}`, title: `No ritmo de ${d.diasUteisPassados} dia(s) útil(eis) trabalhado(s) de ${d.diasUteisMes}` },
        `No ritmo atual fecha o mês em ${moeda(m.projecao)} (${pct(m.percProjecao, 0)} da meta)${ok ? '' : ` · faltariam ${moeda(m.meta - m.projecao)}`}`));
    }
    // recebido de cada empresa, embaixo do card da meta geral
    if (!m.empresa && (d.recebidoPorEmpresa?.length ?? 0) > 0) {
      c.appendChild(h('div', { class: 'mc-emps' }, h('div', { class: 'mc-emps-rot' }, 'Recebido por empresa'),
        ...d.recebidoPorEmpresa!.map((e) => {
          const p = m.realizado > 0 ? (e.valor / m.realizado) * 100 : 0;
          return h('div', { class: 'mc-emp' }, h('span', { class: 'mc-emp-nome' }, e.empresa), h('span', { class: 'mc-emp-barra' }, h('span', { style: `width:${p.toFixed(1)}%` })),
            h('strong', null, moeda(e.valor)), h('span', { class: 'mc-emp-pct' }, pct(p, 0)));
        })));
    }
    return c;
  };
  const pr = d.promessas;
  const ROT_RITMO: Record<string, [string, string]> = { BATIDA: ['Meta batida', 'st-ok'], 'NO RITMO': ['No ritmo', 'st-ok'], ABAIXO: ['Abaixo do ritmo', 'st-erro'], 'SEM META': ['Sem meta', ''] };
  const comMetaIndividual = d.porOperador.some((o) => o.meta > 0);
  const ops = [...d.porOperador].sort((a, b) => (b.meta > 0 ? 1 : 0) - (a.meta > 0 ? 1 : 0) || b.perc - a.perc || b.recuperado - a.recuperado);
  const sem = h('span', { class: 'cinza' }, '-');
  const tabMetaOp = ops.length
    ? h('div', { class: 'tabela-caixa', style: 'margin-top:10px' }, tabela<DesempenhoMes['porOperador'][number]>([
        { titulo: 'Operador', valor: (o) => o.operador },
        { titulo: 'Meta do mês', classe: 'd', valor: (o) => (o.meta > 0 ? moeda(o.meta) : sem.cloneNode(true)) },
        { titulo: 'Recuperado', classe: 'd', valor: (o) => (o.recuperado ? h('span', { title: `${inteiro(o.titulosRecuperados)} título(s) pago(s) depois da cobrança` }, moeda(o.recuperado)) : sem.cloneNode(true)) },
        { titulo: 'Atingido', valor: (o) => (o.meta > 0 ? barra(Math.min(100, o.perc), o.perc >= 100 ? '#1F7A5A' : o.ritmo === 'ABAIXO' ? '#B83B3B' : '#2F6FA8', pct(o.perc, 0)) : sem.cloneNode(true)) },
        { titulo: 'Falta', classe: 'd', valor: (o) => (o.meta > 0 && o.falta > 0 ? h('span', { title: `${moeda(o.porDiaUtil)} por dia útil` }, moeda(o.falta)) : sem.cloneNode(true)) },
        { titulo: 'Projeção', classe: 'd', valor: (o) => (o.meta > 0 ? h('span', { title: 'Quanto fecha o mês se continuar no ritmo atual' }, moeda(o.projecao)) : sem.cloneNode(true)) },
        { titulo: 'Promessas', classe: 'c', valor: (o) => (o.promessas
          ? h('a', { class: 'link-discreto', title: `${o.cumpridas} cumprida(s) · ${o.quebradas} quebrada(s) · ${o.abertas} em aberto`,
            onclick: (e: Event) => { e.stopPropagation(); listaPromessas({ ...d, linhas: d.linhas.filter((x) => x.usuario.toUpperCase() === o.operador.toUpperCase()) }); } },
            `${inteiro(o.cumpridas)} de ${inteiro(o.promessas)}`)
          : sem.cloneNode(true)) },
        { titulo: 'Cumprimento', valor: (o) => (o.taxaCumprimento === null || o.taxaCumprimento === undefined ? sem.cloneNode(true) : barra(o.taxaCumprimento, corTaxa(o.taxaCumprimento), pct(o.taxaCumprimento, 0))) },
        { titulo: 'Situação', classe: 'c', valor: (o) => h('span', { class: `status ${ROT_RITMO[o.ritmo][1]}` }, ROT_RITMO[o.ritmo][0]) },
      ], ops, { classeLinha: (o) => (o.ritmo === 'ABAIXO' ? 'linha-abaixo' : '') }))
    : h('div', { class: 'ajuda', style: 'margin-top:8px' }, 'Nenhum operador com cobrança neste mês.');
  return h('div', null,
    h('div', { class: 'cards' }, metas.map(cartaoMeta)),
    secao('Promessas de pagamento do mês'),
    h('div', { class: 'cards cards-promessas' },
      card('Promessas feitas', inteiro(pr.feitas), '#2F6FA8', moeda(pr.valorFeitas), () => listaPromessas(d)),
      card('Cumpridas', inteiro(pr.cumpridas), '#1F7A5A', moeda(pr.valorCumpridas), () => listaPromessas(d, 'CUMPRIDA')),
      card('Quebradas', inteiro(pr.quebradas), '#B83B3B', moeda(pr.valorQuebradas), () => listaPromessas(d, 'QUEBRADA')),
      card('Em aberto', inteiro(pr.abertas), '#B98A12', `${moeda(pr.valorAbertas)} · ainda no prazo`, () => listaPromessas(d, 'ABERTA')),
      card('Taxa de cumprimento', pr.taxa === null ? '-' : pct(pr.taxa, 0), pr.taxa === null ? '#5B6B7F' : corTaxa(pr.taxa), 'cumpridas ÷ (cumpridas + quebradas)')),
    secao('Operadores no mês'),
    tabMetaOp,
    comMetaIndividual ? null : h('div', { class: 'ajuda', style: 'margin-top:6px' }, 'Meta individual: defina a meta de recuperação de cada operador em Equipe e relatórios → Metas da equipe.'));
}

function tempoMin(min: number): string {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}

interface Alerta { nivel: 'alto' | 'medio'; texto: string; acao: string; fn: () => void; piscar?: boolean }

// ---------- carga e desenho ----------
async function carregar(silencioso = false): Promise<void> {
  // Primeiro o painel da supervisão; as outras consultas vão juntas e, se demorarem,
  // a tela aparece antes e é completada quando elas chegam (antes ficava tudo esperando a mais lenta).
  const pPainel = silencioso ? chamar<PainelSupervisao>('sup:painel').catch(() => null) : comEspera(() => chamar<PainelSupervisao>('sup:painel'), 'Atualizando a supervisão...');
  const pResto = carregarResto();
  const p = await pPainel;
  if (!p) return;
  const rapido = await Promise.race([pResto, new Promise<null>((ok) => setTimeout(() => ok(null), 400))]);
  desenharSupervisao(p, rapido ?? RESTO_VAZIO, silencioso);
  if (!rapido) {
    const resto = await pResto;
    if (elConteudo?.isConnected) desenharSupervisao(p, resto, true);
  }
}

/** As consultas da supervisão além do painel (alertas, agenda, pendências...). */
function carregarResto() {
  return Promise.all([
    chamar<PainelAgendamentos>('agenda:painel', hojeBR(), hojeBR()).catch(() => null),
    chamar<DesempenhoMes>('sup:desempenho').catch(() => null),
    chamar<{ baixar: number; prontos: number }>('neg:pendencias').catch(() => null),
    chamar<number>('acordo:contarPendentes').catch(() => 0),
    chamar<RitmoDia>('sup:ritmo').catch(() => null),
    // clientes que não atendem ligação (2 ou mais ligações sem atendimento nos últimos 30 dias)
    chamar<NaoAtendido[]>('sup:naoAtendidos', 2, 30).catch(() => null),
    chamar<{ modo: string; intervaloMin: number; ultima: string | null }>('erp:ultimaCarga').catch(() => null),
    chamar<number>('comp:semBaixa').catch(() => 0),
    chamar<number>('comp:paraConfirmar').catch(() => 0),
    chamar<number>('comp:paraAprovar').catch(() => 0),
    // "Já pagou": o que o operador lançou e falta você confirmar, e o que já foi confirmado e falta baixar no ERP
    chamar<{ aConfirmar: number; valorConfirmar: number; paraBaixar: number; valorBaixar: number }>('comp:pendencias').catch(() => null),
    // retorno do banco: não passa por confirmação nem pela tela de baixa; é baixado no ERP com o arquivo de retorno
    chamar<{ titulos: number; valor: number; arquivos: string[] }>('retorno:pendente').catch(() => null),
    chamar<{ operador: string; qtd: number; valor: number }[]>('comp:opsSemBaixa').catch(() => null),
    // agendamentos que o próprio operador alterou (botão Editar) e a supervisão ainda não conferiu
    chamar<{ por: string }[]>('agenda:alteracoesOperador').catch(() => null),
    // plano de cobertura: a equipe consegue passar pela carteira inteira dentro da meta do ciclo?
    chamar<CoberturaCarteira>('dist:cobertura').catch(() => null),
    // clientes com assessoria/jurídico com tudo baixado no ERP
    chamar<LinhaTerceirizacao[]>('terc:listar', false).catch(() => null),
  ]);
}
type RestoSup = Awaited<ReturnType<typeof carregarResto>>;
// enquanto as outras consultas não chegam: tudo vazio (os quadros delas aparecem depois)
const RESTO_VAZIO = [null, null, null, 0, null, null, null, 0, 0, 0, null, null, null, null, null, null] as unknown as RestoSup;

function desenharSupervisao(p: PainelSupervisao, resto: RestoSup, silencioso: boolean): void {
  const [ag, dm, ng, apr, ritmo, naoAtendL, cargaErp, compSemBaixaN, compConfirmarN, compAprovarN, compPend, retPend, opsSemBaixaL, altOpL, cob, tercAtivosL] = resto;
  const naoAtend = naoAtendL ?? [];
  const compSemBaixa = compSemBaixaN ?? 0;
  const compConfirmar = compConfirmarN ?? 0;
  const compAprovar = compAprovarN ?? 0;
  const opsSemBaixa = opsSemBaixaL ?? [];
  const altOp = altOpL ?? [];
  const tercAtivos = tercAtivosL ?? [];
  const quitEsc = quitadosNoEscritorio(tercAtivos);
  const tercDif = tercAtivos.filter((x) => x.conferencia === 'DIFERENCA');
  const tercParado = tercAtivos.filter((x) => x.semResultadoVencido);
  const k = p.kpis;
  const t = p.tarefas;
  // Atualizar: esquece o que o servidor guardou e lê tudo de novo do banco
  const recarregar = () => void chamar('app:esquecer').catch(() => undefined).then(() => carregar());

  // selo do menu "Agendamentos"
  const atrasados = ag?.atrasadosTotal ?? 0;
  elSeloAgenda.textContent = atrasados ? inteiro(atrasados) : '';
  elSeloAgenda.hidden = !atrasados;
  elSeloAgenda.title = atrasados ? `${atrasados} agendamento(s) de dias anteriores sem execução` : '';

  elSeloNeg.textContent = ng?.baixar ? inteiro(ng.baixar) : '';
  elSeloNeg.hidden = !ng?.baixar;
  elSeloNeg.title = ng?.baixar ? `${ng.baixar} título(s) pagos que ainda estão negativados/protestados` : '';

  elSeloApr.textContent = apr ? inteiro(apr) : '';
  elSeloApr.hidden = !apr;

  // ---------- precisa de atenção ----------
  const alertas: Alerta[] = [];
  // operador online, em horário de trabalho, sem registrar há mais do tempo configurado
  const parados = (ritmo?.operadores ?? []).filter((o) => estaParado(o, ritmo!));
  if (parados.length) alertas.push({
    nivel: 'medio',
    texto: `${parados.map((o) => `${o.operador} (${o.minutosSemRegistro === null ? 'nenhum registro hoje' : `sem registrar há ${tempoMin(o.minutosSemRegistro)}`})`).join(', ')}: online e sem registrar cobrança.`,
    acao: 'Ver equipe agora', fn: () => irParaEquipe(),
  });
  // tabelas padrão: a carga do ERP parou (dados velhos)
  if (cargaErp?.modo === 'PADRAO') {
    const idade = cargaErp.ultima ? (Date.now() - new Date(cargaErp.ultima).getTime()) / 60000 : Infinity;
    if (idade > Math.max(30, cargaErp.intervaloMin * 3)) alertas.push({
      nivel: 'alto', piscar: true,
      texto: cargaErp.ultima ? `Os dados do ERP estão parados desde ${new Date(cargaErp.ultima).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: a carga não está conseguindo ler o banco do ERP.` : 'A carga do ERP ainda não rodou com sucesso: o sistema está sem títulos atualizados.',
      acao: 'Abrir a integração', fn: protegido('Integração com o ERP', () => void telaIntegracaoErp()),
    });
  }
  if (estado.sessao?.senhaPadrao) alertas.push({
    nivel: 'alto', texto: 'Você entrou com a senha padrão do usuário SUPERVISOR (pa). Troque a senha para ninguém entrar como supervisor sem permissão.',
    acao: 'Trocar senha', fn: () => void trocarSenha(),
  });
  if (compAprovar) alertas.push({
    nivel: 'alto', texto: `${inteiro(compAprovar)} pagamento(s) com isenção de juros/multa ou desconto acima do limite esperando sua aprovação (os títulos continuam na cobrança até você aprovar).`,
    acao: 'Aprovar ou recusar', fn: () => void telaComprovantes(),
  });
  if (opsSemBaixa.length) alertas.push({
    nivel: 'medio', texto: `Pagamentos lançados que não viraram baixa neste mês: ${opsSemBaixa.map((o) => `${o.operador} (${o.qtd}, ${moeda(o.valor)})`).join(', ')}. "Já pagou" sem pagamento de verdade tira os títulos da cobrança: confira.`,
    acao: 'Ver pagos sem baixa', fn: () => void telaComprovantes(),
  });
  if (compPend?.aConfirmar) alertas.push({
    nivel: 'alto', piscar: true,
    texto: `${inteiro(compPend.aConfirmar)} pagamento(s) informado(s) pelos operadores (${moeda(compPend.valorConfirmar)}) esperando você confirmar: confira o comprovante ou o extrato e confirme (vai para a baixa) ou recuse (volta para a cobrança).`,
    acao: 'Conferir pagamentos', fn: () => void telaComprovantes(),
  });
  if (retPend?.titulos) alertas.push({
    nivel: 'medio',
    texto: `${inteiro(retPend.titulos)} boleto(s) do retorno do banco (${moeda(retPend.valor)}${retPend.arquivos.length ? `, arquivo ${retPend.arquivos.slice(0, 3).join(', ')}${retPend.arquivos.length > 3 ? '…' : ''}` : ''}) ainda não baixado(s) no ERP: processe o arquivo de retorno no ERP. Somem daqui sozinhos quando o ERP baixar.`,
    acao: 'Ver retorno do banco', fn: () => void telaRetorno(),
  });
  if (compPend?.paraBaixar) alertas.push({
    nivel: 'alto',
    texto: `${inteiro(compPend.paraBaixar)} pagamento(s) confirmado(s) (${moeda(compPend.valorBaixar)}) esperando a baixa no ERP.`,
    acao: 'Baixar contas a receber', fn: () => void telaBaixaReceber(),
  });
  // o aviso antigo (extrato acima do valor) já está dentro de "esperando você confirmar"
  if (compConfirmar && !compPend?.aConfirmar) alertas.push({
    nivel: 'alto', texto: `${inteiro(compConfirmar)} pagamento(s) "conferido no extrato" sem comprovante, acima do valor, esperando sua confirmação: confira o crédito na conta ou importe o extrato (OFX).`,
    acao: 'Confirmar pagamentos', fn: () => void telaComprovantes(),
  });
  if (compSemBaixa) alertas.push({
    nivel: 'alto', texto: `${inteiro(compSemBaixa)} comprovante(s) de pagamento passaram do prazo sem baixa no ERP: confira com o banco (os títulos voltaram a ser cobrados).`,
    acao: 'Ver pagos sem baixa', fn: () => void telaComprovantes(),
  });
  if (apr) alertas.push({
    nivel: 'alto', texto: `${inteiro(apr)} acordo(s) fora do limite esperando sua aprovação: o cliente está aguardando resposta.`,
    acao: 'Ver acordos para aprovar', fn: () => void telaAprovacao(recarregar),
  });
  if (ng?.baixar) alertas.push({
    nivel: 'alto', piscar: true,
    texto: `${inteiro(ng.baixar)} título(s) já pagos continuam negativados ou protestados: retire o nome (prazo legal de 5 dias úteis).`,
    acao: 'Abrir negativação', fn: () => void telaNegativacao(),
  });
  if (ng?.prontos) alertas.push({
    nivel: 'medio', texto: `${inteiro(ng.prontos)} título(s) com o prazo do aviso prévio vencido, prontos para negativar ou protestar.`,
    acao: 'Abrir negativação', fn: () => void telaNegativacao(),
  });
  if (cob && cob.ativo && !cob.dentroDaMeta) {
    alertas.push({ nivel: 'medio', texto: `Cobertura da carteira: ${frasePlano(cob)}`, acao: 'Ver cobertura', fn: () => void telaCobertura() });
  }
  if (altOp.length) {
    const porOp = new Map<string, number>();
    for (const a of altOp) porOp.set(a.por, (porOp.get(a.por) ?? 0) + 1);
    alertas.push({
      nivel: 'medio', piscar: true,
      texto: `${inteiro(altOp.length)} agendamento(s) alterado(s) pelo operador: ${[...porOp].map(([o, n]) => `${o} (${n})`).join(', ')}.`,
      acao: 'Ver alterações', fn: () => void alteracoesOperadores(recarregar),
    });
  }
  if (atrasados) alertas.push({
    nivel: 'alto', piscar: true,
    texto: `${inteiro(atrasados)} cliente(s) com agendamento de dias anteriores que ninguém executou.`,
    acao: 'Ver não executados e redistribuir', fn: () => void painelAgendamentos(recarregar, true),
  });
  if (quitEsc.length) alertas.push({
    nivel: 'alto', piscar: true,
    texto: `${inteiro(quitEsc.length)} cliente(s) com assessoria/jurídico com tudo baixado no ERP (${quitEsc.slice(0, 3).map((x) => x.cliente).join(', ')}${quitEsc.length > 3 ? '…' : ''}): avise o escritório e encerre o caso.`,
    acao: 'Encerrar casos', fn: () => void encerrarQuitados(recarregar),
  });
  if (tercDif.length) alertas.push({
    nivel: 'alto',
    texto: `${inteiro(tercDif.length)} caso(s) da assessoria/jurídico com diferença entre o baixado no ERP e o repassado pelo escritório (${tercDif.slice(0, 3).map((x) => `${x.cliente}: ${moeda(x.diferenca)}`).join(', ')}${tercDif.length > 3 ? '…' : ''}).`,
    acao: 'Conferir prestação de contas', fn: () => void telaTerceirizacao(),
  });
  if (tercParado.length) alertas.push({
    nivel: 'medio',
    texto: `${inteiro(tercParado.length)} cliente(s) com escritório passaram do prazo de devolução do contrato sem recuperar nada (${tercParado.slice(0, 3).map((x) => x.cliente).join(', ')}${tercParado.length > 3 ? '…' : ''}).`,
    acao: 'Ver assessoria e jurídico', fn: () => void telaTerceirizacao(),
  });
  if (naoAtend.length) alertas.push({
    nivel: 'medio',
    texto: `${inteiro(naoAtend.length)} cliente(s) não atendem ligação (2 ou mais ligações sem atendimento nos últimos 30 dias): tente WhatsApp ou e-mail, ou direcione para outro operador.`,
    acao: 'Ver clientes', fn: () => void naoAtendidos(recarregar),
  });
  if (t.devolvidasHoje) alertas.push({
    nivel: 'alto', texto: `${inteiro(t.devolvidasHoje)} tarefa(s) expiraram ou foram devolvidas hoje.`,
    acao: 'Ver tarefas', fn: () => void verTarefas(),
  });
  if (t.vencemHoje) alertas.push({
    nivel: 'medio', texto: `${inteiro(t.vencemHoje)} tarefa(s) com prazo vencendo hoje.`,
    acao: 'Ver tarefas', fn: () => void verTarefas(),
  });
  if (ag && ag.kpis.pendentes) alertas.push({
    nivel: 'medio', texto: `${inteiro(ag.kpis.pendentes)} agendamento(s) de hoje ainda sem ligação.`,
    acao: 'Ver agendamentos', fn: () => void painelAgendamentos(recarregar),
  });
  const cheios = p.operadores.filter((o) => o.ocupacao !== null && o.ocupacao >= 1)
    .map((o) => `${o.operador} (${inteiro(o.pendentes)} de ${inteiro(o.capacidade ?? 0)} tarefas)`);
  if (cheios.length) alertas.push({
    nivel: 'medio', texto: `Capacidade cheia: ${cheios.join(', ')}.`,
    acao: 'Reatribuir tarefas', fn: () => void gerenciarTarefas('REATRIBUIR', recarregar),
  });

  alertas.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'alto' ? -1 : 1));
  const atencao = alertas.length
    ? h('div', { class: 'atencao atencao-2col' }, alertas.map((a) => h('div', { class: `atencao-item ${a.nivel}` },
        h('span', { class: 'atencao-texto' }, a.texto),
        h('button', { class: `btn${a.piscar ? ' btn-alerta' : ''}`, onclick: protegido(CARDS, a.fn) }, a.acao))))
    : h('div', { class: 'atencao-ok' }, 'Nada pendente agora: sem agendamentos atrasados, tarefas devolvidas ou equipe sobrecarregada.');

  // ---------- hoje ----------
  const agK = ag?.kpis;
  const hoje = h('div', { class: 'cards' },
    card('Ligações hoje', inteiro(k.ligacoesHoje), '#2F6FA8', `${inteiro(k.atendidasHoje)} atendidas · ${inteiro(k.naoAtendidasHoje)} não atendidas`,
      () => void ligacoesDoOperador('', hojeBR(), hojeBR())),
    card('Taxa de atendimento', pct(k.taxaAtendimento, 0), corTaxa(k.taxaAtendimento), 'ligações atendidas ÷ total'),
    card('Agendamentos executados', agK ? `${inteiro(agK.executados)} de ${inteiro(agK.agendados)}` : '-', '#B98A12',
      agK ? `${inteiro(agK.pendentes)} pendente(s) hoje` : undefined, () => void painelAgendamentos(recarregar)),
    card('Tarefas concluídas hoje', inteiro(t.concluidasHoje), '#1F7A5A', `${inteiro(t.pendentes)} pendentes · ${moeda(t.valorPendente)}`, () => void painelTarefas()),
    card('Recebido hoje', moeda(k.recebidoHoje), '#2A8C8C', `${inteiro(k.recebidoHojeQtd)} título(s)`, () => void detalheCarteira('REC_HOJE', '')));

  // ---------- resultado do mês ----------
  const resultadoMes = dm ? cartoesResultado(dm, recarregar) : h('div', { class: 'vazio' }, 'Não foi possível calcular o resultado do mês.');

  // ---------- equipe agora: tarefas + ligações + ritmo numa tabela só ----------
  const equipe = equipeAgora(p, ritmo);

  // ---------- carteira e financeiro (geral ou por empresa) ----------
  const porBase = p.kpisPorBase ?? [];
  if (empresaCarteira && !porBase.some((b) => b.base === empresaCarteira)) empresaCarteira = '';
  const elCarteira = h('div');
  const mostrarEmpresa = () => {
    const kk = empresaCarteira ? porBase.find((b) => b.base === empresaCarteira)!.kpis : p.kpis;
    anexar(limpar(elCarteira),
      porBase.length > 1 ? h('div', { class: 'emp-escolha' },
        [{ base: '', rot: 'Todas as empresas' }, ...porBase.map((b) => ({ base: b.base, rot: b.base }))].map((o) =>
          h('button', { class: `chip${empresaCarteira === o.base ? ' ativo' : ''}`, onclick: () => { empresaCarteira = o.base; mostrarEmpresa(); } }, o.rot))) : null,
      carteiraHeroi(kk, porBase, empresaCarteira),
      h('div', { class: 'cart-graficos' }, graficoAtraso(kk, empresaCarteira), graficoAVencer(kk, empresaCarteira)),
      secao('Todos os números'),
      tabelaNumeros(p.kpis, porBase));
  };
  mostrarEmpresa();

  // ---------- abas ----------
  const altos = alertas.filter((a) => a.nivel === 'alto').length;
  const paineis: Record<AbaSup, HTMLElement> = {
    HOJE: h('div', { class: 'sup-aba-corpo' },
      secao(`Precisa de atenção${alertas.length ? ` (${alertas.length})` : ''}`), atencao,
      secao('Números de hoje'), hoje,
      h('div', { id: 'sec-ritmo' }, secao('Equipe agora')), equipe,
      secao('Agendamentos de hoje'),
      ag ? cartoesAgenda(ag.kpis, protegido(CARDS, () => void painelAgendamentos(recarregar, true))) : h('div', { class: 'vazio' }, 'Não foi possível carregar os agendamentos.')),
    MES: h('div', { class: 'sup-aba-corpo' }, secao(`Resultado do mês${dm ? ` · ${dm.mes}` : ''}`), resultadoMes),
    CARTEIRA: h('div', { class: 'sup-aba-corpo' }, elCarteira),
  };
  const rotulos: [AbaSup, string, string | null][] = [
    ['HOJE', 'Hoje', altos ? String(altos) : null],
    ['MES', 'Mês', null],
    ['CARTEIRA', 'Carteira', null],
  ];
  const botoesAba = rotulos.map(([id, rot, selo]) => h('button', { class: 'sup-aba', role: 'tab', 'data-aba': id, onclick: () => mostrarAba(id) },
    rot, selo ? h('span', { class: 'sup-aba-selo', title: `${selo} aviso(s) importantes` }, selo) : null));
  const mostrarAba = (id: AbaSup) => {
    abaSup = id;
    try { localStorage.setItem('cob.supAba', id); } catch { /* sem armazenamento */ }
    botoesAba.forEach((b) => { const on = b.dataset.aba === id; b.classList.toggle('ativa', on); b.setAttribute('aria-selected', String(on)); });
    (Object.keys(paineis) as AbaSup[]).forEach((k2) => { paineis[k2].hidden = k2 !== id; });
  };
  irParaEquipe = () => { mostrarAba('HOJE'); document.getElementById('sec-ritmo')?.scrollIntoView({ behavior: 'smooth' }); };

  const rolagem = elConteudo.scrollTop;
  anexar(limpar(elConteudo),
    h('div', { class: 'sup-cab' },
      h('div', null,
        h('h1', { class: 'sup-titulo' }, 'Visão do dia'),
        h('div', { class: 'cinza' }, `${dataExtensa()} · atualizado às ${new Date(p.carregadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
          h('span', { class: 'sup-auto', title: 'A tela se atualiza sozinha a cada 5 minutos' }, ' · atualiza sozinho'))),
      h('span', { class: 'espaco' }),
      (() => {
        // só quem trabalha como operador (perfil OPERADOR ou AMBOS)
        const ops = p.online.filter((o) => /OPERADOR|AMBOS/i.test(o.perfil ?? ''));
        return h('span', { class: 'cinza', title: ops.length ? `Online agora: ${ops.map((o) => o.usuario).join(', ')}` : undefined },
          ops.length === 0 ? 'Nenhum operador online' : ops.length === 1 ? '1 operador online' : `${ops.length} operadores online`);
      })(),
      h('button', { class: 'btn btn-verde', onclick: recarregar }, 'Atualizar')),
    h('div', { class: 'sup-abas', role: 'tablist' }, ...botoesAba),
    paineis.HOJE, paineis.MES, paineis.CARTEIRA);
  mostrarAba(abaSup);
  if (silencioso) elConteudo.scrollTop = rolagem;
  agendarAtualizacao();
}

// ---------- atualização automática (5 minutos) ----------
let timerSup: ReturnType<typeof setTimeout> | undefined;
function agendarAtualizacao(): void {
  if (timerSup) clearTimeout(timerSup);
  timerSup = setTimeout(() => {
    if (!elConteudo?.isConnected) return;                       // saiu da supervisão
    // com uma janela aberta por cima, espera para não mexer no que a pessoa está vendo
    if (document.querySelector('.modal-fundo:not(.modal-livre)') || document.hidden) { agendarAtualizacao(); return; }
    void carregar(true);
  }, 5 * 60 * 1000);
}

// ---------- operador parado (tempos em Configurações → Tela da supervisão) ----------
const hhmm = (min: number) => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
function estaParado(o: RitmoOperador, r: RitmoDia): boolean {
  const lim = r.minParado ?? 40;
  if (!lim || !o.online || o.pausaAtual) return false;
  const d = new Date(), agora = d.getHours() * 60 + d.getMinutes();
  const ini = r.inicio ?? 8 * 60, fim = r.fim ?? 18 * 60;
  if (agora < ini || agora >= fim) return false;
  // sem nenhum registro hoje: conta a partir do início do expediente
  return o.minutosSemRegistro === null ? agora - ini > lim : o.minutosSemRegistro > lim;
}
function textoParado(r: RitmoDia | null): string {
  const lim = r?.minParado ?? 40;
  if (!lim) return 'Aviso de operador parado desligado (Configurações → Tela da supervisão).';
  return `Parado: online há mais de ${lim} minutos sem registrar cobrança (das ${hhmm(r?.inicio ?? 480)} às ${hhmm(r?.fim ?? 1080)}; muda em Configurações → Tela da supervisão).`;
}

// ---------- equipe agora ----------
function equipeAgora(p: PainelSupervisao, ritmo: RitmoDia | null): HTMLElement {
  const rit = new Map((ritmo?.operadores ?? []).map((o) => [o.operador.toUpperCase(), o]));
  const online = new Map(p.online.map((o) => [o.usuario.toUpperCase(), o.minutos]));
  type Linha = { nome: string; op?: LinhaOperadorSup; r?: RitmoOperador; on: boolean };
  const nomes = [...new Set([...p.operadores.map((o) => o.operador), ...(ritmo?.operadores ?? []).map((o) => o.operador)])];
  const linhas: Linha[] = nomes.map((n) => {
    const op = p.operadores.find((o) => o.operador.toUpperCase() === n.toUpperCase());
    const r = rit.get(n.toUpperCase());
    return { nome: n, op, r, on: online.has(n.toUpperCase()) || !!r?.online };
  });
  if (!linhas.length) return h('div', { class: 'vazio' }, 'Nenhum operador cadastrado. Use Cadastros → Usuários.');
  const agoraH = new Date().getHours();
  const situacao = (l: Linha): [number, HTMLElement] => {
    const r = l.r;
    if (r?.pausaAtual) return [1, h('span', { class: 'eq-sit pausa', title: 'Pausa declarada pelo operador' }, `Em pausa · ${r.pausaAtual.motivo}`, h('small', null, `desde ${r.pausaAtual.desde}`))];
    if (!l.on) return [3, h('span', { class: 'eq-sit off' }, 'Offline', r?.ultimo ? h('small', null, `último registro ${r.ultimo}`) : null)];
    const sem = r?.minutosSemRegistro ?? null;
    if (r && ritmo && estaParado(r, ritmo))
      return [0, h('span', { class: 'eq-sit parado' }, sem === null ? 'Sem registro hoje' : `Parado há ${tempoMin(sem)}`, h('small', null, r?.ultimo ? `último registro ${r.ultimo}` : 'online'))];
    return [2, h('span', { class: 'eq-sit on' }, 'Trabalhando', h('small', null, r?.ultimo ? `último registro ${r.ultimo}${sem !== null ? ` · há ${tempoMin(sem)}` : ''}` : 'online, sem registro ainda'))];
  };
  // quem precisa de atenção primeiro: parado, em pausa, trabalhando, offline
  const ordenadas = linhas.map((l) => ({ l, s: situacao(l) })).sort((a, b) => a.s[0] - b.s[0] || a.l.nome.localeCompare(b.l.nome));
  const horas = ritmo?.horas ?? [];
  const max = Math.max(1, ...(ritmo?.operadores ?? []).flatMap((o) => o.porHora));
  const celula = (n: number, hora: number) => h('span', {
    class: `rit-cel${hora > agoraH ? ' futuro' : ''}`, title: `${String(hora).padStart(2, '0')}h: ${n} registro(s)`,
    style: n ? `background:rgba(47,111,168,${(0.15 + 0.85 * (n / max)).toFixed(2)});color:${n / max > 0.55 ? '#fff' : '#1C2B45'}` : '',
  }, n ? String(n) : '');
  type L2 = typeof ordenadas[number];
  const tab = tabela<L2>([
    { titulo: 'Operador', valor: ({ l }) => h('span', { class: 'op-nome' }, h('span', { class: `ponto${l.on ? ' on' : ''}` }), l.nome,
      h('button', { class: 'btn-recado', type: 'button', title: `Mandar um recado para ${l.nome} (aparece na tela dele até clicar em Entendi)`,
        onclick: (e: Event) => { e.stopPropagation(); void telaRecados(l.nome); } }, '✉')) },
    { titulo: 'Situação agora', valor: ({ s }) => s[1] },
    { titulo: 'Tarefas', valor: ({ l }) => {
      const o = l.op;
      if (!o) return h('span', { class: 'cinza' }, '-');
      const dica = `${inteiro(o.pendentes)} pendentes de ${o.capacidade === null ? 'sem limite' : inteiro(o.capacidade)} · ${moeda(o.valorPendente)} · ${inteiro(o.concluidasHoje)} concluída(s) hoje`;
      return h('span', { title: dica }, o.ocupacao === null ? `${inteiro(o.pendentes)} pend.` : barra(o.ocupacao * 100, corOcupacao(o.ocupacao), `${inteiro(o.pendentes)}/${inteiro(o.capacidade ?? 0)}`));
    } },
    { titulo: 'Concl.', classe: 'c', valor: ({ l }) => (l.op ? inteiro(l.op.concluidasHoje) : '-') },
    { titulo: 'Ligações', valor: ({ l }) => {
      const o = l.op;
      if (!o) return h('span', { class: 'cinza' }, '-');
      if (o.metaLigacoes) {
        const perc = (o.totalLigacoes / o.metaLigacoes) * 100;
        return h('span', { title: `${o.totalLigacoes} de ${o.metaLigacoes} ligações da meta do dia` }, barra(Math.min(100, perc), perc >= 100 ? '#1F7A5A' : perc >= 60 ? '#B98A12' : '#B83B3B', `${o.totalLigacoes}/${o.metaLigacoes}`));
      }
      return h('span', null, inteiro(o.totalLigacoes));
    } },
    { titulo: 'Atend.', classe: 'c', valor: ({ l }) => (l.op?.totalLigacoes
      ? h('span', { class: 'eq-taxa', style: `color:${corTaxa(l.op.taxa)}`, title: `${l.op.atendidas} atendidas · ${l.op.naoAtendidas} não atendidas` }, pct(l.op.taxa, 0))
      : h('span', { class: 'cinza' }, '-')) },
    { titulo: 'Registros', classe: 'c', valor: ({ l }) => {
      const r = l.r;
      if (!r || !r.registros) return h('span', { class: 'cinza' }, '-');
      const decl = (r.pausas ?? []).map((x) => `${x.motivo}: ${x.de}${x.ate ? ` às ${x.ate}` : ' (agora)'} (${tempoMin(x.minutos)})`).join('\n');
      const dica = [`Começou ${r.inicio} · ${r.mediaPorHora.toLocaleString('pt-BR')} por hora`, r.maiorPausa >= (ritmo?.minPausa ?? 15) ? `Maior pausa: ${tempoMin(r.maiorPausa)} (${r.maiorPausaDe})` : '', decl ? `Pausas declaradas:\n${decl}` : ''].filter(Boolean).join('\n');
      return h('span', { title: dica }, String(r.registros), h('small', { class: 'cinza' }, ` · ${r.mediaPorHora.toLocaleString('pt-BR')}/h`));
    } },
    { titulo: 'Registros por hora', valor: ({ l }) => h('span', { class: 'rit-linha' }, (l.r?.porHora ?? horas.map(() => 0)).map((n, i) => celula(n, horas[i]))) },
  ], ordenadas, {
    classeLinha: ({ s }) => `linha-clicavel${s[0] === 0 ? ' eq-linha-parado' : ''}`,
    aoClicar: ({ l }) => protegido(CARDS, () => void ligacoesDoOperador(l.nome, hojeBR(), hojeBR()))(),
  });
  tab.classList.add('tabela-equipe-agora');
  tab.title = 'Clique num operador para ver para quem ele ligou hoje';
  const th = tab.querySelector('thead th:last-child');
  if (th && horas.length) { th.textContent = ''; th.appendChild(h('span', { class: 'rit-linha rit-cab' }, horas.map((x) => h('span', { class: 'rit-cel' }, String(x))))); }
  return h('div', null,
    h('div', { class: 'tabela-caixa' }, tab),
    h('div', { class: 'ajuda', style: 'margin-top:6px' },
      `${textoParado(ritmo)} Quem declarou pausa aparece em amarelo, sem alerta.${ritmo?.picoHora != null ? ` Horário com mais registros hoje: ${ritmo.picoHora}h.` : ''} Passe o mouse nos números para ver os detalhes.`));
}

// ---------- carteira ----------
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "▲ 12% vs. outubro" comparando com o mês anterior até o mesmo dia. */
function comparaMes(atual: number, anterior: number | undefined): HTMLElement | null {
  if (anterior === undefined) return null;
  const mesAnt = MESES[(new Date().getMonth() + 11) % 12];
  if (anterior <= 0) return atual > 0 ? h('span', { class: 'cmp sobe' }, `em ${mesAnt} não tinha nada até hoje`) : null;
  const d = ((atual - anterior) / anterior) * 100;
  const cls = Math.abs(d) < 1 ? 'igual' : d > 0 ? 'sobe' : 'desce';
  return h('span', { class: `cmp ${cls}`, title: `Até hoje em ${mesAnt}: ${moeda(anterior)}` },
    `${cls === 'igual' ? '=' : d > 0 ? '▲' : '▼'} ${pct(Math.abs(d), 0)} vs. ${mesAnt} no mesmo dia`);
}

function carteiraHeroi(k: KpisPainel, porBase: { base: string; kpis: KpisPainel }[], emp: string): HTMLElement {
  const ver = (t: TipoDetalhe) => protegido(CARDS, () => void detalheCarteira(t, emp));
  const sigla = (b: string) => b.slice(0, 3).toUpperCase();
  const abrev = (v: number) => (Math.abs(v) >= 1e6 ? `${num(v / 1e6, 1)} mi` : Math.abs(v) >= 1e3 ? `${num(v / 1e3, 0)} mil` : num(v, 0));
  const porEmp = (f: (k: KpisPainel) => number) => (!emp && porBase.length > 1
    ? h('div', { class: 'heroi-emp' }, porBase.map((b) => h('span', { class: f(b.kpis) ? '' : 'zero' }, `${sigla(b.base)} ${abrev(f(b.kpis))}`))) : null);
  const heroi = (titulo: string, valor: number, cor: string, extra: Node | string | null, t: TipoDetalhe, f: (k: KpisPainel) => number) =>
    h('div', { class: `heroi clicavel${valor ? '' : ' zero'}`, style: `--tom:${cor}`, tabindex: '0', onclick: ver(t), title: 'Clique para ver os títulos' },
      h('div', { class: 'heroi-tit' }, titulo),
      h('div', { class: 'heroi-valor' }, moeda(valor)),
      extra ? h('div', { class: 'heroi-extra' }, extra) : null,
      porEmp(f));
  return h('div', { class: 'herois' },
    heroi('Total vencido', k.totalVencido, '#B83B3B', `${pct(k.percVencida, 1)} da carteira de ${moeda(k.totalReceber)}`, 'VENCIDO', (b) => b.totalVencido),
    heroi('Recebido no mês', k.recebidoMes, '#1F7A5A', comparaMes(k.recebidoMes, k.recebidoMesAnt) ?? `hoje ${moeda(k.recebidoHoje)}`, 'REC_MES', (b) => b.recebidoMes),
    heroi('Perda estimada (+90 dias)', k.perdaEstimada, '#6E2436', `${num(k.percMais90, 1)}% dos títulos`, 'MAIS90', (b) => b.perdaEstimada),
    heroi('Em acordo', k.filtros.ACORDO?.valor ?? 0, '#2F6FA8', `${inteiro(k.filtros.ACORDO?.qtd ?? 0)} cliente(s) · negociando ${moeda(k.filtros.NEGOCIACAO?.valor ?? 0)}`, 'ACORDO', (b) => b.filtros.ACORDO?.valor ?? 0));
}

/** Barras horizontais: quanto está vencido em cada faixa de atraso (uma cor, mais escura = mais atrasado). */
function graficoBarras(titulo: string, itens: { rot: string; valor: number; qtd: number; cor: string; ver?: TipoDetalhe }[], emp: string, rodape: string): HTMLElement {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  const total = itens.reduce((a, i) => a + i.valor, 0);
  return h('div', { class: 'graf-caixa' },
    h('div', { class: 'graf-tit' }, h('span', null, titulo), h('strong', null, moeda(total))),
    ...itens.map((i) => h('div', { class: `graf-linha${i.ver ? ' clicavel' : ''}${i.valor ? '' : ' zero'}`, title: `${i.rot}: ${moeda(i.valor)} · ${inteiro(i.qtd)} cliente(s)${total ? ` · ${pct((i.valor / total) * 100, 0)} do total` : ''}`,
      onclick: i.ver ? protegido(CARDS, () => void detalheCarteira(i.ver!, emp)) : undefined },
      h('span', { class: 'graf-rot' }, i.rot),
      h('span', { class: 'graf-trilho' }, h('span', { class: 'graf-barra', style: `width:${i.valor ? Math.max(1.5, (i.valor / max) * 100).toFixed(1) : 0}%;background:${i.cor}` })),
      h('span', { class: 'graf-val' }, moeda(i.valor)),
      h('span', { class: 'graf-pct' }, total ? pct((i.valor / total) * 100, 0) : '-'))),
    h('div', { class: 'graf-rodape' }, rodape));
}

function graficoAtraso(k: KpisPainel, emp: string): HTMLElement {
  const f = (x: string) => k.filtros[x] ?? { valor: 0, qtd: 0 };
  return graficoBarras('Vencido por atraso', [
    { rot: '1 a 30 dias', ...f('1-30'), cor: '#E3A39C' },
    { rot: '31 a 60 dias', ...f('31-60'), cor: '#CF6B61' },
    { rot: '61 a 90 dias', ...f('61-90'), cor: '#B83B3B' },
    { rot: 'Mais de 90 dias', ...f('+90'), cor: '#6E2436', ver: 'MAIS90' },
  ], emp, `Média de atraso: ${inteiro(k.mediaDiasAtraso)} dias · ${inteiro(k.clientesVencidos)} clientes com vencidos`);
}

function graficoAVencer(k: KpisPainel, emp: string): HTMLElement {
  const f = (x: string) => k.filtros[x] ?? { valor: 0, qtd: 0 };
  const prox = f('PROX7');
  const resto = { valor: Math.max(0, k.aVencer - prox.valor - f('VENCE HOJE').valor), qtd: Math.max(0, (f('A VENCER').qtd || 0) - prox.qtd) };
  return graficoBarras('A vencer', [
    { rot: 'Vence hoje', ...f('VENCE HOJE'), cor: '#2F6FA8', ver: 'VENCEHOJE' },
    { rot: 'Próximos 7 dias', ...prox, cor: '#5B8FC2', ver: 'PROX7' },
    { rot: 'Depois de 7 dias', ...resto, cor: '#A9C4E0', ver: 'AVENCER' },
  ], emp, `Prazo médio de recebimento: ${num(k.prazoMedioReceb, 1)} dias`);
}

/** Todos os indicadores: uma coluna por empresa e a do total. Valor zero fica apagado. */
function tabelaNumeros(total: KpisPainel, porBase: { base: string; kpis: KpisPainel }[]): HTMLElement {
  type Ind = { rot: string; v: (k: KpisPainel) => string; z: (k: KpisPainel) => number };
  const ind: Ind[] = [
    { rot: 'Total a receber', v: (k) => moeda(k.totalReceber), z: (k) => k.totalReceber },
    { rot: 'Total vencido', v: (k) => `${moeda(k.totalVencido)} (${pct(k.percVencida, 0)})`, z: (k) => k.totalVencido },
    { rot: 'A vencer', v: (k) => moeda(k.aVencer), z: (k) => k.aVencer },
    { rot: 'Recebido hoje', v: (k) => `${moeda(k.recebidoHoje)} (${inteiro(k.recebidoHojeQtd)})`, z: (k) => k.recebidoHoje },
    { rot: 'Recebido no mês', v: (k) => moeda(k.recebidoMes), z: (k) => k.recebidoMes },
    { rot: 'Recebido após cobrança (mês)', v: (k) => moeda(k.cobradoMes), z: (k) => k.cobradoMes },
    { rot: 'Em negociação', v: (k) => `${moeda(k.filtros.NEGOCIACAO?.valor ?? 0)} (${inteiro(k.filtros.NEGOCIACAO?.qtd ?? 0)})`, z: (k) => k.filtros.NEGOCIACAO?.valor ?? 0 },
    { rot: 'Clientes (com vencidos)', v: (k) => `${inteiro(k.qtdClientes)} (${inteiro(k.clientesVencidos)})`, z: (k) => k.qtdClientes },
    { rot: 'Títulos (vencidos)', v: (k) => `${inteiro(k.qtdDocumentos)} (${inteiro(k.titulosVencidos)})`, z: (k) => k.qtdDocumentos },
    { rot: 'Valor médio por título', v: (k) => moeda(k.valorMedioTitulo), z: (k) => k.valorMedioTitulo },
    { rot: 'Média de atraso', v: (k) => `${inteiro(k.mediaDiasAtraso)} dias`, z: (k) => k.mediaDiasAtraso },
    { rot: 'Prazo médio de recebimento', v: (k) => `${num(k.prazoMedioReceb, 1)} dias`, z: (k) => k.prazoMedioReceb },
    { rot: 'Juros e multas', v: (k) => `${moeda(k.juros)} + ${moeda(k.multas)}`, z: (k) => k.juros + k.multas },
    { rot: 'Maior devedor', v: (k) => (k.maiorDevedor.nome ? `${k.maiorDevedor.nome.slice(0, 26)} · ${moeda(k.maiorDevedor.valor)}` : '-'), z: (k) => k.maiorDevedor.valor },
  ];
  const cel = (i: Ind, k: KpisPainel, cls = '') => h('td', { class: `d${cls}${i.z(k) ? '' : ' zero'}` }, i.v(k));
  const multi = porBase.length > 1;
  return h('div', { class: 'tabela-caixa' },
    h('table', { class: 'tabela tabela-numeros' },
      h('thead', null, h('tr', null, h('th', null, 'Indicador'), ...(multi ? porBase.map((b) => h('th', { class: 'd' }, b.base)) : []), h('th', { class: 'd' }, multi ? 'Total' : 'Valor'))),
      h('tbody', null, ind.map((i) => h('tr', null, h('td', null, i.rot), ...(multi ? porBase.map((b) => cel(i, b.kpis)) : []), cel(i, total, ' emp-total'))))));
}

// ---------- ícones dos grupos do menu ----------
const ICONES_GRUPO: Record<string, string> = {
  'Tarefas': '<path d="M4 6h16M4 12h16M4 18h10"/>',
  'Hoje': '<path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>',
  'Recuperação': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  'Equipe e relatórios': '<path d="M3 3v18h18M7 15l4-4 3 3 5-6"/>',
  'Cadastros': '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/>',
  'Integrações': '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  'Sistema': '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
};
function iconeGrupo(titulo: string): HTMLElement | null {
  const p = ICONES_GRUPO[titulo];
  if (!p) return null;
  const s = h('span', { class: 'menu-icone', 'aria-hidden': 'true' });
  s.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  return s;
}
