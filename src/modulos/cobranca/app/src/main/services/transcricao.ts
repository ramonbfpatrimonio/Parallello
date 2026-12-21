// ============================================================
// TRANSCRIÇÃO DE LIGAÇÕES (botão 🎤 na Observação do registro)
// O computador do operador grava em trechos curtos o microfone (operador) e o som que sai
// no fone (cliente). Cada trecho vem para cá e é transcrito pelo serviço da OpenAI.
// Configuração no grupo TRANSCRICAO da Cob_Config (a chave da API fica cifrada).
// Uso do mês (minutos) no grupo SISTEMA, para acompanhar o custo.
// ============================================================
import * as https from 'https';
import { lerConfiguracao, salvarGrupo, lerValorSistema, gravarValorSistema } from './configuracoes';
import { cifrarSegredo, decifrarSegredo } from '../config';
/** mês local (aaaa-mm), não o do horário UTC: depois das 20h do último dia ainda é este mês */
export const mesLocal = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };


export interface ConfigTranscricao { ligado: boolean; modelo: string; temChave: boolean; minutosMes: number; custoMinuto: number; avaliar: boolean; itens: string; itensPadrao: string; tokensMes: number }
const MODELO_PADRAO = 'gpt-4o-mini-transcribe';
const CUSTO_MINUTO_US = 0.0045;
/** O que uma boa ligação de cobrança deve ter (um item por linha; o supervisor muda em Transcrição de ligações). */
export const ITENS_PADRAO = [
  'Se identificou (nome e empresa)',
  'Confirmou que falava com o responsável pelo pagamento',
  'Avisou que a ligação pode ser gravada',
  'Informou o valor e os títulos em atraso',
  'Perguntou o motivo do atraso',
  'Ofereceu uma forma de pagamento (PIX, boleto ou acordo)',
  'Conseguiu uma data de pagamento ou um próximo passo',
  'Confirmou o combinado no final',
  'Foi educado, sem ameaçar nem pressionar demais',
].join('\n');   // referência para a estimativa na tela (confira o preço atual da OpenAI)

const chaveUso = () => `Transcrição: segundos ${mesLocal()}`;

async function ler(): Promise<{ ligado: boolean; modelo: string; chave: string; avaliar: boolean; itens: string }> {
  const c = await lerConfiguracao('TRANSCRICAO').catch(() => ({} as Record<string, string>));
  return {
    ligado: (c['Ligado'] ?? 'NAO').toUpperCase() === 'SIM',
    modelo: (c['Modelo'] ?? '').trim() || MODELO_PADRAO,
    chave: decifrarSegredo((c['Chave da API'] ?? '').trim()),
    avaliar: (c['Avaliar qualidade'] ?? 'SIM').toUpperCase() !== 'NAO',
    itens: (c['Itens da avaliação'] ?? '').trim(),
  };
}

/** Chave da OpenAI (só com a transcrição ligada) e as opções da avaliação de qualidade. */
export async function opcoesIA(): Promise<{ chave: string; avaliar: boolean; itens: string }> {
  const c = await ler();
  return { chave: c.ligado ? c.chave : '', avaliar: c.avaliar, itens: c.itens };
}

export async function configTranscricaoParaTela(): Promise<ConfigTranscricao> {
  const c = await ler();
  const seg = Number(await lerValorSistema(chaveUso()).catch(() => '0')) || 0;
  const tok = Number(await lerValorSistema(`IA: tokens ${mesLocal()}`).catch(() => '0')) || 0;
  return { ligado: c.ligado, modelo: c.modelo, temChave: !!c.chave, minutosMes: Math.round(seg / 6) / 10, custoMinuto: CUSTO_MINUTO_US,
    avaliar: c.avaliar, itens: c.itens || ITENS_PADRAO, itensPadrao: ITENS_PADRAO, tokensMes: tok };
}

/** Só o necessário para o operador saber se mostra o botão 🎤. */
export async function transcricaoLigada(): Promise<boolean> {
  const c = await ler();
  return c.ligado && !!c.chave;
}

export async function salvarConfigTranscricao(c: { ligado: boolean; modelo: string; avaliar?: boolean; itens?: string }, chave: string, usuario: string): Promise<string> {
  const v: Record<string, string> = { Ligado: c.ligado ? 'SIM' : 'NAO', Modelo: (c.modelo || MODELO_PADRAO).trim().slice(0, 60) };
  if (c.avaliar !== undefined) v['Avaliar qualidade'] = c.avaliar ? 'SIM' : 'NAO';
  if (c.itens !== undefined) v['Itens da avaliação'] = c.itens.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 20).join('\n');
  if (chave) v['Chave da API'] = cifrarSegredo(chave.trim());
  if (c.ligado && !chave && !(await ler()).chave) throw new Error('Informe a chave da API da OpenAI para ligar a transcrição.');
  await salvarGrupo('TRANSCRICAO', v, usuario);
  return c.ligado ? 'Transcrição de ligações ligada.' : 'Transcrição de ligações desligada.';
}

/** Manda um trecho de áudio para a OpenAI e devolve o texto. */
export async function transcreverTrecho(audioBase64: string, mime: string, segundos: number): Promise<string> {
  const c = await ler();
  if (!c.ligado || !c.chave) throw new Error('A transcrição de ligações está desligada (Supervisão → Integrações → Transcrição de ligações).');
  const audio = Buffer.from(String(audioBase64 ?? ''), 'base64');
  if (!audio.length) return '';
  if (audio.length > 4 * 1024 * 1024) throw new Error('Trecho de áudio grande demais.');
  const ext = /ogg/.test(mime) ? 'ogg' : /mp4|m4a/.test(mime) ? 'mp4' : 'webm';
  const fronteira = `----cobranca${Date.now().toString(16)}`;
  const campo = (nome: string, valor: string) => Buffer.from(`--${fronteira}\r\nContent-Disposition: form-data; name="${nome}"\r\n\r\n${valor}\r\n`);
  const corpo = Buffer.concat([
    campo('model', c.modelo),
    campo('language', 'pt'),
    campo('response_format', 'json'),
    campo('prompt', 'Ligação de cobrança entre o financeiro de uma distribuidora e um cliente (supermercado). Valores em reais, datas, boletos, PIX.'),
    Buffer.from(`--${fronteira}\r\nContent-Disposition: form-data; name="file"; filename="trecho.${ext}"\r\nContent-Type: ${mime || 'audio/webm'}\r\n\r\n`),
    audio,
    Buffer.from(`\r\n--${fronteira}--\r\n`),
  ]);
  const texto = await new Promise<string>((ok, erro) => {
    const req = https.request({
      method: 'POST', hostname: 'api.openai.com', path: '/v1/audio/transcriptions', timeout: 60_000,
      headers: { Authorization: `Bearer ${c.chave}`, 'Content-Type': `multipart/form-data; boundary=${fronteira}`, 'Content-Length': corpo.length },
    }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (x) => { t += x; });
      res.on('end', () => {
        let j: { text?: string; error?: { message?: string } } = {};
        try { j = JSON.parse(t); } catch { /* resposta não é JSON */ }
        if ((res.statusCode ?? 0) >= 400) {
          const msg = j.error?.message ?? `erro ${res.statusCode}`;
          return erro(new Error(res.statusCode === 401 ? 'A chave da API da OpenAI não foi aceita. Confira em Transcrição de ligações.' : `O serviço de transcrição recusou: ${msg}`));
        }
        ok(String(j.text ?? '').trim());
      });
    });
    req.on('timeout', () => req.destroy(new Error('O serviço de transcrição não respondeu.')));
    req.on('error', (e) => erro(new Error(`Sem conexão com o serviço de transcrição: ${e.message}`)));
    req.end(corpo);
  });
  // soma o uso do mês (para acompanhar o custo)
  const k = chaveUso();
  const antes = Number(await lerValorSistema(k).catch(() => '0')) || 0;
  void gravarValorSistema(k, String(antes + Math.max(0, Math.round(Number(segundos) || 0)))).catch(() => undefined);
  return texto;
}
