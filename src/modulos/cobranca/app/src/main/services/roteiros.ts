// ============================================================
// ROTEIRO DE ABORDAGEM (botão "Como abordar" no painel do cliente e no registro)
// Para cada faixa de atraso: objetivo, tom, falas sugeridas (passo a passo da ligação),
// o que oferecer e o que evitar. Mais as respostas para as objeções mais comuns.
// Fica no grupo ROTEIROS da Cob_Config (chave "Dados", JSON). O supervisor edita.
// Marcas nas falas (o sistema troca pelos dados do cliente):
//   {cliente} {operador} {empresa} {valor} {valorOriginal} {qtd} {documento} {vencimento} {dias} {prazo}
// ============================================================
import { lerConfiguracao, salvarGrupo } from './configuracoes';

export type FaixaRoteiro = 'A_VENCER' | 'VENCE_HOJE' | 'F1_30' | 'F31_60' | 'F61_90' | 'F90';
export interface Roteiro { faixa: FaixaRoteiro; nome: string; objetivo: string; tom: string; falas: string; oferecer: string; evitar: string }
export interface Objecao { pergunta: string; resposta: string }
export interface Roteiros { roteiros: Roteiro[]; objecoes: Objecao[] }

export const FAIXAS_ROTEIRO: { faixa: FaixaRoteiro; nome: string }[] = [
  { faixa: 'A_VENCER', nome: 'A vencer' },
  { faixa: 'VENCE_HOJE', nome: 'Vence hoje' },
  { faixa: 'F1_30', nome: '1 a 30 dias' },
  { faixa: 'F31_60', nome: '31 a 60 dias' },
  { faixa: 'F61_90', nome: '61 a 90 dias' },
  { faixa: 'F90', nome: 'Mais de 90 dias' },
];

export const ROTEIROS_PADRAO: Roteiros = {
  roteiros: [
    {
      faixa: 'A_VENCER', nome: 'A vencer',
      objetivo: 'Lembrete preventivo: garantir que o cliente pague em dia. Ainda não é cobrança.',
      tom: 'Cordial, de parceiro. Nada de falar em atraso ou dívida.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Falo com o responsável pelo financeiro da {cliente}?',
        'Estou passando só para lembrar do título {documento}, de {valor}, que vence em {vencimento}.',
        'O boleto chegou certinho para vocês? Se precisar, mando a segunda via ou o PIX agora mesmo.',
        'Posso contar com o pagamento até o vencimento?',
        'Obrigado(a)! Qualquer coisa, é só chamar no financeiro.',
      ].join('\n'),
      oferecer: 'Segunda via do boleto, PIX ou atualização do e-mail de cobrança.',
      evitar: 'Tratar como devedor; insistir se o cliente já confirmou.',
    },
    {
      faixa: 'VENCE_HOJE', nome: 'Vence hoje',
      objetivo: 'Confirmar o pagamento de hoje e tirar qualquer barreira (boleto perdido, valor errado).',
      tom: 'Cordial e prático.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Falo com o responsável pelo financeiro da {cliente}?',
        'O título {documento}, de {valor}, vence hoje. O pagamento já está programado?',
        'Se for mais fácil, mando agora o PIX ou o boleto atualizado por WhatsApp.',
        'Combinado! Deixo anotado que o pagamento sai hoje.',
      ].join('\n'),
      oferecer: 'PIX na hora, segunda via, link do cliente.',
      evitar: 'Falar em juros ou multa: ainda não venceu.',
    },
    {
      faixa: 'F1_30', nome: '1 a 30 dias',
      objetivo: 'Entender o motivo do atraso e sair da ligação com uma promessa com data e valor.',
      tom: 'Amigável, mas direto ao ponto.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Falo com o responsável pelo financeiro da {cliente}?',
        'Consta em aberto {qtd} título(s), num total de {valor}. O mais antigo, {documento}, venceu em {vencimento}, há {dias} dias.',
        'Aconteceu alguma coisa? Teve algum problema com a mercadoria ou com a nota?',
        'Para qual dia consigo deixar anotado o pagamento? (pedir data e valor exatos)',
        'Perfeito: fica combinado {valor} até o dia ___. Vou mandar o boleto atualizado / PIX agora.',
      ].join('\n'),
      oferecer: 'Boleto atualizado ou PIX. Se for problema de mercadoria ou nota, encaminhar ao comercial em vez de insistir.',
      evitar: 'Aceitar "vou ver" ou "semana que vem" sem data. Discutir com o cliente.',
    },
    {
      faixa: 'F31_60', nome: '31 a 60 dias',
      objetivo: 'Fechar o pagamento ou um acordo hoje. Já não é esquecimento.',
      tom: 'Firme e objetivo, sempre educado.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Preciso falar com o responsável pelo financeiro da {cliente}.',
        'Os títulos em aberto já somam {valor}, com o mais antigo vencido há {dias} dias, e os juros e a multa continuam correndo.',
        'Quero resolver isso com você hoje. À vista, fica {valor}. Se precisar, consigo parcelar (usar Simular acordo).',
        'Qual dessas opções cabe melhor para vocês?',
        'Fechado: vou registrar e mandar a proposta por escrito no WhatsApp/e-mail para você confirmar.',
      ].join('\n'),
      oferecer: 'Pagamento à vista ou acordo parcelado (Simular acordo / Simular recebimento).',
      evitar: 'Aceitar nova promessa de quem já quebrou a anterior sem compromisso por escrito.',
    },
    {
      faixa: 'F61_90', nome: '61 a 90 dias',
      objetivo: 'Última chance antes de protesto ou negativação. Falar com quem decide.',
      tom: 'Formal, explicando as consequências sem ameaçar.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Preciso falar com o proprietário ou o responsável financeiro da {cliente}.',
        'O débito está em {valor}, com títulos vencidos há {dias} dias. Já tentamos contato antes sem solução.',
        'Pela nossa política, sem regularização até {prazo} o título é encaminhado para protesto/negativação.',
        'Quero evitar isso: consigo fechar hoje à vista ou num acordo. O que você consegue fazer?',
        'Vou enviar agora por escrito o valor e o prazo combinados.',
      ].join('\n'),
      oferecer: 'Acordo com entrada; prazo final por escrito. Avaliar com o comercial o bloqueio de novas vendas a prazo.',
      evitar: 'Ameaçar, falar alto ou expor a dívida a funcionários. Prometer o que a política não permite.',
    },
    {
      faixa: 'F90', nome: 'Mais de 90 dias',
      objetivo: 'Recuperar o máximo possível: quitação ou acordo.',
      tom: 'Formal e de solução.',
      falas: [
        'Bom dia! Aqui é {operador}, do financeiro da {empresa}. Preciso falar com o proprietário da {cliente}.',
        'O débito de {valor} está em aberto há mais de {dias} dias.',
        'Para encerrar essa pendência, consigo uma condição especial de quitação à vista até {prazo}.',
        'Se não for possível à vista, vamos montar um acordo que caiba no seu caixa.',
        'Sem acordo, o caso segue para as medidas de cobrança já previstas (protesto, negativação ou assessoria).',
      ].join('\n'),
      oferecer: 'Desconto de juros e multa para quitação à vista (dentro da política), acordo parcelado.',
      evitar: 'Desistir sem registrar; oferecer desconto acima do permitido sem o supervisor.',
    },
  ],
  objecoes: [
    { pergunta: '"Não tenho dinheiro agora."', resposta: 'Entendo. Quanto você consegue pagar agora e em qual data consegue o restante? (oferecer acordo com entrada)' },
    { pergunta: '"Já paguei."', resposta: 'Ótimo! Pode me mandar o comprovante pelo WhatsApp/e-mail? Assim confiro com o financeiro e dou baixa. (registrar e encaminhar)' },
    { pergunta: '"A mercadoria veio com problema."', resposta: 'Vou registrar e passar para o comercial resolver. Os títulos sem problema podemos acertar já? (separar o que está em discussão)' },
    { pergunta: '"Só o dono pode falar de pagamento."', resposta: 'Qual o melhor horário para falar com ele? Pode me passar o contato direto? (agendar retorno com data)' },
    { pergunta: '"Liga semana que vem."', resposta: 'Combinado. Que dia exatamente fica bom e qual valor posso deixar anotado para esse dia? (promessa com data)' },
    { pergunta: '"Não recebi o boleto."', resposta: 'Mando agora a segunda via atualizada ou o PIX. Qual WhatsApp/e-mail fica melhor?' },
    { pergunta: '"Os juros estão altos."', resposta: 'Os juros são do contrato, mas pagando até ___ consigo esta condição: ___. (usar Simular recebimento)' },
  ],
};

export async function lerRoteiros(): Promise<Roteiros> {
  const m = await lerConfiguracao('ROTEIROS').catch(() => ({} as Record<string, string>));
  if (!m['Dados']) return ROTEIROS_PADRAO;
  try {
    const d = JSON.parse(m['Dados']) as Roteiros;
    // garante uma entrada por faixa, mesmo que alguma tenha sido apagada
    const roteiros = FAIXAS_ROTEIRO.map(({ faixa }) => d.roteiros?.find((r) => r.faixa === faixa) ?? ROTEIROS_PADRAO.roteiros.find((r) => r.faixa === faixa)!);
    return { roteiros, objecoes: Array.isArray(d.objecoes) ? d.objecoes : ROTEIROS_PADRAO.objecoes };
  } catch { return ROTEIROS_PADRAO; }
}

export async function salvarRoteiros(d: Roteiros, usuario: string): Promise<string> {
  const txt = (v: unknown, max: number) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
  const roteiros: Roteiro[] = FAIXAS_ROTEIRO.map(({ faixa, nome }) => {
    const r = d?.roteiros?.find((x) => x.faixa === faixa);
    return { faixa, nome, objetivo: txt(r?.objetivo, 400), tom: txt(r?.tom, 300), falas: txt(r?.falas, 3000), oferecer: txt(r?.oferecer, 600), evitar: txt(r?.evitar, 600) };
  });
  const objecoes = (Array.isArray(d?.objecoes) ? d.objecoes : [])
    .map((o) => ({ pergunta: txt(o?.pergunta, 200), resposta: txt(o?.resposta, 800) }))
    .filter((o) => o.pergunta && o.resposta).slice(0, 40);
  await salvarGrupo('ROTEIROS', { Dados: JSON.stringify({ roteiros, objecoes }) }, usuario);
  return 'Roteiros de abordagem gravados.';
}

export async function restaurarRoteiros(usuario: string): Promise<string> {
  await salvarGrupo('ROTEIROS', { Dados: JSON.stringify(ROTEIROS_PADRAO) }, usuario);
  return 'Roteiros voltaram para o padrão.';
}
