// Parallello — processo principal.
//
// Uma ou mais janelas, cada uma com a barra do Parallello (login, tela inicial e abas) e, abaixo dela,
// a tela de cada sistema aberto nela, num WebContentsView próprio (isolada, com o seu preload).
// As janelas são independentes (cada uma com as suas abas) e dividem o mesmo login.
// O processo principal de cada sistema roda aqui dentro, com IPC só dele (ver roteador.js).
//
// Login único: quem entra no Parallello é o mesmo usuário em todos os sistemas (sessao.js).
// Conexão única: o cadastro das conexões com o banco é um só (src/compartilhado/conexoes.ts).
import { app, BrowserWindow, WebContentsView, Menu, ipcMain, shell, session } from 'electron';
import fs from 'fs';
import path from 'path';
import { CATALOGO } from '../modulos/catalogo.js';
import { FABRICAS } from './modulos.js';
import { ipcDoModulo, vincularTela, desvincularTela, moduloDaTela } from './roteador.js';
import { migrarSePreciso } from './migracao.js';
import { criarAtualizacao } from './atualizacao.js';
import { criarSessao } from './sessao.js';
import { ehSenhaMaster } from '../compartilhado/master.js';
import * as conexoesCentrais from '../compartilhado/conexoes';
import * as nuvem from './nuvem.js';
import { criarServidorPai } from './servidorPai.js';
import * as bancoSql from '../modulos/gerar-pre-venda/main/db';

const ALTURA_BARRA = 48;
const DEV_URL = process.env.PARALLELLO_DEV_URL || '';
const PASTA_OUT = path.join(__dirname, '..'); // out/
const PASTA_RENDERER = path.join(PASTA_OUT, 'renderer');
const PASTA_PRELOAD = path.join(PASTA_OUT, 'preload');

// Datas no formato brasileiro (DD/MM/AAAA) nos campos de data de todos os sistemas.
app.commandLine.appendSwitch('lang', 'pt-BR');

// Pasta fixa e sem acento para os dados (todos os sistemas ficam em %APPDATA%\Parallello\modulos\<id>).
app.setPath('userData', process.env.PARALLELLO_USERDATA || path.join(app.getPath('appData'), 'Parallello'));
const pastaModulos = () => path.join(app.getPath('userData'), 'modulos');

const janelas = new Map(); // id da barra (webContents) -> janela do Parallello (ver novaJanelaEstado)
const ativos = new Map(); // id -> { instancia, erro } (processo principal do módulo, criado uma vez para todas as janelas)
let tema = 'claro'; // tema do Parallello, aplicado também nas telas dos sistemas
let atualizacao = null;
let sessao = null;
let ultimaAtividade = Date.now(); // tela sem uso: encerra a sessão depois do tempo da Configuração geral
let avisouInatividade = false;

/** Estado de uma janela: as abas dela, a que está na frente e o que está abrindo. */
function novaJanelaEstado(win) {
  return {
    win,
    abas: new Map(), // id da aba -> WebContentsView ("cobranca", e "cobranca~2", "cobranca~3"... nas outras abas do mesmo sistema)
    ordem: [], // ids das abas na ordem em que foram abertas
    atual: null, // id do sistema em primeiro plano; null = tela inicial
    cobrindo: false, // a barra mostra uma janela por cima (login, aviso, senha master)
    carregando: new Set(), // sistemas abrindo: a barra mostra o preloader até terminar
  };
}
const todas = () => [...janelas.values()].filter((J) => !J.win.isDestroyed());
const daBarra = (wc) => janelas.get(wc.id) ?? null;
/** Janela onde está a tela (WebContentsView) de um sistema. */
function janelaDaTela(wcId) {
  for (const J of todas()) for (const view of J.abas.values()) if (view.webContents.id === wcId) return J;
  return null;
}
/** Janela em uso: a que tem o foco; senão a última criada. */
function janelaEmUso() {
  const foco = BrowserWindow.getFocusedWindow();
  return todas().find((J) => J.win === foco) ?? todas().at(-1) ?? null;
}
// Várias abas do mesmo sistema: a primeira tem o id do sistema ("cobranca"); as outras, "cobranca~2", "cobranca~3"...
const moduloDaAba = (aba) => String(aba ?? '').split('~')[0];
const abasDoModulo = (J, id) => [...J.abas.keys()].filter((aba) => moduloDaAba(aba) === id);
/** Janela "do sistema": a que tem o foco e o sistema aberto; senão qualquer uma que tenha. */
function janelaDoModulo(id) {
  const J = janelaEmUso();
  if (J && abasDoModulo(J, id).length) return J;
  return todas().find((x) => abasDoModulo(x, id).length) ?? J;
}
/** A tela do sistema na janela: a aba dele que está na frente; senão a primeira. */
function telaDoModulo(J, id) {
  if (!J) return null;
  const aba = moduloDaAba(J.atual) === id ? J.atual : abasDoModulo(J, id)[0];
  return aba ? J.abas.get(aba) ?? null : null;
}
/** O sistema continua aberto em alguma outra aba (desta ou de outra janela)? */
const moduloAbertoEmOutra = (id, J, aba) => todas().some((x) => abasDoModulo(x, id).some((a) => x !== J || a !== aba));

const infoAba = (aba) => CATALOGO.find((x) => x.id === moduloDaAba(aba));

// ---------------- estado para a tela do Parallello ----------------
function estado(J) {
  return {
    versao: app.getVersion(),
    atual: J.atual,
    abas: J.ordem.slice(),
    carregando: [...J.carregando],
    janelas: todas().length,
    erros: Object.fromEntries([...ativos].filter(([, a]) => a.erro).map(([id, a]) => [id, a.erro])),
    atualizacao: atualizacao ? atualizacao.estado() : { tipo: 'parado' },
    sessao: sessao ? sessao.publico() : { logado: false },
  };
}
/** Avisa a barra de uma janela (ou de todas) que algo mudou. */
function avisarMudanca(J) {
  for (const x of J ? [J] : todas()) if (!x.win.isDestroyed()) x.win.webContents.send('parallello:estado', estado(x));
}
function avisarBarras(canal, dados) {
  for (const J of todas()) J.win.webContents.send(canal, dados);
}
function avisarTelas(canal, dados) {
  for (const J of todas()) for (const view of J.abas.values()) if (!view.webContents.isDestroyed()) view.webContents.send(canal, dados);
}

// ---------------- conexão única ----------------
function prepararConexoes() {
  const pasta = app.getPath('userData');
  conexoesCentrais.definirPasta(pasta);
  // As conexões eram do Gerar Pré-Venda: a primeira vez, traz o arquivo dele (com as senhas deste PC).
  const destino = path.join(pasta, 'conexoes.json');
  const doGerar = path.join(pastaModulos(), 'gerar-pre-venda', 'conexoes.json');
  if (!fs.existsSync(destino)) {
    try {
      migrarSePreciso('gerar-pre-venda', path.join(pastaModulos(), 'gerar-pre-venda'), app.getPath('appData'));
      if (fs.existsSync(doGerar)) fs.copyFileSync(doGerar, destino);
    } catch (e) {
      console.error('[parallello] conexões do Gerar Pré-Venda:', e);
    }
  }
}

/** Conexões que os sistemas enxergam: as ativas da empresa atual. */
const conexoesParaModulos = {
  async listar() {
    const emp = sessao?.empresaAtual();
    const todas = await conexoesCentrais.listarPerfis();
    return todas.filter((p) => p.ativo !== false && (emp ? p.empresaId === emp.id : true));
  },
  async senha(id) {
    return (await conexoesCentrais.obterPerfil(id)).senha;
  },
  async obter(id) {
    return conexoesCentrais.obterPerfil(id);
  },
};

// ---------------- processo principal de cada sistema ----------------
function iniciarModulo(id) {
  if (ativos.has(id)) return ativos.get(id);
  const pastaDados = path.join(pastaModulos(), id);
  const registro = { instancia: null, erro: null };
  try {
    migrarSePreciso(id, pastaDados, app.getPath('appData'));
    const criar = FABRICAS[id]();
    registro.instancia = criar({
      id,
      ipc: ipcDoModulo(id),
      pastaDados,
      pastaRecursos: path.join(PASTA_RENDERER, 'modulos', id),
      versao: app.getVersion(),
      // com várias janelas: a que está em uso (diálogos) e a tela do sistema nela (PDF, impressão)
      janela: () => janelaDoModulo(id)?.win ?? null,
      webContents: () => telaDoModulo(janelaDoModulo(id), id)?.webContents ?? null,
      enviar: (canal, ...args) => {
        for (const J of todas()) {
          for (const aba of abasDoModulo(J, id)) {
            const wc = J.abas.get(aba)?.webContents;
            if (wc && !wc.isDestroyed()) wc.send(canal, ...args);
          }
        }
      },
      atualizacao,
      usuario: () => sessao.usuarioParaModulo(),
      conexoes: conexoesParaModulos,
      // se o usuário pode abrir outro sistema (ex.: o card de cobrança na Análise de Crédito)
      podeAbrir: (outro) => sessao.podeAbrir(outro),
      // nuvem do Parallello com a sessão do usuário logado (módulos que guardam dados na nuvem, ex.: Cobrança)
      nuvem: { cliente: () => nuvem.clienteLogado(), token: () => nuvem.token() },
    }) || {};
  } catch (erro) {
    console.error(`[parallello] ${id} não iniciou:`, erro);
    registro.erro = `${erro?.message ?? erro}\n\nPasta de dados: ${pastaDados}`;
  }
  ativos.set(id, registro);
  return registro;
}

// ---------------- tema claro/escuro nas telas dos sistemas ----------------
// A Pesquisa de Relatórios e o Custo Produto/Produção já têm tema escuro próprio: só trocamos o atributo deles. Os outros ganham o
// escuro por um filtro de cor (inverte claro/escuro mantendo os tons). O que já era escuro (menu lateral, botões,
// cabeçalho de tabela, avisos) e as imagens voltam ao normal, para não ficarem claros no tema escuro.
const TEMA_NATIVO = new Set(['pesquisa-relatorios', 'custo-producao']);
// Dentro do Parallello o preloader é o do Parallello: os de cada sistema (e o interruptor de tema próprio) somem.
const CSS_FIXO = {
  'pesquisa-relatorios': '#preloader, #tema-app { display: none !important; }',
  'custo-producao': '.lateral-acoes button[title^="Usar tema"] { display: none !important; }',
};
const CSS_ESCURO = `
html { filter: invert(0.9) hue-rotate(180deg) !important; background: #fff !important; min-height: 100%; }
img, video, canvas, picture, iframe, embed, object, .pl-sem-inverter, .pl-reinverter { filter: invert(1) hue-rotate(180deg) !important; }
.pl-sem-inverter img, .pl-sem-inverter video, .pl-sem-inverter canvas, .pl-sem-inverter picture, .pl-sem-inverter iframe, .pl-sem-inverter .pl-sem-inverter { filter: none !important; }
.pl-reinverter img, .pl-reinverter video, .pl-reinverter canvas, .pl-reinverter picture, .pl-reinverter iframe { filter: invert(1) hue-rotate(180deg) !important; }
/* o filtro cria uma camada própria: sem isto, o menu que abre de dentro de uma barra escura (ex.: trocar a
   conexão no Gerar Pré-Venda) fica por baixo do conteúdo e não recebe o clique */
.pl-camada { position: relative; z-index: var(--pl-z, 5); }
@media print { html, img, video, canvas, picture, iframe, embed, object, .pl-sem-inverter, .pl-reinverter { filter: none !important; } }
`;
// Marca os elementos de fundo escuro (para não inverterem) e acompanha o que a tela desenhar depois.
// Dentro de um marcado, o que for claro (menu suspenso, caixa) é invertido de novo, para ficar escuro também.
// Não marca quem tem janela fixa (modal) dentro: o filtro prenderia a janela dentro do elemento.
const JS_MARCAR_ESCUROS = `(() => {
  if (window.__plMarcar) return window.__plMarcar(true);
  const luz = (cor) => {
    const m = /rgba?\\(([^)]+)\\)/.exec(cor);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(',').map(Number);
    if (a < 0.6) return null;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  const PULAR = new Set(['TD', 'TR', 'TBODY', 'SPAN', 'B', 'I', 'STRONG', 'EM', 'OPTION', 'PATH', 'svg', 'path', 'G', 'g']);
  const CLASSES = ['pl-sem-inverter', 'pl-reinverter', 'pl-camada'];
  let ligado = false, agendado = 0;
  const marcar = () => {
    agendado = 0;
    if (!ligado) return;
    const itens = [], fixos = [];
    for (const el of document.querySelectorAll('body *')) {
      if (PULAR.has(el.tagName)) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' && cs.display !== 'none') fixos.push(el);
      let l = luz(cs.backgroundColor);
      if (l === null && cs.backgroundImage.includes('gradient')) l = luz(cs.backgroundImage); // menu lateral em degradê
      itens.push([el, l, cs]);
    }
    const marcados = [], reinvertidos = [], camadas = new Map();
    const dentro = (lista, el) => lista.some((m) => m !== el && m.contains(el));
    for (const [el, l, cs] of itens) {
      const emReinvertido = dentro(reinvertidos, el);
      const escuro = !emReinvertido && l !== null && l < 0.38 && !dentro(marcados, el) && !fixos.some((f) => f !== el && el.contains(f));
      const claroDentro = !escuro && !emReinvertido && l !== null && l > 0.62 && dentro(marcados, el);
      if (escuro) marcados.push(el);
      if (claroDentro) reinvertidos.push(el);
      el.classList.toggle('pl-sem-inverter', escuro);
      el.classList.toggle('pl-reinverter', claroDentro);
      // camada só para quem está no fluxo normal (fixos/absolutos já têm a sua)
      const noFluxo = el.classList.contains('pl-camada') || ((cs.position === 'static' || cs.position === 'relative') && cs.zIndex === 'auto');
      el.classList.toggle('pl-camada', escuro && noFluxo);
      // a camada sobe até o maior z-index do que abre dentro dela (menu, lista suspensa)
      const zi = parseInt(cs.zIndex, 10);
      if (!escuro && cs.position !== 'static' && zi > 0) {
        const c = el.parentElement && el.parentElement.closest('.pl-camada');
        if (c) camadas.set(c, Math.max(camadas.get(c) || 0, zi));
      }
    }
    for (const c of document.querySelectorAll('.pl-camada')) {
      const z = String(Math.max(5, camadas.get(c) || 0));
      if (c.style.getPropertyValue('--pl-z') !== z) c.style.setProperty('--pl-z', z);
    }
  };
  const obs = new MutationObserver(() => { if (ligado && !agendado) agendado = setTimeout(marcar, 120); });
  window.__plMarcar = (sim) => {
    ligado = sim;
    if (sim) { obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }); marcar(); }
    else { obs.disconnect(); document.querySelectorAll('.pl-camada').forEach((e) => e.style.removeProperty('--pl-z')); for (const c of CLASSES) document.querySelectorAll('.' + c).forEach((e) => e.classList.remove(c)); }
  };
  window.__plMarcar(true);
})()`;
const cssTema = new Map(); // webContents.id -> chave do insertCSS do tema

async function aplicarTemaNaTela(id, view) {
  const wc = view.webContents;
  if (wc.isDestroyed()) return;
  const escuro = tema === 'escuro';
  view.setBackgroundColor(escuro ? '#1a1d21' : infoAba(id)?.fundo ?? '#ffffff');
  try {
    const anterior = cssTema.get(wc.id);
    if (anterior) {
      cssTema.delete(wc.id);
      await wc.removeInsertedCSS(anterior);
    }
    if (TEMA_NATIVO.has(id)) {
      await wc.executeJavaScript(`(() => {
        const d = document.documentElement;
        window.__temaParallello = ${JSON.stringify(tema)};
        d.setAttribute('data-tema', window.__temaParallello);
        if (!window.__observaTema) {
          window.__observaTema = new MutationObserver(() => {
            if (d.getAttribute('data-tema') !== window.__temaParallello) d.setAttribute('data-tema', window.__temaParallello);
          });
          window.__observaTema.observe(d, { attributes: true, attributeFilter: ['data-tema'] });
        }
      })()`);
    } else if (escuro) {
      cssTema.set(wc.id, await wc.insertCSS(CSS_ESCURO));
      await wc.executeJavaScript(JS_MARCAR_ESCUROS);
    } else {
      await wc.executeJavaScript('window.__plMarcar && window.__plMarcar(false)');
    }
  } catch (e) {
    if (!wc.isDestroyed()) console.warn(`[parallello] tema em ${id}:`, e.message);
  }
}
function definirTema(novo) {
  tema = novo === 'escuro' ? 'escuro' : 'claro';
  for (const J of todas()) {
    J.win.setBackgroundColor(tema === 'escuro' ? '#0f161d' : '#e9edf0');
    for (const [aba, view] of J.abas) void aplicarTemaNaTela(moduloDaAba(aba), view);
  }
  return tema;
}

/** Mostra o preloader até a tela carregar (e a animação girar até o fim). */
const TEMPO_MINIMO_PRELOADER = 1500;
function acompanharCarga(J, id, view) {
  J.carregando.add(id);
  const wc = view.webContents;
  const carregou = new Promise((ok) => {
    wc.once('did-finish-load', ok);
    wc.once('did-fail-load', ok);
    setTimeout(ok, 15000); // nunca prende a tela
  });
  const minimo = new Promise((ok) => setTimeout(ok, TEMPO_MINIMO_PRELOADER));
  void Promise.all([carregou, minimo]).then(() => {
    if (!J.carregando.delete(id)) return;
    posicionar(J);
    if (J.atual === id && !J.cobrindo && !wc.isDestroyed()) wc.focus();
    avisarMudanca(J);
  });
}

// ---------------- segurança das telas ----------------
// Permissões do navegador (câmera, microfone, localização...): o Electron libera tudo por padrão.
// Aqui só passa o que os sistemas usam: copiar/colar, tela cheia e, só na Cobrança, o microfone
// (transcrição de ligação). Qualquer outra coisa é negada.
const PERMISSOES_LIVRES = new Set(['clipboard-sanitized-write', 'fullscreen']);
function permitido(wc, permissao, detalhes) {
  if (PERMISSOES_LIVRES.has(permissao)) return true;
  if (permissao === 'media' && wc && moduloDaTela(wc.id) === 'cobranca') {
    const tipos = detalhes?.mediaTypes ?? (detalhes?.mediaType ? [detalhes.mediaType] : []);
    return tipos.every((t) => t === 'audio');
  }
  return false;
}
function protegerSessao() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permissao, responder, detalhes) => responder(permitido(wc, permissao, detalhes)));
  ses.setPermissionCheckHandler((wc, permissao, _origem, detalhes) => permitido(wc, permissao, detalhes));
  // nenhuma tela baixa arquivo sozinha para fora: o download pede onde salvar (padrão do Electron) — e
  // nada de <webview> dentro das telas
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
  });
}

// ---------------- telas (abas) ----------------
function criarAba(J, info, aba = info.id, endereco = '') {
  const dono = info.modulo ?? info.id;
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(PASTA_PRELOAD, `${dono}.js`),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true, // leitor de PDF do Chromium (Manual do usuário da Análise de Crédito)
    },
  });
  view.setBackgroundColor(tema === 'escuro' ? '#1a1d21' : info.fundo);
  const wc = view.webContents;
  vincularTela(wc.id, dono);
  // tema do Parallello: reaplicado a cada carga da página (o CSS injetado não sobrevive a recarregar)
  wc.on('dom-ready', () => {
    cssTema.delete(wc.id);
    if (CSS_FIXO[info.id]) void wc.insertCSS(CSS_FIXO[info.id]).catch(() => {});
    void aplicarTemaNaTela(info.id, view);
  });
  acompanharCarga(J, aba, view);
  wc.setWindowOpenHandler(({ url }) => {
    // sistema com servidor próprio: "nova janela", manual... abrem em outra aba do Parallello, nunca no navegador
    if (origemServidor && url.startsWith(origemServidor)) setImmediate(() => abrirOutraAba(J, dono, url));
    else if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // a tela de um sistema nunca navega para fora dela mesma
  // (sistema com servidor próprio, ex.: Cobrança: pode navegar dentro do endereço dele)
  let origemServidor = '';
  wc.on('will-navigate', (e, url) => {
    if (origemServidor && url.startsWith(origemServidor)) return;
    if (!DEV_URL || !url.startsWith(DEV_URL)) e.preventDefault();
  });
  wc.on('render-process-gone', (_e, detalhes) => {
    if (detalhes.reason !== 'clean-exit' && !wc.isDestroyed()) wc.reload();
  });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' && !app.isPackaged) wc.toggleDevTools();
    // Ctrl+Tab / Ctrl+Shift+Tab: passa para a próxima aba (a tela inicial entra no ciclo)
    if (input.key === 'Tab' && input.control) {
      e.preventDefault();
      alternarAba(J, input.shift ? -1 : 1);
    }
    atalhosDaJanela(e, input);
  });
  wc.on('input-event', (_e, inp) => contarEntrada(wc.id, inp));
  const query = info.query ? '?' + new URLSearchParams(info.query) : '';
  const servidor = ativos.get(dono)?.instancia?.endereco;
  if (typeof servidor === 'function') {
    // sistema web com servidor próprio (Cobrança): a tela é a dele, como num navegador
    // (sem "Electron/" na identificação, a tela não tenta o modo "programa de desktop" dela)
    wc.setUserAgent(wc.getUserAgent().replace(/\s*Electron\/\S+/, '').replace(/\s*parallello\/\S+/i, ''));
    Promise.resolve()
      .then(() => servidor())
      .then((url) => {
        origemServidor = url;
        // cada aba com sessão própria quando o sistema pede (Cobrança: "#outro-usuario"); sem isso,
        // abrir uma aba nova encerrava o login das outras abas do mesmo sistema
        const sufixo = ativos.get(dono)?.instancia?.sufixoAba ?? '';
        if (!wc.isDestroyed()) void wc.loadURL(endereco && endereco.startsWith(url) ? endereco : url + sufixo);
      })
      .catch((erro) => {
        if (wc.isDestroyed()) return;
        const msg = String(erro?.message ?? erro).replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c]);
        void wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
          `<body style="font:15px system-ui;padding:40px;color:#16202b"><h2>${info.nome} não abriu</h2><p>${msg}</p><p>Feche a aba e abra de novo.</p></body>`));
      });
  } else if (DEV_URL && !info.estatico) void wc.loadURL(`${DEV_URL}/${info.pagina}${query}`);
  else void wc.loadFile(path.join(PASTA_RENDERER, info.pagina), info.query ? { query: info.query } : undefined);
  J.win.contentView.addChildView(view);
  return view;
}

function posicionar(J) {
  if (!J || J.win.isDestroyed()) return;
  const [largura, altura] = J.win.getContentSize();
  for (const [id, view] of J.abas) {
    view.setBounds({ x: 0, y: ALTURA_BARRA, width: largura, height: Math.max(0, altura - ALTURA_BARRA) });
    view.setVisible(id === J.atual && !J.cobrindo && !J.carregando.has(id));
  }
}

function mostrar(J, id) {
  if (!J || J.win.isDestroyed()) return;
  J.atual = id && J.abas.has(id) ? id : null;
  posicionar(J);
  if (J.atual && !J.cobrindo && !J.carregando.has(J.atual)) J.abas.get(J.atual)?.webContents.focus();
  else J.win.webContents.focus();
  const m = infoAba(J.atual);
  J.win.setTitle(m ? `${m.nome} — Parallello` : 'Parallello');
  avisarMudanca(J);
}

function abrirAba(J, info, { nova = false, endereco = '' } = {}) {
  const existentes = abasDoModulo(J, info.id);
  // já aberto e sem pedir outra aba: só mostra (a que está na frente, ou a primeira)
  if (existentes.length && !nova) {
    mostrar(J, existentes.includes(J.atual) ? J.atual : existentes[0]);
    return;
  }
  let aba = info.id;
  for (let n = 2; J.abas.has(aba); n++) aba = `${info.id}~${n}`;
  J.abas.set(aba, criarAba(J, info, aba, endereco));
  // a aba nova fica logo depois das outras do mesmo sistema
  const ultima = existentes.length ? J.ordem.lastIndexOf(existentes.at(-1)) : -1;
  if (ultima >= 0) J.ordem.splice(ultima + 1, 0, aba);
  else J.ordem.push(aba);
  mostrar(J, aba);
}

/** Outra aba de um sistema já aberto (ex.: "Nova janela" da Cobrança, abrir o manual). */
function abrirOutraAba(J, id, endereco = '') {
  if (!J || J.win.isDestroyed()) return;
  const r = abrir(J, id, { nova: true, endereco });
  if (r && !r.ok) console.warn('[parallello] outra aba de', id, ':', r.mensagem ?? r.motivo);
}

/** Abre um sistema. Sem login ou sem o módulo liberado, devolve o motivo (a tela mostra a mensagem). */
function abrir(J, id, opcoes = {}) {
  const m = CATALOGO.find((x) => x.id === id);
  if (!m) throw new Error('Sistema desconhecido: ' + id);
  if (!sessao.logado()) return { ok: false, motivo: 'login' };
  if (!sessao.podeAbrir(id)) {
    return {
      ok: false,
      motivo: 'sem-acesso',
      mensagem: `Você não tem acesso ao módulo ${m.nome}. Sem licença para este módulo.`,
    };
  }
  const reg = iniciarModulo(id);
  if (reg.erro) {
    avisarMudanca(J);
    return { ok: false, motivo: 'erro', mensagem: reg.erro };
  }
  abrirAba(J, m, opcoes);
  return { ok: true };
}

function fechar(J, id, { janelaFechando = false } = {}) {
  const view = J.abas.get(id);
  if (!view) return;
  const i = J.ordem.indexOf(id);
  J.ordem = J.ordem.filter((x) => x !== id);
  J.abas.delete(id);
  J.carregando.delete(id);
  cssTema.delete(view.webContents.id);
  desvincularTela(view.webContents.id);
  ultimaPosicao.delete(view.webContents.id);
  if (!J.win.isDestroyed()) J.win.contentView.removeChildView(view);
  if (!view.webContents.isDestroyed()) view.webContents.close();
  // o sistema só "fecha" (limpa o que guarda da tela) quando não está aberto em outra aba ou janela
  if (!moduloAbertoEmOutra(moduloDaAba(id), J, id)) {
    try {
      ativos.get(moduloDaAba(id))?.instancia?.aoFecharAba?.();
    } catch (_) {
      /* ignora */
    }
  }
  if (janelaFechando) return;
  if (J.atual === id) mostrar(J, J.ordem[Math.min(i, J.ordem.length - 1)] ?? null);
  else avisarMudanca(J);
}

function fecharTodas(J) {
  for (const x of J ? [J] : todas()) {
    for (const id of [...x.ordem]) fechar(x, id);
    mostrar(x, null);
  }
}

function alternarAba(J, passo) {
  const ciclo = [null, ...J.ordem];
  const i = ciclo.indexOf(J.atual);
  mostrar(J, ciclo[(i + passo + ciclo.length) % ciclo.length]);
}

/** Atalhos que valem em qualquer tela da janela: Ctrl+N abre outra janela do Parallello. */
function atalhosDaJanela(e, input) {
  if (input.control && !input.shift && !input.alt && String(input.key).toLowerCase() === 'n') {
    e.preventDefault();
    criarJanela();
  }
}

// ---------------- tela sem uso (Configuração geral) ----------------
// Configuração geral do Parallello neste computador (config-geral.json na pasta de dados).
const CONFIG_GERAL_PADRAO = { inatividadeMin: 30 };
const arqConfigGeral = () => path.join(app.getPath('userData'), 'config-geral.json');
function lerConfigGeral() {
  try {
    return { ...CONFIG_GERAL_PADRAO, ...JSON.parse(fs.readFileSync(arqConfigGeral(), 'utf8')) };
  } catch {
    return { ...CONFIG_GERAL_PADRAO };
  }
}
function salvarConfigGeral(d) {
  const min = Math.round(Number(d?.inatividadeMin));
  if (!Number.isFinite(min) || min < 0 || min > 720) throw new Error('Tempo sem uso: de 0 (não encerra) a 720 minutos.');
  const cfg = { ...lerConfigGeral(), inatividadeMin: min };
  fs.mkdirSync(path.dirname(arqConfigGeral()), { recursive: true });
  fs.writeFileSync(arqConfigGeral(), JSON.stringify(cfg, null, 2));
  marcarAtividade();
  return cfg;
}
/** Só conta o que a pessoa fez: o Chromium manda movimentos de mouse "de mentira" quando a tela muda embaixo do cursor. */
const ultimaPosicao = new Map(); // webContents -> "x,y"
function contarEntrada(wcId, inp) {
  if (inp.type === 'mouseEnter' || inp.type === 'mouseLeave') return;
  if (inp.type === 'mouseMove') {
    const pos = `${inp.globalX ?? inp.x},${inp.globalY ?? inp.y}`;
    if (ultimaPosicao.get(wcId) === pos) return;
    const primeira = !ultimaPosicao.has(wcId);
    ultimaPosicao.set(wcId, pos);
    if (primeira) return;
  }
  marcarAtividade();
}
function marcarAtividade() {
  ultimaAtividade = Date.now();
  if (avisouInatividade) {
    avisouInatividade = false;
    avisarBarras('parallello:inatividade', null);
  }
}
const AVISO_ANTES_MS = 60 * 1000; // avisa 1 minuto antes de encerrar
function verificarInatividade() {
  if (!sessao?.logado()) return;
  const minutos = lerConfigGeral().inatividadeMin;
  if (!(minutos > 0)) return;
  const parado = Date.now() - ultimaAtividade;
  const limite = minutos * 60 * 1000;
  if (parado >= limite) {
    avisouInatividade = false;
    avisarBarras('parallello:inatividade', null);
    void sessao.sair().then(() => avisarBarras('parallello:aviso', `Sessão encerrada depois de ${minutos} minuto(s) sem uso. Entre de novo para continuar.`));
  } else if (parado >= limite - AVISO_ANTES_MS && !avisouInatividade) {
    avisouInatividade = true;
    avisarBarras('parallello:inatividade', { encerraEm: Date.now() + (limite - parado), minutos });
  }
}



// ---------------- janelas ----------------
function criarJanela() {
  const anterior = janelaEmUso();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    title: 'Parallello',
    backgroundColor: tema === 'escuro' ? '#0f161d' : '#e9edf0',
    icon: path.join(PASTA_OUT, 'icone.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(PASTA_PRELOAD, 'shell.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const J = novaJanelaEstado(win);
  const wcId = win.webContents.id;
  janelas.set(wcId, J);
  win.once('ready-to-show', () => {
    // a primeira abre maximizada; as outras um pouco deslocadas da anterior, para dar para ver que abriu outra
    if (!anterior) win.maximize();
    else if (!anterior.win.isDestroyed()) {
      const b = anterior.win.getNormalBounds();
      win.setBounds({ x: b.x + 40, y: b.y + 40, width: b.width, height: b.height });
    }
    win.show();
  });
  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) {
    win.on(ev, () => posicionar(J));
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' && !app.isPackaged) win.webContents.toggleDevTools();
    if (input.key === 'Tab' && input.control) {
      e.preventDefault();
      alternarAba(J, input.shift ? -1 : 1);
    }
    atalhosDaJanela(e, input);
  });
  win.webContents.on('input-event', (_e, inp) => contarEntrada(wcId, inp));
  win.on('focus', () => {
    marcarAtividade();
    avisarMudanca(); // as outras janelas sabem quantas estão abertas
  });
  if (DEV_URL) void win.loadURL(`${DEV_URL}/shell/index.html`);
  else void win.loadFile(path.join(PASTA_RENDERER, 'shell', 'index.html'));
  win.on('closed', () => {
    for (const id of [...J.ordem]) fechar(J, id, { janelaFechando: true });
    janelas.delete(wcId);
    avisarMudanca();
  });
  return J;
}

// ---------------- canais da tela do Parallello ----------------
/** Canal da barra do Parallello: recebe a janela de quem chamou. */
function daJanela(fn) {
  return (evento, ...args) => {
    const J = daBarra(evento.sender);
    if (!J) throw new Error('Canal do Parallello.');
    return fn(J, ...args);
  };
}
/** Canal que as telas dos sistemas também podem usar (Gerar Pré-Venda e o painel de configuração). */
function daTela(fn) {
  return (evento, ...args) => {
    const J = daBarra(evento.sender) ?? janelaDaTela(evento.sender.id);
    const modulo = moduloDaTela(evento.sender.id);
    if (!J && !modulo) throw new Error('Canal do Parallello.');
    return fn(...args);
  };
}
/** Canal da barra que não depende de qual janela chamou. */
const canal = (nome, fn) => ipcMain.handle('parallello:' + nome, daJanela((_J, ...args) => fn(...args)));
const canalJanela = (nome, fn) => ipcMain.handle('parallello:' + nome, daJanela(fn));

canalJanela('estado', (J) => estado(J));
canalJanela('abrir', (J, id, opcoes) => abrir(J, id, { nova: !!opcoes?.nova }));
canalJanela('mostrar', (J, id) => mostrar(J, id));
canalJanela('fechar', (J, id) => fechar(J, id));
canalJanela('cobrir', (J, sim) => {
  J.cobrindo = !!sim;
  posicionar(J);
  if (!J.cobrindo && J.atual) J.abas.get(J.atual)?.webContents.focus();
});
canal('novaJanela', () => {
  criarJanela();
  return true;
});
canal('atividade', () => marcarAtividade());
canal('tema', (novo) => definirTema(novo));
canal('atualizacao:verificar', () => atualizacao.verificar());
canal('atualizacao:baixar', () => atualizacao.baixar());
canal('atualizacao:instalar', () => atualizacao.instalar());
canal('abrirPastaDados', () => shell.openPath(app.getPath('userData')));
// Configuração geral (tempo de tela sem uso): qualquer um lê; só altera com a configuração liberada (senha master)
// posters da tela de login (Configuração > Tela de login): vêm da nuvem, com cópia neste computador
// para a tela de login funcionar sem internet
const arqVitrine = () => path.join(app.getPath('userData'), 'vitrine.json');
function lerVitrineLocal() {
  try {
    return JSON.parse(fs.readFileSync(arqVitrine(), 'utf8'));
  } catch {
    return null;
  }
}
function gravarVitrineLocal(lista) {
  try {
    fs.writeFileSync(arqVitrine(), JSON.stringify(lista));
  } catch (e) {
    console.warn('[parallello] posters da tela de login:', e.message);
  }
}
canal('vitrine', async () => {
  try {
    const lista = await Promise.race([nuvem.vitrine(), new Promise((_, nao) => setTimeout(() => nao(new Error('tempo')), 5000))]);
    gravarVitrineLocal(lista);
    return lista;
  } catch {
    return lerVitrineLocal(); // sem internet: a última lista que veio (ou nada = posters padrão)
  }
});
function exigirSuper() {
  sessao.exigirConfig();
  if (!sessao.publico().ehSuper) throw new Error('Só o administrador master altera a tela de login.');
}
canal('vitrine:todos', async () => {
  exigirSuper();
  return nuvem.vitrine({ todos: true });
});
canal('vitrine:salvar', async (lista) => {
  exigirSuper();
  if (!Array.isArray(lista)) throw new Error('Lista inválida.');
  await nuvem.salvarVitrine(lista);
  const ativos = await nuvem.vitrine();
  gravarVitrineLocal(ativos);
  return ativos;
});

// ---------------- Parallello Servidor ("versão pai": senhas das conexões pela rede da empresa) ----------------
const servidorPai = criarServidorPai({
  lerConfig: () => lerConfigGeral(),
  gravarConfig: (cfg) => {
    fs.mkdirSync(path.dirname(arqConfigGeral()), { recursive: true });
    fs.writeFileSync(arqConfigGeral(), JSON.stringify(cfg, null, 2));
  },
  token: () => nuvem.token(),
  conexoes: {
    listar: () => conexoesParaModulos.listar(),
    senha: (id) => conexoesParaModulos.senha(id),
    salvarSenha: (id, senha) => conexoesCentrais.salvarSenha(id, senha),
  },
});
canal('servidorPai:estado', () => servidorPai.estado());
canal('servidorPai:endereco', (endereco) => {
  sessao.exigirConfig();
  servidorPai.definirEndereco(endereco);
  return servidorPai.estado();
});
canal('servidorPai:esquecer', () => {
  sessao.exigirConfig();
  servidorPai.esquecer();
  return servidorPai.estado();
});
canal('servidorPai:buscar', () => servidorPai.completarSenhas({ avisarErro: true }));
canal('servidorPai:enviar', () => {
  sessao.exigirConfig();
  return servidorPai.enviarSenhas();
});
canal('servidorPai:ligar', () => {
  sessao.exigirConfig();
  return servidorPai.ligarAqui();
});
canal('servidorPai:desligar', () => {
  sessao.exigirConfig();
  return servidorPai.desligarAqui();
});

canal('config:geral', () => lerConfigGeral());
canal('config:geral:salvar', (d) => {
  sessao.exigirConfig();
  return salvarConfigGeral(d);
});

// login e usuários
canal('entrar', (usuario, senha) => sessao.entrar(usuario, senha));
canal('sair', () => sessao.sair());
canal('atualizarSessao', () => sessao.atualizar());
canal('meusModulos', (modulos) => sessao.definirMeusModulos(modulos));

// ---------------- configuração do Parallello (Ctrl+Shift+B + senha master) ----------------
canal('config:abrir', (senha) => sessao.liberarConfig(senha));
canal('config:fechar', () => sessao.fecharConfig());

// usuários e permissões
canal('config:usuarios', () => sessao.listarUsuarios());
canal('config:usuarios:modulos', (id, modulos) => sessao.definirModulos(id, modulos));
canal('config:usuarios:criar', (dados) => sessao.criarUsuario(dados));
canal('config:usuarios:alterar', (id, dados) => sessao.alterarUsuario(id, dados));
canal('config:usuarios:senha', (id, senha) => sessao.trocarSenha(id, senha));

// empresas (super administrador)
canal('config:empresas', () => sessao.naConfig(() => nuvem.resumoEmpresas(), { soSuper: true }));
canal('config:empresas:criar', (d) => sessao.naConfig(async () => {
  const id = await nuvem.criarEmpresa(d);
  if (d.retencao_meses) await nuvem.alterarEmpresa(id, { retencao_meses: d.retencao_meses });
  await sessao.carregarEmpresas();
  return id;
}, { soSuper: true }));
canal('config:empresas:alterar', (id, d) => sessao.naConfig(async () => {
  await nuvem.alterarEmpresa(id, d);
  await sessao.carregarEmpresas();
}, { soSuper: true }));
canal('config:empresas:modulos', (id, modulos) => sessao.definirModulosEmpresa(id, modulos));

// cobrança da licença (super administrador)
const cobranca = (fn) => (...a) => sessao.naConfig(() => fn(...a), { soSuper: true });
canal('config:cobranca:config', cobranca(() => nuvem.configCobranca()));
canal('config:cobranca:salvarConfig', cobranca((d) => nuvem.salvarConfigCobranca(d)));
canal('config:cobranca:empresas', cobranca(() => nuvem.empresasCobranca()));
canal('config:cobranca:licenca', cobranca((id, d) => nuvem.alterarLicenca(id, d)));
canal('config:cobranca:pagamentos', cobranca((id) => nuvem.pagamentos(id)));
canal('config:cobranca:pagar', cobranca((d) => nuvem.registrarPagamento(d)));
canal('config:cobranca:estornar', cobranca((id) => nuvem.estornarPagamento(id)));

// eventos do sistema
canal('config:eventos', (filtro) => sessao.naConfig(() => nuvem.eventos({ ...filtro, empresaId: filtro?.todasEmpresas ? null : sessao.empresaAtual()?.id })));

// conexão única com o banco
const paraNuvem = ({ temSenha, atualizadoEm, ...dados }) => dados; // eslint-disable-line no-unused-vars
canal('config:conexoes', async () => {
  sessao.exigirConfig();
  await sessao.sincronizarConexoes();
  const emp = sessao.empresaAtual();
  const todas = await conexoesCentrais.listarPerfis();
  return {
    empresa: emp,
    nuvem: sessao.temNuvem(),
    perfis: todas.filter((p) => (emp ? p.empresaId === emp.id : !p.empresaId)),
    locais: emp ? todas.filter((p) => !p.empresaId) : [],
    nativo: bancoSql.nativoDisponivel(),
  };
});
canal('config:conexoes:salvar', async (perfil, senha, opcoes) => {
  sessao.exigirConfig();
  const emp = sessao.empresaAtual();
  if (emp && !sessao.temNuvem()) throw new Error('Sem internet: o cadastro da conexão é da empresa e precisa da nuvem. Sem internet dá para salvar só a senha deste computador.');
  const novo = !perfil.id;
  const salvo = await conexoesCentrais.salvarPerfil({ ...perfil, empresaId: emp ? emp.id : '' }, senha || undefined);
  if (emp) {
    try {
      const paraEmpresa = paraNuvem(salvo);
      // Mudou o servidor neste computador? Na nuvem fica o servidor de antes (o dos computadores novos),
      // a não ser que marque "usar este servidor também nos computadores novos".
      if (!novo && !opcoes?.servidorPadrao) {
        const naNuvem = (await nuvem.conexoes(emp.id)).find((c) => c.id === salvo.id)?.dados;
        if (naNuvem?.servidor?.trim()) Object.assign(paraEmpresa, { servidor: naNuvem.servidor, instancia: naNuvem.instancia ?? '', porta: naNuvem.porta ?? null });
      }
      await nuvem.salvarConexao(emp.id, paraEmpresa);
    } catch (e) {
      if (novo) await conexoesCentrais.excluirPerfil(salvo.id).catch(() => {});
      throw new Error(`A conexão não foi salva na empresa: ${e.message}`);
    }
  }
  await bancoSql.fecharPool(salvo.id);
  return salvo;
});
canal('config:conexoes:senha', async (id, senha) => {
  sessao.exigirConfig();
  const r = await conexoesCentrais.salvarSenha(id, senha);
  await bancoSql.fecharPool(id);
  return r;
});
canal('config:conexoes:excluir', async (id) => {
  sessao.exigirConfig();
  const emp = sessao.empresaAtual();
  const p = (await conexoesCentrais.listarPerfis()).find((x) => x.id === id);
  if (p?.empresaId) {
    if (!sessao.temNuvem()) throw new Error('Sem internet: não dá para excluir a conexão da empresa agora.');
    await nuvem.excluirConexao(id);
  }
  await conexoesCentrais.excluirPerfil(id);
  await bancoSql.fecharPool(id);
  return emp;
});
canal('config:conexoes:enviar', async (id) => {
  sessao.exigirConfig();
  const emp = sessao.empresaAtual();
  if (!emp || !sessao.temNuvem()) throw new Error('Escolha a empresa (com internet) para enviar a conexão.');
  const p = (await conexoesCentrais.listarPerfis()).find((x) => x.id === id);
  if (!p) throw new Error('Conexão não encontrada.');
  const salvo = await conexoesCentrais.salvarPerfil({ ...p, empresaId: emp.id });
  await nuvem.salvarConexao(emp.id, paraNuvem(salvo));
  return salvo;
});
canal('config:conexoes:testar', async (perfil, senha) => {
  sessao.exigirConfig();
  return bancoSql.testar(perfil, await conexoesCentrais.senhaParaTeste(perfil, senha));
});

// usados também pelas telas dos sistemas
ipcMain.handle('parallello:sessao', daTela(() => ({ ...sessao.publico(), usuario: sessao.usuarioParaModulo() })));
ipcMain.handle('parallello:token', daTela(() => sessao.token()));
ipcMain.handle('parallello:escolherEmpresa', daTela((id) => sessao.escolherEmpresa(id)));
// Ctrl+Shift+B dentro de um sistema que não tem configuração própria (Gerar Pré-Venda): configuração do Parallello
ipcMain.handle('parallello:pedirPainel', (evento) => {
  const J = daBarra(evento.sender) ?? janelaDaTela(evento.sender.id);
  if (!J || J.win.isDestroyed()) throw new Error('Canal do Parallello.');
  mostrar(J, null);
  J.win.webContents.send('parallello:pedirMaster');
  return true;
});

// ---------------- sistemas com servidor próprio (Cobrança, Painel de Supervisão) ----------------
// Logo depois de entrar, liga em segundo plano o servidor dos que estão na tela inicial da pessoa:
// quando ela clicar no card, a tela abre na hora (sem esperar o servidor ligar e conectar no banco).
let timerPreaquecer = null;
function preaquecerServidores(pub) {
  clearTimeout(timerPreaquecer);
  timerPreaquecer = setTimeout(async () => {
    if (!sessao?.logado()) return;
    const temConexao = (await conexoesParaModulos.listar().catch(() => [])).length > 0;
    if (!temConexao) return; // as conexões ainda não chegaram da nuvem: liga quando o sistema for aberto
    for (const m of CATALOGO) {
      if (!m.servidor || !pub.modulos?.includes(m.id) || !sessao.podeAbrir(m.id)) continue;
      const reg = iniciarModulo(m.id);
      reg.instancia?.endereco?.().catch((e) => console.warn(`[parallello] ${m.id} não ligou em segundo plano:`, e?.message ?? e));
    }
  }, 4000); // deixa a tela inicial carregar primeiro (e as conexões da nuvem sincronizarem)
}

// ---------------- ciclo de vida ----------------
let encerrando = false;
async function encerrarModulos() {
  for (const [id, { instancia }] of ativos) {
    try {
      await instancia?.encerrar?.();
    } catch (erro) {
      console.error(`[parallello] erro ao encerrar ${id}:`, erro);
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // abrir o Parallello de novo (atalho, menu Iniciar) abre outra janela, sem mexer nas abas das que já estão abertas
  app.on('second-instance', () => {
    if (app.isReady()) criarJanela();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('br.com.ramon.parallello');
    // Alguns servidores (Supabase) recusam acentos no user agent: só ASCII.
    app.userAgentFallback = app.userAgentFallback.normalize('NFD').replace(/[^\x20-\x7E]/g, '');
    Menu.setApplicationMenu(null);
    protegerSessao();
    prepararConexoes();
    sessao = criarSessao({
      pasta: app.getPath('userData'),
      catalogo: CATALOGO,
      aoMudar: (pub) => {
        if (!pub.logado) fecharTodas(); // saiu: fecha todos os sistemas
        else preaquecerServidores(pub);
        avisarMudanca();
        avisarTelas('parallello:sessao-mudou', { ...pub, usuario: sessao.usuarioParaModulo() });
      },
    });
    sessao.aoSincronizar(async (empresaId, lista) => {
      await conexoesCentrais.sincronizar(empresaId, lista);
      // faltou a senha de alguma conexão neste computador? pede ao Parallello Servidor (em segundo plano)
      void servidorPai.completarSenhas().then((r) => {
        if (r?.recebidas) {
          avisarBarras('parallello:aviso', `${r.recebidas} senha(s) de conexão recebida(s) do Parallello Servidor.`);
          avisarMudanca();
        }
      });
    });
    atualizacao = criarAtualizacao(() => avisarMudanca());
    criarJanela();
    setInterval(verificarInatividade, 15 * 1000);
    // Releitura periódica: módulos liberados/bloqueios mudam na nuvem com o programa aberto
    setInterval(() => {
      if (sessao.logado()) sessao.atualizar().catch((e) => avisarBarras('parallello:aviso', e.message));
    }, 5 * 60 * 1000);
  });

  app.on('before-quit', async (e) => {
    if (encerrando) return;
    e.preventDefault();
    encerrando = true;
    await sessao?.sair(false).catch(() => {});
    await encerrarModulos();
    app.quit();
  });

  app.on('window-all-closed', () => app.quit());
}
