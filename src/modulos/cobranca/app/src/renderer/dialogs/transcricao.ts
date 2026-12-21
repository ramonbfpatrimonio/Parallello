// ============================================================
// 🎤 TRANSCREVER LIGAÇÃO (na Observação do registro de cobrança)
// Grava em trechos de ~8 segundos dois canais separados:
//   microfone            -> o operador
//   som do computador    -> o cliente (a voz que sai no fone de ouvido)
// Cada trecho com som vai para o servidor, que devolve o texto; as falas entram na
// Observação na ordem em que aconteceram, com o nome de quem falou.
// Só funciona com a ligação feita pelo computador (softphone) e fone de ouvido.
// ============================================================
import { chamar } from '../api.js';
import { comEspera, faixaPassoAPasso, h, modal, toast } from '../ui.js';

const TRECHO_MS = 8000;
const SILENCIO = 0.012;   // volume médio abaixo disso = trecho sem fala (não manda, não paga)

let ligadaCache: { em: number; v: boolean } | null = null;
export async function transcricaoLigada(): Promise<boolean> {
  if (ligadaCache && Date.now() - ligadaCache.em < 60_000) return ligadaCache.v;
  const v = await chamar<boolean>('transc:ligada').catch(() => false);
  ligadaCache = { em: Date.now(), v };
  return v;
}

export interface Fala { quem: string; inicio: number; texto: string }

function paraBase64(b: Blob): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => erro(r.error);
    r.readAsDataURL(b);
  });
}

/** Grava um canal em trechos e manda cada trecho com fala para transcrever. */
class Canal {
  private parar = false;
  private gravador: MediaRecorder | null = null;
  pendentes = 0;
  constructor(private stream: MediaStream, private quem: string, private t0: number, private aoFalar: (f: Fala) => void, private aoErro: (m: string) => void) {}

  iniciar(): void {
    const ctx = new AudioContext();
    const analisador = ctx.createAnalyser();
    analisador.fftSize = 1024;
    ctx.createMediaStreamSource(this.stream).connect(analisador);
    const buf = new Float32Array(analisador.fftSize);
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const audio = new MediaStream(this.stream.getAudioTracks());
    const ciclo = () => {
      if (this.parar) { void ctx.close(); return; }
      const inicio = Date.now();
      let pico = 0;
      const medir = window.setInterval(() => {
        analisador.getFloatTimeDomainData(buf);
        let soma = 0; for (const v of buf) soma += v * v;
        pico = Math.max(pico, Math.sqrt(soma / buf.length));
      }, 120);
      const partes: Blob[] = [];
      const g = new MediaRecorder(audio, { mimeType: mime });
      this.gravador = g;
      g.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
      g.onstop = () => {
        clearInterval(medir);
        const segundos = (Date.now() - inicio) / 1000;
        if (pico >= SILENCIO && partes.length) void this.enviar(new Blob(partes, { type: mime }), mime, inicio - this.t0, segundos);
        ciclo();
      };
      g.start();
      window.setTimeout(() => { if (g.state !== 'inactive') g.stop(); }, TRECHO_MS);
    };
    ciclo();
  }

  private async enviar(b: Blob, mime: string, inicio: number, segundos: number): Promise<void> {
    this.pendentes++;
    try {
      const texto = await chamar<string>('transc:trecho', await paraBase64(b), mime, segundos);
      if (texto && !/^(\.|…|obrigad[oa]\.?)$/i.test(texto.trim())) this.aoFalar({ quem: this.quem, inicio, texto });
    } catch (e) { this.aoErro((e as Error).message); } finally { this.pendentes--; }
  }

  encerrar(): void {
    this.parar = true;
    if (this.gravador && this.gravador.state !== 'inactive') this.gravador.stop();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

export interface Transcritor { parar: () => Promise<void> }

/** Começa a transcrever. Devolve null se não conseguiu nem o microfone. */
export async function iniciarTranscricao(nomeOperador: string, nomeCliente: string, aoMudar: (falas: Fala[]) => void): Promise<Transcritor | null> {
  let mic: MediaStream;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    toast('Não consegui usar o microfone. Confira se o fone com microfone está conectado e liberado no Windows.', 'erro', 8000);
    return null;
  }
  // som do computador = voz do cliente no fone (no programa Cobrança vem sem perguntar)
  let somPc: MediaStream | null = null;
  try {
    const tela = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    tela.getVideoTracks().forEach((t) => t.stop());
    if (tela.getAudioTracks().length) somPc = new MediaStream(tela.getAudioTracks());
  } catch { /* sem o som do computador */ }
  if (!somPc) toast('Não consegui ouvir o som do computador: só a sua fala será transcrita. A voz do cliente só aparece com a ligação feita pelo computador e fone de ouvido.', 'info', 9000);

  const falas: Fala[] = [];
  const t0 = Date.now();
  let avisouErro = false;
  const aoFalar = (f: Fala) => { falas.push(f); falas.sort((a, b) => a.inicio - b.inicio); aoMudar([...falas]); };
  const aoErro = (m: string) => { if (!avisouErro) { avisouErro = true; toast(m, 'erro', 9000); } };
  const canais = [new Canal(mic, nomeOperador, t0, aoFalar, aoErro)];
  if (somPc) canais.push(new Canal(somPc, nomeCliente, t0, aoFalar, aoErro));
  canais.forEach((c) => c.iniciar());

  return {
    parar: async () => {
      canais.forEach((c) => c.encerrar());
      // espera os últimos trechos voltarem (até 30 s)
      for (let i = 0; i < 60 && canais.some((c) => c.pendentes > 0); i++) await new Promise((r) => setTimeout(r, 500));
    },
  };
}

/** Junta as falas em linhas "NOME: texto", unindo falas seguidas da mesma pessoa. */
export function montarTexto(falas: Fala[]): string {
  const linhas: { quem: string; texto: string }[] = [];
  for (const f of falas) {
    const ult = linhas[linhas.length - 1];
    if (ult && ult.quem === f.quem) ult.texto += ` ${f.texto}`;
    else linhas.push({ quem: f.quem, texto: f.texto });
  }
  return linhas.map((l) => `${l.quem}: ${l.texto}`).join('\n');
}

// ---------- configuração (supervisor) ----------
interface ConfigTranscricao { ligado: boolean; modelo: string; temChave: boolean; minutosMes: number; custoMinuto: number; avaliar: boolean; itens: string; itensPadrao: string; tokensMes: number }
export async function configTranscricao(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigTranscricao>('transc:ler'));
  if (!c) return;
  const m = modal('Transcrição de ligações', { largura: '640px' });
  const ligado = h('input', { type: 'checkbox', checked: c.ligado }) as HTMLInputElement;
  const chave = h('input', { class: 'campo', type: 'password', placeholder: c.temChave ? 'Chave guardada (deixe em branco para manter)' : 'sk-...', autocomplete: 'off' }) as HTMLInputElement;
  const modelo = h('input', { class: 'campo', value: c.modelo }) as HTMLInputElement;
  const custo = c.minutosMes * c.custoMinuto;
  const avaliar = h('input', { type: 'checkbox', checked: c.avaliar }) as HTMLInputElement;
  const itens = h('textarea', { class: 'campo', rows: 9 }) as HTMLTextAreaElement;
  itens.value = c.itens;
  // texto (resumo e avaliação): ~1.500 tokens por ligação; gpt-4o-mini ≈ US$ 0,40 por milhão de tokens
  const custoIA = (c.tokensMes / 1e6) * 0.4;
  m.corpo.append(
    faixaPassoAPasso('Transcrição de ligações', 'Custo: cerca de US$ 0,003 por minuto de ligação (conta OpenAI da empresa).'),
    h('p', { class: 'aviso-tarefa' },
      'O operador clica no 🎤 da Observação durante a ligação e o sistema escreve a conversa, com o nome de quem falou. ',
      h('strong', null, 'Só funciona com a ligação feita pelo computador (softphone) e fone de ouvido. '),
      'Pelo celular ou telefone de mesa o computador não ouve o cliente: só a fala do operador aparece.'),
    h('label', { class: 'rot-sozinho', style: 'margin:10px 0' }, ligado, ' Ligar a transcrição de ligações'),
    h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'Chave da API da OpenAI'),
      h('small', null, 'Crie em platform.openai.com → API keys. A cobrança é por minuto de áudio, direto na sua conta da OpenAI.'), chave),
    h('label', { class: 'rot-campo', style: 'margin-top:8px' }, h('span', { class: 'rot-rot' }, 'Modelo'), h('small', null, 'Deixe o padrão, a não ser que a OpenAI indique outro.'), modelo),
    h('p', { class: 'rot-ajuda', style: 'margin-top:10px' },
      `Uso neste mês: ${c.minutosMes.toLocaleString('pt-BR')} minuto(s) de áudio ≈ US$ ${custo.toFixed(2).replace('.', ',')} (referência: US$ ${String(c.custoMinuto).replace('.', ',')} por minuto; confira o preço atual na OpenAI). Trechos em silêncio não são enviados.`),
    h('p', { class: 'rot-ajuda' }, 'LGPD: o operador deve avisar o cliente no início que a ligação pode ser gravada/transcrita para fins de atendimento.'),
    h('h4', { class: 'cfg-sub' }, 'Resumo e qualidade das ligações'),
    h('p', { class: 'rot-ajuda' }, 'Ao parar a transcrição, o sistema oferece um resumo curto para a Observação (com a data prometida, quando houver). Ao salvar o registro, a conversa é guardada e conferida contra os itens abaixo; o resultado aparece em Equipe e relatórios → Qualidade das ligações.'),
    h('label', { class: 'rot-sozinho', style: 'margin:8px 0' }, avaliar, ' Avaliar a qualidade das ligações transcritas'),
    h('label', { class: 'rot-campo' }, h('span', { class: 'rot-rot' }, 'O que uma boa ligação deve ter'),
      h('small', null, 'Um item por linha (até 20). A nota é a parte dos itens que o operador fez, de 0 a 10. Itens que não se aplicam à ligação não contam.'), itens),
    h('div', { class: 'acoes-esq' }, h('button', { class: 'btn btn-mini', type: 'button', onclick: () => { itens.value = c.itensPadrao; } }, 'Voltar para os itens sugeridos')),
    h('p', { class: 'rot-ajuda', style: 'margin-top:8px' }, `Resumos e avaliações neste mês: ${c.tokensMes.toLocaleString('pt-BR')} tokens ≈ US$ ${custoIA.toFixed(2).replace('.', ',')} (cerca de US$ 0,001 por ligação).`));
  m.rodape.append(
    h('button', { class: 'btn', onclick: m.fechar }, 'Cancelar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const r = await comEspera(() => chamar<string>('transc:salvar', { ligado: ligado.checked, modelo: modelo.value.trim(), avaliar: avaliar.checked, itens: itens.value }, chave.value.trim()), 'Salvando...');
      if (r) { ligadaCache = null; toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
}
