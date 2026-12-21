// Registrar ocorrência de cobrança (antigo frmRegistroV2).
import { iniciarTranscricao, montarTexto, transcricaoLigada, type Transcritor } from './transcricao.js';
import { abrirRoteiro, faixaDoCliente } from './roteiro.js';
import { abrirWhatsApp } from './whatsapp.js';
import { pixNoWhatsApp } from './pix.js';
import { anexarComprovante } from './comprovante.js';
import { abrirEmailTitulo, abrirEmailTodos } from './email.js';
import type { ClientePainel, RegistroOcorrencia, TextoPronto, Titulo } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, campo, comEspera, h, mascaraData, mascaraHora, modal, moeda, selecao, toast, docTela } from '../ui.js';
import { estado } from '../app.js';
import { acordosAtivos, acordosDosDocs, caixaAcordo, nomeParcela, proximasDoAcordo } from './acordoHoje.js';

// marcas dos textos prontos
const MARCA_DATA = '__/__/____';
const MARCA_LIVRE = '______';
const CHAVE_USO = 'cob.textosUsados';

function lerUso(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(CHAVE_USO) ?? '{}') as Record<string, number>; } catch { return {}; }
}
function contarUso(texto: string): void {
  try { const u = lerUso(); u[texto] = (u[texto] ?? 0) + 1; localStorage.setItem(CHAVE_USO, JSON.stringify(u)); } catch { /* sem armazenamento */ }
}
const semAcento = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Caixa de textos prontos: busca, mais usados e a lista por categoria. Clique = usar. */
function caixaTextosProntos(textos: TextoPronto[], usar: (t: string) => void): HTMLElement {
  const busca = h('input', { class: 'campo tp-busca', placeholder: 'Procure um texto pronto (ex.: caixa postal, comprovante, prometeu)...' }) as HTMLInputElement;
  const maisUsados = h('div', { class: 'tp-usados' });
  const lista = h('div', { class: 'tp-lista' });
  const det = h('details', { class: 'tp-det' }, h('summary', null, `Ver todos os textos prontos (${textos.length})`), lista) as HTMLDetailsElement;
  const item = (t: TextoPronto) => h('button', { type: 'button', class: 'tp-item', title: 'Clique para usar este texto', onclick: () => usar(t.texto) }, t.texto);
  const desenharUsados = () => {
    const u = lerUso();
    const top = textos.filter((t) => u[t.texto]).sort((a, b) => u[b.texto] - u[a.texto]).slice(0, 6);
    maisUsados.replaceChildren(...(top.length ? [h('span', { class: 'tp-rot' }, 'Mais usados:'), ...top.map((t) => h('button', { type: 'button', class: 'tp-chip', title: t.texto, onclick: () => usar(t.texto) }, t.texto.length > 48 ? t.texto.slice(0, 46) + '…' : t.texto))] : []));
  };
  let visiveis: TextoPronto[] = textos;
  const desenhar = () => {
    const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
    visiveis = termos.length ? textos.filter((t) => { const a = semAcento(`${t.grupo} ${t.texto}`); return termos.every((x) => a.includes(x)); }) : textos;
    const grupos = new Map<string, TextoPronto[]>();
    for (const t of visiveis) { const g = grupos.get(t.grupo) ?? []; g.push(t); grupos.set(t.grupo, g); }
    lista.replaceChildren(...(visiveis.length
      ? [...grupos].map(([g, ts]) => h('div', { class: 'tp-grupo' }, h('div', { class: 'tp-grupo-nome' }, g), ...ts.map(item)))
      : [h('div', { class: 'cinza' }, 'Nenhum texto pronto com essas palavras.')]));
    if (termos.length) det.open = true;
  };
  busca.addEventListener('input', desenhar);
  busca.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const q = semAcento(busca.value.trim()); const melhor = visiveis.find((t) => semAcento(t.texto).startsWith(q)) ?? visiveis.find((t) => semAcento(t.texto).includes(q)) ?? visiveis[0]; if (melhor && q) { usar(melhor.texto); busca.value = ''; desenhar(); det.open = false; } }
  });
  desenharUsados(); desenhar();
  // "Mais usados" fica oculto (pedido do supervisor): só a busca e a lista completa
  const caixa = h('div', { class: 'textos-prontos' }, busca, det);
  (caixa as HTMLElement & { aoUsar?: () => void }).aoUsar = desenharUsados;
  return caixa;
}


/** Lista de "Resultado de contato" própria (a lista nativa do navegador não mostrava barra de rolagem):
 *  abre ao clicar/digitar, filtra por número ou palavra, rola com o mouse/barra e escolhe com Enter ou clique. */
export function comboResultados(entrada: HTMLInputElement, opcoes: string[], ehResPromessa: (v: string) => boolean): HTMLElement {
  const sem = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const caixa = h('div', { class: 'res-combo' });
  const seta = h('button', { type: 'button', class: 'res-seta', tabindex: -1, title: 'Ver todos os resultados' }, '▾');
  const pop = h('div', { class: 'res-lista', role: 'listbox' });
  pop.hidden = true;
  entrada.parentNode?.insertBefore(caixa, entrada);
  caixa.append(entrada, seta, pop);
  let itens: HTMLElement[] = [];
  let vis: string[] = [];
  let ativo = -1;
  const escolher = (v: string) => {
    entrada.value = v; fechar();
    entrada.dispatchEvent(new Event('input', { bubbles: true }));
    entrada.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const marcar = (i: number) => {
    itens[ativo]?.classList.remove('ativo');
    ativo = Math.max(0, Math.min(i, itens.length - 1));
    itens[ativo]?.classList.add('ativo');
    itens[ativo]?.scrollIntoView({ block: 'nearest' });
  };
  const posicionar = () => {
    const r = entrada.getBoundingClientRect();
    const baixo = window.innerHeight - r.bottom - 8, cima = r.top - 8;
    const emCima = baixo < 200 && cima > baixo;
    pop.style.left = `${r.left}px`; pop.style.width = `${r.width}px`;
    pop.style.maxHeight = `${Math.min(340, emCima ? cima : baixo)}px`;
    pop.style.top = emCima ? '' : `${r.bottom + 2}px`;
    pop.style.bottom = emCima ? `${window.innerHeight - r.top + 2}px` : '';
  };
  const montar = (filtrar: boolean) => {
    const termos = filtrar ? sem(entrada.value).split(/\s+/).filter(Boolean) : [];
    vis = opcoes.filter((o) => termos.every((t) => sem(o).includes(t)));
    itens = vis.map((o) => h('div', { class: 'res-item', role: 'option', onmousedown: (e: MouseEvent) => { e.preventDefault(); escolher(o); } },
      h('span', null, o), ehResPromessa(o) ? h('small', null, '★ conta em Promessas') : null));
    pop.replaceChildren(...(itens.length ? itens : [h('div', { class: 'res-vazio' }, 'Nenhum resultado com esse texto')]));
    ativo = -1;
    if (termos.length && itens.length) marcar(0);
  };
  const abrir = (filtrar: boolean) => { montar(filtrar); pop.hidden = false; posicionar(); };
  const fechar = () => { pop.hidden = true; };
  // não abre sozinho ao focar (a janela já abre com o cursor aqui): só ao clicar, digitar ou seta ↓
  entrada.addEventListener('click', () => { if (pop.hidden) abrir(false); });
  entrada.addEventListener('input', (e) => { if (e.isTrusted) abrir(true); });
  entrada.addEventListener('blur', () => setTimeout(fechar, 120));
  seta.addEventListener('mousedown', (e) => { e.preventDefault(); if (pop.hidden) { entrada.focus(); abrir(false); } else fechar(); });
  entrada.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (pop.hidden) abrir(false); marcar(ativo + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(ativo - 1); }
    else if (e.key === 'Enter' && !e.ctrlKey && !pop.hidden && ativo >= 0) { e.preventDefault(); escolher(vis[ativo]); }
    else if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); fechar(); }
    else if (e.key === 'Tab') fechar();
  });
  // rolar a janela do registro com a lista aberta: acompanha o campo
  document.addEventListener('scroll', () => { if (!pop.hidden) posicionar(); }, true);
  window.addEventListener('resize', () => { if (!pop.hidden) posicionar(); });
  return caixa;
}

export const MSG_FORA_DA_TAREFA = 'Não é possível registrar a cobrança desse cliente, pois o cliente está na lista de tarefa.\n\nAcesse a lista de tarefa (card "Minhas tarefas" ligado, em rosa) para registrar.';

export async function abrirRegistro(c: ClientePainel, tits: Titulo | Titulo[], situacoes: string[], aoGravar: () => void, opcoes: { viaTarefa?: boolean } = {}): Promise<void> {
  // cliente da tarefa do próprio operador: só registra pela lista "Minhas tarefas" (é o que conta como tarefa concluída)
  // exceção: título aberto pelo "Agendados para hoje" (cumprir/reagendar o agendamento)
  const eu = (estado.sessao?.nome ?? '').trim().toUpperCase();
  const viaAgenda = (Array.isArray(tits) ? tits : [tits]).every((x) => x.horaAgendada !== undefined);
  // com um operador só (padrão Lista do dia) a trava fica desligada: registra por qualquer lista
  if (estado.travaTarefa && !opcoes.viaTarefa && !viaAgenda && eu && (c.tarefaCom ?? '').trim().toUpperCase() === eu) {
    await alerta(MSG_FORA_DA_TAREFA, 'Cliente na lista de tarefa');
    return;
  }
  const titulosReg = Array.isArray(tits) ? tits : [tits];
  const t = titulosReg[0];
  const varios = titulosReg.length > 1;
  // sempre busca a lista atual do cadastro (pode ter mudado na supervisão)
  const [resultados, marcas, textos] = await comEspera(() => Promise.all([
    chamar<string[]>('painel:resultados'),
    chamar<{ situacoes: Record<string, string>; promessa: string[] }>('painel:marcasRegistro').catch(() => null),
    chamar<TextoPronto[]>('textos:lista').catch(() => [] as TextoPronto[]),
  ])) ?? [[], null, []];
  const gruposSit = marcas?.situacoes ?? {};
  const codPromessa = new Set(marcas?.promessa ?? []);
  const ROT: Record<string, string> = { PROMESSA: 'Promessas', NEGOCIACAO: 'Em negociação', ACORDO: 'Acordo' };
  const grupoSit = (v: string) => { const m = /\(([^()]+)\)\s*$/.exec(v.trim()); return m ? gruposSit[m[1].trim().toUpperCase()] ?? '' : ''; };
  const ehResPromessa = (v: string) => { const t = v.trim(); const c = /^\d\d/.test(t) ? t.slice(0, 2) : /^\d$/.test(t) ? '0' + t : ''; return !!c && codPromessa.has(c); };

  const m = modal(varios ? `Registrar cobrança em ${titulosReg.length} títulos` : 'Registrar cobrança', { largura: '760px' });
  const ro = (v: string) => h('input', { class: 'campo', value: v, readOnly: true });

  const obs = h('textarea', { class: 'campo', rows: 3, placeholder: 'Descreva a ocorrência (mínimo 20 caracteres)' });
  const contador = h('div', { class: 'ajuda' }, '0 de 20 caracteres');
  obs.addEventListener('input', () => {
    const n = obs.value.replace(/[\r\n]+/g, ' ').trim().length;
    contador.textContent = n >= 20 ? `${n} caracteres` : `${n} de 20 caracteres (faltam ${20 - n})`;
    contador.className = n >= 20 ? 'ajuda ok' : n > 0 ? 'ajuda falta' : 'ajuda';
  });
  obs.addEventListener('blur', () => { obs.value = obs.value.toUpperCase(); });

  // 🎤 transcrever a ligação (só aparece com a transcrição ligada pelo supervisor)
  const caixaMic = h('div', { class: 'mic-linha' });
  const caixaResumo = h('div', { class: 'reg-resumo', hidden: true });
  let transcritor: Transcritor | null = null;
  let conversa = '';          // texto completo da ligação (vai para a Qualidade das ligações ao salvar)
  let segundosLig = 0;
  let resumoUsado = '';
  let antesDaConversa = '';
  let tRelogio: number | undefined;
  void transcricaoLigada().then((ligada) => {
    if (!ligada) return;
    const relogio = h('span', { class: 'mic-tempo' });
    const btMic = h('button', { class: 'btn btn-mic', type: 'button', title: 'Escreve a conversa na Observação com o nome de quem falou. Só funciona com a ligação pelo computador e fone de ouvido.' }, '🎤 Transcrever ligação');
    const aviso = h('span', { class: 'mic-aviso' }, 'Só com fone de ouvido e ligação pelo computador (pelo celular não funciona).');
    const parar = async () => {
      if (!transcritor) return;
      const t = transcritor; transcritor = null;
      clearInterval(tRelogio);
      btMic.textContent = 'Terminando...'; btMic.setAttribute('disabled', 'true');
      await t.parar();
      btMic.removeAttribute('disabled'); btMic.classList.remove('gravando'); btMic.textContent = '🎤 Transcrever ligação'; relogio.textContent = '';
      aviso.textContent = 'Transcrição terminada. Confira o texto antes de salvar.';
      if (m.fundo.isConnected && conversa.length >= 60) void mostrarResumo();
    };
    // ✨ resumo da conversa para a Observação (com a data prometida, quando houver)
    const mostrarResumo = async () => {
      caixaResumo.hidden = false;
      caixaResumo.replaceChildren(h('span', { class: 'reg-resumo-tit' }, '✨ Resumindo a conversa...'));
      let r: { resumo: string; dataPrometida: string; valorPrometido: number | null; formaPagamento: string } | null = null;
      try { r = await chamar('ia:resumir', conversa, c.nome); } catch { r = null; }
      if (!m.fundo.isConnected) return;
      if (!r || !r.resumo) {
        caixaResumo.replaceChildren(h('span', { class: 'reg-resumo-tit' }, 'Não foi possível resumir agora. A conversa completa ficou na Observação.'),
          h('button', { class: 'btn btn-mini', type: 'button', onclick: () => void mostrarResumo() }, 'Tentar de novo'));
        return;
      }
      const res = r;
      const extra = [res.dataPrometida ? `data prometida ${res.dataPrometida}` : '', res.valorPrometido ? `valor ${moeda(res.valorPrometido)}` : '', res.formaPagamento ? res.formaPagamento.toLowerCase() : ''].filter(Boolean).join(' · ');
      const usar = () => {
        resumoUsado = res.resumo.toUpperCase();
        obs.value = [antesDaConversa, resumoUsado].filter(Boolean).join('\n');
        obs.dispatchEvent(new Event('input'));
        if (res.dataPrometida && !data.value) { proxima.value = 'SIM'; data.value = res.dataPrometida; data.dispatchEvent(new Event('input')); }
        caixaResumo.replaceChildren(h('span', { class: 'reg-resumo-tit ok' }, `✓ Resumo na Observação${res.dataPrometida ? ` e data ${res.dataPrometida} na Próxima cobrança` : ''}. A conversa completa fica guardada para o supervisor.`),
          h('button', { class: 'btn btn-mini', type: 'button', onclick: () => { obs.value = [antesDaConversa, conversa].filter(Boolean).join('\n'); obs.dispatchEvent(new Event('input')); resumoUsado = ''; caixaResumo.hidden = true; } }, 'Voltar para a conversa completa'));
      };
      caixaResumo.replaceChildren(
        h('div', { class: 'reg-resumo-tit' }, '✨ Resumo da conversa', extra ? h('small', null, ` · ${extra}`) : null),
        h('div', { class: 'reg-resumo-texto' }, res.resumo),
        h('div', { class: 'reg-resumo-bts' },
          h('button', { class: 'btn btn-verde btn-mini', type: 'button', onclick: usar }, 'Usar o resumo na Observação'),
          h('button', { class: 'btn btn-mini', type: 'button', onclick: () => { caixaResumo.hidden = true; } }, 'Manter a conversa completa')));
    };
    btMic.addEventListener('click', async () => {
      if (transcritor) { await parar(); return; }
      const antes = obs.value.trim();
      antesDaConversa = antes;
      const eu = (estado.sessao?.nome ?? 'OPERADOR').split(' ')[0].toUpperCase();
      const LIGA = new Set(['E', 'DA', 'DE', 'DO', 'DAS', 'DOS', 'LTDA', 'ME', 'EPP', 'EIRELI', '-']);
      const cli = c.nome.toUpperCase().split(/\s+/).filter((w) => !LIGA.has(w)).slice(0, 3).join(' ') || 'CLIENTE';
      btMic.setAttribute('disabled', 'true');
      const iniLig = Date.now();
      transcritor = await iniciarTranscricao(eu, cli, (falas) => {
        conversa = montarTexto(falas);
        segundosLig = Math.round((Date.now() - iniLig) / 1000);
        obs.value = [antes, conversa].filter(Boolean).join('\n');
        obs.dispatchEvent(new Event('input'));
        obs.scrollTop = obs.scrollHeight;
      });
      btMic.removeAttribute('disabled');
      if (!transcritor) return;
      btMic.classList.add('gravando'); btMic.textContent = '⏹ Parar transcrição';
      aviso.textContent = 'Avise o cliente: "esta ligação pode ser gravada para fins de atendimento". O texto aparece a cada ~8 segundos.';
      const ini = Date.now();
      tRelogio = window.setInterval(() => { const sg = Math.floor((Date.now() - ini) / 1000); relogio.textContent = `${String(Math.floor(sg / 60)).padStart(2, '0')}:${String(sg % 60).padStart(2, '0')}`; }, 500);
    });
    m.aoFechar(() => { void parar(); });
    caixaMic.append(btMic, relogio, aviso);
  });

  // enviar ao cliente sem sair do registro: o que foi enviado entra na Observação
  const docsReg = titulosReg.map((x) => x.documento);
  const anotar = (frase: string) => {
    if (obs.value.toUpperCase().includes(frase)) return;
    obs.value = [obs.value.trim(), frase].filter(Boolean).join(obs.value.trim() ? ' ' : '');
    obs.dispatchEvent(new Event('input'));
  };
  const caixaEnviar = h('div', { class: 'reg-enviar' },
    h('span', { class: 'reg-enviar-rot' }, 'Enviar ao cliente agora:'),
    h('button', { class: 'btn btn-mini', type: 'button', title: 'Gera o PIX dos títulos e abre o WhatsApp com a mensagem e o código copia e cola',
      onclick: () => void pixNoWhatsApp(c, docsReg, (v) => anotar(`ENVIADO PIX DE ${moeda(v)} POR WHATSAPP.`)) }, '⚡ PIX no WhatsApp'),
    h('button', { class: 'btn btn-mini', type: 'button', title: 'Mensagem de cobrança com os títulos (2ª via) pelo WhatsApp',
      onclick: () => void abrirWhatsApp(c, docsReg, undefined, () => anotar('ENVIADA COBRANÇA POR WHATSAPP.')) }, '💬 WhatsApp'),
    h('button', { class: 'btn btn-mini', type: 'button', title: 'E-mail de cobrança com os títulos (2ª via)',
      onclick: () => void (varios ? abrirEmailTodos(c, (para) => anotar(`ENVIADO E-MAIL DE COBRANÇA PARA ${para.toUpperCase()}.`)) : abrirEmailTitulo(c, t.documento, (para) => anotar(`ENVIADO E-MAIL DE COBRANÇA PARA ${para.toUpperCase()}.`))) }, '✉ E-mail'),
    h('button', { class: 'btn btn-mini btn-comp', type: 'button', title: 'O cliente pagou: anexe o comprovante ou informe que conferiu no extrato. A ocorrência já fica registrada no histórico (não precisa salvar este registro) e os títulos vão para a lista Pagos, aguardando baixa',
      // o "Já pagou" grava a ocorrência sozinho: este registro fecha, para não sair a mesma ocorrência duas vezes
      onclick: () => void anexarComprovante(c, docsReg, (_msg, _v, _ext, info) => {
        const resto = titulosReg.filter((x) => !(info?.documentos ?? []).includes(x.documento)).length;
        toast(resto ? `Ocorrência do pagamento registrada no histórico. ${resto === 1 ? 'O outro título continua' : `Os outros ${resto} títulos continuam`} na fila para registrar.` : 'Ocorrência do pagamento registrada no histórico.', 'ok', 7000);
        m.fechar(); aoGravar();
      }) }, '✓ Já pagou (comprovante ou extrato)'));

  const resultado = h('input', { class: 'campo res-entrada', autocomplete: 'off', placeholder: 'Digite para filtrar (ex.: 25, atendido, whatsapp...)' });
  const lista = comboResultados(resultado, resultados ?? [], ehResPromessa);

  const proxima = selecao(['SIM', 'NÃO'], '', '');
  const data = h('input', { class: 'campo', placeholder: 'dd/mm/aaaa', maxlength: 10, title: 'Data prevista' });
  const hora = h('input', { class: 'campo', placeholder: 'hora', maxlength: 5, title: 'Hora (opcional)' });
  mascaraData(data);
  mascaraHora(hora);
  const travar = () => {
    const nao = proxima.value === 'NÃO';
    data.disabled = nao; hora.disabled = nao;
    if (nao) { data.value = ''; hora.value = ''; }
  };
  proxima.addEventListener('change', travar);

  // próxima cobrança em um clique: escolher a data já marca SIM; "Sem retorno" marca NÃO
  const fmt = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const diasUteis = (n: number) => { const d = new Date(); let k = 0; while (k < n) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) k++; } return d; };
  const botoesProx = h('div', { class: 'reg-chips' });
  const marcarProx = (bt: HTMLElement | null) => botoesProx.querySelectorAll('.reg-chip').forEach((b) => b.classList.toggle('ativo', b === bt));
  const opcaoProx = (rot: string, dica: string, fn: () => void) => {
    const b = h('button', { type: 'button', class: 'reg-chip', title: dica }, rot);
    b.addEventListener('click', () => { fn(); marcarProx(b); atualizarEfeitoDepois(); });
    return b;
  };
  const definirData = (d: Date) => { proxima.value = 'SIM'; travar(); data.value = fmt(d); data.dispatchEvent(new Event('input')); };
  botoesProx.append(
    opcaoProx('Amanhã', 'Próximo dia útil', () => definirData(diasUteis(1))),
    opcaoProx('+2 dias', '2 dias úteis', () => definirData(diasUteis(2))),
    opcaoProx('+7 dias', 'Daqui a uma semana', () => { const d = new Date(); d.setDate(d.getDate() + 7); definirData(d); }),
    opcaoProx('Escolher data', 'Digite a data ao lado', () => { proxima.value = 'SIM'; travar(); data.focus(); }),
    opcaoProx('Sem retorno', 'Não precisa voltar a cobrar (Próxima cobrança = NÃO)', () => { proxima.value = 'NÃO'; travar(); }));
  let atualizarEfeitoDepois = () => {};

  // texto pronto: entra no fim da Observação; data prevista e valor já preenchidos
  const valorTela = moeda(titulosReg.reduce((a, x) => a + x.valorAtual, 0));
  const usarTexto = (modelo: string) => {
    let t = modelo.replace(/\{valor\}/gi, valorTela);
    if (data.value.length === 10) t = t.split(MARCA_DATA).join(data.value);
    const antes = obs.value.trim();
    obs.value = antes ? `${antes}${/[.!?]$/.test(antes) ? '' : '.'} ${t}` : t;
    obs.dispatchEvent(new Event('input'));
    contarUso(modelo);
    (caixaTp as HTMLElement & { aoUsar?: () => void }).aoUsar?.();
    if (t.includes(MARCA_DATA) && proxima.value !== 'SIM') { proxima.value = 'SIM'; travar(); proxima.dispatchEvent(new Event('change')); }
    const i = obs.value.indexOf(MARCA_LIVRE);
    if (i >= 0) { obs.focus(); obs.setSelectionRange(i, i + MARCA_LIVRE.length); }
    else if (obs.value.includes(MARCA_DATA)) data.focus();
    else obs.focus();
  };
  const caixaTp = textos?.length ? caixaTextosProntos(textos, usarTexto) : h('span');
  // a data digitada depois completa a data do texto
  data.addEventListener('input', () => { if (data.value && proxima.value !== 'SIM') { proxima.value = 'SIM'; travar(); } });
  data.addEventListener('input', () => { if (data.value.length === 10 && obs.value.includes(MARCA_DATA)) { obs.value = obs.value.split(MARCA_DATA).join(data.value); obs.dispatchEvent(new Event('input')); } });

  const situacao = selecao(situacoes, '', 'Selecione...');
  const SUG = 'cobranca.sugestaoResultado';
  const lerSug = (): Record<string, { situacao: string; proxima: string }> => { try { return JSON.parse(localStorage.getItem(SUG) ?? '{}'); } catch { return {}; } };
  const USO_RES = 'cobranca.usoResultado';
  const lerUsoRes = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(USO_RES) ?? '{}'); } catch { return {}; } };
  const chipsRes = h('div', { class: 'reg-chips' });
  const rapidos = (() => {
    const u = lerUsoRes();
    const todos = resultados ?? [];
    const top = [...todos].filter((r) => u[r]).sort((a, b) => u[b] - u[a]);
    for (const r of todos) if (top.length < 5 && !top.includes(r)) top.push(r);
    return top.slice(0, 5);
  })();
  const aplicarResultado = (v: string) => {
    chipsRes.querySelectorAll('.reg-chip').forEach((b) => b.classList.toggle('ativo', (b as HTMLElement).dataset.v === v));
    const sg = lerSug()[v];
    if (sg && !situacao.value && Array.from(situacao.options).some((o) => o.value === sg.situacao && !o.disabled)) situacao.value = sg.situacao;
    if (sg?.proxima === 'NÃO' && !proxima.value) { proxima.value = 'NÃO'; travar(); }
    situacao.dispatchEvent(new Event('change'));
  };
  for (const r of rapidos) {
    chipsRes.appendChild(h('button', { type: 'button', class: 'reg-chip', 'data-v': r, title: r, onclick: () => { resultado.value = r; aplicarResultado(r); obs.focus(); } }, r.replace(/^\d+\s*[-–.]\s*/, '')));
  }
  resultado.addEventListener('change', () => aplicarResultado(resultado.value.trim()));
  for (const o of Array.from(situacao.options)) {
    const g = o.value ? grupoSit(o.value) : '';
    if (g === 'ACORDO') { o.textContent = `${o.value}   (use o botão Simular acordo)`; o.disabled = true; }
    else if (g) o.textContent = `${o.value}   ★ conta em ${ROT[g]}`;
  }
  const legenda = h('div', { class: 'ajuda' }, '★ = alimenta os cards (Promessas, Em negociação). Acordo novo só pelo botão "Simular acordo"; título que já está em acordo pode manter a situação de acordo.');
  const efeito = h('div', { class: 'efeito-registro' });
  const atualizarEfeito = () => {
    const g = situacao.value ? grupoSit(situacao.value) : '';
    const prom = ehResPromessa(resultado.value) || g === 'PROMESSA';
    const itens: string[] = [];
    if (prom) itens.push('Promessas');
    if (g === 'NEGOCIACAO' || g === 'ACORDO') itens.push(ROT[g]);
    efeito.replaceChildren();
    efeito.className = 'efeito-registro';
    if (!itens.length) return;
    efeito.classList.add('ativo');
    efeito.append(h('b', {}, `Este registro conta em: ${itens.join(' e ')}.`));
    if (prom && (proxima.value !== 'SIM' || !data.value)) {
      efeito.classList.add('alerta');
      efeito.append(h('div', {}, 'Para contar como promessa, escolha a data em Próxima cobrança (é a data prometida).'));
    }
  };
  for (const el of [situacao, resultado, proxima, data]) { el.addEventListener('change', atualizarEfeito); el.addEventListener('input', atualizarEfeito); }
  atualizarEfeitoDepois = atualizarEfeito;
  const msg = h('div', { class: 'erro-texto' });

  // título de acordo: mostra o que cobrar e libera a situação de acordo (acompanhamento do acordo)
  const lugarAcordo = h('div');
  let emAcordo = false;
  void acordosAtivos(c.codigo, true).then((lista) => {
    const doTitulo = acordosDosDocs(lista, titulosReg.map((x) => x.documento));
    emAcordo = doTitulo.length > 0 && titulosReg.every((x) => doTitulo.some((a) => a.documentos.some((d) => d.trim().toUpperCase() === x.documento.trim().toUpperCase())));
    for (const a of doTitulo) {
      const caixa = caixaAcordo(a);
      const { agora, depois } = proximasDoAcordo(a);
      const prox = agora && agora.status === 'A VENCER' ? agora : depois;
      if (prox) caixa.appendChild(h('div', { class: 'mt' }, `Não precisa agendar: ${nomeParcela(a, prox)} aparece sozinha em "Acordos agendados" no dia ${prox.vencimento}.`));
      lugarAcordo.appendChild(caixa);
    }
    if (emAcordo) {
      for (const o of Array.from(situacao.options)) {
        if (o.value && grupoSit(o.value) === 'ACORDO') { o.disabled = false; o.textContent = `${o.value}   ★ acompanhamento do acordo`; }
      }
    }
  });

  const totalTela = moeda(titulosReg.reduce((a, x) => a + x.valorAtual, 0));
  m.corpo.append(
    // cabeçalho compacto: quem e o quê (antes eram 6 caixas cinza)
    h('div', { class: 'reg-cab' },
      h('div', { class: 'reg-cab-l1' }, h('strong', null, c.nome), h('span', null, `cód. ${c.codigo}`)),
      h('div', { class: 'reg-cab-l2' },
        varios
          ? h('span', null, `${titulosReg.length} títulos: ${titulosReg.map((x) => `${docTela(x.documento)}${x.base ? ` (${x.base})` : ''}`).join(', ')}`)
          : h('span', null, `${docTela(t.documento)}${t.base ? ` (${t.base})` : ''} · parcela ${t.parcela} · vendedor ${t.vendedor}`),
        h('strong', { class: 'reg-cab-valor' }, totalTela))),
    varios ? h('div', { class: 'ajuda' }, 'O mesmo registro vai para cada título (um lançamento por título no histórico).') : h('span'),
    lugarAcordo,
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '1. Resultado de contato'), lista),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '2. Situação'), situacao, legenda, efeito),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '3. Observação'), h('div', { class: 'reg-obs' }, caixaTp, caixaMic, caixaResumo, obs, h('div', { class: 'reg-obs-pe' }, contador, caixaEnviar))),
    h('div', { class: 'reg-secao' }, h('span', { class: 'reg-rot' }, '4. Próxima cobrança'),
      h('div', { class: 'reg-prox' }, botoesProx, data, hora, h('span', { class: 'reg-oculto' }, proxima))),
    msg,
  );

  const salvar = h('button', { class: 'btn btn-verde' }, 'SALVAR');
  salvar.addEventListener('click', async () => {
    msg.textContent = '';
    const n = obs.value.replace(/[\r\n]+/g, ' ').trim().length;
    if (obs.value.includes(MARCA_LIVRE)) { msg.textContent = `Complete o ${MARCA_LIVRE} do texto pronto (nome, telefone, valor...).`; const i = obs.value.indexOf(MARCA_LIVRE); obs.focus(); obs.setSelectionRange(i, i + MARCA_LIVRE.length); return; }
    if (obs.value.includes(MARCA_DATA)) { msg.textContent = 'Informe a Data prevista: ela completa a data do texto pronto.'; data.focus(); return; }
    if (n < 20) { msg.textContent = `A descrição da ocorrência precisa ter no mínimo 20 caracteres. Digitados: ${n} | Faltam: ${20 - n}`; obs.focus(); return; }
    if (!situacao.value) { msg.textContent = 'Selecione a Situação na lista antes de gravar.'; situacao.focus(); return; }
    if (grupoSit(situacao.value) === 'ACORDO' && !emAcordo) { msg.textContent = 'Situação de acordo só pelo botão "Simular acordo".'; situacao.focus(); return; }
    const reg: RegistroOcorrencia = {
      codigo: c.codigo, nome: c.nome, documento: t.documento, valor: moeda(t.valorAtual), vendedor: t.vendedor,
      parcela: String(t.parcela), observacao: obs.value.toUpperCase(), resultadoContato: resultado.value.trim(),
      proxima: proxima.value as RegistroOcorrencia['proxima'], dataPrevista: data.value, horaPrevista: hora.value, situacao: situacao.value,
    };
    salvar.disabled = true;
    reg.vencimento = t.vencimento;
    reg.viaTarefa = !!opcoes.viaTarefa;
    reg.viaAgendados = titulosReg.every((x) => x.horaAgendada !== undefined);
    const r = await comEspera(() => (varios
      ? chamar<string>('reg:registrarVarios', reg, titulosReg.map((x) => ({ documento: x.documento, valor: moeda(x.valorAtual), vendedor: x.vendedor, parcela: String(x.parcela), vencimento: x.vencimento })))
      : chamar<string>('reg:registrar', reg)), 'Gravando...');
    salvar.disabled = false;
    if (r) {
      try {
        const rv = resultado.value.trim();
        if (rv) {
          const sg = lerSug(); sg[rv] = { situacao: situacao.value, proxima: proxima.value }; localStorage.setItem(SUG, JSON.stringify(sg));
          const u = lerUsoRes(); u[rv] = (u[rv] ?? 0) + 1; localStorage.setItem(USO_RES, JSON.stringify(u));
        }
      } catch { /* sem armazenamento */ }
      // a conversa transcrita vai para a Qualidade das ligações (avaliada em segundo plano)
      if (conversa.length >= 60) {
        void chamar('qual:guardar', { codigo: c.codigo, cliente: c.nome, documento: t.documento, faixa: faixaDoCliente(c), segundos: segundosLig, texto: conversa, resumo: resumoUsado }).catch(() => undefined);
      }
      toast(r, 'ok'); m.fechar(); aoGravar();
    }
  });
  m.rodape.append(h('button', { class: 'btn', title: 'Roteiro da ligação para a faixa de atraso deste cliente', onclick: () => void abrirRoteiro(c) }, '📋 Como abordar'), h('span', { class: 'espaco' }),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'CANCELAR'), salvar);
  salvar.title = 'Ctrl+Enter também salva';
  m.fundo.addEventListener('keydown', (e) => { const k = e as KeyboardEvent; if (k.key === 'Enter' && k.ctrlKey) { k.preventDefault(); salvar.click(); } });
  setTimeout(() => resultado.focus(), 60);
}
