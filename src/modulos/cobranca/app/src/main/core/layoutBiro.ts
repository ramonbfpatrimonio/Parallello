// ============================================================
// LAYOUT DE ARQUIVO PARA O BIRÔ (Serasa / SPC / Boa Vista)
// Cada birô entrega, junto com o contrato, um manual com as posições de cada campo
// (arquivo posicional) ou a ordem das colunas (arquivo separado por ;).
// Aqui fica só o "motor": recebe o layout cadastrado na tela e os dados e monta o texto.
// Nada aqui depende do banco: dá para testar isolado (tests/regras.test.js).
// ============================================================

import type { CampoBiro, FormatoDataBiro, LayoutBiro, RetornoBiroLayout, TipoCampoBiro } from '../../shared/types';
export type { CampoBiro, LayoutBiro, RetornoBiroLayout };

/** Dados disponíveis para os campos. Chave → descrição que aparece na tela. */
export const FONTES_BIRO: { k: string; rot: string; reg: ('header' | 'detalhe' | 'trailer')[] }[] = [
  { k: 'credorCnpj', rot: 'Credor: CNPJ (14 dígitos)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'credorRaiz', rot: 'Credor: raiz do CNPJ (8 dígitos)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'credorRazao', rot: 'Credor: razão social', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'codigoAssociado', rot: 'Código do associado / logon no birô', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'dataArquivo', rot: 'Data de geração do arquivo', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'horaArquivo', rot: 'Hora de geração (HHMMSS)', reg: ['header', 'trailer'] },
  { k: 'sequencialArquivo', rot: 'Número sequencial do arquivo (remessa)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'seqRegistro', rot: 'Número da linha no arquivo', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'qtdDetalhes', rot: 'Quantidade de títulos', reg: ['header', 'trailer'] },
  { k: 'qtdLinhas', rot: 'Quantidade de linhas (com header e trailer)', reg: ['trailer'] },
  { k: 'valorTotal', rot: 'Soma dos valores', reg: ['header', 'trailer'] },
  { k: 'operacao', rot: 'Operação (código de inclusão ou exclusão)', reg: ['header', 'detalhe'] },
  { k: 'tipoPessoa', rot: 'Devedor: tipo de pessoa (J / F)', reg: ['detalhe'] },
  { k: 'tipoDocumento', rot: 'Devedor: tipo de documento (código CNPJ / CPF)', reg: ['detalhe'] },
  { k: 'devedorDocumento', rot: 'Devedor: CNPJ/CPF (só números)', reg: ['detalhe'] },
  { k: 'devedorRaiz', rot: 'Devedor: raiz do CNPJ (8 dígitos)', reg: ['detalhe'] },
  { k: 'devedorFilial', rot: 'Devedor: filial do CNPJ (4 dígitos)', reg: ['detalhe'] },
  { k: 'devedorDv', rot: 'Devedor: dígitos do CNPJ/CPF (2)', reg: ['detalhe'] },
  { k: 'devedorNome', rot: 'Devedor: nome / razão social', reg: ['detalhe'] },
  { k: 'endereco', rot: 'Devedor: endereço (rua)', reg: ['detalhe'] },
  { k: 'numero', rot: 'Devedor: número', reg: ['detalhe'] },
  { k: 'complemento', rot: 'Devedor: complemento', reg: ['detalhe'] },
  { k: 'bairro', rot: 'Devedor: bairro', reg: ['detalhe'] },
  { k: 'cidade', rot: 'Devedor: cidade', reg: ['detalhe'] },
  { k: 'uf', rot: 'Devedor: UF', reg: ['detalhe'] },
  { k: 'cep', rot: 'Devedor: CEP (8 dígitos)', reg: ['detalhe'] },
  { k: 'enderecoCompleto', rot: 'Devedor: endereço completo (rua, nº, compl.)', reg: ['detalhe'] },
  { k: 'contrato', rot: 'Título: número do documento (contrato)', reg: ['detalhe'] },
  { k: 'vencimento', rot: 'Título: vencimento (data da ocorrência)', reg: ['detalhe'] },
  { k: 'valor', rot: 'Título: valor', reg: ['detalhe'] },
  { k: 'natureza', rot: 'Natureza da operação (ex.: DP duplicata)', reg: ['detalhe'] },
  { k: 'motivoBaixa', rot: 'Motivo da exclusão (código, só na exclusão)', reg: ['detalhe'] },
  { k: 'codigoCliente', rot: 'Código do cliente no ERP', reg: ['detalhe'] },
  { k: 'empresa', rot: 'Empresa (base do ERP)', reg: ['detalhe'] },
  { k: 'brancos', rot: '(espaços em branco)', reg: ['header', 'detalhe', 'trailer'] },
  { k: 'zeros', rot: '(zeros)', reg: ['header', 'detalhe', 'trailer'] },
];

export const semAcento = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, ' ');
const so = (s: unknown) => String(s ?? '').replace(/\D/g, '');

function data(v: unknown, f: FormatoDataBiro = 'AAAAMMDD'): string {
  if (!v) return '';
  let d: Date;
  if (v instanceof Date) d = v;
  else {
    const t = String(v);
    const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(t);
    d = br ? new Date(+br[3], +br[2] - 1, +br[1]) : new Date(t.length === 10 ? `${t}T00:00:00` : t);
  }
  if (Number.isNaN(d.getTime())) return '';
  const a = String(d.getFullYear()), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return f === 'DDMMAAAA' ? dd + m + a : f === 'DDMMAA' ? dd + m + a.slice(2) : f === 'AAMMDD' ? a.slice(2) + m + dd : a + m + dd;
}

/** Valor de um campo já formatado no tamanho certo. */
export function formatarCampo(c: CampoBiro, dados: Record<string, unknown>, maiusculas = true, posicional = true): string {
  let bruto: unknown = c.tipo === 'F' ? c.fixo ?? '' : c.fonte === 'brancos' ? '' : c.fonte === 'zeros' ? '0' : dados[c.fonte];
  if ((bruto === undefined || bruto === null || bruto === '') && c.tipo !== 'F') bruto = c.fixo ?? '';
  const tam = Math.max(0, Math.round(c.tam || 0));
  let s: string;
  if (c.tipo === 'V') s = String(Math.round(Math.abs(Number(bruto) || 0) * 100));
  else if (c.tipo === 'N') s = so(bruto);
  else if (c.tipo === 'D') s = data(bruto, c.formatoData);
  else { s = semAcento(String(bruto ?? '')).replace(/[\r\n;]+/g, ' ').trim(); if (maiusculas) s = s.toUpperCase(); }
  if (!posicional) return s;
  if (c.tipo === 'N' || c.tipo === 'V') return s.length > tam ? s.slice(-tam) : s.padStart(tam, '0');
  if (c.tipo === 'D' && !s) return ''.padStart(tam, '0');
  return s.length > tam ? s.slice(0, tam) : s.padEnd(tam, ' ');
}

/** Monta uma linha. Posicional: cada campo na sua posição (o que não foi definido fica em branco). */
export function montarLinha(campos: CampoBiro[], dados: Record<string, unknown>, l: LayoutBiro): string {
  if (l.formato === 'SEPARADO') return campos.map((c) => formatarCampo(c, dados, l.maiusculas, false).replaceAll(l.separador || ';', ' ')).join(l.separador || ';');
  let linha = '';
  for (const c of [...campos].sort((a, b) => a.ini - b.ini)) {
    const v = formatarCampo(c, dados, l.maiusculas, true);
    const ini = Math.max(1, Math.round(c.ini)) - 1;
    if (linha.length < ini) linha = linha.padEnd(ini, ' ');
    linha = linha.slice(0, ini) + v + linha.slice(ini + v.length);
  }
  return l.tamanhoLinha > 0 ? linha.padEnd(l.tamanhoLinha, ' ').slice(0, l.tamanhoLinha) : linha;
}

export interface DadosArquivoBiro { geral: Record<string, unknown>; itens: Record<string, unknown>[] }

/** Arquivo inteiro: header (se tiver campos), uma linha por título, trailer (se tiver campos). */
export function montarArquivo(l: LayoutBiro, d: DadosArquivoBiro): string {
  const linhas: string[] = [];
  const total = Math.round(d.itens.reduce((s, i) => s + (Number(i.valor) || 0), 0) * 100) / 100;
  const temH = l.header.length > 0, temT = l.trailer.length > 0;
  const qtdLinhas = d.itens.length + (temH ? 1 : 0) + (temT ? 1 : 0) + (l.formato === 'SEPARADO' && l.cabecalhoColunas ? 1 : 0);
  const base = { ...d.geral, qtdDetalhes: d.itens.length, qtdLinhas, valorTotal: total };
  if (l.formato === 'SEPARADO' && l.cabecalhoColunas) linhas.push(l.detalhe.map((c) => semAcento(c.nome)).join(l.separador || ';'));
  if (temH) linhas.push(montarLinha(l.header, { ...base, seqRegistro: linhas.length + 1 }, l));
  for (const i of d.itens) linhas.push(montarLinha(l.detalhe, { ...base, ...i, seqRegistro: linhas.length + 1 }, l));
  if (temT) linhas.push(montarLinha(l.trailer, { ...base, seqRegistro: linhas.length + 1 }, l));
  const q = l.quebra === 'LF' ? '\n' : '\r\n';
  return linhas.join(q) + q;
}

/** Problemas do layout (campos sobrepostos, fora da linha, sem tamanho). Vazio = ok. */
export function conferirLayout(l: LayoutBiro): string[] {
  const erros: string[] = [];
  if (!l.detalhe.length) erros.push('O registro de detalhe (um por título) não tem nenhum campo.');
  for (const [nome, campos] of [['Header', l.header], ['Detalhe', l.detalhe], ['Trailer', l.trailer]] as const) {
    for (const c of campos) {
      if (!(c.tam > 0)) erros.push(`${nome}: "${c.nome || c.fonte}" está sem tamanho.`);
      if (c.tipo !== 'F' && !c.fonte) erros.push(`${nome}: "${c.nome}" está sem a origem do dado.`);
    }
    if (l.formato !== 'POSICIONAL') continue;
    const ord = [...campos].sort((a, b) => a.ini - b.ini);
    for (let i = 0; i < ord.length; i++) {
      const c = ord[i];
      if (!(c.ini >= 1)) erros.push(`${nome}: "${c.nome}" está sem posição inicial.`);
      const fim = c.ini + c.tam - 1;
      if (c.ini >= 1 && l.tamanhoLinha > 0 && fim > l.tamanhoLinha) erros.push(`${nome}: "${c.nome}" vai até a posição ${fim}, passa do tamanho da linha (${l.tamanhoLinha}).`);
      const prox = ord[i + 1];
      if (prox && c.ini >= 1 && prox.ini >= 1 && prox.ini <= fim) erros.push(`${nome}: "${c.nome}" (${c.ini} a ${fim}) passa por cima de "${prox.nome}" (começa em ${prox.ini}).`);
    }
  }
  return erros;
}

export interface LinhaRetornoBiro { documento: string; cnpj: string; codigo: string; mensagem: string; ok: boolean }

/** Lê o arquivo de retorno conforme o layout de retorno cadastrado. */
export function lerRetorno(texto: string, r: RetornoBiroLayout): LinhaRetornoBiro[] {
  const oks = new Set(String(r.codigosOk ?? '').split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
  const out: LinhaRetornoBiro[] = [];
  for (const bruta of String(texto ?? '').split(/\r?\n/)) {
    if (!bruta.trim()) continue;
    const pega = (p: { ini: number; tam: number }) => {
      if (!p || !(p.ini >= 1)) return '';
      if (r.formato === 'SEPARADO') return String(bruta.split(r.separador || ';')[p.ini - 1] ?? '').trim();
      return bruta.substr(p.ini - 1, Math.max(1, p.tam)).trim();
    };
    if (r.identificador?.valor && pega(r.identificador) !== r.identificador.valor.trim()) continue;
    const documento = pega(r.documento).toUpperCase();
    if (!documento) continue;
    const codigo = pega(r.codigo).toUpperCase();
    out.push({ documento, cnpj: so(pega(r.cnpj)), codigo, mensagem: pega(r.mensagem), ok: oks.size ? oks.has(codigo) || oks.has(codigo.replace(/^0+/, '')) : !codigo });
  }
  return out;
}

/** Layout inicial: arquivo separado por ponto e vírgula com os campos de sempre (serve para conferência e
 *  para portais que aceitam planilha). O layout oficial do birô é cadastrado por cima deste. */
export function layoutInicial(): LayoutBiro {
  const c = (nome: string, fonte: string, tipo: TipoCampoBiro = 'A', tam = 0): CampoBiro => ({ nome, ini: 0, tam, tipo, fonte });
  return {
    formato: 'SEPARADO', separador: ';', cabecalhoColunas: true, tamanhoLinha: 0, quebra: 'CRLF', maiusculas: true,
    header: [], trailer: [],
    detalhe: [
      c('OPERACAO', 'operacao', 'A', 1), c('CNPJ_CPF', 'devedorDocumento', 'N', 14), c('TIPO_PESSOA', 'tipoPessoa', 'A', 1), c('NOME', 'devedorNome', 'A', 70),
      c('ENDERECO', 'endereco', 'A', 45), c('NUMERO', 'numero', 'A', 10), c('COMPLEMENTO', 'complemento', 'A', 20), c('BAIRRO', 'bairro', 'A', 30),
      c('CIDADE', 'cidade', 'A', 30), c('UF', 'uf', 'A', 2), c('CEP', 'cep', 'N', 8), c('CONTRATO', 'contrato', 'A', 30),
      { nome: 'VENCIMENTO', ini: 0, tam: 8, tipo: 'D', fonte: 'vencimento', formatoData: 'DDMMAAAA' }, c('VALOR_CENTAVOS', 'valor', 'V', 15),
      c('NATUREZA', 'natureza', 'A', 3), c('MOTIVO_BAIXA', 'motivoBaixa', 'A', 2), c('CNPJ_CREDOR', 'credorCnpj', 'N', 14),
    ],
  };
}
export function retornoInicial(): RetornoBiroLayout {
  return { formato: 'SEPARADO', separador: ';', identificador: { ini: 0, tam: 0, valor: '' }, documento: { ini: 1, tam: 0 }, cnpj: { ini: 2, tam: 0 },
    codigo: { ini: 3, tam: 0 }, mensagem: { ini: 4, tam: 0 }, codigosOk: '00' };
}
