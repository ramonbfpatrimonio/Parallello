// ============================================================
// CONFIGURAÇÕES (antigas abas CONFIG_FINANCEIRO e CONFIG_DISTRIBUICAO)
// Gravadas na tabela dbo.Cob_Config, valendo para toda a equipe.
// ============================================================
import { CAMPOS_EQUIPE, CHAVE_REGRA, REGRA_EMPRESA, REGRA_EQUIPE, usaRegraEquipe } from '../core/padraoTarefas';
import { consultar, transacao } from '../db';
import type { CampoConfig, Configuracoes } from '../../shared/types';
import type { MapaConfig } from '../core/regras';

export type Grupo = 'EMPRESA' | 'FINANCEIRO' | 'DISTRIBUICAO' | 'METAS' | 'SISTEMA' | 'EMAIL' | 'WHATSAPP' | 'AUTOMACAO' | 'PIX' | 'PORTAL' | 'NEGATIVACAO' | 'VENDEDORES' | 'COMISSAO' | 'TELEFONIA' | 'ALERTAS' | 'LGPD' | 'TEXTOS' | 'DOCUMENTOS' | 'METAS_AUTO' | 'ROTEIROS' | 'TRANSCRICAO' | 'BIRO';

const SIM_NAO = ['SIM', 'NÃO'];

interface Def { chave: string; padrao: string; opcoes?: string[]; sugestoes?: string[]; senha?: boolean; ajuda?: string }

export const CAMPOS_FINANCEIRO: Def[] = [
  { chave: 'Nome do setor', padrao: 'Departamento Financeiro' },
  { chave: 'E-mail do financeiro', padrao: '' },
  { chave: 'Telefone / WhatsApp do financeiro', padrao: '' },
  { chave: 'Horário de atendimento', padrao: '' },
  { chave: 'Banco', padrao: '' },
  { chave: 'Agência', padrao: '' },
  { chave: 'Conta', padrao: '' },
  { chave: 'Tipo de conta', padrao: 'CORRENTE', sugestoes: ['CORRENTE', 'POUPANÇA', 'PAGAMENTO'] },
  { chave: 'Titular', padrao: '' },
  { chave: 'CNPJ do titular', padrao: '' },
  { chave: 'Chave PIX', padrao: '' },
  { chave: 'Tipo da chave PIX', padrao: 'CNPJ', sugestoes: ['CPF', 'CNPJ', 'CELULAR', 'E-MAIL', 'ALEATÓRIA'] },
  { chave: 'Validade do PIX (dias)', padrao: '1', ajuda: '0 = sem validade no texto do PIX' },
  { chave: 'Exibir chave PIX', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Exibir PIX Copia e Cola', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Exibir QR Code PIX', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'PIX com valor', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Cidade do PIX', padrao: 'MANAUS' },
  { chave: 'Incluir dados bancários', padrao: 'SIM', opcoes: SIM_NAO, ajuda: 'Campos vazios não aparecem no rodapé.' },
  { chave: 'Mensagem adicional', padrao: '' },
];

export const CAMPOS_DISTRIBUICAO: Def[] = [
  { chave: CHAVE_REGRA, padrao: REGRA_EMPRESA, opcoes: [REGRA_EMPRESA, REGRA_EQUIPE],
    ajuda: 'MANUAL: a regra de sempre, com os blocos "Regras da empresa". AUTOMÁTICO: o sistema monta a lista do dia sozinho, pela quantidade de operadores ativos e pela carteira (blocos "Automático"). Uma desliga a outra.' },
  { chave: 'Modo de distribuição', padrao: 'MENOR CARGA', opcoes: ['MENOR CARGA', 'RODIZIO'] },
  { chave: 'Distribuição automática', padrao: 'NÃO', opcoes: ['NÃO', 'AO ATUALIZAR', 'HORARIO'] },
  { chave: 'Horário da distribuição automática', padrao: '08:00', ajuda: 'Usado no modo HORARIO (hh:mm).' },
  { chave: 'Dias mínimos de atraso', padrao: '1' },
  { chave: 'Dias máximos de atraso (0 = sem limite)', padrao: '0' },
  { chave: 'Valor mínimo vencido (R$)', padrao: '0', ajuda: 'Só números (ex.: 500 ou 500.50).' },
  { chave: 'Faixas incluídas', padrao: '1-30,31-60,61-90,+90' },
  { chave: 'Mínimo de dias sem cobrança', padrao: '2' },
  { chave: 'Ignorar clientes com agendamento futuro', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Ignorar títulos protestados', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Capacidade padrão por operador', padrao: '30' },
  { chave: 'Máximo de tarefas novas por distribuição (0 = sem limite)', padrao: '0' },
  { chave: 'Prazo da tarefa (dias)', padrao: '2' },
  { chave: 'Prioridade de distribuição', padrao: 'ATRASO', opcoes: ['ATRASO', 'VALOR'] },
  { chave: 'Concluir tarefa ao registrar cobrança', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Devolver tarefas de operador inativo', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Devolver tarefas com prazo vencido', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Ocultar cards de supervisão no painel do operador', padrao: 'SIM', opcoes: SIM_NAO },
  { chave: 'Lembrete de agendamento na tela do operador', padrao: 'SIM', opcoes: SIM_NAO, ajuda: 'Ao abrir o sistema mostra os agendamentos de hoje (com e sem hora). Antes de cada horário aparece um aviso, mesmo dentro da tarefa. Para de avisar quando o cliente é registrado. Não bloqueia nada.' },
  { chave: 'Lembrete: minutos antes do horário', padrao: '5', ajuda: 'Vale para agendamento e promessa com hora. 0 = avisa na hora exata.' },
  { chave: 'Lembrete: repetir a cada (minutos)', padrao: '10', ajuda: 'Enquanto o cliente não for registrado, o aviso volta a aparecer nesse intervalo. 0 = não repete.' },
  { chave: 'Lembrete de agendamento sem hora', padrao: 'AO ABRIR O SISTEMA', opcoes: ['AO ABRIR O SISTEMA', 'NÃO AVISAR'], ajuda: 'Agendamento de hoje sem hora: avisa ao abrir o sistema e volta no intervalo de repetição até ser registrado.' },
  { chave: 'Avisar pagamentos dos clientes cobrados', padrao: 'SIM', opcoes: SIM_NAO, ajuda: 'Ao abrir a tela do operador, um aviso só, resumido, com os pagamentos de hoje dos clientes que ele cobrou (cada pagamento uma vez). A lista completa dos 7 dias continua em Pagos (7 dias).' },
  { chave: 'Lembrete de promessas e acordos do dia', padrao: 'SIM', opcoes: SIM_NAO, ajuda: 'Ao abrir a tela do operador: promessas que vencem hoje, parcelas de acordo que vencem hoje e acordos atrasados dele.' },
  { chave: 'Lembrete de promessas e acordos: avisar de novo às', padrao: '14:00', ajuda: 'Segundo aviso no dia (hh:mm). Vazio = só ao abrir.' },
  { chave: 'Codigos de nao atendimento', padrao: '25,26,27,31', ajuda: 'Códigos do resultado de contato que contam como "não atendido".' },
  { chave: 'Supervisão: minutos sem registrar para avisar parado', padrao: '40', ajuda: 'Operador online e sem pausa declarada que passar desse tempo sem registrar cobrança aparece em vermelho (Parado há...) na Equipe agora e em Precisa de atenção. 0 = não avisa.' },
  { chave: 'Supervisão: pausa mínima para mostrar (minutos)', padrao: '15', ajuda: 'Intervalo entre dois registros a partir do qual aparece como pausa no detalhe dos registros do operador.' },
  { chave: 'Supervisão: horário de trabalho', padrao: '08:00-18:00', ajuda: 'Só dentro deste horário o sistema avisa operador parado. Formato hh:mm-hh:mm.' },
  { chave: 'Extrato: valor para o supervisor confirmar (R$)', padrao: '3000', ajuda: 'Pagamento marcado como "Conferi no extrato" (sem comprovante) a partir deste valor exige a identificação (ID do PIX, pagador) e fica para o supervisor confirmar em Pagos, aguardando baixa. A conciliação com o extrato do banco (OFX) confirma sozinha.' },
  { chave: 'Comprovante: dias para esperar a baixa', padrao: '3', ajuda: 'Com comprovante anexado, os títulos param de ser cobrados (fila, tarefas e régua) por esses dias, esperando a baixa no ERP. Passou o prazo sem baixa: voltam a ser cobrados e o supervisor é avisado.' },
  { chave: 'Sair sozinho depois de (minutos parado)', padrao: '30', ajuda: 'Segurança: se ninguém mexer no sistema (mouse ou teclado) por esse tempo, ele sai sozinho e volta para o login. Avisa 1 minuto antes. 0 = nunca sai sozinho.' },
  ...CAMPOS_EQUIPE,
];

export const CAMPOS_METAS: Def[] = [
  { chave: 'Meta de recebimento do mês (R$)', padrao: '0', ajuda: 'Meta da carteira inteira. 0 = sem meta. Só números (ex.: 500000 ou 500000.50).' },
  { chave: 'Metas por empresa', padrao: '', ajuda: 'Opcional. Formato EMPRESA=valor separado por ponto e vírgula, com o nome reduzido de cada base. Ex.: COMERCIO=300000; INDUSTRIA=200000' },
  { chave: 'Meta de ligações por dia (por operador)', padrao: '40', ajuda: 'Quantas ligações cada operador deve registrar por dia. 0 = sem meta.' },
  { chave: 'Metas de ligações por operador', padrao: '', ajuda: 'Opcional, para quem tem meta diferente. Formato NOME=quantidade; NOME=quantidade. Ex.: THIAGO ALVES=50; CARLA=30' },
  { chave: 'Meta de recuperação por operador (R$ no mês)', padrao: '0', ajuda: 'Quanto cada operador deve recuperar no mês (pagamentos de títulos que ele cobrou). 0 = sem meta individual.' },
  { chave: 'Metas de recuperação por operador', padrao: '', ajuda: 'Opcional, para quem tem meta diferente. Formato NOME=valor; NOME=valor. Ex.: THIAGO ALVES=80000; CARLA=50000' },
  { chave: 'Trabalha aos sábados', padrao: 'NÃO', opcoes: SIM_NAO, ajuda: 'Usado para calcular quanto falta receber por dia útil.' },
  { chave: 'Códigos de promessa de pagamento', padrao: '15,18', ajuda: 'Códigos do resultado de contato que contam como promessa. A data prometida é a "Próxima cobrança" do registro.' },
  { chave: 'Tolerância da promessa (dias)', padrao: '1', ajuda: 'Dias depois da data prometida em que o pagamento ainda conta como promessa cumprida.' },
  { chave: 'Acordo: desconto máximo em juros (%)', padrao: '100', ajuda: 'Limite para o operador no simulador de acordo e na isenção de juros/multa do ✓ Já pagou. Acima disso, o acordo vai para aprovação e a isenção pede a senha do SUPERVISOR. O supervisor pode passar do limite.' },
  { chave: 'Acordo: desconto máximo em multa (%)', padrao: '100', ajuda: 'Limite para o operador no simulador de acordo e na isenção de multa do ✓ Já pagou. Acima disso, o acordo vai para aprovação e a isenção pede a senha do SUPERVISOR.' },
  { chave: 'Acordo: desconto máximo no valor original (%)', padrao: '0' },
  { chave: 'Acordo: máximo de parcelas', padrao: '12' },
  { chave: 'Acordo: valor mínimo da parcela (R$)', padrao: '50' },
  { chave: 'Acordo: juros do parcelamento (% ao mês)', padrao: '0', ajuda: '0 = parcelas sem juros. Acima de 0 usa a tabela Price.' },
  { chave: 'Acordo: prazo máximo da primeira parcela (dias)', padrao: '30' },
  { chave: 'Acordo: dias de atraso para considerar quebrado', padrao: '5', ajuda: 'Parcela atrasada por mais dias do que isso marca o acordo como quebrado.' },
  { chave: 'Dias para atribuir o recebimento ao operador', padrao: '30', ajuda: 'Recuperado pela cobrança: título pago depois do vencimento, com cobrança registrada pelo operador até este número de dias antes do pagamento. O crédito vai para o último operador que registrou. Pago em dia nunca conta. Vale para qualquer forma de pagamento (boleto, retorno do banco, PIX, depósito).' },
];

function defs(grupo: Grupo): Def[] {
  return grupo === 'FINANCEIRO' ? CAMPOS_FINANCEIRO : grupo === 'DISTRIBUICAO' ? CAMPOS_DISTRIBUICAO : grupo === 'METAS' ? CAMPOS_METAS : [];
}

/** Lê o grupo como mapa chave -> valor (campos sem valor gravado usam o padrão). */
export async function lerConfiguracao(grupo: Grupo): Promise<MapaConfig> {
  const r = await consultar<{ Chave: string; Valor: string | null }>(
    'SELECT Chave, Valor FROM dbo.Cob_Config WHERE Grupo = @g', { g: grupo });
  const m: MapaConfig = {};
  for (const d of defs(grupo)) m[d.chave] = d.padrao;
  for (const l of r) m[l.Chave] = l.Valor ?? '';
  return m;
}

export async function lerValorSistema(chave: string): Promise<string> {
  const r = await consultar<{ Valor: string | null }>(
    "SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'SISTEMA' AND Chave = @c", { c: chave });
  return r[0]?.Valor ?? '';
}

export async function gravarValorSistema(chave: string, valor: string): Promise<void> {
  await salvarGrupo('SISTEMA', { [chave]: valor }, 'Sistema');
}

/** Metas editadas só na tela Metas da equipe (não aparecem mais em Configurações → Metas). */
const NA_TELA_DE_METAS = new Set([
  'Meta de recebimento do mês (R$)', 'Meta de ligações por dia (por operador)', 'Metas de ligações por operador',
  'Meta de recuperação por operador (R$ no mês)', 'Metas de recuperação por operador',
]);

export async function configuracoesParaTela(): Promise<Configuracoes> {
  const montar = async (g: Grupo): Promise<CampoConfig[]> => {
    const m = await lerConfiguracao(g);
    const lista = defs(g).filter((d) => !NA_TELA_DE_METAS.has(d.chave)).map((d) => ({
      // regra de distribuição: nomes antigos aparecem com o nome novo na tela
      chave: d.chave, valor: d.chave === CHAVE_REGRA ? (usaRegraEquipe(m[d.chave]) ? REGRA_EQUIPE : REGRA_EMPRESA) : (m[d.chave] ?? d.padrao), opcoes: d.opcoes, sugestoes: d.sugestoes, senha: d.senha, ajuda: d.ajuda,
    }));
    // campos extras gravados (por exemplo, importados da planilha) também aparecem
    for (const k of Object.keys(m)) if (!NA_TELA_DE_METAS.has(k) && k !== 'Padrão de tarefas' && !lista.some((c) => c.chave === k)) lista.push({ chave: k, valor: m[k], opcoes: undefined, sugestoes: undefined, senha: undefined, ajuda: undefined });
    return lista;
  };
  return { financeiro: await montar('FINANCEIRO'), distribuicao: await montar('DISTRIBUICAO'), metas: await montar('METAS') };
}

export async function salvarGrupo(grupo: Grupo, valores: Record<string, string>, usuario: string): Promise<void> {
  const ordem = new Map(defs(grupo).map((d, i) => [d.chave, i + 1]));
  await transacao(async (tx) => {
    for (const [chave, valor] of Object.entries(valores)) {
      const p = { g: grupo, c: chave, v: String(valor ?? ''), o: ordem.get(chave) ?? 999, u: usuario };
      const n = await tx.executar(
        'UPDATE dbo.Cob_Config SET Valor=@v, AlteradoEm=GETDATE(), AlteradoPor=@u WHERE Grupo=@g AND Chave=@c', p);
      if (n === 0) {
        await tx.executar(
          'INSERT INTO dbo.Cob_Config (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES (@g,@c,@v,@o,GETDATE(),@u)', p);
      }
    }
  });
}

/** Validações simples antes de gravar. */
export function validarConfiguracoes(fin: Record<string, string>, dist: Record<string, string>, metas?: Record<string, string>): string | null {
  const num = (v: string) => v.trim() === '' || /^\d+([.,]\d+)?$/.test(v.trim());
  for (const k of ['Dias mínimos de atraso', 'Dias máximos de atraso (0 = sem limite)', 'Mínimo de dias sem cobrança',
    'Capacidade padrão por operador', 'Máximo de tarefas novas por distribuição (0 = sem limite)', 'Prazo da tarefa (dias)', 'Valor mínimo vencido (R$)', 'Lembrete: minutos antes do horário', 'Lembrete: repetir a cada (minutos)']) {
    if (dist[k] !== undefined && !num(dist[k])) return `"${k}" precisa ser um número.`;
  }
  const hrLemb = (dist['Lembrete de promessas e acordos: avisar de novo às'] ?? '').trim();
  if (hrLemb && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(hrLemb)) return 'Lembrete de promessas e acordos: o horário deve estar no formato hh:mm (ou vazio).';
  const hora = dist['Horário da distribuição automática'];
  if (hora && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(hora.trim())) return 'Horário da distribuição automática deve estar no formato hh:mm.';
  const fx = (dist['Faixas incluídas'] ?? '').toUpperCase().replace(/\s/g, '');
  if (fx && fx !== 'TODAS' && !fx.split(',').every((f) => ['1-30', '31-60', '61-90', '+90'].includes(f))) {
    return 'Faixas incluídas: use uma lista como 1-30,31-60,61-90,+90.';
  }
  if (metas) {
    for (const k of ['Meta de recebimento do mês (R$)', 'Tolerância da promessa (dias)', 'Dias para atribuir o recebimento ao operador',
      'Acordo: desconto máximo em juros (%)', 'Acordo: desconto máximo em multa (%)', 'Acordo: desconto máximo no valor original (%)',
      'Acordo: máximo de parcelas', 'Acordo: valor mínimo da parcela (R$)', 'Acordo: juros do parcelamento (% ao mês)', 'Acordo: prazo máximo da primeira parcela (dias)',
      'Acordo: dias de atraso para considerar quebrado']) {
      if (metas[k] !== undefined && !num(metas[k])) return `"${k}" precisa ser um número.`;
    }
    const pm = (metas['Metas por empresa'] ?? '').trim();
    if (pm && !pm.split(';').map((x) => x.trim()).filter(Boolean).every((x) => /^[^=]+=\s*\d+([.,]\d+)?$/.test(x))) {
      return 'Metas por empresa: use o formato EMPRESA=valor; EMPRESA=valor (ex.: COMERCIO=300000; INDUSTRIA=200000).';
    }
    if (metas['Meta de ligações por dia (por operador)'] !== undefined && !/^\d{1,4}$/.test(metas['Meta de ligações por dia (por operador)'].trim() || '0')) {
      return '"Meta de ligações por dia" precisa ser um número inteiro.';
    }
    const ml = (metas['Metas de ligações por operador'] ?? '').trim();
    if (ml && !ml.split(';').map((x) => x.trim()).filter(Boolean).every((x) => /^[^=]+=\s*\d{1,4}$/.test(x))) {
      return 'Metas de ligações por operador: use o formato NOME=quantidade; NOME=quantidade (ex.: THIAGO ALVES=50; CARLA=30).';
    }
    const cods = (metas['Códigos de promessa de pagamento'] ?? '').trim();
    if (cods && !/^\d{1,2}(\s*,\s*\d{1,2})*$/.test(cods)) return 'Códigos de promessa: use números separados por vírgula (ex.: 15,18).';
  }
  const v = fin['Validade do PIX (dias)'];
  if (v !== undefined && !/^\d*$/.test(v.trim())) return 'Validade do PIX deve ser um número de dias.';
  return null;
}

/** Meta diária de ligações de cada operador (geral, com exceções por nome). */
export async function metaLigacoes(): Promise<(operador: string) => number> {
  const c = await lerConfiguracao('METAS');
  const geral = Math.max(0, parseInt(String(c['Meta de ligações por dia (por operador)'] ?? '40').trim(), 10) || 0);
  const exc = new Map<string, number>();
  for (const p of String(c['Metas de ligações por operador'] ?? '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) exc.set(p.slice(0, i).trim().toUpperCase(), Math.max(0, parseInt(p.slice(i + 1), 10) || 0));
  }
  return (op: string) => exc.get(op.trim().toUpperCase()) ?? geral;
}

/** Tempos do aviso de operador parado na supervisão. */
export async function temposSupervisao(): Promise<{ minParado: number; minPausa: number; inicio: number; fim: number }> {
  const c = await lerConfiguracao('DISTRIBUICAO').catch(() => ({} as MapaConfig));
  const n = (k: string, pad: number) => { const v = parseInt(String(c[k] ?? '').trim(), 10); return Number.isFinite(v) && v >= 0 ? v : pad; };
  const hm = (t: string, pad: number) => { const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(t.trim()); return m ? Math.min(24 * 60, Number(m[1]) * 60 + Number(m[2] ?? 0)) : pad; };
  const [a, b] = String(c['Supervisão: horário de trabalho'] ?? '08:00-18:00').split('-');
  const inicio = hm(a ?? '', 8 * 60), fim = hm(b ?? '', 18 * 60);
  return { minParado: n('Supervisão: minutos sem registrar para avisar parado', 40), minPausa: n('Supervisão: pausa mínima para mostrar (minutos)', 15), inicio, fim: fim > inicio ? fim : 18 * 60 };
}

/** Minutos parado até o sistema sair sozinho (0 = desligado). */
export async function minutosInatividade(): Promise<number> {
  const c = await lerConfiguracao('DISTRIBUICAO').catch(() => ({} as MapaConfig));
  const n = parseInt(String(c['Sair sozinho depois de (minutos parado)'] ?? '30').trim(), 10);
  return Number.isFinite(n) && n > 0 ? Math.max(2, n) : 0;
}
