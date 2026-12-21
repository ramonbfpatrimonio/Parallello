// ============================================================
// IA DAS LIGAÇÕES (usa a mesma chave da OpenAI da transcrição)
//  - resumo da conversa para a Observação do registro
//  - avaliação da qualidade da ligação (checklist do supervisor)
// Uso do mês (tokens) no grupo SISTEMA, para acompanhar o custo.
// ============================================================
import * as https from 'https';
import { lerValorSistema, gravarValorSistema } from './configuracoes';
import { opcoesIA, ITENS_PADRAO, mesLocal } from './transcricao';


const MODELO_TEXTO = 'gpt-4o-mini';

type Msg = { role: 'system' | 'user'; content: string };

/** Chama o chat da OpenAI pedindo a resposta em JSON. */
async function chatJson<T>(chave: string, mensagens: Msg[]): Promise<T> {
  const corpo = Buffer.from(JSON.stringify({ model: MODELO_TEXTO, temperature: 0.2, response_format: { type: 'json_object' }, messages: mensagens }));
  const r = await new Promise<{ texto: string; tokens: number }>((ok, erro) => {
    const req = https.request({
      method: 'POST', hostname: 'api.openai.com', path: '/v1/chat/completions', timeout: 60_000,
      headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json', 'Content-Length': corpo.length },
    }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (x) => { t += x; });
      res.on('end', () => {
        let j: { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number }; error?: { message?: string } } = {};
        try { j = JSON.parse(t); } catch { /* não é JSON */ }
        if ((res.statusCode ?? 0) >= 400) {
          return erro(new Error(res.statusCode === 401 ? 'A chave da API da OpenAI não foi aceita. Confira em Transcrição de ligações.' : `O serviço de IA recusou: ${j.error?.message ?? `erro ${res.statusCode}`}`));
        }
        ok({ texto: String(j.choices?.[0]?.message?.content ?? ''), tokens: Number(j.usage?.total_tokens) || 0 });
      });
    });
    req.on('timeout', () => req.destroy(new Error('O serviço de IA não respondeu.')));
    req.on('error', (e) => erro(new Error(`Sem conexão com o serviço de IA: ${e.message}`)));
    req.end(corpo);
  });
  const k = `IA: tokens ${mesLocal()}`;
  const antes = Number(await lerValorSistema(k).catch(() => '0')) || 0;
  void gravarValorSistema(k, String(antes + r.tokens)).catch(() => undefined);
  try { return JSON.parse(r.texto) as T; } catch { throw new Error('O serviço de IA devolveu uma resposta inválida. Tente de novo.'); }
}

const hojeTexto = () => {
  const d = new Date();
  const dias = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  return `${dias[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

export interface ResumoLigacao { resumo: string; dataPrometida: string; valorPrometido: number | null; formaPagamento: string }

/** Resumo curto da conversa para a Observação, com a data prometida quando houver. */
export async function resumirLigacao(texto: string, operador: string, cliente: string): Promise<ResumoLigacao> {
  const { chave } = await opcoesIA();
  if (!chave) throw new Error('A transcrição de ligações está desligada (Supervisão → Integrações → Transcrição de ligações).');
  const conversa = String(texto ?? '').trim().slice(0, 24000);
  if (conversa.length < 30) throw new Error('A conversa ainda é curta demais para resumir.');
  const j = await chatJson<{ resumo?: string; dataPrometida?: string; valorPrometido?: number | string | null; formaPagamento?: string }>(chave, [
    { role: 'system', content: 'Você ajuda operadores de cobrança de uma distribuidora de alimentos a registrar ligações. Responda só em JSON.' },
    { role: 'user', content:
`Hoje é ${hojeTexto()}. Operador: ${operador}. Cliente: ${cliente}.
Resuma a ligação abaixo para o campo "observação" do registro de cobrança, em português, no máximo 300 caracteres, frases curtas, sem inventar nada que não foi dito. Diga com quem falou (se aparecer), o que o cliente disse, o que foi combinado e o próximo passo.
Se o cliente prometeu pagar numa data, converta para dd/mm/aaaa (ex.: "sexta" = a próxima sexta a partir de hoje).
Devolva: {"resumo": "...", "dataPrometida": "dd/mm/aaaa ou vazio", "valorPrometido": número ou null, "formaPagamento": "PIX, BOLETO, DEPÓSITO, DINHEIRO ou vazio"}

Conversa:
${conversa}` },
  ]);
  const data = /^\d{2}\/\d{2}\/\d{4}$/.test(String(j.dataPrometida ?? '').trim()) ? String(j.dataPrometida).trim() : '';
  const v = Number(String(j.valorPrometido ?? '').replace(',', '.'));
  return {
    resumo: String(j.resumo ?? '').replace(/\s+/g, ' ').trim().slice(0, 600),
    dataPrometida: data,
    valorPrometido: Number.isFinite(v) && v > 0 ? v : null,
    formaPagamento: String(j.formaPagamento ?? '').trim().toUpperCase().slice(0, 20),
  };
}

export interface ItemAvaliado { item: string; ok: boolean | null; trecho: string }
export interface Avaliacao { itens: ItemAvaliado[]; nota: number | null; pontoForte: string; melhorar: string }

/** Confere a ligação contra o checklist do supervisor. ok = null quando o item não se aplica. */
export async function avaliarLigacao(texto: string, faixa: string): Promise<Avaliacao> {
  const { chave, itens } = await opcoesIA();
  if (!chave) throw new Error('A transcrição de ligações está desligada.');
  const lista = (itens || ITENS_PADRAO).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const j = await chatJson<{ itens?: { item?: string; ok?: boolean | null | string; trecho?: string }[]; pontoForte?: string; melhorar?: string }>(chave, [
    { role: 'system', content: 'Você é um supervisor de cobrança experiente e justo. Avalia ligações pelo que foi realmente dito. Responda só em JSON.' },
    { role: 'user', content:
`Ligação de cobrança (faixa de atraso: ${faixa || 'não informada'}). As linhas começam com o nome de quem falou; a transcrição automática pode ter pequenos erros.
Para cada item do checklist diga se o operador fez (true), não fez (false) ou se não se aplica a esta ligação (null, ex.: o cliente não atendeu ou já tinha pago). Em "trecho" copie até 12 palavras da conversa que comprovam (vazio se não fez).
Checklist:
${lista.map((x, i) => `${i + 1}. ${x}`).join('\n')}
Devolva: {"itens": [{"item": "texto do item", "ok": true|false|null, "trecho": "..."}], "pontoForte": "uma frase", "melhorar": "uma frase prática para o operador"}

Conversa:
${String(texto ?? '').slice(0, 24000)}` },
  ]);
  const res: ItemAvaliado[] = lista.map((item, i) => {
    const x = j.itens?.[i] ?? j.itens?.find((y) => String(y.item ?? '').trim().toLowerCase() === item.toLowerCase());
    const ok = x?.ok === true || x?.ok === 'true' ? true : x?.ok === false || x?.ok === 'false' ? false : null;
    return { item, ok, trecho: String(x?.trecho ?? '').trim().slice(0, 160) };
  });
  const aplic = res.filter((x) => x.ok !== null);
  return {
    itens: res,
    nota: aplic.length ? Math.round((aplic.filter((x) => x.ok).length / aplic.length) * 100) / 10 : null,
    pontoForte: String(j.pontoForte ?? '').trim().slice(0, 380),
    melhorar: String(j.melhorar ?? '').trim().slice(0, 380),
  };
}
