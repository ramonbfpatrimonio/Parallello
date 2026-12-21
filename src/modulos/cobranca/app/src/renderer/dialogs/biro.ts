// Birô (Serasa / SPC / Boa Vista): configuração, layout do arquivo, retorno, webservice e arquivos gerados.
import type { CampoBiro, ConfigBiro, EnderecoDevedor, LayoutBiro, LoteBiro, PendenciaBiro, RetornoBiroLayout } from '../../shared/types.js';
import { chamar } from '../api.js';
import { alerta, campo, comEspera, confirmar, h, inteiro, limpar, modal, moeda, selecao, tabela, toast } from '../ui.js';

/** Dados que podem ir em cada campo (as mesmas chaves do motor de layout, em core/layoutBiro.ts). */
const FONTES: { k: string; rot: string; reg: string[] }[] = [
  { k: 'credorCnpj', rot: 'Credor: CNPJ (14 dígitos)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'credorRaiz', rot: 'Credor: raiz do CNPJ (8)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'credorRazao', rot: 'Credor: razão social', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'codigoAssociado', rot: 'Código do associado / logon', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'dataArquivo', rot: 'Data de geração do arquivo', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'horaArquivo', rot: 'Hora de geração (HHMMSS)', reg: ['header', 'trailer'] },
  { k: 'sequencialArquivo', rot: 'Nº sequencial do arquivo', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'seqRegistro', rot: 'Nº da linha no arquivo', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'qtdDetalhes', rot: 'Quantidade de títulos', reg: ['header', 'trailer'] },
  { k: 'qtdLinhas', rot: 'Quantidade de linhas (com header/trailer)', reg: ['trailer'] },
  { k: 'valorTotal', rot: 'Soma dos valores', reg: ['header', 'trailer'] },
  { k: 'operacao', rot: 'Operação (inclusão/exclusão)', reg: ['header', 'detalhe'] },
  { k: 'tipoPessoa', rot: 'Devedor: tipo de pessoa', reg: ['detalhe'] },
  { k: 'tipoDocumento', rot: 'Devedor: tipo de documento', reg: ['detalhe'] },
  { k: 'devedorDocumento', rot: 'Devedor: CNPJ/CPF', reg: ['detalhe'] },
  { k: 'devedorRaiz', rot: 'Devedor: raiz do CNPJ (8)', reg: ['detalhe'] },
  { k: 'devedorFilial', rot: 'Devedor: filial do CNPJ (4)', reg: ['detalhe'] },
  { k: 'devedorDv', rot: 'Devedor: dígitos (2)', reg: ['detalhe'] },
  { k: 'devedorNome', rot: 'Devedor: nome / razão social', reg: ['detalhe'] },
  { k: 'endereco', rot: 'Devedor: endereço (rua)', reg: ['detalhe'] },
  { k: 'numero', rot: 'Devedor: número', reg: ['detalhe'] },
  { k: 'complemento', rot: 'Devedor: complemento', reg: ['detalhe'] },
  { k: 'bairro', rot: 'Devedor: bairro', reg: ['detalhe'] },
  { k: 'cidade', rot: 'Devedor: cidade', reg: ['detalhe'] },
  { k: 'uf', rot: 'Devedor: UF', reg: ['detalhe'] },
  { k: 'cep', rot: 'Devedor: CEP', reg: ['detalhe'] },
  { k: 'enderecoCompleto', rot: 'Devedor: rua, nº e complemento juntos', reg: ['detalhe'] },
  { k: 'contrato', rot: 'Título: número do documento', reg: ['detalhe'] },
  { k: 'vencimento', rot: 'Título: vencimento', reg: ['detalhe'] },
  { k: 'valor', rot: 'Título: valor', reg: ['detalhe'] },
  { k: 'natureza', rot: 'Natureza da operação', reg: ['detalhe'] },
  { k: 'motivoBaixa', rot: 'Motivo da exclusão', reg: ['detalhe'] },
  { k: 'codigoCliente', rot: 'Código do cliente no ERP', reg: ['detalhe'] },
  { k: 'empresa', rot: 'Empresa (base do ERP)', reg: ['detalhe'] },
  { k: 'brancos', rot: '(espaços em branco)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'zeros', rot: '(zeros)', reg: ['header', 'detalhe', 'trailer'] },
];
const TIPOS: [CampoBiro['tipo'], string][] = [['A', 'Texto'], ['N', 'Número'], ['V', 'Valor (centavos)'], ['D', 'Data'], ['F', 'Texto fixo']];
const NOME_BIRO: Record<ConfigBiro['biro'], string> = { SERASA: 'Serasa Experian', SPC: 'SPC Brasil (CDL)', BOAVISTA: 'Boa Vista / Equifax' };

/** Baixa um texto como arquivo (sem BOM: os birôs leem ASCII puro). */
export function baixarTexto(nome: string, conteudo: string): void {
  const a = h('a', { href: URL.createObjectURL(new Blob([conteudo], { type: 'text/plain' })), download: nome });
  document.body.appendChild(a); a.click(); a.remove();
}

/** Lê um arquivo escolhido pelo usuário (os birôs mandam em ISO-8859-1 / ASCII). */
export function escolherArquivo(aceita: string): Promise<string | null> {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept: aceita, style: 'display:none' }) as HTMLInputElement;
    i.addEventListener('change', () => {
      const f = i.files?.[0];
      i.remove();
      if (!f) { resolve(null); return; }
      const r = new FileReader();
      r.onload = () => resolve(String(r.result ?? ''));
      r.onerror = () => resolve(null);
      r.readAsText(f, 'ISO-8859-1');
    });
    document.body.appendChild(i); i.click();
  });
}

const numIn = (v: number, larg = '70px') => { const i = h('input', { class: 'campo', type: 'number', min: '0', style: `width:${larg}` }) as HTMLInputElement; i.value = String(v ?? 0); return i; };
const txtIn = (v: string, larg = '100%', ph = '') => { const i = h('input', { class: 'campo', style: `width:${larg}`, placeholder: ph }) as HTMLInputElement; i.value = v ?? ''; return i; };

// ---------------- editor de layout ----------------
function editorLayout(inicial: LayoutBiro, tipo: 'I' | 'E'): { el: HTMLElement; ler: () => LayoutBiro } {
  let l: LayoutBiro = JSON.parse(JSON.stringify(inicial));
  const el = h('div', { class: 'biro-layout' });
  const previa = h('pre', { class: 'biro-previa' });
  const avisos = h('div');

  const formato = selecao(['Posicional (cada campo numa posição)', 'Separado por caractere (;)'], l.formato === 'POSICIONAL' ? 'Posicional (cada campo numa posição)' : 'Separado por caractere (;)');
  const sep = txtIn(l.separador, '50px');
  const cab = h('input', { type: 'checkbox' }) as HTMLInputElement; cab.checked = l.cabecalhoColunas;
  const tam = numIn(l.tamanhoLinha, '80px');
  const quebra = selecao(['CRLF (Windows)', 'LF'], l.quebra === 'LF' ? 'LF' : 'CRLF (Windows)');
  const mai = h('input', { type: 'checkbox' }) as HTMLInputElement; mai.checked = l.maiusculas;
  const geral = () => {
    l.formato = formato.value.startsWith('Posicional') ? 'POSICIONAL' : 'SEPARADO';
    l.separador = sep.value || ';'; l.cabecalhoColunas = cab.checked; l.tamanhoLinha = Math.max(0, Number(tam.value) || 0);
    l.quebra = quebra.value === 'LF' ? 'LF' : 'CRLF'; l.maiusculas = mai.checked;
  };
  const blocos: Record<'header' | 'detalhe' | 'trailer', HTMLElement> = { header: h('div'), detalhe: h('div'), trailer: h('div') };

  const desenharReg = (reg: 'header' | 'detalhe' | 'trailer') => {
    const campos = l[reg];
    const fontes = FONTES.filter((f) => f.reg.includes(reg));
    const pos = l.formato === 'POSICIONAL';
    const linhas = campos.map((c, i) => {
      const nome = txtIn(c.nome, '100%'); nome.addEventListener('input', () => { c.nome = nome.value; });
      const ini = numIn(c.ini, '62px'); ini.disabled = !pos; ini.addEventListener('input', () => { c.ini = Number(ini.value) || 0; });
      const tm = numIn(c.tam, '62px'); tm.addEventListener('input', () => { c.tam = Number(tm.value) || 0; });
      const tp = selecao(TIPOS.map((x) => x[1]), TIPOS.find((x) => x[0] === c.tipo)?.[1] ?? 'Texto');
      const fo = selecao(fontes.map((f) => f.rot), fontes.find((f) => f.k === c.fonte)?.rot ?? '', '—');
      const fx = txtIn(c.fixo ?? '', '100%', c.tipo === 'F' ? 'texto fixo' : 'se vier vazio');
      const fd = selecao(['AAAAMMDD', 'DDMMAAAA', 'DDMMAA', 'AAMMDD'], c.formatoData ?? 'AAAAMMDD');
      const ajusta = () => { fo.disabled = c.tipo === 'F'; fd.style.visibility = c.tipo === 'D' ? 'visible' : 'hidden'; fx.placeholder = c.tipo === 'F' ? 'texto fixo' : 'se vier vazio'; };
      tp.addEventListener('change', () => { c.tipo = (TIPOS.find((x) => x[1] === tp.value)?.[0] ?? 'A'); ajusta(); });
      fo.addEventListener('change', () => { c.fonte = fontes.find((f) => f.rot === fo.value)?.k ?? ''; if (!c.nome) { c.nome = fo.value; nome.value = fo.value; } });
      fx.addEventListener('input', () => { c.fixo = fx.value; });
      fd.addEventListener('change', () => { c.formatoData = fd.value as CampoBiro['formatoData']; });
      ajusta();
      const mover = (d: number) => { const j = i + d; if (j < 0 || j >= campos.length) return; [campos[i], campos[j]] = [campos[j], campos[i]]; desenharReg(reg); };
      const fim = pos && c.ini > 0 && c.tam > 0 ? `${c.ini + c.tam - 1}` : '';
      return h('tr', null,
        h('td', { class: 'c cinza' }, String(i + 1)), h('td', null, nome), h('td', null, ini), h('td', null, tm), h('td', { class: 'c cinza' }, fim),
        h('td', null, tp), h('td', null, fo), h('td', null, fx), h('td', null, fd),
        h('td', { class: 'biro-bts' },
          h('button', { class: 'btn btn-mini', type: 'button', title: 'Subir', onclick: () => mover(-1) }, '↑'),
          h('button', { class: 'btn btn-mini', type: 'button', title: 'Descer', onclick: () => mover(1) }, '↓'),
          h('button', { class: 'btn btn-mini', type: 'button', title: 'Tirar o campo', onclick: () => { campos.splice(i, 1); desenharReg(reg); } }, '✕')));
    });
    const proxIni = () => campos.reduce((m, c) => Math.max(m, (c.ini || 0) + (c.tam || 0)), 1);
    limpar(blocos[reg]).append(
      campos.length ? h('table', { class: 'tabela biro-campos' },
        h('thead', null, h('tr', null, ...['#', 'Campo (como no manual)', 'Início', 'Tamanho', 'Fim', 'Tipo', 'Origem do dado', 'Fixo / padrão', 'Data'].map((x) => h('th', null, x)), h('th'))),
        h('tbody', null, ...linhas)) : h('div', { class: 'cinza', style: 'font-size:12px;margin-bottom:4px' }, reg === 'detalhe' ? 'Nenhum campo.' : 'Sem esta linha (o birô não usa).'),
      h('button', { class: 'btn btn-mini', type: 'button', onclick: () => { campos.push({ nome: '', ini: pos ? proxIni() : 0, tam: 1, tipo: 'A', fonte: '' }); desenharReg(reg); } }, '+ Campo'));
  };
  const desenhar = () => { geral(); for (const r of ['header', 'detalhe', 'trailer'] as const) desenharReg(r); sep.disabled = l.formato === 'POSICIONAL'; cab.disabled = l.formato === 'POSICIONAL'; tam.disabled = l.formato !== 'POSICIONAL'; };
  formato.addEventListener('change', () => {
    geral();
    // passou para posicional com os campos sem posição: coloca um depois do outro, na ordem da lista
    if (l.formato === 'POSICIONAL') for (const r of ['header', 'detalhe', 'trailer'] as const) {
      if (l[r].length && l[r].every((c) => !(c.ini >= 1))) { let p = 1; for (const c of l[r]) { c.ini = p; p += Math.max(1, c.tam || 1); } }
    }
    if (l.formato === 'POSICIONAL' && !l.tamanhoLinha) { l.tamanhoLinha = Math.max(...(['header', 'detalhe', 'trailer'] as const).flatMap((r) => l[r].map((c) => c.ini + c.tam - 1)), 0); tam.value = String(l.tamanhoLinha); }
    desenhar();
  });

  const ver = async () => {
    geral();
    const r = await comEspera(() => chamar<{ texto: string; erros: string[] }>('biro:previa', l, tipo), 'Montando a prévia...');
    if (!r) return;
    limpar(avisos).append(...(r.erros.length ? [h('div', { class: 'aviso-erro' }, h('strong', null, 'Corrija antes de usar:'), h('ul', null, ...r.erros.slice(0, 15).map((e) => h('li', null, e)), r.erros.length > 15 ? h('li', null, `e mais ${r.erros.length - 15}...`) : ''))] : [h('div', { class: 'melhor' }, '✓ Nenhum campo sobreposto ou fora da linha.')]));
    const linhas = r.texto.replace(/\r/g, '').split('\n').filter((x) => x !== '');
    const larg = Math.max(...linhas.map((x) => x.length), 10);
    const regua = l.formato === 'POSICIONAL' ? [Array.from({ length: larg }, (_, k) => ((k + 1) % 10 === 0 ? String(((k + 1) / 10) % 10) : ' ')).join(''), Array.from({ length: larg }, (_, k) => String((k + 1) % 10)).join('')] : [];
    previa.textContent = [...regua, ...linhas].join('\n');
  };
  const exportar = () => { geral(); baixarTexto(`layout_${tipo === 'I' ? 'inclusao' : 'exclusao'}.json`, JSON.stringify(l, null, 2)); };
  const importar = async () => {
    const t = await escolherArquivo('.json');
    if (!t) return;
    try {
      const n = JSON.parse(t) as LayoutBiro;
      if (!Array.isArray(n.detalhe)) throw new Error('arquivo sem os campos do detalhe');
      l = { ...l, ...n, header: n.header ?? [], trailer: n.trailer ?? [] };
      formato.value = l.formato === 'POSICIONAL' ? 'Posicional (cada campo numa posição)' : 'Separado por caractere (;)';
      sep.value = l.separador; cab.checked = l.cabecalhoColunas; tam.value = String(l.tamanhoLinha); mai.checked = l.maiusculas; quebra.value = l.quebra === 'LF' ? 'LF' : 'CRLF (Windows)';
      desenhar(); toast('Layout importado. Confira e salve.', 'ok');
    } catch (e) { toast(`Não consegui ler o layout: ${(e as Error).message}`, 'erro'); }
  };

  el.append(
    h('div', { class: 'ajuda' }, 'Copie do manual do birô cada campo: posição inicial, tamanho, tipo e de onde vem o dado. Header e trailer ficam vazios se o birô não usa. Use Pré-visualizar para conferir antes do primeiro envio.'),
    h('div', { class: 'biro-geral' }, campo('Formato', formato), campo('Separador', sep), campo('Tamanho da linha', tam, '0 = não completa'), campo('Quebra de linha', quebra),
      h('label', { class: 'check' }, cab, ' Primeira linha com os nomes'), h('label', { class: 'check' }, mai, ' Texto em maiúsculas, sem acento')),
    h('h4', null, 'Header (primeira linha do arquivo)'), blocos.header,
    h('h4', null, 'Detalhe (uma linha por título)'), blocos.detalhe,
    h('h4', null, 'Trailer (última linha do arquivo)'), blocos.trailer,
    h('div', { class: 'biro-acoes' },
      h('button', { class: 'btn btn-primario', type: 'button', onclick: () => void ver() }, 'Pré-visualizar'),
      h('button', { class: 'btn', type: 'button', onclick: exportar }, 'Exportar layout'),
      h('button', { class: 'btn', type: 'button', onclick: () => void importar() }, 'Importar layout')),
    avisos, previa);
  desenhar();
  return { el, ler: () => { geral(); return l; } };
}

// ---------------- tela de configuração ----------------
export async function telaBiro(): Promise<void> {
  const cfg = await comEspera(() => chamar<ConfigBiro>('biro:config'), 'Abrindo...');
  if (!cfg) return;
  const m = modal('Birô: Serasa, SPC, Boa Vista', { largura: 'min(1180px, 97vw)', classe: 'modal-cheia' });
  const abas = h('div', { class: 'abas' });
  const area = h('div', { class: 'rolagem biro-area' });

  // geral
  const biro = selecao(Object.values(NOME_BIRO), NOME_BIRO[cfg.biro]);
  const modo = selecao(['Arquivo (gerar e enviar no portal)', 'Webservice (automático)'], cfg.modo === 'WEBSERVICE' ? 'Webservice (automático)' : 'Arquivo (gerar e enviar no portal)');
  const assoc = txtIn(cfg.codigoAssociado, '220px'), nat = txtIn(cfg.natureza, '80px'), cI = txtIn(cfg.codInclusao, '60px'), cE = txtIn(cfg.codExclusao, '60px'), mot = txtIn(cfg.motivoBaixa, '60px');
  const pJ = txtIn(cfg.codPessoaJ, '60px'), pF = txtIn(cfg.codPessoaF, '60px'), dJ = txtIn(cfg.codDocCnpj, '60px'), dF = txtIn(cfg.codDocCpf, '60px');
  const nomeArq = txtIn(cfg.nomeArquivo, '320px'), ext = txtIn(cfg.extensao, '70px'), seq = numIn(cfg.sequencial, '100px');
  const mesmo = h('input', { type: 'checkbox' }) as HTMLInputElement; mesmo.checked = cfg.usarMesmoLayoutExclusao;
  const abaGeral = h('div', { class: 'biro-form' },
    h('div', { class: 'ajuda' }, 'Os códigos abaixo estão no manual do birô (vêm com o contrato). Os valores iniciais são só exemplo.'),
    campo('Birô contratado', biro), campo('Como enviar', modo, 'Arquivo: o sistema gera e você envia no portal do birô. Webservice: envia direto (precisa do manual técnico do birô).'),
    campo('Código do associado / logon', assoc), campo('Natureza da operação', nat, 'Ex.: DP = duplicata'),
    h('div', { class: 'biro-linha' }, campo('Código de inclusão', cI), campo('Código de exclusão', cE), campo('Motivo da exclusão', mot, 'Ex.: 01 = pagamento')),
    h('div', { class: 'biro-linha' }, campo('Pessoa jurídica', pJ), campo('Pessoa física', pF), campo('Documento CNPJ', dJ), campo('Documento CPF', dF)),
    h('div', { class: 'biro-linha' }, campo('Nome do arquivo', nomeArq, '{biro} {tipo} {data} {seq}'), campo('Extensão', ext), campo('Último sequencial usado', seq, 'O próximo arquivo usa este + 1.')),
    h('label', { class: 'check' }, mesmo, ' A exclusão usa o mesmo layout da inclusão (só muda o código da operação)'));

  const edI = editorLayout(cfg.layoutInclusao, 'I');
  const edE = editorLayout(cfg.layoutExclusao, 'E');

  // retorno
  const r = cfg.retorno;
  const rFmt = selecao(['Posicional', 'Separado por caractere'], r.formato === 'POSICIONAL' ? 'Posicional' : 'Separado por caractere');
  const rSep = txtIn(r.separador, '50px');
  const pos = (p: { ini: number; tam: number }) => [numIn(p.ini), numIn(p.tam)] as const;
  const [idI, idT] = pos(r.identificador), idV = txtIn(r.identificador.valor, '80px');
  const [doI, doT] = pos(r.documento), [cnI, cnT] = pos(r.cnpj), [coI, coT] = pos(r.codigo), [meI, meT] = pos(r.mensagem);
  const oks = txtIn(r.codigosOk, '220px');
  const lin = (rot: string, a: HTMLElement, b: HTMLElement, extra?: HTMLElement) => h('tr', null, h('td', null, rot), h('td', null, a), h('td', null, b), h('td', null, extra ?? ''));
  const abaRetorno = h('div', { class: 'biro-form' },
    h('div', { class: 'ajuda' }, 'Depois de processar o arquivo, o birô devolve um retorno dizendo o que foi aceito e o que voltou com erro. Diga onde está cada informação. No arquivo separado, "Início" é o número da coluna (1, 2, 3...).'),
    h('div', { class: 'biro-linha' }, campo('Formato', rFmt), campo('Separador', rSep), campo('Códigos de aceito', oks, 'Separados por vírgula. Ex.: 00')),
    h('table', { class: 'tabela biro-campos' }, h('thead', null, h('tr', null, h('th', null, 'Informação'), h('th', null, 'Início'), h('th', null, 'Tamanho'), h('th', null, ''))),
      h('tbody', null,
        lin('Linha de detalhe começa com', idI, idT, idV),
        lin('Número do documento (contrato)', doI, doT), lin('CNPJ/CPF do devedor', cnI, cnT), lin('Código do resultado', coI, coT), lin('Mensagem', meI, meT))));

  // webservice
  const url = txtIn(cfg.ws.url, '100%', 'https://...'), usu = txtIn(cfg.ws.usuario, '260px');
  const senha = h('input', { class: 'campo', type: 'password', style: 'width:260px', placeholder: cfg.ws.temSenha ? '•••••• (guardada; digite só para trocar)' : '' }) as HTMLInputElement;
  const amb = selecao(['Homologação (teste)', 'Produção'], cfg.ws.ambiente === 'PRODUCAO' ? 'Produção' : 'Homologação (teste)');
  const wsObs = h('textarea', { class: 'campo', rows: '3', style: 'width:100%' }) as HTMLTextAreaElement; wsObs.value = cfg.ws.observacao;
  const abaWs = h('div', { class: 'biro-form' },
    h('div', { class: 'aviso-info' }, 'O envio automático fica pronto assim que o birô entregar o manual técnico do webservice (endereço, autenticação e formato). Até lá, deixe "Como enviar" em Arquivo: o funil, os lotes e o retorno funcionam igual.'),
    campo('Endereço do webservice', url), h('div', { class: 'biro-linha' }, campo('Usuário', usu), campo('Senha', senha), campo('Ambiente', amb)),
    campo('Anotações (contato técnico, protocolo do contrato)', wsObs),
    h('button', { class: 'btn', type: 'button', onclick: async () => { const t = await comEspera(() => chamar<string>('biro:testarWs', url.value), 'Testando...'); if (t) await alerta(t, 'Webservice'); } }, 'Testar o endereço'));

  // lotes
  const abaLotes = h('div');
  const carregarLotes = async () => {
    const ls = await comEspera(() => chamar<LoteBiro[]>('biro:lotes'), 'Buscando...');
    if (!ls) return;
    limpar(abaLotes).append(ls.length ? tabela<LoteBiro>([
      { titulo: 'Nº', valor: (x) => String(x.sequencial) },
      { titulo: 'Tipo', valor: (x) => (x.tipo === 'I' ? 'Inclusão' : 'Exclusão') },
      { titulo: 'Birô', valor: (x) => x.biro },
      { titulo: 'Via', valor: (x) => (x.via === 'WEBSERVICE' ? 'webservice' : 'arquivo') },
      { titulo: 'Títulos', classe: 'c', valor: (x) => inteiro(x.qtd) },
      { titulo: 'Valor', classe: 'd', valor: (x) => moeda(x.valor) },
      { titulo: 'Gerado em', valor: (x) => `${x.geradoEm} · ${x.usuario}` },
      { titulo: 'Retorno', valor: (x) => (x.retornoEm ? h('span', { title: x.retornoResumo }, `${x.retornoEm} · ${x.retornoResumo.slice(0, 60)}`) : h('span', { class: 'cinza' }, 'aguardando')) },
      { titulo: '', valor: (x) => h('span', { class: 'biro-bts' },
        x.via === 'ARQUIVO' ? h('button', { class: 'btn btn-mini', onclick: async () => { const a = await comEspera(() => chamar<{ arquivo: string; conteudo: string }>('biro:arquivoLote', x.id)); if (a) baixarTexto(a.arquivo, a.conteudo); } }, 'Baixar') : '',
        !x.retornoEm ? h('button', { class: 'btn btn-mini', title: 'Use só se o arquivo NÃO foi enviado ao birô', onclick: async () => {
          if (!(await confirmar(`Desfazer o lote ${x.sequencial}?\n\nUse só se este arquivo NÃO foi enviado ao birô. Os títulos voltam para a etapa anterior.`, 'Desfazer lote', 'Desfazer', 'Voltar'))) return;
          const t = await comEspera(() => chamar<string>('biro:desfazerLote', x.id)); if (t) { toast(t, 'ok'); await carregarLotes(); }
        } }, 'Desfazer') : '') },
    ], ls) : h('div', { class: 'vazio' }, 'Nenhum arquivo gerado ainda.'));
  };

  const ABAS: [string, HTMLElement, (() => void)?][] = [
    ['Geral', abaGeral], ['Layout de inclusão', edI.el], ['Layout de exclusão', h('div', null, h('div', { class: 'ajuda' }, 'Só vale se a opção "A exclusão usa o mesmo layout" estiver desmarcada em Geral.'), edE.el)],
    ['Retorno', abaRetorno], ['Webservice', abaWs], ['Arquivos gerados', abaLotes, () => void carregarLotes()],
  ];
  let atual = 0;
  const desenharAbas = () => {
    limpar(abas).append(...ABAS.map(([rot, , ao], i) => h('button', { class: `aba${i === atual ? ' ativa' : ''}`, type: 'button', onclick: () => { atual = i; desenharAbas(); ao?.(); } }, rot)));
    limpar(area).append(ABAS[atual][1]);
  };
  desenharAbas();

  const ler = (): ConfigBiro => {
    const p = (a: HTMLInputElement, b: HTMLInputElement) => ({ ini: Number(a.value) || 0, tam: Number(b.value) || 0 });
    const ret: RetornoBiroLayout = { formato: rFmt.value === 'Posicional' ? 'POSICIONAL' : 'SEPARADO', separador: rSep.value || ';', identificador: { ...p(idI, idT), valor: idV.value.trim() },
      documento: p(doI, doT), cnpj: p(cnI, cnT), codigo: p(coI, coT), mensagem: p(meI, meT), codigosOk: oks.value };
    return {
      biro: (Object.keys(NOME_BIRO) as ConfigBiro['biro'][]).find((k) => NOME_BIRO[k] === biro.value) ?? 'SERASA', modo: modo.value.startsWith('Webservice') ? 'WEBSERVICE' : 'ARQUIVO',
      codigoAssociado: assoc.value.trim(), natureza: nat.value.trim(), codInclusao: cI.value.trim(), codExclusao: cE.value.trim(), motivoBaixa: mot.value.trim(),
      codPessoaJ: pJ.value.trim(), codPessoaF: pF.value.trim(), codDocCnpj: dJ.value.trim(), codDocCpf: dF.value.trim(),
      nomeArquivo: nomeArq.value.trim(), extensao: ext.value.trim(), sequencial: Number(seq.value) || 0,
      layoutInclusao: edI.ler(), usarMesmoLayoutExclusao: mesmo.checked, layoutExclusao: edE.ler(), retorno: ret,
      ws: { url: url.value.trim(), usuario: usu.value.trim(), temSenha: cfg.ws.temSenha, senha: senha.value || undefined, ambiente: amb.value === 'Produção' ? 'PRODUCAO' : 'HOMOLOGACAO', observacao: wsObs.value },
    };
  };
  m.corpo.append(abas, area);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: async () => { const t = await comEspera(() => chamar<string>('biro:salvar', ler()), 'Salvando...'); if (t) { toast(t, 'ok'); m.fechar(); } } }, 'Salvar'));
}

// ---------------- endereços que faltam ----------------
export async function completarEnderecos(pend: PendenciaBiro[], aoTerminar: () => void): Promise<void> {
  const porCnpj = new Map<string, PendenciaBiro>();
  for (const p of pend) if (/falta/.test(p.problema) && p.cnpj) porCnpj.set(p.cnpj, p);
  if (!porCnpj.size) return;
  const m = modal('Completar endereço dos devedores', { largura: 'min(760px, 96vw)' });
  const lista = h('div');
  const desenhar = () => limpar(lista).append(...[...porCnpj.values()].map((p) => h('div', { class: 'biro-end-linha' },
    h('span', null, h('strong', null, `${p.codigo} - ${p.cliente}`), h('small', { class: 'cinza' }, `  ${p.problema}`)),
    h('button', { class: 'btn btn-mini', onclick: () => void editarEndereco(p, () => { porCnpj.delete(p.cnpj); desenhar(); if (!porCnpj.size) { m.fechar(); aoTerminar(); } }) }, 'Preencher'))));
  desenhar();
  m.corpo.append(h('div', { class: 'ajuda' }, 'O birô manda o comunicado ao devedor por carta: sem endereço, ele recusa. O endereço digitado aqui fica guardado para o CNPJ e vale nas próximas vezes. O melhor é corrigir também no cadastro do ERP.'), lista);
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => { m.fechar(); aoTerminar(); } }, 'Fechar'));
}

async function editarEndereco(p: PendenciaBiro, ok: () => void): Promise<void> {
  const e = await comEspera(() => chamar<EnderecoDevedor>('biro:endereco', p.cnpj));
  if (!e) return;
  const m = modal(`Endereço: ${p.cliente}`, { largura: 'min(620px, 95vw)' });
  const c = { nome: txtIn(e.nome || p.cliente), endereco: txtIn(e.endereco), numero: txtIn(e.numero, '100px'), complemento: txtIn(e.complemento), bairro: txtIn(e.bairro),
    cidade: txtIn(e.cidade), uf: txtIn(e.uf, '60px'), cep: txtIn(e.cep, '120px', '00000-000') };
  m.corpo.append(h('div', { class: 'cinza' }, `CNPJ/CPF ${p.cnpj}${e.origem ? ` · hoje vem de: ${e.origem}` : ''}`),
    campo('Nome / razão social', c.nome), campo('Endereço (rua)', c.endereco), h('div', { class: 'biro-linha' }, campo('Número', c.numero), campo('Complemento', c.complemento)),
    campo('Bairro', c.bairro), h('div', { class: 'biro-linha' }, campo('Cidade', c.cidade), campo('UF', c.uf), campo('CEP', c.cep)));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      const r = await comEspera(() => chamar<string>('biro:salvarEndereco', { cnpj: p.cnpj, origem: '', ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.value])) } as EnderecoDevedor));
      if (r) { toast(r, 'ok'); m.fechar(); ok(); }
    } }, 'Salvar'));
}

// ---------------- ações usadas pelo funil de negativação ----------------
/** Gera o arquivo (ou envia pelo webservice) dos títulos marcados. */
export async function enviarAoBiro(tipo: 'I' | 'E', ids: number[], aoTerminar: () => void): Promise<void> {
  const cfg = await comEspera(() => chamar<ConfigBiro>('biro:config'));
  if (!cfg) return;
  const ws = cfg.modo === 'WEBSERVICE';
  const oque = tipo === 'I' ? 'negativar' : 'retirar o nome de';
  if (!(await confirmar(`${ws ? 'Enviar pelo webservice' : 'Gerar o arquivo'} para ${oque} ${ids.length} título(s) no ${NOME_BIRO[cfg.biro]}?\n\n${ws ? '' : 'Depois de gerar, envie o arquivo no portal do birô. '}${tipo === 'I' ? 'Os títulos passam para "Enviados".' : 'Os títulos ficam marcados com a exclusão enviada até o retorno.'}`, NOME_BIRO[cfg.biro], ws ? 'Enviar' : 'Gerar arquivo', 'Voltar'))) return;
  let pendencias: PendenciaBiro[] = [];
  let msg = '';
  if (ws) {
    const r = await comEspera(() => chamar<{ texto: string; pendencias: PendenciaBiro[] }>('biro:ws', tipo, ids), 'Enviando ao birô...');
    if (!r) return;
    pendencias = r.pendencias; msg = r.texto;
  } else {
    const r = await comEspera(() => chamar<{ arquivo: string; conteudo: string; qtd: number; valor: number; pendencias: PendenciaBiro[] }>('biro:gerar', tipo, ids), 'Gerando o arquivo...');
    if (!r) return;
    pendencias = r.pendencias;
    if (r.qtd) { baixarTexto(r.arquivo, r.conteudo); msg = `Arquivo ${r.arquivo} gerado com ${r.qtd} título(s), ${moeda(r.valor)}.\n\nEnvie no portal do birô. Quando o birô devolver o retorno, use "Importar retorno do birô".`; }
    else msg = 'Nenhum título foi para o arquivo.';
  }
  if (pendencias.length) msg += `\n\nFicaram de fora (${pendencias.length}):\n${pendencias.slice(0, 25).map((p) => `• ${p.cliente} · ${p.documento}: ${p.problema}`).join('\n')}`;
  aoTerminar();
  const faltaEnd = pendencias.some((p) => /falta/.test(p.problema));
  if (faltaEnd) { if (await confirmar(msg, NOME_BIRO[cfg.biro], 'Completar endereços', 'Fechar')) await completarEnderecos(pendencias, aoTerminar); }
  else await alerta(msg, NOME_BIRO[cfg.biro]);
}

export async function importarRetornoBiro(aoTerminar: () => void): Promise<void> {
  const t = await escolherArquivo('.txt,.ret,.csv,.rem,.dat,*');
  if (t === null) return;
  const r = await comEspera(() => chamar<string>('biro:retorno', t), 'Lendo o retorno...');
  if (!r) return;
  aoTerminar();
  await alerta(r, 'Retorno do birô');
}
