// ============================================================
// MONTAGEM DO PAINEL DO OPERADOR (porta de CarregarDadosDashboard)
// Recebe os dados já lidos do banco e devolve clientes + indicadores.
// ============================================================
import type { ClientePainel, ContadorFiltro, Filtro, Titulo } from '../../shared/types';
import {
  calcularTitulo, chaveDoc, classificarSemCobranca, codPadrao, dataSemHora, fmtData, isoData, parcelaDoDocumento,
} from './regras';

export interface LinhaCR {
  codigo: string; nome: string; cnpj: string; tel: string; email: string;
  doc: string; abrevDoc: string; nf: string; vendedor: string;
  codVendedor?: string;       // código do vendedor no Contas a Receber
  emissao: Date | null; vencimento: Date; valor: number; taxaJuros: number; multa: number; protestado: boolean;
  base?: string;              // nome reduzido da empresa (configuração do sistema) de onde veio o título
  codigoErp?: string;         // código do cliente no ERP daquela base (o mesmo CNPJ pode ter código diferente em cada base)
}

export interface HistErpCliente { ultimaData: Date | null; usuario: string; situacao: string; proxContato: Date | null }

export interface LinhaHistLocal {
  id: number; dataHora: Date | null; cod: string; doc: string; obs: string; proxima: string;
  dataPrevista: Date | null; horaPrevista: string; situacao: string; tipo: string;
  resultado?: string;   // resultado de contato (separa promessa de agendamento)
  venc?: string;   // aaaa-mm-dd do título registrado ('' nos registros antigos)
  usuario?: string;   // quem registrou
}

/** Chave do título no histórico: documento + vencimento (títulos diferentes podem ter o mesmo número). */
export const chaveTitulo = (doc: string, venc?: string | null) => (venc ? `${doc}#${venc}` : doc);
/** Procura primeiro pelo título exato (documento + vencimento) e depois só pelo documento (registros antigos). */
export function doTitulo<T>(m: Map<string, T>, doc: string, venc?: string | null): T | undefined {
  const k = chaveTitulo(doc, venc);
  return m.has(k) ? m.get(k) : m.get(doc);
}
function temTitulo<T>(m: Map<string, T>, doc: string, venc?: string | null): string | null {
  const k = chaveTitulo(doc, venc);
  return m.has(k) ? k : m.has(doc) ? doc : null;
}

export interface EntradaPainel {
  titulos: LinhaCR[];
  histErp: Map<string, HistErpCliente>;
  histLocal: LinhaHistLocal[];
  tarefasPendentes: Map<string, string>;
  gruposSituacao?: Map<string, GrupoSituacao>;   // código da situação -> ACORDO / NEGOCIACAO / PROMESSA (cadastro de situações)
  acordosCancelados?: Map<string, Date>;   // documento (maiúsculo) -> quando o acordo dele foi cancelado
}

export type GrupoSituacao = 'ACORDO' | 'NEGOCIACAO' | 'PROMESSA';

/**
 * Diz se a situação gravada ("Descrição (código)") conta como acordo ou negociação.
 * Usa o que foi marcado no cadastro de situações; sem cadastro, procura as palavras no texto.
 */
export function grupoDaSituacao(situacao: string, grupos?: Map<string, GrupoSituacao>): GrupoSituacao | '' {
  const t = String(situacao ?? '').trim().toUpperCase();
  if (!t || t === SIT_ACORDO_CANCELADO) return '';
  if (grupos && grupos.size) {
    const m = /\(([^()]+)\)\s*$/.exec(t);
    if (m) return grupos.get(m[1].trim()) ?? '';
  }
  return t.includes('ACORDO') ? 'ACORDO' : t.includes('NEGOCIA') ? 'NEGOCIACAO' : '';
}

/** Situação mostrada quando o último registro do cliente era de acordo e o acordo foi cancelado depois. */
export const SIT_ACORDO_CANCELADO = 'ACORDO CANCELADO';

export interface MapasHistorico {
  situacaoDoc: Map<string, string>;
  situacaoData: Map<string, Date>;   // quando a situação do título foi registrada
  ultRegistro: Map<string, Date>;
  ultEmail: Map<string, string>;
  whats: Map<string, number>;
  agendaDoc: Map<string, boolean>;
  cliPlanilha: Set<string>;
  proxContatoDoc: Map<string, Date>;
  proxHoraDoc: Map<string, string>;
  reagendadoDoc: Map<string, string>;   // último lançamento do título é reagendamento da supervisão (dd/mm/aaaa hh:mm)
}

export function mapearHistorico(linhas: LinhaHistLocal[], hoje: Date): MapasHistorico {
  const h = dataSemHora(hoje);
  const m: MapasHistorico = {
    situacaoDoc: new Map(), situacaoData: new Map(), ultRegistro: new Map(), ultEmail: new Map(), whats: new Map(),
    agendaDoc: new Map(), cliPlanilha: new Set(), proxContatoDoc: new Map(), proxHoraDoc: new Map(), reagendadoDoc: new Map(),
  };
  const ordenadas = [...linhas].sort((a, b) => a.id - b.id);
  for (const l of ordenadas) {
    const cod = codPadrao(l.cod);
    const doc = l.doc.trim() ? chaveTitulo(chaveDoc(l.doc), l.venc) : '';
    const tipo = (l.tipo || 'REGISTRO').toUpperCase();
    if (tipo === 'REGISTRO') {
      if (doc && l.situacao.trim()) {
        m.situacaoDoc.set(doc, l.situacao.trim());
        if (l.dataHora) m.situacaoData.set(doc, l.dataHora); else m.situacaoData.delete(doc);
      }
      if (cod && l.dataHora) {
        const a = m.ultRegistro.get(cod);
        if (!a || l.dataHora > a) m.ultRegistro.set(cod, l.dataHora);
      }
    }
    if (cod) {
      if (l.obs.includes('E-mail de Notificação')) m.ultEmail.set(cod, 'Notificação');
      if (l.obs.includes('E-mail de Cobrança')) m.ultEmail.set(cod, 'Cobrança');
      if (tipo === 'WHATSAPP' || l.obs.includes('Envio de WhatsApp')) m.whats.set(cod, (m.whats.get(cod) ?? 0) + 1);
    }
    if (doc) {
      if (l.dataPrevista) {
        m.agendaDoc.set(doc, dataSemHora(l.dataPrevista) > h);
        if (cod) m.cliPlanilha.add(cod);
        m.proxContatoDoc.set(doc, l.dataPrevista);
        m.proxHoraDoc.set(doc, l.horaPrevista.trim());
        if (tipo === 'AGENDA') m.reagendadoDoc.set(doc, `${fmtData(l.dataPrevista)}${l.horaPrevista.trim() ? ` ${l.horaPrevista.trim()}` : ''}`);
        else if (tipo === 'REGISTRO') m.reagendadoDoc.delete(doc);
      } else {
        // registro novo sem data: o agendamento anterior deste documento foi atendido
        if (tipo === 'REGISTRO') { m.proxContatoDoc.delete(doc); m.proxHoraDoc.delete(doc); m.reagendadoDoc.delete(doc); }
        if (l.proxima.trim().toUpperCase() === 'NÃO' || l.proxima.trim().toUpperCase() === 'NAO') m.agendaDoc.set(doc, false);
      }
    }
  }
  return m;
}

function titulosDeLinha(l: LinhaCR, hoje: Date, mapas: MapasHistorico, erp: HistErpCliente | undefined): Titulo {
  const c = calcularTitulo(l.valor, l.taxaJuros, l.multa, l.vencimento, hoje);
  const cod = codPadrao(l.codigo);
  const docK = chaveDoc(l.doc);
  let protesto: Titulo['protesto'] = '-';
  if (l.protestado) protesto = 'PROTESTADO';
  else if (c.faixa === 'VENCIDO +90') protesto = 'PROTESTAR';
  const prox = doTitulo(mapas.proxContatoDoc, docK, isoData(l.vencimento));
  return {
    base: l.base ?? '',
    documento: l.doc.trim(),
    tipoDoc: l.abrevDoc ?? '',
    nf: l.nf ?? '',
    parcela: parcelaDoDocumento(l.doc.trim()),
    vendedor: l.vendedor ?? '',
    codVendedor: l.codVendedor ?? '',
    emissao: isoData(l.emissao),
    vencimento: isoData(l.vencimento) ?? '',
    valor: l.valor,
    juros: c.juros,
    multa: l.multa,
    taxaJuros: l.taxaJuros,
    valorAtual: c.valorAtual,
    dias: c.dias,
    faixa: c.faixa,
    acao: c.acao,
    ultCobranca: erp?.ultimaData ? fmtData(erp.ultimaData) : null,
    semCobranca: classificarSemCobranca(mapas.ultRegistro.get(cod) ?? null, hoje),
    proxContato: prox ? fmtData(prox) : null,
    proxHora: prox ? (doTitulo(mapas.proxHoraDoc, docK, isoData(l.vencimento)) ?? '') : '',
    reagendado: doTitulo(mapas.reagendadoDoc, docK, isoData(l.vencimento)) ?? '',
    ultUsuario: erp?.usuario || '-',
    situacao: erp?.situacao || '-',
    protesto,
    ultEmail: mapas.ultEmail.get(cod) ?? '-',
  };
}

export interface ContagensPainel {
  totalReceber: number; totalVencido: number; aVencer: number; qtdClientes: number; qtdDocumentos: number;
  somaDiasAtraso: number; titulosVencidos: number; clientesVencidos: number; perdaEstimada: number; titulosMais90: number;
  juros: number; multas: number; maiorDevedor: { nome: string; valor: number; perc: number };
  filtros: Record<string, ContadorFiltro>;
}

function deveMostrar(filtro: Filtro, faixa: string, situacao: string): boolean {
  switch (filtro) {
    case 'TODOS': case 'TOP10': return true;
    case 'VENCE HOJE': return faixa === 'VENCE HOJE';
    case 'A VENCER': return faixa === 'A VENCER' || faixa === 'PRÓXIMOS 7';
    case 'PROX7': return faixa === 'PRÓXIMOS 7';
    case '1-30': return faixa === 'VENCIDO 1-30';
    case '31-60': return faixa === 'VENCIDO 31-60';
    case '61-90': return faixa === 'VENCIDO 61-90';
    case '+90': return faixa === 'VENCIDO +90';
    case 'ACORDO': return situacao === 'ACORDO';
    case 'NEGOCIACAO': return situacao === 'NEGOCIACAO';
    default: return false;
  }
}

/**
 * Monta a carteira. ocultarAgendados=true repete a regra do painel: títulos com
 * próxima cobrança futura somem da lista (exceto no Top 10).
 */
export function montarPainel(entrada: EntradaPainel, filtro: Filtro, hoje: Date, ocultarAgendados = true) {
  const mapas = mapearHistorico(entrada.histLocal, hoje);
  const agendaFuturaErp = new Set<string>();
  const hj = dataSemHora(hoje);
  for (const [cod, e] of entrada.histErp) if (e.proxContato && dataSemHora(e.proxContato) > hj) agendaFuturaErp.add(cod);

  const cont: ContagensPainel = {
    totalReceber: 0, totalVencido: 0, aVencer: 0, qtdClientes: 0, qtdDocumentos: 0, somaDiasAtraso: 0,
    titulosVencidos: 0, clientesVencidos: 0, perdaEstimada: 0, titulosMais90: 0, juros: 0, multas: 0,
    maiorDevedor: { nome: 'Nenhum', valor: 0, perc: 0 }, filtros: {},
  };
  const f = (k: string) => (cont.filtros[k] ??= { qtd: 0, valor: 0 });
  const vistos: Record<string, Set<string>> = {};
  const marca = (k: string, chave: string, valor: number) => {
    const s = (vistos[k] ??= new Set());
    const c = f(k);
    c.valor += valor;
    if (!s.has(chave)) { s.add(chave); c.qtd++; }
  };
  const devedores = new Map<string, { nome: string; valor: number }>();
  const clientesUnicos = new Set<string>();
  const clientes: ClientePainel[] = [];
  let atual: ClientePainel | null = null;

  for (const l of entrada.titulos) {
    const cod = codPadrao(l.codigo);
    const erp = entrada.histErp.get(cod);
    const t = titulosDeLinha(l, hoje, mapas, erp);
    // último registro do cliente era de acordo, mas o acordo deste título foi cancelado depois dele:
    // não conta mais como acordo (a régua volta a mandar, a negativação volta a considerar e a fila mostra o cancelamento)
    if (erp?.ultimaData && grupoDaSituacao(t.situacao, entrada.gruposSituacao) === 'ACORDO') {
      const cancelado = entrada.acordosCancelados?.get(chaveDoc(l.doc));
      if (cancelado && erp.ultimaData <= cancelado) t.situacao = SIT_ACORDO_CANCELADO;
    }
    cont.qtdDocumentos++;
    cont.juros += t.juros;
    cont.multas += t.multa;
    clientesUnicos.add(cod);

    if (t.dias > 0) {
      cont.somaDiasAtraso += t.dias;
      cont.titulosVencidos++;
      marca('VENCIDOS', cod, 0);
    }
    const d = devedores.get(cod);
    if (d) d.valor += t.valorAtual; else devedores.set(cod, { nome: l.nome, valor: t.valorAtual });

    switch (t.faixa) {
      case 'A VENCER': cont.aVencer += t.valorAtual; marca('A VENCER', cod, t.valorAtual); break;
      case 'PRÓXIMOS 7': cont.aVencer += t.valorAtual; marca('A VENCER', cod, t.valorAtual); marca('PROX7', cod, t.valorAtual); break;
      case 'VENCE HOJE': cont.aVencer += t.valorAtual; marca('VENCE HOJE', cod, t.valorAtual); marca('A VENCER', cod, t.valorAtual); break;
      case 'VENCIDO 1-30': cont.totalVencido += t.valorAtual; marca('1-30', cod, t.valorAtual); break;
      case 'VENCIDO 31-60': cont.totalVencido += t.valorAtual; marca('31-60', cod, t.valorAtual); break;
      case 'VENCIDO 61-90': cont.totalVencido += t.valorAtual; marca('61-90', cod, t.valorAtual); break;
      case 'VENCIDO +90':
        cont.totalVencido += t.valorAtual; cont.perdaEstimada += t.valorAtual; cont.titulosMais90++;
        marca('+90', cod, t.valorAtual); break;
    }
    cont.totalReceber += t.valorAtual;
    marca('TODOS', cod, t.valorAtual);

    const docK = chaveDoc(l.doc);
    const vencK = isoData(l.vencimento);
    let sitDoc = grupoDaSituacao(doTitulo(mapas.situacaoDoc, docK, vencK) ?? '', entrada.gruposSituacao);
    // acordo cancelado: a situação "acordo" registrada antes do cancelamento não vale mais
    // (se o operador registrar um acordo novo depois, o título volta a contar)
    if (sitDoc === 'ACORDO') {
      const cancelado = entrada.acordosCancelados?.get(docK);
      const quando = doTitulo(mapas.situacaoData, docK, vencK);
      if (cancelado && (!quando || quando <= cancelado)) sitDoc = '';
    }
    // contados por cliente (como a régua); o valor é a soma dos títulos nessa situação
    if (sitDoc === 'ACORDO') marca('ACORDO', cod, t.valorAtual);
    if (sitDoc === 'NEGOCIACAO') marca('NEGOCIACAO', cod, t.valorAtual);

    let mostrar = deveMostrar(filtro, t.faixa, sitDoc);
    // Acordo e negociação quase sempre têm próxima cobrança futura: nesses filtros
    // o título aparece mesmo agendado (senão o botão conta e a lista vem vazia).
    if (ocultarAgendados && filtro !== 'TOP10' && filtro !== 'ACORDO' && filtro !== 'NEGOCIACAO') {
      const kAg = temTitulo(mapas.agendaDoc, docK, vencK);
      if (kAg) {
        if (mapas.agendaDoc.get(kAg)) mostrar = false;
      } else if (agendaFuturaErp.has(cod) && !mapas.cliPlanilha.has(cod)) {
        mostrar = false;
      }
    }
    if (!mostrar) continue;

    if (!atual || atual.codigo !== cod) {
      atual = {
        codigo: cod, nome: l.nome, cnpj: l.cnpj ?? '', telefone: l.tel ?? '', email: l.email ?? '',
        enviosWhatsApp: mapas.whats.get(cod) ?? 0, totalOriginal: 0, totalAtual: 0,
        tarefaCom: entrada.tarefasPendentes.get(cod) ?? '', titulos: [],
      };
      clientes.push(atual);
    }
    if (l.codigoErp) {
      const cods = (atual.codigosErp ??= []);
      if (!cods.some((c) => c.base === (l.base ?? '') && c.codigo === l.codigoErp)) cods.push({ base: l.base ?? '', codigo: l.codigoErp });
    }
    atual.titulos.push(t);
    atual.totalOriginal += t.valor;
    atual.totalAtual += t.valorAtual;
  }

  cont.qtdClientes = clientesUnicos.size;
  cont.clientesVencidos = vistos['VENCIDOS']?.size ?? 0;
  delete cont.filtros['VENCIDOS'];
  let maior: { nome: string; valor: number } | null = null;
  for (const v of devedores.values()) if (!maior || v.valor > maior.valor) maior = v;
  if (maior && maior.valor > 0) {
    cont.maiorDevedor = { nome: maior.nome, valor: maior.valor, perc: cont.totalVencido > 0 ? (maior.valor / cont.totalVencido) * 100 : 0 };
  }

  let mensagem: string | undefined;
  let saida = clientes;
  if (filtro === 'TOP10') {
    const r = aplicarTop10(clientes);
    saida = r.clientes;
    mensagem = r.mensagem;
  }
  return { clientes: saida, contagens: cont, mapas, mensagem };
}

/** Top 10 devedores pelo valor vencido (desempate: maior atraso), só títulos vencidos. */
export function aplicarTop10(clientes: ClientePainel[]): { clientes: ClientePainel[]; mensagem?: string } {
  const ranking = clientes.map((c) => {
    const venc = c.titulos.filter((t) => t.dias > 0);
    return {
      c, venc,
      soma: venc.reduce((s, t) => s + t.valorAtual, 0),
      maxDias: venc.reduce((m, t) => Math.max(m, t.dias), 0),
    };
  }).filter((r) => r.venc.length > 0);
  ranking.sort((a, b) => b.soma - a.soma || b.maxDias - a.maxDias);
  const top = ranking.slice(0, 10).map((r) => ({
    ...r.c,
    titulos: r.venc,
    totalOriginal: r.venc.reduce((s, t) => s + t.valor, 0),
    totalAtual: r.soma,
  }));
  const p = ranking[0];
  const mensagem = p
    ? `Filtro Top 10 aplicado! Maior devedor (vencido): ${p.c.codigo} - ${p.c.nome} | Valor total vencido: R$ ${p.soma.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | Maior atraso: ${p.maxDias} dias`
    : 'Nenhum cliente com títulos vencidos.';
  return { clientes: top, mensagem };
}
