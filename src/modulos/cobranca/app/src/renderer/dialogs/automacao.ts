// Supervisão → Automação e backup: régua de cobrança, lembrete de parcela, resumo diário e backup.
import type { GrupoLimpeza, CanalRegua, ConfigAutomacao, EstadoAutomacao, EtapaRegua, LinhaPreviaRegua } from '../../shared/types.js';
import { chamar } from '../api.js';
import { baixarCsv, campo, comEspera, docTela, h, inteiro, limpar, modal, moeda, perguntar, selecao, tabela, toast, alerta } from '../ui.js';

const CANAIS: Record<CanalRegua, string> = { EMAIL: 'E-mail', WHATSAPP: 'WhatsApp', AMBOS: 'E-mail e WhatsApp' };
const TAREFAS: Record<string, string> = { BACKUP: 'Backup', REGUA: 'Régua / lembretes', RESUMO: 'Resumo diário', SEMANAL: 'Relatório da semana', RESULTADO: 'Resultado gerencial do mês', PERFIL: 'Perfil de pagamento', VENDEDORES: 'Aviso aos vendedores', SNAPSHOT: 'Foto da carteira' };
const rotuloEtapa = (d: number) => (d < 0 ? `${-d} dia(s) antes` : d === 0 ? 'No dia do vencimento' : `${d} dia(s) depois`);
const dataHora = (iso: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');

function interruptor(ligado: boolean, rotulo: string): { el: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox', class: 'auto-sw' }) as HTMLInputElement;
  input.checked = ligado;
  return { el: h('label', { class: 'auto-liga' }, input, h('span', null, rotulo)), input };
}
const ent = (v: string, extra: Record<string, string> = {}) => { const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement; i.value = v; return i; };

export async function automacao(): Promise<void> {
  const est = await comEspera(() => chamar<EstadoAutomacao>('auto:estado'));
  if (!est) return;
  const c = est.config;
  const m = modal('Automação e backup', { largura: 'min(1100px, 97vw)', classe: 'modal-auto' });

  // ---------------- régua ----------------
  const rAtivo = interruptor(c.regua.ativo, 'Enviar a régua automaticamente todos os dias');
  const rHora = ent(c.regua.horario, { style: 'width:80px' });
  const rAte = ent(c.regua.ate, { style: 'width:80px' });
  const rSab = interruptor(c.regua.sabado, 'Também aos sábados');
  const rDom = interruptor(c.regua.domingo, 'Também aos domingos');
  const rPular = interruptor(c.regua.pularAcordoPromessa, 'Não enviar para quem está em acordo, negociação ou com contato agendado');
  const rMin = ent(String(c.regua.valorMinimo).replace('.', ','), { style: 'width:110px' });
  const rMax = ent(String(c.regua.maxEnvios), { style: 'width:90px' });
  const rSaida = ent(c.regua.fraseSaida, { placeholder: 'em branco = não incluir' });
  let etapas: EtapaRegua[] = c.regua.etapas.map((e) => ({ ...e }));
  const elEtapas = h('div', { class: 'auto-etapas' });
  const desenharEtapas = () => {
    limpar(elEtapas).append(
      ...etapas.map((e, i) => {
        const dias = ent(String(e.dias), { type: 'number', min: '-30', max: '365', style: 'width:80px' });
        const can = selecao(Object.values(CANAIS), CANAIS[e.canal]);
        const at = h('input', { type: 'checkbox' }) as HTMLInputElement;
        at.checked = e.ativo;
        const desc = h('span', { class: 'cinza' }, rotuloEtapa(e.dias));
        dias.addEventListener('input', () => { e.dias = parseInt(dias.value, 10); desc.textContent = Number.isFinite(e.dias) ? rotuloEtapa(e.dias) : ''; });
        can.addEventListener('change', () => { e.canal = (Object.entries(CANAIS).find(([, v]) => v === can.value)?.[0] ?? 'EMAIL') as CanalRegua; });
        at.addEventListener('change', () => { e.ativo = at.checked; });
        return h('div', { class: `auto-etapa${e.ativo ? '' : ' off'}` }, at, h('span', null, 'Dia'), dias, desc, can,
          h('button', { class: 'btn btn-mini', title: 'Remover etapa', onclick: () => { etapas.splice(i, 1); desenharEtapas(); } }, 'Remover'));
      }),
      h('button', { class: 'btn btn-mini', onclick: () => {
        const ult = etapas.length ? Math.max(...etapas.map((x) => x.dias)) : -1;
        etapas.push({ dias: ult + 7, canal: 'EMAIL', ativo: true }); desenharEtapas();
      } }, '+ Adicionar etapa'));
  };
  desenharEtapas();

  // ---------------- lembrete ----------------
  const lAtivo = interruptor(c.lembrete.ativo, 'Lembrar o cliente antes de cada parcela de acordo');
  const lDias = ent(String(c.lembrete.diasAntes), { type: 'number', min: '0', max: '10', style: 'width:70px' });
  const lCanal = selecao(Object.values(CANAIS), CANAIS[c.lembrete.canal]);

  // ---------------- resumo ----------------
  const sAtivo = interruptor(c.resumo.ativo, 'Enviar o resumo do dia por e-mail');
  const sHora = ent(c.resumo.horario, { style: 'width:80px' });
  const sSemanal = interruptor(c.resumo.semanal !== false, 'Toda segunda, mandar também o relatório da semana (ranking da equipe e previsão da semana)');
  const sPara = ent(c.resumo.destinatarios, { placeholder: 'supervisor@empresa.com.br, diretor@empresa.com.br' });

  // ---------------- backup ----------------
  const bAtivo = interruptor(c.backup.ativo, 'Fazer backup automático todos os dias');
  const bHora = ent(c.backup.horario, { style: 'width:80px' });
  const bManter = ent(String(c.backup.manterDias), { type: 'number', min: '1', max: '3650', style: 'width:80px' });
  const bExtra = ent(c.backup.pastaExtra, { placeholder: 'ex.: D:\\Backup\\Cobranca  ou  \\\\servidor\\backup\\cobranca' });

  const dados = (): ConfigAutomacao => ({
    backup: { ativo: bAtivo.input.checked, horario: bHora.value.trim(), manterDias: parseInt(bManter.value, 10) || 30, pastaExtra: bExtra.value.trim() },
    regua: {
      ativo: rAtivo.input.checked, horario: rHora.value.trim(), ate: rAte.value.trim(), etapas: etapas.filter((e) => Number.isFinite(e.dias)),
      sabado: rSab.input.checked, domingo: rDom.input.checked, pularAcordoPromessa: rPular.input.checked,
      valorMinimo: Number(rMin.value.replace(/\./g, '').replace(',', '.')) || 0, maxEnvios: parseInt(rMax.value, 10) || 300,
      fraseSaida: rSaida.value.trim(),
    },
    lembrete: { ativo: lAtivo.input.checked, diasAntes: parseInt(lDias.value, 10) || 0, canal: (Object.entries(CANAIS).find(([, v]) => v === lCanal.value)?.[0] ?? 'WHATSAPP') as CanalRegua },
    resumo: { ativo: sAtivo.input.checked, horario: sHora.value.trim(), destinatarios: sPara.value.trim(), semanal: sSemanal.input.checked },
  });
  const salvar = async (silencioso = false) => {
    const r = await comEspera(() => chamar<string>('auto:salvar', dados()), 'Salvando...');
    if (r && !silencioso) toast(r, 'ok');
    return !!r;
  };

  const elExec = h('div');
  const desenharExecucoes = (e: EstadoAutomacao) => {
    limpar(elExec).append(e.execucoes.length
      ? tabela([
          { titulo: 'Tarefa', valor: (x: EstadoAutomacao['execucoes'][number]) => TAREFAS[x.tarefa] ?? x.tarefa },
          { titulo: 'Quando', valor: (x) => `${dataHora(x.inicio)}${x.manual ? ' (manual)' : ''}` },
          { titulo: 'Situação', valor: (x) => h('span', { class: `status ${x.ok === null ? 'st-pendente' : x.ok ? 'st-ok' : 'st-erro'}` }, x.ok === null ? 'Rodando' : x.ok ? 'OK' : 'Falhou'), classe: 'c' },
          { titulo: 'Resultado', valor: (x) => x.resultado, classe: 'obs' },
        ], e.execucoes.slice(0, 12))
      : h('div', { class: 'vazio' }, 'Nenhuma execução ainda.'));
  };
  desenharExecucoes(est);
  const recarregarEstado = async () => { const e = await chamar<EstadoAutomacao>('auto:estado').catch(() => null); if (e) { desenharExecucoes(e); desenharBackups(e); } };

  const elBackups = h('div', { class: 'ajuda' });
  const desenharBackups = (e: EstadoAutomacao) => {
    limpar(elBackups).append(
      h('div', null, 'Pasta: ', h('code', null, e.pastaBackup)),
      e.backups.length
        ? h('div', null, `Últimos: ${e.backups.slice(0, 5).map((b) => `${b.arquivo} (${(b.tamanho / 1048576).toFixed(1).replace('.', ',')} MB)`).join(' · ')}`)
        : h('div', null, 'Nenhum backup feito ainda.'));
  };
  desenharBackups(est);

  const secao = (titulo: string, desc: string, ...corpo: (HTMLElement | null)[]) =>
    h('section', { class: 'auto-sec' }, h('h3', null, titulo), h('p', { class: 'ajuda' }, desc), ...corpo.filter((x): x is HTMLElement => !!x));

  m.corpo.append(
    !est.whatsApi ? h('div', { class: 'auto-aviso' }, 'O WhatsApp está no modo "abrir no computador". A régua e os lembretes só enviam por e-mail até você ativar a API em Supervisão → WhatsApp (API).') : h('span'),
    secao('Régua de cobrança', 'Mensagens automáticas em dias fixos em relação ao vencimento. Cada etapa vai uma única vez por título. Tudo fica no histórico do cliente com o usuário SISTEMA.',
      rAtivo.el,
      h('div', { class: 'auto-linha' }, campo('Começar às', rHora), campo('Não enviar depois das', rAte), campo('Valor mínimo do título (R$)', rMin), campo('Máximo de mensagens por dia', rMax)),
      h('div', { class: 'auto-linha' }, rSab.el, rDom.el), rPular.el,
      campo('Frase no fim de cada mensagem da régua (quem responder SAIR para de receber)', rSaida),
      h('div', { class: 'ac-tit' }, 'Etapas (dias em relação ao vencimento: negativo = antes)'), elEtapas,
      h('div', { class: 'auto-botoes' },
        h('button', { class: 'btn', onclick: () => void previaRegua(false) }, 'Ver o que seria enviado hoje'),
        h('button', { class: 'btn btn-verde', onclick: () => void previaRegua(true) }, 'Enviar agora'))),
    secao('Lembrete de parcela de acordo', 'Avisa o cliente antes do vencimento de cada parcela de acordo ainda não paga. Roda junto com a régua (mesmo horário).',
      lAtivo.el, h('div', { class: 'auto-linha' }, campo('Dias antes do vencimento', lDias), campo('Canal', lCanal))),
    secao('Resumo diário para a supervisão', 'E-mail com o recebido de ontem, a meta do mês, promessas e acordos quebrados, ligações por operador e agendamentos não executados.',
      sAtivo.el, h('div', { class: 'auto-linha' }, campo('Horário', sHora), campo('Enviar para', sPara)), sSemanal.el,
      h('div', { class: 'auto-botoes' },
        h('button', { class: 'btn', onclick: () => void previaResumo() }, 'Ver o resumo de hoje'),
        h('button', { class: 'btn', onclick: () => void rodar('RESUMO') }, 'Enviar agora'),
        h('button', { class: 'btn', onclick: () => void previaResumo(true) }, 'Ver o relatório da semana'),
        h('button', { class: 'btn', onclick: () => void rodar('SEMANAL') }, 'Enviar o da semana agora'))),
    secao('Backup', 'Cópia de todas as tabelas do sistema (histórico, acordos, promessas, configurações). Guarde uma cópia em outro disco ou na rede: se o computador parar, o backup na mesma máquina se perde junto.',
      bAtivo.el, h('div', { class: 'auto-linha' }, campo('Horário', bHora), campo('Guardar por (dias)', bManter)), campo('Copiar também para a pasta', bExtra),
      elBackups, h('div', { class: 'auto-botoes' }, h('button', { class: 'btn', onclick: () => void rodar('BACKUP') }, 'Fazer backup agora'),
        h('button', { class: 'btn btn-vermelho', onclick: () => void restaurarBackup().then(recarregarEstado) }, 'Restaurar um backup...'),
        h('button', { class: 'btn btn-vermelho', onclick: () => void limparDados().then(recarregarEstado) }, 'Limpar dados...'))),
    secao('Últimas execuções', '', elExec));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => { if (await salvar()) m.fechar(); } }, 'Salvar'));

  async function rodar(tarefa: 'BACKUP' | 'RESUMO' | 'SEMANAL') {
    if (!(await salvar(true))) return;
    const r = await comEspera(() => chamar<string>('auto:rodar', tarefa), tarefa === 'BACKUP' ? 'Fazendo o backup...' : 'Enviando o resumo...');
    if (r) toast(r, 'ok', 9000);
    await recarregarEstado();
  }

  async function previaResumo(semanal = false) {
    const html = await comEspera(() => chamar<string>(semanal ? 'auto:previaSemanal' : 'auto:previaResumo'), 'Montando o resumo...');
    if (!html) return;
    const mm = modal(semanal ? 'Relatório da semana (prévia)' : 'Resumo diário (prévia)', { largura: '820px' });
    const fr = h('iframe', { class: 'auto-previa', sandbox: '' }) as HTMLIFrameElement;
    fr.srcdoc = html;
    mm.corpo.append(fr);
    mm.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => mm.fechar() }, 'Fechar'));
  }

  async function previaRegua(enviar: boolean) {
    if (!(await salvar(true))) return;
    if (enviar) {
      const p = await comEspera(() => chamar<{ linhas: LinhaPreviaRegua[]; resumo: string }>('auto:previaRegua'), 'Calculando...');
      if (!p) return;
      const n = p.linhas.filter((l) => l.situacao === 'ENVIAR').length;
      if (!n) { toast('Nada para enviar hoje.', 'info'); return mostrar(p, false); }
      if (!confirm(`Enviar agora ${n} mensagem(ns) para os clientes?\n\nEsta ação não pode ser desfeita.`)) return;
      const r = await comEspera(() => chamar<{ linhas: LinhaPreviaRegua[]; resumo: string }>('auto:executarRegua'), `Enviando ${n} mensagem(ns)...`);
      await recarregarEstado();
      if (r) { toast(r.resumo, 'ok', 9000); mostrar(r, true); }
      return;
    }
    const p = await comEspera(() => chamar<{ linhas: LinhaPreviaRegua[]; resumo: string }>('auto:previaRegua'), 'Calculando a régua de hoje...');
    if (p) mostrar(p, false);
  }

  function mostrar(p: { linhas: LinhaPreviaRegua[]; resumo: string }, enviado: boolean) {
    const mm = modal(enviado ? 'Régua: resultado do envio' : 'Régua: o que seria enviado hoje', { largura: 'min(1200px, 97vw)' });
    let filtro: LinhaPreviaRegua['situacao'] | '' = '';
    const chips = h('div', { class: 'hg-operadores' });
    const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:58vh' });
    const ROT: Record<LinhaPreviaRegua['situacao'], string> = { ENVIAR: 'Vai enviar', PULAR: 'Pulado', ENVIADO: 'Enviado', FALHA: 'Falhou' };
    const desenhar = () => {
      const conta = (s: LinhaPreviaRegua['situacao'] | '') => p.linhas.filter((l) => !s || l.situacao === s).length;
      limpar(chips).append(...(['', 'ENVIAR', 'ENVIADO', 'PULAR', 'FALHA'] as (LinhaPreviaRegua['situacao'] | '')[]).filter((s) => !s || conta(s))
        .map((s) => h('button', { class: `chip${filtro === s ? ' ativo' : ''}`, onclick: () => { filtro = s; desenhar(); } }, s ? ROT[s] : 'Todas', h('span', { class: 'chip-num' }, inteiro(conta(s))))));
      const ls = p.linhas.filter((l) => !filtro || l.situacao === filtro);
      limpar(area).append(ls.length ? tabela<LinhaPreviaRegua>([
        { titulo: 'Etapa', valor: (l) => (l.motivo.startsWith('lembrete') ? 'Lembrete de parcela' : rotuloEtapa(l.etapa)) },
        { titulo: 'Cliente', valor: (l) => `${l.codigo} - ${l.cliente}`, classe: 'cli' },
        { titulo: 'Canal', valor: (l) => (l.canal === 'EMAIL' ? 'E-mail' : 'WhatsApp'), classe: 'c' },
        { titulo: 'Títulos', valor: (l) => l.documentos.map(docTela).join(', ') },
        { titulo: 'Valor', valor: (l) => moeda(l.valor), classe: 'd' },
        { titulo: 'Para', valor: (l) => l.destino || '-' },
        { titulo: 'Situação', valor: (l) => h('span', { class: `status ${l.situacao === 'ENVIAR' ? 'st-pendente' : l.situacao === 'ENVIADO' ? 'st-ok' : l.situacao === 'FALHA' ? 'st-erro' : ''}` }, ROT[l.situacao]), classe: 'c' },
        { titulo: 'Observação', valor: (l) => l.motivo, classe: 'obs' },
      ], ls) : h('div', { class: 'vazio' }, 'Nenhuma mensagem para hoje nas etapas configuradas.'));
    };
    mm.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' }, p.resumo), chips, area);
    mm.rodape.append(
      h('button', { class: 'btn', onclick: () => baixarCsv('regua.csv', ['Etapa', 'Código', 'Cliente', 'Canal', 'Títulos', 'Valor', 'Para', 'Situação', 'Observação'],
        p.linhas.map((l) => [rotuloEtapa(l.etapa), l.codigo, l.cliente, l.canal, l.documentos.join(' '), l.valor.toFixed(2).replace('.', ','), l.destino, ROT[l.situacao], l.motivo])) }, 'Exportar CSV'),
      h('button', { class: 'btn btn-primario', onclick: () => mm.fechar() }, 'Fechar'));
    desenhar();
  }
}

/** Escolhe um backup, mostra o que tem nele e restaura com confirmação digitada. */
async function restaurarBackup(): Promise<void> {
  const lista = await comEspera(() => chamar<{ arquivo: string; tamanho: number; data: string }[]>('backup:listar'));
  if (!lista) return;
  if (!lista.length) { await alerta('Nenhum backup na pasta de backup.', 'Restaurar'); return; }
  const m = modal('Restaurar um backup', { largura: 'min(760px, 96vw)' });
  const area = h('div', { class: 'rolagem', style: 'max-height:40vh' });
  const det = h('div', { class: 'ajuda' }, 'Clique num backup para ver o conteúdo.');
  let escolhido = '';
  limpar(area).append(tabela<{ arquivo: string; tamanho: number; data: string }>([
    { titulo: 'Arquivo', valor: (b) => b.arquivo },
    { titulo: 'Data', valor: (b) => new Date(b.data).toLocaleString('pt-BR') },
    { titulo: 'Tamanho', classe: 'd', valor: (b) => `${(b.tamanho / 1048576).toFixed(2).replace('.', ',')} MB` },
  ], lista, { aoClicar: async (b, tr) => {
    area.querySelectorAll('tr').forEach((x) => x.classList.remove('selecionada'));
    tr.classList.add('selecionada');
    escolhido = b.arquivo;
    const c = await comEspera(() => chamar<{ geradoEm: string; banco: string; tabelas: { nome: string; linhas: number }[] }>('backup:conferir', b.arquivo), 'Lendo o backup...');
    if (!c) return;
    limpar(det).append(
      h('div', null, h('b', null, `Gerado em ${new Date(c.geradoEm).toLocaleString('pt-BR')}`), ` · banco ${c.banco}`),
      h('div', null, c.tabelas.map((t) => `${t.nome.replace('Cob_', '')}: ${inteiro(t.linhas)}`).join(' · ')));
  } }));
  m.corpo.append(
    h('div', { class: 'auto-aviso' }, 'Restaurar substitui TODAS as informações do sistema de cobrança (histórico, acordos, promessas, tarefas, configurações, usuários) pelas do backup. O que foi feito depois dele se perde. Antes de restaurar, o sistema faz um backup de segurança do estado atual. O ERP não é alterado.'),
    area, det);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-vermelho', onclick: async () => {
      if (!escolhido) { toast('Escolha um backup na lista.', 'info'); return; }
      const conf = await perguntar(`Para restaurar ${escolhido}, digite RESTAURAR:`, 'Confirmar restauração', '');
      if (conf === null) return;
      const r = await comEspera(() => chamar<string>('backup:restaurar', escolhido, conf), 'Restaurando... não feche esta janela');
      if (r) { m.fechar(); await alerta(r, 'Backup restaurado'); }
    } }, 'Restaurar'));
}

/** Apaga o movimento do sistema (histórico, acordos, PIX...) mantendo configurações e cadastros. */
async function limparDados(): Promise<void> {
  const d = await comEspera(() => chamar<{ grupos: GrupoLimpeza[]; protegidas: { tabela: string; motivo: string }[] }>('limpeza:previa'), 'Contando os registros...');
  if (!d) return;
  const m = modal('Limpar dados do sistema de cobrança', { largura: 'min(820px, 96vw)' });
  const marcados = new Set<string>();
  const total = h('div', { class: 'total-linha' });
  const atualizar = () => {
    const n = d.grupos.filter((g) => marcados.has(g.id)).reduce((s, g) => s + g.linhas, 0);
    total.textContent = marcados.size ? `${marcados.size} grupo(s) marcado(s) · ${inteiro(n)} registro(s) serão apagados` : 'Marque o que deve ser apagado.';
  };
  const lista = h('div', { class: 'limp-lista' }, d.grupos.map((g) => {
    const c = h('input', { type: 'checkbox' }) as HTMLInputElement;
    c.addEventListener('change', () => { c.checked ? marcados.add(g.id) : marcados.delete(g.id); atualizar(); });
    return h('label', { class: 'limp-item' }, c,
      h('span', null, h('strong', null, g.nome), h('small', null, g.descricao)),
      h('span', { class: 'limp-n' }, `${inteiro(g.linhas)} registro(s)`));
  }));
  m.corpo.append(
    h('div', { class: 'auto-aviso' }, 'Apaga de vez o que for marcado. Antes, o sistema faz um backup completo (dá para voltar em Restaurar um backup). O ERP não é alterado: títulos, clientes e baixas continuam como estão.'),
    lista, total,
    h('div', { class: 'ajuda', style: 'margin-top:10px' }, h('strong', null, 'Nunca são apagados: '), d.protegidas.map((p) => p.motivo).join('; '), '.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-vermelho', onclick: async () => {
      if (!marcados.size) { toast('Marque pelo menos um grupo.', 'info'); return; }
      const nomes = d.grupos.filter((g) => marcados.has(g.id)).map((g) => g.nome).join(', ');
      const conf = await perguntar(`Vão ser apagados: ${nomes}.\n\nPara confirmar, digite LIMPAR:`, 'Confirmar limpeza', '');
      if (conf === null) return;
      const r = await comEspera(() => chamar<string>('limpeza:limpar', [...marcados], conf), 'Fazendo o backup e limpando... não feche esta janela');
      if (r) { m.fechar(); await alerta(r, 'Dados limpos'); }
    } }, 'Limpar'));
  atualizar();
}
