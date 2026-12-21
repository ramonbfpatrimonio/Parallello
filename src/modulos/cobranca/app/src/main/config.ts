// ============================================================
// CONFIGURAÇÃO DO SERVIDOR (substitui modConfigBanco)
// Fica em dados\config.json, na pasta do sistema no servidor.
// A senha do banco é guardada criptografada (AES-256-GCM) com a
// chave em dados\chave.key, gerada na primeira vez.
// Para guardar em outro lugar, defina COBRANCA_DADOS.
// ============================================================
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ConfigBanco } from '../shared/types';

interface ArquivoConfig {
  /** Dentro do Parallello: qual conexão do Parallello é a base principal (id). */
  conexaoParallello?: string;
  banco?: { instancia: string; banco: string; usuario: string; senhaCifrada?: string };
  /** Outras bases do ERP no mesmo servidor, lidas junto com a principal. */
  basesExtras?: { banco: string; prefixo: string; ativo?: boolean; nome?: string }[];
  /** Nome reduzido da empresa da base principal (definido no próprio sistema). */
  nomePrincipal?: string;
  /** false = os títulos da base principal ficam fora da carteira (as tabelas do sistema continuam nela). */
  principalNaCarteira?: boolean;
  /** Integração com o ERP: de onde vêm clientes e títulos (ver services/cargaErp.ts). */
  integracaoErp?: IntegracaoErp;
}

// ---------- integração com o ERP ----------
export type ModoErp = 'DIRETO' | 'PADRAO';
export type TipoBancoErp = 'SQLSERVER_MESMO' | 'SQLSERVER' | 'ORACLE' | 'POSTGRES' | 'MYSQL' | 'FIREBIRD';
export type EntidadeErp = 'clientes' | 'tipos' | 'receber' | 'recebidas';
/** De-para de uma tabela: tabela do ERP + coluna (ou expressão) do ERP para cada coluna padrão; ou uma consulta pronta. */
export interface MapaEntidade { tabela: string; colunas: Record<string, string>; filtro?: string; consulta?: string }
export interface OrigemErp {
  base: string;                         // chave da base no sistema (nome do banco cadastrado)
  tipo: TipoBancoErp;
  host?: string; porta?: number; banco?: string; usuario?: string; senhaCifrada?: string;
  mapa?: Partial<Record<EntidadeErp, MapaEntidade>>;
}
export interface IntegracaoErp {
  modo: ModoErp;
  intervaloMin: number;                 // carga a cada X minutos
  diasRecebidas: number;                // carga normal: relê as baixas desses últimos dias
  mesesInicial: number;                 // carga completa: baixas desses últimos meses
  horasClientes: number;                // clientes: relê o cadastro inteiro a cada X horas
  vigiaSeg: number;                     // vigia de mudanças: consulta leve a cada X segundos (0 = desligado)
  origens: OrigemErp[];
}

export const INTEGRACAO_PADRAO: IntegracaoErp = { modo: 'DIRETO', intervaloMin: 10, diasRecebidas: 7, mesesInicial: 24, horasClientes: 6, vigiaSeg: 20, origens: [] };

let cacheIntegracao: { quando: number; v: IntegracaoErp } | null = null;
export function lerIntegracaoErp(): IntegracaoErp {
  if (cacheIntegracao && Date.now() - cacheIntegracao.quando < 5000) return cacheIntegracao.v;
  const c = ler().integracaoErp;
  const v = { ...INTEGRACAO_PADRAO, ...(c ?? {}), origens: c?.origens ?? [] };
  cacheIntegracao = { quando: Date.now(), v };
  return v;
}
export function modoErp(): ModoErp { return lerIntegracaoErp().modo === 'PADRAO' ? 'PADRAO' : 'DIRETO'; }
export function salvarIntegracaoErp(i: IntegracaoErp): void { const c = ler(); c.integracaoErp = i; gravar(c); cacheIntegracao = null; }
/** Senha da origem (decifrada) — só para conectar. */
export function senhaOrigem(o: OrigemErp): string { return o.senhaCifrada ? decifrarSegredo(o.senhaCifrada) : ''; }

export function pastaDados(): string {
  return process.env.COBRANCA_DADOS || path.join(__dirname, '..', '..', 'dados');
}

function caminho(): string {
  return path.join(pastaDados(), 'config.json');
}

function ler(): ArquivoConfig {
  try {
    return JSON.parse(fs.readFileSync(caminho(), 'utf8')) as ArquivoConfig;
  } catch {
    return {};
  }
}

/** Avisado quando a configuração muda neste computador (para publicar no banco: ver configCompartilhada.ts). */
let aoMudarConfig: (() => void) | null = null;
export function quandoMudarConfig(fn: () => void): void { aoMudarConfig = fn; }

function gravar(c: ArquivoConfig, avisar = true): void {
  fs.mkdirSync(pastaDados(), { recursive: true });
  fs.writeFileSync(caminho(), JSON.stringify(c, null, 2), 'utf8');
  cacheIntegracao = null;
  if (avisar) aoMudarConfig?.();
}

// ---------- parte da configuração que vale para todos os computadores ----------
// Empresas (bases do ERP), nome reduzido, principal na carteira e o modo da integração ficam também
// no banco: o computador instalado depois (ou que já tinha uma configuração antiga) passa a ver as
// mesmas empresas. A conexão com o banco e as senhas NÃO vão: continuam só em cada computador.
export interface ConfigCompartilhada {
  basesExtras: { banco: string; prefixo: string; ativo?: boolean; nome?: string }[];
  nomePrincipal: string;
  principalNaCarteira: boolean;
  integracaoErp: IntegracaoErp | null;
}
export function lerCompartilhada(): ConfigCompartilhada {
  const c = ler();
  return {
    basesExtras: c.basesExtras ?? [],
    nomePrincipal: (c.nomePrincipal ?? '').trim(),
    principalNaCarteira: c.principalNaCarteira !== false,
    integracaoErp: c.integracaoErp ? { ...c.integracaoErp, origens: (c.integracaoErp.origens ?? []).map(({ senhaCifrada: _s, ...o }) => o) } : null,
  };
}
/** Este computador tem algo para ensinar aos outros (não publica configuração vazia de computador novo). */
export function temConfigCompartilhada(): boolean {
  const c = lerCompartilhada();
  return c.basesExtras.length > 0 || !!c.nomePrincipal || !c.principalNaCarteira || !!c.integracaoErp;
}
/** Grava a configuração que veio do banco, mantendo a conexão e as senhas deste computador. */
export function aplicarCompartilhada(x: ConfigCompartilhada): void {
  const c = ler();
  c.basesExtras = x.basesExtras ?? [];
  c.nomePrincipal = x.nomePrincipal ?? '';
  c.principalNaCarteira = x.principalNaCarteira !== false;
  if (x.integracaoErp) {
    const senhas = new Map((c.integracaoErp?.origens ?? []).map((o) => [o.base.toUpperCase(), o.senhaCifrada]));
    c.integracaoErp = { ...x.integracaoErp, origens: (x.integracaoErp.origens ?? []).map((o) => ({ ...o, senhaCifrada: senhas.get(o.base.toUpperCase()) })) };
  } else delete c.integracaoErp;
  gravar(c, false);
}

// ---------- criptografia da senha ----------
function chave(): Buffer {
  const arq = path.join(pastaDados(), 'chave.key');
  try {
    const k = fs.readFileSync(arq);
    if (k.length === 32) return k;
  } catch { /* cria abaixo */ }
  fs.mkdirSync(pastaDados(), { recursive: true });
  const nova = crypto.randomBytes(32);
  fs.writeFileSync(arq, nova, { mode: 0o600 });
  return nova;
}

function cifrar(texto: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64')).join('.');
}

function decifrar(guardado: string): string {
  const [iv, tag, dados] = guardado.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', chave(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
}

/** Segredos de integrações (senha do SMTP, tokens do WhatsApp) gravados cifrados com a chave local. */
export function cifrarSegredo(texto: string): string { return texto ? `enc:${cifrar(texto)}` : ''; }
export function decifrarSegredo(guardado: string): string {
  if (!guardado) return '';
  if (!guardado.startsWith('enc:')) return guardado;
  try { return decifrar(guardado.slice(4)); } catch { return ''; }
}

// ---------- conexões do Parallello ----------
// Dentro do Parallello a conexão com o banco NÃO é cadastrada aqui: vem das conexões do Parallello
// (Ctrl+Shift+B na tela inicial > Conexão com o banco). O Parallello passa a lista ao ligar este servidor
// (variável PARALLELLO_CONEXOES, apagada do ambiente logo em seguida). As senhas ficam só na memória.
export interface ConexaoParallello { id: string; nome: string; instancia: string; banco: string; usuario: string; senha: string; windows?: boolean; criptografar?: boolean }
const CONEXOES_PARALLELLO: ConexaoParallello[] | null = (() => {
  const t = process.env.PARALLELLO_CONEXOES;
  if (t === undefined) return null;
  delete process.env.PARALLELLO_CONEXOES;
  try { return (JSON.parse(t) as ConexaoParallello[]).filter((c) => c && c.id); } catch { return []; }
})();
/** true = rodando dentro do Parallello (conexão vem dele). */
export function noParallello(): boolean { return CONEXOES_PARALLELLO !== null; }
/** Conexões do Parallello, sem as senhas (para a tela). */
export function conexoesParallello(): { id: string; nome: string; instancia: string; banco: string; usuario: string; windows: boolean }[] {
  return (CONEXOES_PARALLELLO ?? []).map((c) => ({ id: c.id, nome: c.nome, instancia: c.instancia, banco: c.banco, usuario: c.usuario, windows: !!c.windows }));
}
/** A conexão do Parallello usada como base principal: a escolhida, ou a primeira. */
export function conexaoParallelloEscolhida(): ConexaoParallello | null {
  const lista = CONEXOES_PARALLELLO ?? [];
  const id = ler().conexaoParallello;
  return lista.find((c) => c.id === id) ?? lista[0] ?? null;
}
export function escolherConexaoParallello(id: string): void {
  if (!(CONEXOES_PARALLELLO ?? []).some((c) => c.id === id)) throw new Error('Conexão não encontrada no Parallello.');
  const c = ler();
  c.conexaoParallello = id;
  gravar(c, false);
}
export const MSG_CONEXAO_PARALLELLO = 'A conexão com o banco é a do Parallello: na tela inicial do Parallello, aperte Ctrl+Shift+B e vá em Conexão com o banco.';

// ---------- banco ----------
export function lerConfigBanco(): (ConfigBanco & { senha: string; criptografar?: boolean }) | null {
  if (noParallello()) {
    const p = conexaoParallelloEscolhida();
    // autenticação do Windows não é aceita pelo componente de banco da Cobrança
    if (!p || p.windows || !p.instancia || !p.banco || !p.usuario || !p.senha) return null;
    return { instancia: p.instancia, banco: p.banco, usuario: p.usuario, senha: p.senha, criptografar: !!p.criptografar };
  }
  const c = ler().banco;
  if (!c || !c.instancia || !c.banco || !c.usuario || !c.senhaCifrada) return null;
  let senha = '';
  try {
    senha = decifrar(c.senhaCifrada);
  } catch {
    return null;
  }
  return { instancia: c.instancia, banco: c.banco, usuario: c.usuario, senha };
}

export function dadosBancoSemSenha(): ConfigBanco | null {
  if (noParallello()) {
    const p = conexaoParallelloEscolhida();
    return p ? { instancia: p.instancia, banco: p.banco, usuario: p.usuario } : null;
  }
  const c = ler().banco;
  return c ? { instancia: c.instancia, banco: c.banco, usuario: c.usuario } : null;
}

// ---------- instância acessível pela rede ----------
const LOCAL = /^(localhost|\.|\(local\)|127\.0\.0\.1|::1)(\\.*|,.*)?$/i;
/** "localhost", "." ou "(local)" só valem no computador do SQL Server. */
export function ehInstanciaLocal(inst: string): boolean {
  return LOCAL.test(String(inst ?? '').trim());
}
/** Troca localhost / . / (local) pelo nome deste computador (ex.: .\SQLEXPRESS → SERVIDOR-PC\SQLEXPRESS),
 *  para a mesma conexão funcionar nos outros computadores e no instalador. */
export function instanciaDeRede(inst: string): string {
  const t = String(inst ?? '').trim();
  const m = LOCAL.exec(t);
  return m ? `${(process.env.COMPUTERNAME || os.hostname()).toUpperCase()}${m[2] ?? ''}` : t;
}

export function salvarConfigBanco(cfg: ConfigBanco & { senha: string }): void {
  if (noParallello()) throw new Error(MSG_CONEXAO_PARALLELLO);
  const atual = ler();
  atual.banco = {
    instancia: cfg.instancia.trim(), banco: cfg.banco.trim(), usuario: cfg.usuario.trim(),
    senhaCifrada: cifrar(cfg.senha),
  };
  gravar(atual);
}

// ---------- outras bases do ERP (mesmo servidor) ----------
/** Bases extras cadastradas. Com todas=true inclui as que foram retiradas da carteira. */
export function lerBasesExtras(todas = false): { banco: string; prefixo: string; nome?: string; ativo?: boolean }[] {
  return (ler().basesExtras ?? []).filter((b) => b && b.banco && b.prefixo && (todas || b.ativo !== false));
}

export function principalNaCarteira(): boolean {
  return ler().principalNaCarteira !== false;
}

export function definirPrincipalNaCarteira(sim: boolean): void {
  const c = ler();
  c.principalNaCarteira = sim;
  gravar(c);
}

/** Inclui uma base. A sigla (E2, E3...) é dada uma vez e nunca muda, porque vai gravada no histórico. */
export function incluirBaseExtra(banco: string, nomeReduzido: string): { banco: string; prefixo: string } {
  const c = ler();
  const lista = c.basesExtras ?? [];
  const nome = banco.trim();
  const existente = lista.find((b) => b.banco.toUpperCase() === nome.toUpperCase());
  if (existente) {
    existente.ativo = true;   // volta com a mesma sigla de antes
    existente.nome = nomeReduzido.trim();
    c.basesExtras = lista;
    gravar(c);
    return existente;
  }
  const usados = new Set(lista.map((b) => b.prefixo));
  let n = 2;
  while (usados.has(`E${n}`)) n++;
  const nova = { banco: nome, prefixo: `E${n}`, nome: nomeReduzido.trim() };
  c.basesExtras = [...lista, nova];
  gravar(c);
  return nova;
}

/** Tira a base da carteira sem apagar a sigla (o histórico dela continua ligado a ela). */
export function removerBaseExtra(banco: string): void {
  const c = ler();
  for (const b of c.basesExtras ?? []) if (b.banco.toUpperCase() === banco.trim().toUpperCase()) b.ativo = false;
  gravar(c);
}

export function lerNomePrincipal(): string {
  return (ler().nomePrincipal ?? '').trim();
}

/** Muda o nome reduzido de uma base (a principal ou uma extra). */
export function renomearBase(banco: string, nomeReduzido: string, principal: boolean): void {
  const c = ler();
  if (principal) c.nomePrincipal = nomeReduzido.trim();
  else for (const b of c.basesExtras ?? []) if (b.banco.toUpperCase() === banco.trim().toUpperCase()) b.nome = nomeReduzido.trim();
  gravar(c);
}
