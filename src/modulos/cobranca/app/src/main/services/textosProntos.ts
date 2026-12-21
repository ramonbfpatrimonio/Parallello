// ============================================================
// TEXTOS PRONTOS: frases padrão para a Observação do registro de cobrança.
// O operador clica e o texto entra no campo; o supervisor edita a lista.
// Fica no grupo TEXTOS da Cob_Config (chave "Lista", JSON).
// Marcas no texto:  {valor} = valor atual dos títulos · __/__/____ = data prevista
//                   ______ = o operador completa (não deixa gravar sem completar)
// ============================================================
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import type { TextoPronto } from '../../shared/types';

const D = '__/__/____';
const L = '______';

const g = (grupo: string, textos: string[]): TextoPronto[] => textos.map((texto) => ({ grupo, texto }));

export const TEXTOS_PADRAO: TextoPronto[] = [
  ...g('Não atendeu', [
    'LIGAÇÃO NÃO ATENDIDA, CHAMOU ATÉ CAIR.',
    'LIGAÇÃO CAIU NA CAIXA POSTAL, NÃO FOI DEIXADO RECADO.',
    'LIGAÇÃO CAIU NA CAIXA POSTAL, DEIXEI RECADO PEDINDO RETORNO AO FINANCEIRO.',
    'TELEFONE OCUPADO EM TODAS AS TENTATIVAS DE HOJE.',
    'TELEFONE DESLIGADO OU FORA DA ÁREA DE COBERTURA.',
    'NÚMERO INEXISTENTE OU FORA DE SERVIÇO. PRECISA ATUALIZAR O CADASTRO.',
    'NÚMERO NÃO PERTENCE AO CLIENTE. PRECISA ATUALIZAR O CADASTRO.',
    'LIGAÇÃO MUDA OU COM RUÍDO, NÃO FOI POSSÍVEL FALAR COM O CLIENTE.',
    'CLIENTE ATENDEU E DESLIGOU AO SABER QUE ERA COBRANÇA.',
    'LOJA FECHADA NO HORÁRIO DA LIGAÇÃO. TENTAR NOVAMENTE EM OUTRO HORÁRIO.',
    'CLIENTE SEM TELEFONE VÁLIDO, COBRANÇA FEITA POR E-MAIL/WHATSAPP.',
  ]),
  ...g('Recado / responsável ausente', [
    `RECADO DEIXADO COM ${L}, PEDI RETORNO AO FINANCEIRO.`,
    `RESPONSÁVEL PELO FINANCEIRO NÃO ESTAVA. RETORNAR EM ${D}.`,
    'RESPONSÁVEL EM REUNIÃO OU OCUPADO, PEDIRAM PARA LIGAR MAIS TARDE.',
    `PROPRIETÁRIO VIAJANDO, SEGUNDO ${L}. RETORNA EM ${D}.`,
    `FUNCIONÁRIO ${L} INFORMOU QUE SÓ O PROPRIETÁRIO PODE FALAR DE PAGAMENTO.`,
    `CONTADOR/ESCRITÓRIO ${L} CUIDA DOS PAGAMENTOS. PASSEI OS TÍTULOS EM ABERTO.`,
  ]),
  ...g('Promessa de pagamento', [
    `FALEI COM ${L}, PROMETEU PAGAR {valor} EM ${D}.`,
    `CLIENTE PROMETEU PAGAR O VALOR TOTAL EM ${D}.`,
    `CLIENTE VAI PAGAR R$ ${L} EM ${D} E O RESTANTE DEPOIS.`,
    `CLIENTE PROMETEU PAGAR ATÉ O FIM DA SEMANA, DIA ${D}.`,
    `CLIENTE AGUARDA RECEBER DOS CLIENTES DELE PARA PAGAR EM ${D}.`,
    `CLIENTE VAI PAGAR DEPOIS DO PAGAMENTO DOS FUNCIONÁRIOS DELE, DIA ${D}.`,
    `PROMESSA ANTERIOR NÃO FOI CUMPRIDA. CLIENTE FEZ NOVA PROMESSA PARA ${D}.`,
    `CLIENTE VAI PAGAR JUNTO COM A PRÓXIMA COMPRA, PREVISTA PARA ${D}.`,
  ]),
  ...g('Já pagou / comprovante', [
    'CLIENTE INFORMA QUE JÁ PAGOU, VAI ENVIAR O COMPROVANTE.',
    'COMPROVANTE RECEBIDO E ENCAMINHADO AO FINANCEIRO PARA DAR BAIXA.',
    'PAGAMENTO CONFIRMADO PELO FINANCEIRO, AGUARDANDO BAIXA NO SISTEMA.',
    'CLIENTE PAGOU POR DEPÓSITO/TRANSFERÊNCIA. CONFERIR COM O FINANCEIRO.',
    `CLIENTE PAGOU EM CHEQUE PARA O VENDEDOR ${L}. CONFERIR O REPASSE.`,
    'CLIENTE PAGOU O BOLETO ERRADO OU EM DUPLICIDADE. ENCAMINHADO AO FINANCEIRO.',
    'CLIENTE DIZ QUE PAGOU, MAS NÃO TEM COMPROVANTE. VERIFICAR EXTRATO.',
  ]),
  ...g('Boleto / PIX', [
    'CLIENTE PEDIU 2ª VIA DO BOLETO ATUALIZADO, ENVIADO POR E-MAIL.',
    'CLIENTE PEDIU 2ª VIA DO BOLETO ATUALIZADO, ENVIADO POR WHATSAPP.',
    'CLIENTE INFORMA QUE NÃO RECEBEU O BOLETO. ENVIADA A 2ª VIA.',
    'BOLETO VENCIDO NÃO ABRE NO BANCO. ENVIADO BOLETO COM NOVA DATA.',
    'CLIENTE PEDIU A CHAVE PIX PARA PAGAMENTO, ENVIADA.',
    `CLIENTE PEDIU PRORROGAÇÃO DO VENCIMENTO PARA ${D}. ENCAMINHADO PARA APROVAÇÃO.`,
  ]),
  ...g('Negociação', [
    `CLIENTE PEDIU PARCELAMENTO. VAI ANALISAR A PROPOSTA E RETORNAR EM ${D}.`,
    'CLIENTE PEDIU DESCONTO NOS JUROS E MULTA. ENCAMINHADO PARA O SUPERVISOR.',
    'PROPOSTA DE ACORDO ENVIADA, AGUARDANDO RESPOSTA DO CLIENTE.',
    'CLIENTE RECUSOU A PROPOSTA DE PARCELAMENTO.',
    `CLIENTE SÓ QUER NEGOCIAR COM O VENDEDOR ${L}.`,
    'CLIENTE ALEGA DIFICULDADE FINANCEIRA, SEM PREVISÃO DE PAGAMENTO.',
    'CLIENTE QUER PAGAR SÓ O VALOR ORIGINAL, SEM JUROS. ENCAMINHADO PARA O SUPERVISOR.',
  ]),
  ...g('Acordo', [
    'LEMBRETE DA PARCELA DO ACORDO ENVIADO. CLIENTE CONFIRMOU O PAGAMENTO.',
    `CLIENTE ATRASOU A PARCELA DO ACORDO. PROMETEU PAGAR EM ${D}.`,
    'CLIENTE PEDIU O BOLETO DA PRÓXIMA PARCELA DO ACORDO, ENVIADO.',
    'CLIENTE INFORMA QUE NÃO VAI CONSEGUIR CUMPRIR O ACORDO. ENCAMINHADO AO SUPERVISOR.',
  ]),
  ...g('Contestação / problema', [
    'CLIENTE NÃO RECONHECE A COMPRA. PEDIU CÓPIA DA NOTA FISCAL E DO CANHOTO.',
    'CLIENTE ALEGA QUE A MERCADORIA NÃO FOI ENTREGUE. VERIFICAR CANHOTO COM A LOGÍSTICA.',
    'CLIENTE ALEGA MERCADORIA AVARIADA OU VENCIDA. AGUARDA TROCA OU ABATIMENTO.',
    'CLIENTE ALEGA QUE DEVOLVEU A MERCADORIA. VERIFICAR COM O FATURAMENTO.',
    'CLIENTE ALEGA PREÇO DIFERENTE DO PEDIDO. VERIFICAR COM O VENDEDOR.',
    'CLIENTE CONTESTA O VALOR DOS JUROS E DA MULTA.',
    `CLIENTE AGUARDA CRÉDITO/BONIFICAÇÃO COMBINADO COM O VENDEDOR ${L}.`,
    `PENDÊNCIA ENCAMINHADA AO VENDEDOR ${L} PARA RESOLVER COM O CLIENTE.`,
    'COBRANÇA SUSPENSA ATÉ RESOLVER A PENDÊNCIA DO CLIENTE.',
  ]),
  ...g('Cadastro / contato', [
    `CLIENTE INFORMOU NOVO TELEFONE: ${L}.`,
    `CLIENTE INFORMOU NOVO E-MAIL PARA COBRANÇA: ${L}.`,
    `O CONTATO DO FINANCEIRO MUDOU. AGORA FALAR COM ${L}.`,
    'CLIENTE PEDIU QUE A COBRANÇA SEJA FEITA SÓ POR E-MAIL/WHATSAPP.',
    `CLIENTE PEDIU PARA LIGAR SÓ NO HORÁRIO ${L}.`,
  ]),
  ...g('WhatsApp / e-mail', [
    'ENVIADA MENSAGEM DE COBRANÇA POR WHATSAPP, AGUARDANDO RESPOSTA.',
    'ENVIADO E-MAIL DE COBRANÇA COM OS TÍTULOS EM ABERTO.',
    'CLIENTE VISUALIZOU A MENSAGEM NO WHATSAPP E NÃO RESPONDEU.',
    `CLIENTE RESPONDEU NO WHATSAPP: ${L}.`,
    'MENSAGEM NÃO ENTREGUE, NÚMERO SEM WHATSAPP.',
    'E-MAIL VOLTOU, ENDEREÇO INVÁLIDO. PRECISA ATUALIZAR O CADASTRO.',
  ]),
  ...g('Casos graves', [
    'CLIENTE SE RECUSA A PAGAR. SUGERIDO ENVIAR PARA NEGATIVAÇÃO/PROTESTO.',
    'CLIENTE EM RECUPERAÇÃO JUDICIAL OU FALÊNCIA. ENCAMINHADO AO JURÍDICO.',
    `EMPRESA ENCERROU AS ATIVIDADES, SEGUNDO ${L}. VERIFICAR NOVO ENDEREÇO DOS SÓCIOS.`,
    `CLIENTE FALECEU, SEGUNDO ${L}. VERIFICAR QUEM É O RESPONSÁVEL.`,
    'CLIENTE FOI AGRESSIVO NA LIGAÇÃO. ENCAMINHADO AO SUPERVISOR.',
    'CLIENTE PEDIU PARA NÃO SER MAIS CONTATADO POR TELEFONE.',
    'CLIENTE INFORMA QUE O TÍTULO ESTÁ EM DISCUSSÃO JUDICIAL. SUSPENDER A COBRANÇA.',
  ]),
];

export async function lerTextosProntos(): Promise<TextoPronto[]> {
  const m = await lerConfiguracao('TEXTOS').catch(() => ({} as Record<string, string>));
  if (!m['Lista']) return TEXTOS_PADRAO;
  try {
    const l = JSON.parse(m['Lista']) as TextoPronto[];
    return Array.isArray(l) ? l.filter((x) => x && typeof x.texto === 'string') : TEXTOS_PADRAO;
  } catch { return TEXTOS_PADRAO; }
}

export async function salvarTextosProntos(lista: TextoPronto[], usuario: string): Promise<string> {
  if (!Array.isArray(lista)) throw new Error('Lista de textos inválida.');
  const limpa: TextoPronto[] = [];
  const vistos = new Set<string>();
  for (const x of lista) {
    const texto = String(x?.texto ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
    const grupo = String(x?.grupo ?? '').replace(/\s+/g, ' ').trim() || 'Outros';
    if (!texto) continue;
    if (texto.length > 400) throw new Error(`Texto muito grande (máximo 400 letras): ${texto.slice(0, 60)}...`);
    if (vistos.has(texto)) continue;
    vistos.add(texto);
    limpa.push({ grupo: grupo.slice(0, 60), texto });
  }
  if (limpa.length > 500) throw new Error('No máximo 500 textos prontos.');
  await salvarGrupo('TEXTOS', { Lista: JSON.stringify(limpa) }, usuario);
  return `${limpa.length} textos prontos gravados.`;
}

export async function restaurarTextosPadrao(usuario: string): Promise<string> {
  await salvarGrupo('TEXTOS', { Lista: JSON.stringify(TEXTOS_PADRAO) }, usuario);
  return `Textos prontos voltaram para o padrão (${TEXTOS_PADRAO.length} textos).`;
}
