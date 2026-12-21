// ============================================================
// REGRAS DE NEGÓCIO (funções puras, sem banco e sem Electron)
// Portadas do VBA da planilha COBRANCA.xlsm.
// ============================================================
import type { ClasseSemCobranca, DiasSemCobranca, Faixa } from '../../shared/types';

// ---------- datas e formatos ----------
export function dataSemHora(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function diffDias(maior: Date, menor: Date): number {
  const a = Date.UTC(maior.getFullYear(), maior.getMonth(), maior.getDate());
  const b = Date.UTC(menor.getFullYear(), menor.getMonth(), menor.getDate());
  return Math.round((a - b) / 86400000);
}

export function addDias(d: Date, n: number): Date {
  const r = dataSemHora(d);
  r.setDate(r.getDate() + n);
  return r;
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function fmtData(d: Date | null | undefined): string {
  if (!d || isNaN(d.getTime())) return '';
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function fmtDataHora(d: Date | null | undefined): string {
  if (!d || isNaN(d.getTime())) return '';
  return `${fmtData(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function isoData(d: Date | null | undefined): string | null {
  if (!d || isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** Lê "dd/mm/aaaa", "dd/mm/aa", "ddmmaaaa" ou ISO. Devolve null se inválida. */
export function lerData(txt: string | null | undefined): Date | null {
  const t = String(txt ?? '').trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return validar(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (m) {
    let a = +m[3];
    if (a < 100) a += 2000;
    return validar(a, +m[2], +m[1]);
  }
  m = /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (m) return validar(+m[3], +m[2], +m[1]);
  return null;
}

function validar(a: number, mes: number, d: number): Date | null {
  const r = new Date(a, mes - 1, d);
  return r.getFullYear() === a && r.getMonth() === mes - 1 && r.getDate() === d ? r : null;
}

/** "830" -> "08:30", "0830" -> "08:30", "8" -> "08:00". "" se inválida. */
export function normalizarHora(txt: string | null | undefined): string {
  const so = String(txt ?? '').replace(/\D/g, '');
  let h: number, mi: number;
  if (so.length === 4) { h = +so.slice(0, 2); mi = +so.slice(2); }
  else if (so.length === 3) { h = +so.slice(0, 1); mi = +so.slice(1); }
  else if (so.length === 2 || so.length === 1) { h = +so; mi = 0; }
  else return '';
  if (h > 23 || mi > 59) return '';
  return `${p2(h)}:${p2(mi)}`;
}

export function moeda(v: number): string {
  return 'R$ ' + numeroBR(v);
}

export function numeroBR(v: number, casas = 2): string {
  return (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

/** "R$ 1.234,56" -> 1234.56 */
export function valorParaNumero(txt: string | number | null | undefined): number {
  if (typeof txt === 'number') return txt;
  let s = String(txt ?? '').replace(/R\$/g, '').replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

export function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function soNumeros(t: string): string {
  return String(t ?? '').replace(/\D/g, '');
}

/** Código do cliente sempre com 5 dígitos quando for numérico ("123" -> "00123"). */
export function codPadrao(v: unknown): string {
  const s = String(v ?? '').replace(/'/g, '').trim();
  if (!s) return '';
  return /^\d+$/.test(s) && s.length < 5 ? s.padStart(5, '0') : s;
}

export function chaveDoc(v: unknown): string {
  return String(v ?? '').trim().toUpperCase();
}

// ---------- títulos ----------
export interface CalculoTitulo {
  dias: number;
  juros: number;
  valorAtual: number;
  faixa: Faixa;
  acao: string;
}

/** Mesma regra do CarregarDadosDashboard: juros = valor * (taxa/100) * dias. */
export function calcularTitulo(valor: number, taxaJurosDia: number, multa: number, vencimento: Date, hoje: Date): CalculoTitulo {
  const venc = dataSemHora(vencimento);
  const h = dataSemHora(hoje);
  let dias = 0;
  if (venc < h) dias = diffDias(h, venc);
  let juros = 0;
  let valorAtual = valor;
  if (dias > 0) {
    juros = valor * (taxaJurosDia / 100) * dias;
    valorAtual = valor + juros + multa;
  }
  juros = round2(juros);
  valorAtual = round2(valorAtual);

  let faixa: Faixa;
  let acao: string;
  if (venc > h) {
    faixa = diffDias(venc, h) <= 7 ? 'PRÓXIMOS 7' : 'A VENCER';
    acao = 'Lembrete / Email';
  } else if (venc.getTime() === h.getTime()) {
    faixa = 'VENCE HOJE'; acao = 'Lembrete / Email';
  } else if (dias <= 30) {
    faixa = 'VENCIDO 1-30'; acao = 'Ligar / Email';
  } else if (dias <= 60) {
    faixa = 'VENCIDO 31-60'; acao = 'Cobrança Ativa / Email';
  } else if (dias <= 90) {
    faixa = 'VENCIDO 61-90'; acao = 'Notificar / Email';
  } else {
    faixa = 'VENCIDO +90'; acao = 'Protesto / Email';
  }
  return { dias, juros, valorAtual, faixa, acao };
}

/** Número da parcela pela letra depois da barra (002650-A/C -> C = 3). */
export function parcelaDoDocumento(doc: string): number {
  const i = doc.indexOf('/');
  if (i < 0) return 1;
  const l = doc.charAt(i + 1).toUpperCase();
  return l >= 'A' && l <= 'Z' ? l.charCodeAt(0) - 64 : 1;
}

// ---------- dias sem cobrança ----------
const CLASSES: Record<ClasseSemCobranca, string> = {
  URGENTE: 'Urgente', CRITICO: 'Crítico', PRIORIDADE: 'Prioridade', ATENCAO: 'Atenção', NORMAL: 'Normal', NUNCA: 'Nunca cobrado',
};

export const ROTULOS_CLASSE: Record<ClasseSemCobranca, string> = {
  URGENTE: 'Urgente (mais de 13 dias)',
  CRITICO: 'Crítico (8 a 13 dias)',
  PRIORIDADE: 'Prioridade (6 a 7 dias)',
  ATENCAO: 'Atenção (4 a 5 dias)',
  NORMAL: 'Normal (0 a 3 dias)',
  NUNCA: 'Nunca cobrado',
};

export function classificarSemCobranca(ultima: Date | null, hoje: Date): DiasSemCobranca {
  if (!ultima) return { dias: null, classe: 'NUNCA', texto: 'Nunca cobrado' };
  const d = diffDias(hoje, ultima);
  let classe: ClasseSemCobranca;
  if (d < 0) return { dias: null, classe: 'NUNCA', texto: 'Nunca cobrado' };
  if (d <= 3) classe = 'NORMAL';
  else if (d <= 5) classe = 'ATENCAO';
  else if (d <= 7) classe = 'PRIORIDADE';
  else if (d <= 13) classe = 'CRITICO';
  else classe = 'URGENTE';
  return { dias: d, classe, texto: `${d} dia${d !== 1 ? 's' : ''} - ${CLASSES[classe]}` };
}

// ---------- faixas da distribuição ----------
export function faixaPorDias(d: number): string {
  if (d <= 0) return 'A VENCER';
  if (d <= 30) return '1-30';
  if (d <= 60) return '31-60';
  if (d <= 90) return '61-90';
  return '+90';
}

export function faixaPermitida(lista: string, faixa: string): boolean {
  const l = String(lista ?? '').toUpperCase().replace(/\s/g, '');
  if (!l || l === 'TODAS') return true;
  return (',' + l + ',').includes(',' + faixa + ',');
}

export function juntarObs(antigo: string, novo: string): string {
  if (!String(antigo ?? '').trim()) return novo;
  if (!String(novo ?? '').trim()) return antigo;
  return `${antigo} | ${novo}`;
}

// ---------- configuração (chave/valor) ----------
export type MapaConfig = Record<string, string>;

export function lerCfg(cfg: MapaConfig, chave: string, padrao = ''): string {
  const alvo = chave.trim().toUpperCase();
  for (const k of Object.keys(cfg)) {
    if (k.trim().toUpperCase() === alvo) {
      const v = String(cfg[k] ?? '').trim();
      return v === '' ? padrao : v;
    }
  }
  return padrao;
}

export function ehSim(v: string): boolean {
  return String(v ?? '').trim().toUpperCase() === 'SIM';
}

export function ehNao(v: string): boolean {
  const s = String(v ?? '').trim().toUpperCase();
  return s === 'NÃO' || s === 'NAO';
}

/** ConfigSim do VBA: vazio = padrão. */
export function cfgSim(cfg: MapaConfig, chave: string, padrao = true): boolean {
  const v = lerCfg(cfg, chave).toUpperCase();
  if (!v) return padrao;
  return v === 'SIM';
}

// ---------- PIX (BR Code estático) ----------
export function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function campoPix(id: string, valor: string): string {
  return id + String(valor.length).padStart(2, '0') + valor;
}

export function crc16Pix(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function chavePixNormalizada(cfg: MapaConfig): string {
  let chave = lerCfg(cfg, 'Chave PIX');
  const tipo = lerCfg(cfg, 'Tipo da chave PIX').toUpperCase();
  if (tipo.includes('CELULAR') || tipo.includes('TELEFONE') || tipo.includes('FONE')) {
    let so = soNumeros(chave);
    if (so.startsWith('55') && so.length >= 12) so = so.slice(2);
    chave = '+55' + so;
  } else if (tipo.includes('CNPJ') || tipo.includes('CPF')) {
    chave = soNumeros(chave);
  } else if (tipo.includes('MAIL')) {
    chave = chave.toLowerCase();
  }
  return chave;
}

/** valor = 0 -> o cliente digita o valor no app do banco. */
export function gerarPixCopiaCola(cfg: MapaConfig, valor = 0): string {
  const chave = chavePixNormalizada(cfg);
  if (!chave) return '';
  let nome = semAcento(lerCfg(cfg, 'Titular')).toUpperCase();
  if (!nome) nome = semAcento(lerCfg(cfg, 'Nome do setor')).toUpperCase();
  if (!nome) nome = 'RECEBEDOR';
  nome = nome.slice(0, 25);
  let cidade = semAcento(lerCfg(cfg, 'Cidade do PIX')).toUpperCase();
  if (!cidade) cidade = 'MANAUS';
  cidade = cidade.slice(0, 15);

  const conta = campoPix('00', 'br.gov.bcb.pix') + campoPix('01', chave);
  let p = campoPix('00', '01');
  p += campoPix('01', '11');
  p += campoPix('26', conta);
  p += campoPix('52', '0000');
  p += campoPix('53', '986');
  if (valor > 0) p += campoPix('54', valor.toFixed(2));
  p += campoPix('58', 'BR');
  p += campoPix('59', nome);
  p += campoPix('60', cidade);
  p += campoPix('62', campoPix('05', '***'));
  p += '6304';
  return p + crc16Pix(p);
}

export function diasValidadePix(cfg: MapaConfig): number {
  const t = lerCfg(cfg, 'Validade do PIX (dias)');
  if (t === '') return 1;
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : 0;
}

export function dataValidadePix(cfg: MapaConfig, hoje: Date): Date {
  return addDias(hoje, diasValidadePix(cfg));
}

/** Valor do PIX projetado até a validade (soma o juro diário dos dias de validade). */
export function valorPixTitulo(valorAtual: number, dias: number, juros: number, validade: number): number {
  let extra = 0;
  if (dias > 0 && validade > 0) extra = (juros / dias) * validade;
  return round2(valorAtual + extra);
}

function linhaRod(rotulo: string, valor: string): string {
  return String(valor ?? '').trim() ? `${rotulo}: ${valor}\n` : '';
}

export function montarRodape(cfg: MapaConfig, formato: 'EMAIL' | 'WHATSAPP', valorPix: number, hoje: Date): string {
  const ini = formato === 'WHATSAPP' ? '*' : '';
  const fim = ini;
  let r = '\n--------------------------------------------------\n';
  r += `${ini}CONTATO DO FINANCEIRO${fim}\n`;
  r += linhaRod('E-mail', lerCfg(cfg, 'E-mail do financeiro'));
  r += linhaRod('Telefone/WhatsApp', lerCfg(cfg, 'Telefone / WhatsApp do financeiro'));
  r += linhaRod('Atendimento', lerCfg(cfg, 'Horário de atendimento'));

  if (lerCfg(cfg, 'Incluir dados bancários').toUpperCase() === 'SIM') {
    const banco =
      linhaRod('Banco', lerCfg(cfg, 'Banco')) +
      linhaRod('Agência', lerCfg(cfg, 'Agência')) +
      linhaRod('Conta', lerCfg(cfg, 'Conta')) +
      linhaRod('Tipo', lerCfg(cfg, 'Tipo de conta')) +
      linhaRod('Titular', lerCfg(cfg, 'Titular')) +
      linhaRod('CNPJ', lerCfg(cfg, 'CNPJ do titular'));
    if (banco) r += `\n${ini}DADOS BANCÁRIOS${fim}\n${banco}`;

    if (lerCfg(cfg, 'Chave PIX')) {
      if (cfgSim(cfg, 'Exibir chave PIX')) {
        r += `\n${ini}PIX${fim}\n`;
        r += linhaRod('Tipo da chave', lerCfg(cfg, 'Tipo da chave PIX'));
        r += linhaRod('Chave', lerCfg(cfg, 'Chave PIX'));
      }
      if (cfgSim(cfg, 'Exibir PIX Copia e Cola')) {
        const pixCC = gerarPixCopiaCola(cfg, valorPix);
        if (pixCC) {
          const usaValor = valorPix > 0 && !ehNao(lerCfg(cfg, 'PIX com valor'));
          const validade = diasValidadePix(cfg);
          const ate = fmtData(dataValidadePix(cfg, hoje));
          r += `\n${ini}PIX Copia e Cola${fim}`;
          if (usaValor) {
            r += ` (Valor: R$ ${numeroBR(valorPix)}`;
            if (validade > 0) r += ` - válido até ${ate}`;
            r += ')';
          }
          r += '\n';
          if (usaValor && validade > 0) {
            r += `Este código vale somente até ${ate}. Após essa data o valor muda por causa dos juros: solicite um novo código ao financeiro antes de pagar.\n`;
          }
          r += pixCC + '\n';
        }
      }
    }
  }
  const adic = lerCfg(cfg, 'Mensagem adicional');
  if (adic) r += `\n${adic}\n`;
  return r;
}

// ---------- resultado de contato / ligações ----------
export const RESULTADOS_CONTATO: string[] = [
  '01 - Atendido - Conversa Realizada',
  '02 - Atendido por Terceiro - Recado Deixado',
  '03 - Atendido por Terceiro - Recado Não Aceito',
  '04 - WhatsApp - Mensagem Enviada',
  '05 - WhatsApp - Mensagem Visualizada',
  '06 - WhatsApp - Resposta Recebida',
  '07 - Contato por E-mail',
  '08 - Outro Setor / Responsável',
  '09 - Cliente Já Pagou - Confirmar Baixa',
  '10 - Dúvida Esclarecida - Sem Negócio',
  '11 - Recusou Falar / Sem Interesse',
  '12 - Cliente Pediu Retorno - Com Data',
  '13 - Cliente Pediu Retorno - Sem Data',
  '14 - Em Negociação - Em Andamento',
  '15 - Acordo Fechado - Aguardando Pagamento',
  '16 - WhatsApp - Aguardando Resposta',
  '17 - Protesto - Informado ao Cliente',
  '18 - Protesto - Cliente Regularizará Imediatamente',
  '19 - Protesto - Cliente Contestou - Verificar',
  '20 - Protesto - Prazo Cumprido - Enviar para Cartório',
  '21 - Protesto - Enviado ao Cartório - Aguardando Registro',
  '22 - Protesto - Registrado - Aguardando Levantamento',
  '23 - Protesto - Pago - Solicitar Baixa no Cartório',
  '24 - Protesto - Levantado - Confirmar Recebimento',
  '25 - Não Atendido - Sem Resposta',
  '26 - Não Atendido - Linha Ocupada',
  '27 - Não Atendido - Número Inválido',
  '28 - WhatsApp - Número Sem WhatsApp',
  '29 - Recado via Correio de Voz',
  '30 - Bloqueado / Não Aceita Chamadas',
  '31 - Ligação Caiu / Sinal Ruim',
  '32 - Cliente Desconhecido / Mudou-se',
  '33 - Ligar Outro Dia',
];

export const CODIGOS_ATENDIDO = '01,02,03';
export const CODIGOS_NAO_ATENDIDO_PADRAO = '25,26,27,31';

export function codResultado(resultado: string): string {
  const t = String(resultado ?? '').replace(/ /g, ' ').trim();
  if (t.length >= 2 && /^\d\d/.test(t)) return t.slice(0, 2);
  if (/^\d$/.test(t)) return '0' + t;
  return '';
}

export function naLista(cod: string, lista: string): boolean {
  if (!cod) return false;
  return lista.replace(/;/g, ',').split(',').some((p) => ('0' + p.trim()).slice(-2) === cod);
}

/** Status para o LOG de ligações (null = não é ligação contabilizada). */
export function statusLigacao(resultado: string): 'ATENDIDA' | 'NÃO ATENDIDA' | null {
  const c = codResultado(resultado);
  if (naLista(c, CODIGOS_ATENDIDO)) return 'ATENDIDA';
  if (naLista(c, CODIGOS_NAO_ATENDIDO_PADRAO)) return 'NÃO ATENDIDA';
  return null;
}

/** Validação do registro de cobrança (MensagemErroRegistro). */
export function validarRegistro(obs: string, situacao: string): { campo: string; mensagem: string } | null {
  const txt = String(obs ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (txt.length < 20) {
    return {
      campo: 'observacao',
      mensagem: `A descrição da ocorrência precisa ter no mínimo 20 caracteres. Digitados: ${txt.length} | Faltam: ${20 - txt.length}`,
    };
  }
  if (!situacao.trim() || !situacao.includes('(') || !situacao.includes(')')) {
    return { campo: 'situacao', mensagem: 'Selecione a Situação na lista antes de gravar.' };
  }
  return null;
}

export function codigoSituacao(sit: string): string {
  const a = sit.indexOf('(');
  const b = sit.indexOf(')', a + 1);
  if (a >= 0 && b > a) return sit.slice(a + 1, b).trim();
  return '0';
}

// ---------- telefone / WhatsApp ----------
export function formatarTelefone(tel: string): string {
  let n = soNumeros(tel);
  if (n.startsWith('0')) n = n.slice(1);
  if (!n) return '';
  if (!n.startsWith('55')) n = '55' + n;
  return n;
}

// ---------- distribuição de tarefas ----------
export interface OperadorDist {
  nome: string;
  perfil: string;
  ativo: boolean;
  cap: number;
  faixas: string;
  /** Perfil de cobrador (júnior, pleno...): faixas de dias de atraso que atende. Quando existe, vale no lugar de "faixas". */
  intervalos?: [number, number | null][];
  nivel?: string;    // nome do perfil de cobrador
  atende?: string;   // texto das faixas que atende (para o resumo da distribuição)
}

/** O operador pode receber um cliente com esse atraso? */
export function podeAtender(op: OperadorDist, faixa: string, dias?: number): boolean {
  if (op.intervalos && op.intervalos.length && dias !== undefined) {
    return op.intervalos.some(([de, ate]) => dias >= de && (ate === null || dias <= ate));
  }
  return faixaPermitida(op.faixas, faixa);
}

export interface CandidatoDist {
  cod: string;
  nome: string;
  qtd: number;
  valor: number;
  dias: number;
  chave: number;
}

export function operadorElegivel(op: OperadorDist): boolean {
  return op.ativo && op.perfil !== 'SUPERVISOR';
}

export function prioridade(c: { valor: number; dias: number }, porValor: boolean): number {
  return porValor ? c.valor + c.dias / 1e6 : c.dias + c.valor / 1e9;
}

/** Escolhe o operador (índice) para uma faixa. rr guarda a posição do rodízio. */
export function escolherOperador(
  ops: OperadorDist[], aberto: number[], faixa: string, rodizio: boolean, rr: { pos: number }, dias?: number,
): number {
  const n = ops.length;
  if (rodizio) {
    for (let k = 1; k <= n; k++) {
      const idx = (((rr.pos + k) % n) + n) % n;
      if (operadorElegivel(ops[idx]) && aberto[idx] < ops[idx].cap && podeAtender(ops[idx], faixa, dias)) {
        rr.pos = idx;
        return idx;
      }
    }
    return -1;
  }
  let melhor = Number.MAX_SAFE_INTEGER;
  let escolhido = -1;
  for (let idx = 0; idx < n; idx++) {
    if (operadorElegivel(ops[idx]) && aberto[idx] < ops[idx].cap && podeAtender(ops[idx], faixa, dias)) {
      if (aberto[idx] < melhor) { melhor = aberto[idx]; escolhido = idx; }
    }
  }
  return escolhido;
}

export interface RegrasDist {
  diasMin: number;
  diasMax: number;
  valMin: number;
  faixasInc: string;
  semCob: number;
  ignAg: boolean;
  maxNovas: number;
  rodizio: boolean;
  porValor: boolean;
}

export interface EntradaCandidato { cod: string; nome: string; qtd: number; valor: number; dias: number }

/** Aplica as regras (dias, valor, faixas, já com tarefa, agenda, dias sem cobrança) e ordena. */
export function filtrarCandidatos(
  lista: EntradaCandidato[], regras: RegrasDist, comTarefa: Set<string>,
  agendaFutura: Map<string, boolean>, ultimaCobranca: Map<string, Date>, hoje: Date,
): CandidatoDist[] {
  const faixas = regras.faixasInc.toUpperCase().replace(/\s/g, '');
  const saida: CandidatoDist[] = [];
  for (const c of lista) {
    const faixa = faixaPorDias(c.dias);
    if (c.dias < regras.diasMin) continue;
    if (regras.diasMax > 0 && c.dias > regras.diasMax) continue;
    if (c.valor < regras.valMin) continue;
    if (faixas && !(',' + faixas + ',').includes(',' + faixa + ',')) continue;
    if (comTarefa.has(c.cod)) continue;
    if (regras.ignAg && agendaFutura.get(c.cod) === true) continue;
    if (regras.semCob > 0) {
      const u = ultimaCobranca.get(c.cod);
      if (u && diffDias(hoje, u) < regras.semCob) continue;
    }
    saida.push({ ...c, chave: prioridade(c, regras.porValor) });
  }
  saida.sort((a, b) => b.chave - a.chave);
  return saida;
}

// ---------- não atendidos ----------
export interface LinhaHistNA { cod: string; cliente: string; quando: Date; resultado: string; usuario: string }

export function analisarNaoAtendidos(
  linhas: LinhaHistNA[], minimo: number, desde: Date | null, codigosNao: string, codigosAtendido = CODIGOS_ATENDIDO,
): { codigo: string; cliente: string; tentativas: number; ultima: Date; operador: string }[] {
  const ultAtend = new Map<string, Date>();
  for (const l of linhas) {
    if (!l.cod) continue;
    if (naLista(codResultado(l.resultado), codigosAtendido)) {
      const a = ultAtend.get(l.cod);
      if (!a || l.quando > a) ultAtend.set(l.cod, l.quando);
    }
  }
  const acc = new Map<string, { cliente: string; qtd: number; ultima: Date; operador: string }>();
  for (const l of linhas) {
    if (!l.cod) continue;
    if (!naLista(codResultado(l.resultado), codigosNao)) continue;
    if (desde && l.quando < desde) continue;
    const a = ultAtend.get(l.cod);
    if (a && l.quando <= a) continue;
    const r = acc.get(l.cod);
    if (!r) acc.set(l.cod, { cliente: l.cliente, qtd: 1, ultima: l.quando, operador: l.usuario });
    else {
      r.qtd++;
      r.cliente = l.cliente;
      if (l.quando >= r.ultima) { r.ultima = l.quando; r.operador = l.usuario; }
    }
  }
  return [...acc.entries()]
    .filter(([, v]) => v.qtd >= minimo)
    .map(([cod, v]) => ({ codigo: cod, cliente: v.cliente, tentativas: v.qtd, ultima: v.ultima, operador: v.operador }))
    .sort((a, b) => b.tentativas - a.tentativas);
}

// ---------- resumo de ligações (frmResumo) ----------
export function ligacaoNaoAtendidaPorTexto(res: string): boolean {
  const u = res.toUpperCase();
  return u.includes('NÃO ATEND') || u.includes('NAO ATEND') || u.includes('CAIXA') || u.includes('OCUPADO') || u.includes('OCUPADA');
}
