// ============================================================
// LICENÇA DO SISTEMA
// A chave é gerada no "Painel da empresa" (assinatura Ed25519) e fica presa ao CNPJ.
// Formato: COB1.<dados em base64url>.<assinatura em base64url>
// dados = { id, cnpj, nome, venc: 'AAAA-MM-DD' | null, usuarios, tolerancia, emitida }
//
// Situações:
//   OK          licença válida (ou sem vencimento)
//   AVISO       faltam 15 dias ou menos para vencer
//   TOLERANCIA  venceu, mas ainda dentro dos dias de tolerância: funciona normal, com aviso
//   SEM_CHAVE   nenhuma licença instalada: funciona normal por 10 dias desde o primeiro uso
//   BLOQUEADA   passou da tolerância: o sistema fica SÓ PARA CONSULTA
// ============================================================
import * as crypto from 'crypto';
import * as https from 'https';
import { lerValorSistema, gravarValorSistema } from './configuracoes';
import { lerDadosEmpresa, salvarDadosEmpresa } from './dadosEmpresa';
import { consultar } from '../db';

/** Chave pública do Painel da empresa (só confere; não gera licença). */
const CHAVE_PUBLICA = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAKFX+nBZ4/rmB2wi3eduwb4efMhRPSkU7j/ZVW5bqCYw=
-----END PUBLIC KEY-----`;
const DIAS_SEM_CHAVE = 10;
const DIAS_AVISO = 15;
const K_CHAVE = 'Licença do sistema';
const K_PRIMEIRO = 'Licença: primeiro uso sem chave';
const K_MAIOR_DATA = 'Licença: maior data vista';

export interface DadosLicenca { id: string; cnpj: string; nome: string; venc: string | null; usuarios: number; tolerancia: number; emitida: string; url?: string; teste?: boolean }
export type SituacaoLicenca = 'OK' | 'AVISO' | 'TOLERANCIA' | 'SEM_CHAVE' | 'BLOQUEADA';
export interface EstadoLicenca {
  situacao: SituacaoLicenca;
  mensagem: string;            // texto para a faixa de aviso (vazio quando OK)
  somenteConsulta: boolean;
  dados: DadosLicenca | null;
  diasParaVencer: number | null;
  usuariosAtivos: number;
}

const chavePublica = crypto.createPublicKey(CHAVE_PUBLICA);
const soNumeros = (s: string) => String(s ?? '').replace(/\D/g, '');
const dataBr = (s: string) => s.split('-').reverse().join('/');
function hojeLocal(): string { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function somaDias(d: string, n: number): string { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
function dias(de: string, ate: string): number { return Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000); }

/** Confere a assinatura. Devolve os dados ou null se a chave for falsa ou alterada. */
export function lerChave(chave: string): DadosLicenca | null {
  try {
    const [pre, corpo, ass] = String(chave ?? '').replace(/\s/g, '').split('.');
    if (pre !== 'COB1' || !corpo || !ass) return null;
    if (!crypto.verify(null, Buffer.from(corpo), chavePublica, Buffer.from(ass, 'base64url'))) return null;
    const d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')) as DadosLicenca;
    if (!d || !/^\d{11,14}$/.test(String(d.cnpj ?? ''))) return null;
    return { id: String(d.id ?? ''), cnpj: String(d.cnpj), nome: String(d.nome ?? ''), venc: d.venc ? String(d.venc) : null,
      usuarios: Math.max(1, Number(d.usuarios) || 1), tolerancia: Math.max(0, Number(d.tolerancia ?? 10) || 0), emitida: String(d.emitida ?? ''),
      teste: d.teste === true,
      url: /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(String(d.url ?? '')) ? String(d.url) : undefined };
  } catch { return null; }
}

/** "Hoje" que não volta: se alguém atrasar o relógio do servidor, vale a maior data já vista. */
async function hojeSeguro(): Promise<string> {
  const h = hojeLocal();
  const maior = (await lerValorSistema(K_MAIOR_DATA).catch(() => '')) || '';
  if (!maior || h > maior) { await gravarValorSistema(K_MAIOR_DATA, h).catch(() => undefined); return h; }
  return maior;
}

async function usuariosAtivos(): Promise<number> {
  const r = await consultar<{ N: number }>("SELECT COUNT(*) AS N FROM dbo.Cob_Usuarios WHERE Ativo = 1 AND UPPER(Nome) <> 'SUPERVISOR'").catch(() => [{ N: 0 }]);
  return r[0]?.N ?? 0;
}

let cache: { em: number; e: EstadoLicenca } | null = null;
export function limparCacheLicenca(): void { cache = null; }

export async function estadoLicenca(): Promise<EstadoLicenca> {
  if (cache && Date.now() - cache.em < 60_000) return cache.e;
  const hoje = await hojeSeguro();
  const chave = await lerValorSistema(K_CHAVE).catch(() => '');
  const emp = await lerDadosEmpresa().catch(() => null);
  const ativos = await usuariosAtivos();
  let d = chave ? lerChave(chave) : null;
  let problema = '';
  if (chave && !d) problema = 'A licença instalada não é válida.';
  if (d && emp?.cnpj && soNumeros(emp.cnpj) !== d.cnpj) { problema = 'A licença instalada é de outro CNPJ (confira Dados da empresa).'; d = null; }

  let e: EstadoLicenca;
  if (!d) {
    let primeiro = await lerValorSistema(K_PRIMEIRO).catch(() => '');
    if (!primeiro) { primeiro = hoje; await gravarValorSistema(K_PRIMEIRO, hoje).catch(() => undefined); }
    const limite = somaDias(primeiro, DIAS_SEM_CHAVE);
    const faltam = dias(hoje, limite);
    e = faltam > 0
      ? { situacao: 'SEM_CHAVE', somenteConsulta: false, dados: null, diasParaVencer: faltam, usuariosAtivos: ativos,
          mensagem: `${problema || 'O sistema está sem licença.'} Instale a licença em até ${faltam} dia(s); depois disso ele fica só para consulta.` }
      : { situacao: 'BLOQUEADA', somenteConsulta: true, dados: null, diasParaVencer: null, usuariosAtivos: ativos,
          mensagem: `${problema || 'O sistema está sem licença.'} Ele está só para consulta até a licença ser instalada (Supervisão → Licença do sistema).` };
  } else if (d.teste && d.venc) {
    // teste grátis: aviso o tempo todo para o supervisor; acabou, fica só consulta (sem tolerância)
    const faltam = dias(hoje, d.venc);
    e = faltam >= 0
      ? { situacao: 'AVISO', somenteConsulta: false, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos,
          mensagem: `Período de teste grátis até ${dataBr(d.venc)} (${faltam === 0 ? 'termina hoje' : `faltam ${faltam} dia(s)`}). Para continuar usando, fale com o fornecedor.` }
      : { situacao: 'BLOQUEADA', somenteConsulta: true, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos,
          mensagem: `O período de teste grátis terminou em ${dataBr(d.venc)}. O sistema está só para consulta até a licença ser instalada (Supervisão → Licença do sistema).` };
  } else if (!d.venc) {
    e = { situacao: 'OK', somenteConsulta: false, dados: d, diasParaVencer: null, usuariosAtivos: ativos, mensagem: '' };
  } else {
    const faltam = dias(hoje, d.venc);
    const fimTol = somaDias(d.venc, d.tolerancia);
    if (faltam > DIAS_AVISO) e = { situacao: 'OK', somenteConsulta: false, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos, mensagem: '' };
    else if (faltam >= 0) e = { situacao: 'AVISO', somenteConsulta: false, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos,
      mensagem: faltam === 0 ? 'A licença do sistema vence hoje. Peça a renovação ao fornecedor.' : `A licença do sistema vence em ${dataBr(d.venc)} (faltam ${faltam} dia(s)). Peça a renovação ao fornecedor.` };
    else if (hoje < fimTol) e = { situacao: 'TOLERANCIA', somenteConsulta: false, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos,
      mensagem: `A licença do sistema venceu em ${dataBr(d.venc)}. A partir de ${dataBr(fimTol)} o sistema fica só para consulta. Instale a licença nova.` };
    else e = { situacao: 'BLOQUEADA', somenteConsulta: true, dados: d, diasParaVencer: faltam, usuariosAtivos: ativos,
      mensagem: `A licença do sistema venceu em ${dataBr(d.venc)}. O sistema está só para consulta até a licença nova ser instalada (Supervisão → Licença do sistema).` };
  }
  cache = { em: Date.now(), e };
  return e;
}

/** Instala a chave colada pelo supervisor. Se o CNPJ da empresa estiver vazio, passa a ser o da licença. */
export async function instalarLicenca(chave: string, usuario: string): Promise<string> {
  const d = lerChave(chave);
  if (!d) throw new Error('Chave inválida. Confira se copiou a chave inteira, sem faltar nenhum pedaço.');
  const emp = await lerDadosEmpresa();
  const cnpjEmp = soNumeros(emp.cnpj);
  if (cnpjEmp && cnpjEmp !== d.cnpj) throw new Error(`Esta licença é do CNPJ ${formatarDoc(d.cnpj)} (${d.nome}), mas a empresa deste sistema está com o CNPJ ${formatarDoc(cnpjEmp)}. Peça a licença certa ao fornecedor.`);
  if (!cnpjEmp) await salvarDadosEmpresa({ ...emp, nome: emp.nome || d.nome.slice(0, 60), razaoSocial: emp.razaoSocial || d.nome, cnpj: formatarDoc(d.cnpj) }, usuario);
  await gravarValorSistema(K_CHAVE, String(chave).replace(/\s/g, ''));
  cache = null;
  return d.venc ? `Licença instalada. Vale até ${dataBr(d.venc)}, para ${d.usuarios} usuário(s).` : `Licença instalada, sem vencimento, para ${d.usuarios} usuário(s).`;
}

/** Barra ativar mais usuários do que a licença permite. */
export async function conferirLimiteUsuarios(): Promise<void> {
  const e = await estadoLicenca();
  if (!e.dados) return;
  const n = await usuariosAtivos();
  if (n >= e.dados.usuarios) throw new Error(`A licença permite ${e.dados.usuarios} usuário(s) ativo(s) e já há ${n}. Inative um usuário ou peça ao fornecedor uma licença com mais usuários.`);
}

/** O CNPJ da empresa fica preso ao da licença instalada. */
export async function conferirCnpjEmpresa(cnpjNovo: string): Promise<void> {
  const chave = await lerValorSistema(K_CHAVE).catch(() => '');
  const d = chave ? lerChave(chave) : null;
  if (d && soNumeros(cnpjNovo) !== d.cnpj) throw new Error(`O CNPJ da empresa está preso à licença do sistema (${formatarDoc(d.cnpj)}). Para mudar, peça uma licença nova ao fornecedor.`);
}

// ---------- renovação automática ----------
// A licença traz o endereço do Painel do fornecedor. A cada 30 minutos (5 quando vencida) o sistema pergunta se há
// uma licença mais nova para o seu CNPJ e instala sozinho. Sem internet, nada muda.
let timerRenovacao: NodeJS.Timeout | undefined;
let versaoSis = '';
export function iniciarRenovacao(versao: string): void {
  versaoSis = versao;
  if (timerRenovacao) return;
  let ultima = 0;
  const rodada = async () => {
    // normal: a cada 30 minutos; vencida ou bloqueada: a cada 5, para liberar logo depois do pagamento
    const e = await estadoLicenca().catch(() => null);
    const pressa = !!e && (e.situacao === 'BLOQUEADA' || e.situacao === 'TOLERANCIA' || e.situacao === 'AVISO');
    if (!pressa && Date.now() - ultima < 30 * 60_000) return;
    ultima = Date.now();
    await renovarOnline().catch(() => undefined);
  };
  setTimeout(() => void rodada(), 60_000);
  timerRenovacao = setInterval(() => void rodada(), 5 * 60_000);
}

/** Pergunta ao Painel do fornecedor se há licença nova. Devolve uma frase com o resultado. */
export async function renovarOnline(): Promise<string> {
  const chave = await lerValorSistema(K_CHAVE).catch(() => '');
  const d = chave ? lerChave(chave) : null;
  if (!d) return 'Nenhuma licença instalada: cole a primeira licença à mão.';
  if (!d.url) return 'Esta licença não tem renovação automática: quando vencer, cole a nova à mão.';
  const u = `${d.url}/api/publico/licenca?cnpj=${d.cnpj}&atual=${encodeURIComponent(d.id)}&versao=${encodeURIComponent(versaoSis)}`;
  const j = (await baixarJson(u)) as { chave?: string | null };
  const nova = j.chave ? lerChave(j.chave) : null;
  if (!nova || nova.cnpj !== d.cnpj || nova.id === d.id) return 'A licença instalada já é a mais nova.';
  // só troca se a nova vale mais (ou não vence)
  if (d.venc === null && nova.venc !== null) return 'A licença instalada já é a mais nova.';
  if (nova.venc !== null && d.venc !== null && nova.venc <= d.venc && nova.usuarios <= d.usuarios) return 'A licença instalada já é a mais nova.';
  await gravarValorSistema(K_CHAVE, String(j.chave).replace(/\s/g, ''));
  cache = null;
  const msg = nova.venc ? `Licença renovada automaticamente: vale até ${dataBr(nova.venc)}.` : 'Licença renovada automaticamente: sem vencimento.';
  console.log('[licença]', msg);
  return msg;
}

/** GET de JSON por https (sem depender do fetch do Node). */
function baixarJson(u: string): Promise<unknown> {
  return new Promise((ok, erro) => {
    const req = https.get(u, { timeout: 20_000 }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { t += c; if (t.length > 100_000) req.destroy(new Error('Resposta grande demais.')); });
      res.on('end', () => {
        if ((res.statusCode ?? 0) >= 400) return erro(new Error(`O servidor de licenças respondeu ${res.statusCode}.`));
        try { ok(JSON.parse(t)); } catch { erro(new Error('Resposta inválida do servidor de licenças.')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('O servidor de licenças não respondeu.')));
    req.on('error', erro);
  });
}

// ---------- só consulta ----------
/** Canais que continuam funcionando com a licença vencida (entrar, ler, instalar a licença, configurar o banco). */
const LIVRES = /^(auth|lic|app|inicio|banco|bases|tema|perm):/;
/** Ações que gravam ou enviam algo: barradas no modo só consulta. */
const GRAVA = /:(salvar|registrar|excluir|enviar|gerar|aprovar|recusar|incluir|remover|renomear|marcar|mover|notificar|importar|vincular|distribuir|redistribuir|criar|acao|cancelar|encerrar|restaurar|limpar|anonimizar|executar|rodar|direcionar|reagendar|protestar|disparo|ligar|testar|avisoManual|recalcular|fase)/i;

export async function conferirCanalLicenca(canal: string): Promise<void> {
  if (LIVRES.test(canal) || !GRAVA.test(canal)) return;
  const e = await estadoLicenca();
  if (e.somenteConsulta) throw new Error(`${e.mensagem} Nada foi gravado.`);
}

/** Tarefas automáticas (régua, envios, distribuição) param com a licença vencida; o backup continua. */
export async function tarefaLiberada(tarefa: string): Promise<boolean> {
  if (tarefa === 'BACKUP') return true;
  return !(await estadoLicenca().catch(() => null))?.somenteConsulta;
}

function formatarDoc(d: string): string {
  return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d;
}
