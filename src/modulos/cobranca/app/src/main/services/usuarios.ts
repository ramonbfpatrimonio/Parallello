// ============================================================
// USUÁRIOS, LOGIN E SESSÃO (substitui frmLogin, frmUsuarios e a
// tabela de operadores D:I da CONFIG_DISTRIBUICAO)
// ============================================================
import { conferirLimiteUsuarios } from './licenca';
import { AsyncLocalStorage } from 'async_hooks';
import * as crypto from 'crypto';
import * as os from 'os';
import { consultar, executar } from '../db';
import type { Perfil, Usuario, UsuarioSessao } from '../../shared/types';
import type { OperadorDist } from '../core/regras';
import { lerConfiguracao } from './configuracoes';

// ---------- contexto da requisição ----------
// No servidor web cada navegador tem a sua sessão. O servidor executa cada
// chamada dentro de contexto.run(...), e as funções abaixo leem a sessão dali.
export interface Contexto {
  id: string;                 // identificador da sessão do navegador
  sessao: UsuarioSessao | null;
  maquina: string;            // endereço de quem chamou (para a presença)
  local: boolean;             // chamada feita no próprio servidor
}
export const contexto = new AsyncLocalStorage<Contexto>();
const semContexto: Contexto = { id: '', sessao: null, maquina: '', local: false };
function ctx(): Contexto {
  return contexto.getStore() ?? semContexto;
}


export function sessaoAtual(): UsuarioSessao | null {
  return ctx().sessao;
}

export function maquinaAtual(): string {
  return ctx().maquina || os.hostname();
}

export function chamadaLocal(): boolean {
  return ctx().local;
}

export function exigirSessao(): UsuarioSessao {
  const s = ctx().sessao;
  if (!s) throw new Error('Faça login novamente.');
  return s;
}

export function exigirSupervisor(): UsuarioSessao {
  const s = exigirSessao();
  if (!s.ehSupervisor) throw new Error('Acesso restrito a supervisores.');
  return s;
}

export function sair(): void {
  ctx().sessao = null;
}

function iniciarSessao(s: UsuarioSessao): UsuarioSessao {
  ctx().sessao = s;
  return s;
}

function montarSessao(nome: string, perfil: string): UsuarioSessao {
  const p = normalizarPerfil(perfil);
  return { nome, perfil: p, ehSupervisor: p !== 'OPERADOR', ehOperador: p !== 'SUPERVISOR' };
}

export function normalizarPerfil(p: string): Perfil {
  const u = String(p ?? '').trim().toUpperCase();
  return u === 'SUPERVISOR' || u === 'AMBOS' ? (u as Perfil) : 'OPERADOR';
}

// ---------- senha ----------
// A senha NÃO diferencia maiúscula de minúscula: o hash novo (scryptU) é feito sobre a senha em maiúsculas.
// Hashes antigos (scrypt, que diferenciavam) ainda são aceitos com a senha como foi digitada, toda em
// minúsculas ou toda em maiúsculas; no login certo eles são trocados pelo formato novo.
const normSenha = (s: string) => String(s ?? '').toLocaleUpperCase('pt-BR');

export function gerarHash(senha: string): string {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(normSenha(senha), sal, 32);
  return `scryptU$${sal.toString('base64')}$${h.toString('base64')}`;
}

// Conferência da senha em segundo plano (crypto.scrypt): o scryptSync travava o servidor inteiro a cada login,
// e com vários operadores entrando juntos um esperava o outro (login de 3,6 s com 10 e 5,9 s com 20 no teste de carga).
function scryptAsync(senha: string, sal: Buffer, tamanho: number): Promise<Buffer> {
  return new Promise((ok, falha) => crypto.scrypt(senha, sal, tamanho, (e, chave) => (e ? falha(e) : ok(chave))));
}

async function bate(senha: string, salB64: string, hB64: string): Promise<boolean> {
  const esperado = Buffer.from(hB64, 'base64');
  if (!esperado.length) return false;
  const h = await scryptAsync(senha, Buffer.from(salB64, 'base64'), esperado.length);
  return h.length === esperado.length && crypto.timingSafeEqual(h, esperado);
}

export async function conferirHash(senha: string, guardado: string | null): Promise<boolean> {
  if (!guardado) return false;
  const [alg, salB64, hB64] = guardado.split('$');
  if (!salB64 || !hB64) return false;
  if (alg === 'scryptU') return bate(normSenha(senha), salB64, hB64);
  if (alg !== 'scrypt') return false;
  const s = String(senha ?? '');
  for (const v of new Set([s, s.toLocaleLowerCase('pt-BR'), s.toLocaleUpperCase('pt-BR')])) {
    if (await bate(v, salB64, hB64)) return true;
  }
  return false;
}

/** Hash no formato antigo (diferenciava maiúscula/minúscula)? */
export const hashAntigo = (guardado: string | null) => !!guardado && guardado.startsWith('scrypt$');

// ---------- usuário SUPERVISOR padrão (fixo) ----------
// Sempre existe, não pode ser excluído, inativado, renomeado nem virar operador.
// Senha padrão: pa (aceita PA/Pa enquanto for a padrão). Pode ser trocada em "Trocar senha".
export const USUARIO_PADRAO = 'SUPERVISOR';
const SENHA_PADRAO = 'pa';
export const ehUsuarioPadrao = (nome: string): boolean => String(nome ?? '').trim().toUpperCase() === USUARIO_PADRAO;

/** Cria o SUPERVISOR padrão se não existir e corrige se alguém mexeu nele direto no banco. */
export async function garantirSupervisorPadrao(): Promise<void> {
  const u = await buscarPorNome(USUARIO_PADRAO);
  if (!u) {
    await executar(
      "INSERT INTO dbo.Cob_Usuarios (Nome, Perfil, Ativo, Capacidade, Faixas, SenhaHash) VALUES (@nome, 'SUPERVISOR', 1, 30, 'TODAS', @h)",
      { nome: USUARIO_PADRAO, h: gerarHash(SENHA_PADRAO) });
    return;
  }
  const perfil = normalizarPerfil(u.Perfil) === 'OPERADOR' ? 'SUPERVISOR' : normalizarPerfil(u.Perfil);
  if (!u.Ativo || perfil !== u.Perfil || !u.SenhaHash || u.Nome !== USUARIO_PADRAO) {
    await executar('UPDATE dbo.Cob_Usuarios SET Nome = @nome, Ativo = 1, Perfil = @perfil, SenhaHash = ISNULL(SenhaHash, @h), AlteradoEm = GETDATE() WHERE Id = @id',
      { nome: USUARIO_PADRAO, perfil, h: gerarHash(SENHA_PADRAO), id: u.Id });
  }
}

/** Volta a senha do SUPERVISOR padrão para pa. */
export async function aplicarSenhaPadraoSupervisor(): Promise<void> {
  await executar('UPDATE dbo.Cob_Usuarios SET SenhaHash = @h, AlteradoEm = GETDATE() WHERE UPPER(LTRIM(RTRIM(Nome))) = @n',
    { h: gerarHash(SENHA_PADRAO), n: USUARIO_PADRAO });
}

const usaSenhaPadrao = async (hash: string | null): Promise<boolean> => !!hash && conferirHash(SENHA_PADRAO, hash);

// ---------- consultas ----------
interface LinhaUsuario {
  Id: number; Nome: string; Perfil: string; Ativo: boolean; Capacidade: number; Faixas: string; SenhaHash: string | null; Empresas?: string | null; Nivel?: string | null;
}

function paraUsuario(r: LinhaUsuario): Usuario {
  return {
    id: r.Id, nome: r.Nome, perfil: normalizarPerfil(r.Perfil), ativo: !!r.Ativo,
    capacidade: r.Capacidade, faixas: r.Faixas || 'TODAS', temSenha: !!r.SenhaHash, empresas: String(r.Empresas ?? '').trim(), nivel: String(r.Nivel ?? '').trim(),
    padrao: ehUsuarioPadrao(r.Nome),
  };
}

export async function listarUsuarios(): Promise<Usuario[]> {
  const r = await consultar<LinhaUsuario>('SELECT * FROM dbo.Cob_Usuarios ORDER BY Nome');
  return r.map(paraUsuario);
}

export async function existeUsuario(): Promise<boolean> {
  const r = await consultar<{ n: number }>('SELECT COUNT(*) AS n FROM dbo.Cob_Usuarios');
  return (r[0]?.n ?? 0) > 0;
}

async function buscarPorNome(nome: string): Promise<LinhaUsuario | undefined> {
  const r = await consultar<LinhaUsuario>(
    'SELECT * FROM dbo.Cob_Usuarios WHERE UPPER(LTRIM(RTRIM(Nome))) = UPPER(LTRIM(RTRIM(@nome)))', { nome });
  return r[0];
}

/** Operadores para a distribuição (capacidade 0 usa a padrão da configuração). */
export async function operadoresDistribuicao(): Promise<OperadorDist[]> {
  const cfg = await lerConfiguracao('DISTRIBUICAO');
  const capPadrao = parseInt(cfg['Capacidade padrão por operador'] ?? '30', 10) || 30;
  const [us, niveis, classes] = await Promise.all([
    listarUsuarios(),
    consultar<{ Nome: string; Classes: string }>('SELECT Nome, Classes FROM dbo.Cob_NiveisCobrador').catch(() => []),
    consultar<{ Nome: string; DiasDe: number; DiasAte: number | null }>('SELECT Nome, DiasDe, DiasAte FROM dbo.Cob_ClassAtraso').catch(() => []),
  ]);
  const up = (x: unknown) => String(x ?? '').trim().toUpperCase();
  const faixaDe = new Map(classes.map((c) => [up(c.Nome), [c.DiasDe, c.DiasAte] as [number, number | null]]));
  const intervalosDo = (nivel: string): [number, number | null][] | undefined => {
    const n = niveis.find((x) => up(x.Nome) === up(nivel));
    if (!n) return undefined;
    const lista = String(n.Classes ?? '').split(',').map(up).filter(Boolean);
    if (!lista.length || lista.includes('TODAS')) return undefined;
    const r = lista.map((c) => faixaDe.get(c)).filter((x): x is [number, number | null] => !!x);
    return r.length ? r : [[-1, -1]];   // nenhuma classificação válida: não recebe nada (não vira "todas" por engano)
  };
  const diasTxt = (de: number, ate: number | null) => (ate === null ? `${de}+ dias` : `${de} a ${ate} dias`);
  const atendeDo = (nivel: string): string => {
    const n = niveis.find((x) => up(x.Nome) === up(nivel));
    const lista = String(n?.Classes ?? '').split(',').map(up).filter(Boolean);
    if (!n || !lista.length || lista.includes('TODAS')) return 'todas as faixas';
    return lista.map((c) => { const f = faixaDe.get(c); return f ? `${c} ${diasTxt(f[0], f[1])}` : `${c} (não existe)`; }).join(', ');
  };
  return us.map((u) => {
    const faixas = (u.faixas || 'TODAS').toUpperCase().replace(/\s/g, '');
    const temNivel = !!u.nivel && niveis.some((x) => up(x.Nome) === up(u.nivel));
    return {
      nome: u.nome, perfil: u.perfil, ativo: u.ativo,
      cap: u.capacidade > 0 ? u.capacidade : capPadrao,
      faixas,
      intervalos: temNivel ? intervalosDo(u.nivel!) : undefined,
      nivel: temNivel ? up(u.nivel) : '',
      atende: temNivel ? atendeDo(u.nivel!) : faixas === 'TODAS' ? 'todas as faixas' : `faixas ${faixas.replace(/,/g, ', ')}`,
    };
  });
}

export async function operadoresAtivos(): Promise<string[]> {
  const ops = await operadoresDistribuicao();
  return ops.filter((o) => o.ativo && o.perfil !== 'SUPERVISOR').map((o) => o.nome);
}

// ---------- login ----------
export type RespostaLogin =
  | { ok: true; sessao: UsuarioSessao }
  | { ok: false; mensagem: string; criarSenha?: boolean; bloqueado?: boolean };

export async function login(nome: string, senha: string): Promise<RespostaLogin> {
  nome = String(nome ?? '').trim();
  if (!nome) return { ok: false, mensagem: 'Digite o usuário.' };
  const u = await buscarPorNome(nome);
  if (!u) return { ok: false, mensagem: 'Usuário não cadastrado.' };
  if (!u.Ativo) return { ok: false, mensagem: 'Usuário inativo. Fale com o supervisor.' };
  if (!u.SenhaHash) return { ok: false, mensagem: 'Primeiro acesso: crie sua senha.', criarSenha: true };

  // senha padrão do SUPERVISOR fixo: aceita pa / PA / Pa enquanto não for trocada
  // (a conferência da senha padrão é feita uma vez só e reaproveitada abaixo)
  const ehPadrao = ehUsuarioPadrao(u.Nome);
  const hashEhPadrao = ehPadrao ? await usaSenhaPadrao(u.SenhaHash) : false;
  const padraoOk = ehPadrao && String(senha ?? '').toLowerCase() === SENHA_PADRAO && hashEhPadrao;
  if (!padraoOk && !(await conferirHash(senha, u.SenhaHash))) return { ok: false, mensagem: 'Senha incorreta.' };
  // senha certa num hash antigo: grava no formato novo (sem diferenciar maiúscula/minúscula)
  if (!padraoOk && hashAntigo(u.SenhaHash)) {
    await executar('UPDATE dbo.Cob_Usuarios SET SenhaHash = @h WHERE Id = @id', { h: gerarHash(senha), id: u.Id }).catch(() => undefined);
  }
  const sessao = montarSessao(u.Nome, u.Perfil);
  if (ehPadrao && hashEhPadrao) sessao.senhaPadrao = true;
  return { ok: true, sessao: iniciarSessao(sessao) };
}

export async function criarSenhaPrimeiroAcesso(nome: string, nova: string): Promise<RespostaLogin> {
  const u = await buscarPorNome(nome);
  if (!u) return { ok: false, mensagem: 'Usuário não cadastrado.' };
  if (u.SenhaHash) return { ok: false, mensagem: 'Este usuário já tem senha.' };
  if (!u.Ativo) return { ok: false, mensagem: 'Usuário inativo. Fale com o supervisor.' };
  if (String(nova ?? '').length < 4) return { ok: false, mensagem: 'A senha precisa ter no mínimo 4 caracteres.' };
  await executar('UPDATE dbo.Cob_Usuarios SET SenhaHash = @h, AlteradoEm = GETDATE() WHERE Id = @id', { h: gerarHash(nova), id: u.Id });
  return { ok: true, sessao: iniciarSessao(montarSessao(u.Nome, u.Perfil)) };
}

export async function trocarMinhaSenha(atual: string, nova: string): Promise<void> {
  const s = exigirSessao();
  const u = await buscarPorNome(s.nome);
  const atualPadrao = !!u && ehUsuarioPadrao(u.Nome) && String(atual ?? '').toLowerCase() === SENHA_PADRAO && await usaSenhaPadrao(u.SenhaHash);
  if (!u || (!atualPadrao && !(await conferirHash(atual, u.SenhaHash)))) throw new Error('Senha atual incorreta.');
  if (nova.length < 4) throw new Error('A senha precisa ter no mínimo 4 caracteres.');
  if (ehUsuarioPadrao(u.Nome) && nova.toLowerCase() === SENHA_PADRAO) throw new Error('Escolha uma senha diferente da senha padrão.');
  await executar('UPDATE dbo.Cob_Usuarios SET SenhaHash = @h, AlteradoEm = GETDATE() WHERE Id = @id', { h: gerarHash(nova), id: u.Id });
  if (ehUsuarioPadrao(u.Nome)) s.senhaPadrao = nova.toLowerCase() === SENHA_PADRAO;
}

/** Cria o primeiro supervisor (só funciona com a tabela vazia). */
export async function criarPrimeiroSupervisor(nome: string, senha: string): Promise<UsuarioSessao> {
  if (await existeUsuario()) throw new Error('Já existem usuários cadastrados.');
  nome = nome.trim();
  if (!nome) throw new Error('Digite o nome.');
  if (senha.length < 4) throw new Error('A senha precisa ter no mínimo 4 caracteres.');
  await executar(
    "INSERT INTO dbo.Cob_Usuarios (Nome, Perfil, Ativo, Capacidade, Faixas, SenhaHash) VALUES (@nome, 'SUPERVISOR', 1, 30, 'TODAS', @h)",
    { nome, h: gerarHash(senha) });
  return iniciarSessao(montarSessao(nome, 'SUPERVISOR'));
}

// ---------- empresas que o usuário pode ver ----------
const cacheEmpresas = new Map<string, { quando: number; lista: string[] | null }>();

/** Empresas (nome reduzido) que o usuário da sessão pode ver; null = todas. */
export async function empresasPermitidas(): Promise<string[] | null> {
  const s = sessaoAtual();
  if (!s || s.nome === 'SISTEMA' || s.nome === 'PORTAL') return null;
  const k = s.nome.toUpperCase();
  const c = cacheEmpresas.get(k);
  if (c && Date.now() - c.quando < 60000) return c.lista;
  const r = await consultar<{ Empresas: string | null }>('SELECT Empresas FROM dbo.Cob_Usuarios WHERE UPPER(LTRIM(RTRIM(Nome))) = @n', { n: k }).catch(() => []);
  const t = String(r[0]?.Empresas ?? '').trim();
  const lista = t ? t.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : null;
  cacheEmpresas.set(k, { quando: Date.now(), lista });
  return lista;
}

// ---------- cadastro (supervisor) ----------
export interface UsuarioEdicao {
  id?: number; nome: string; perfil: Perfil; ativo: boolean; capacidade: number; faixas: string; senha?: string; empresas?: string; nivel?: string;
}

export async function salvarUsuario(u: UsuarioEdicao): Promise<void> {
  exigirSupervisor();
  const nome = String(u.nome ?? '').trim();
  if (!nome) throw new Error('Digite o nome do usuário.');
  if (!Number.isFinite(u.capacidade) || u.capacidade <= 0) throw new Error('Capacidade deve ser maior que zero.');
  const faixas = (u.faixas || 'TODAS').toUpperCase().replace(/\s/g, '');
  if (faixas !== 'TODAS' && !faixas.split(',').every((f) => ['1-30', '31-60', '61-90', '+90'].includes(f))) {
    throw new Error('Faixas: use TODAS ou uma lista como 61-90,+90 (válidas: 1-30, 31-60, 61-90, +90).');
  }
  const outro = await buscarPorNome(nome);
  if (outro && outro.Id !== u.id) throw new Error('Já existe um usuário com esse nome.');
  if (u.senha && u.senha.length < 4) throw new Error('A senha deve ter no mínimo 4 caracteres.');

  // SUPERVISOR padrão: nome, ativo e perfil de supervisão ficam fixos
  if (u.id) {
    const atual = (await consultar<LinhaUsuario>('SELECT * FROM dbo.Cob_Usuarios WHERE Id=@id', { id: u.id }))[0];
    if (atual && ehUsuarioPadrao(atual.Nome)) {
      if (!ehUsuarioPadrao(nome)) throw new Error('O usuário SUPERVISOR é o padrão do sistema: o nome não pode ser alterado.');
      if (!u.ativo) throw new Error('O usuário SUPERVISOR é o padrão do sistema e não pode ser inativado.');
      if (normalizarPerfil(u.perfil) === 'OPERADOR') throw new Error('O usuário SUPERVISOR precisa continuar com perfil SUPERVISOR ou AMBOS.');
    }
  }
  const empresas = String(u.empresas ?? '').split(',').map((x) => x.trim()).filter(Boolean).join(',');
  const p = { nome, perfil: normalizarPerfil(u.perfil), ativo: !!u.ativo, cap: Math.round(u.capacidade), faixas, emp: empresas || null, nivel: String(u.nivel ?? '').trim().toUpperCase() || null };
  cacheEmpresas.clear();
  // licença: limite de usuários ativos (só ao incluir ou reativar)
  if (p.ativo && !ehUsuarioPadrao(nome)) {
    const antes = u.id ? (await consultar<{ Ativo: boolean }>('SELECT Ativo FROM dbo.Cob_Usuarios WHERE Id=@id', { id: u.id }))[0] : undefined;
    if (!antes?.Ativo) await conferirLimiteUsuarios();
  }
  if (u.id) {
    await executar(
      `UPDATE dbo.Cob_Usuarios SET Nome=@nome, Perfil=@perfil, Ativo=@ativo, Capacidade=@cap, Faixas=@faixas, Empresas=@emp, Nivel=@nivel, AlteradoEm=GETDATE()
       ${u.senha ? ', SenhaHash=@h' : ''} WHERE Id=@id`,
      { ...p, id: u.id, h: u.senha ? gerarHash(u.senha) : undefined });
  } else {
    // Sem senha: o próprio usuário cria no primeiro acesso.
    await executar(
      'INSERT INTO dbo.Cob_Usuarios (Nome, Perfil, Ativo, Capacidade, Faixas, Empresas, Nivel, SenhaHash) VALUES (@nome,@perfil,@ativo,@cap,@faixas,@emp,@nivel,@h)',
      { ...p, h: u.senha ? gerarHash(u.senha) : null });
  }
}

export async function limparSenha(id: number): Promise<void> {
  exigirSupervisor();
  const r = await consultar<LinhaUsuario>('SELECT * FROM dbo.Cob_Usuarios WHERE Id=@id', { id });
  // o SUPERVISOR padrão volta para a senha padrão (pa) em vez de ficar sem senha
  const h = r[0] && ehUsuarioPadrao(r[0].Nome) ? gerarHash(SENHA_PADRAO) : null;
  await executar('UPDATE dbo.Cob_Usuarios SET SenhaHash = @h, AlteradoEm = GETDATE() WHERE Id = @id', { id, h });
}

export async function excluirUsuario(id: number): Promise<void> {
  const s = exigirSupervisor();
  const r = await consultar<LinhaUsuario>('SELECT * FROM dbo.Cob_Usuarios WHERE Id=@id', { id });
  if (!r[0]) return;
  if (ehUsuarioPadrao(r[0].Nome)) throw new Error('O usuário SUPERVISOR é o padrão do sistema e não pode ser excluído.');
  if (r[0].Nome.toUpperCase() === s.nome.toUpperCase()) throw new Error('Você não pode excluir o próprio usuário.');
  await executar('DELETE FROM dbo.Cob_Usuarios WHERE Id=@id', { id });
  // as tarefas pendentes dele voltam para a distribuição (antes ficavam presas e ele continuava na tela da equipe)
  await executar(`UPDATE dbo.Cob_Tarefas SET Status = 'DEVOLVIDA', EncerradaEm = GETDATE(),
      Observacao = LEFT(CONCAT(ISNULL(Observacao, ''), CASE WHEN ISNULL(Observacao, '') = '' THEN '' ELSE ' | ' END, 'Usuário excluído do cadastro por ', @por), 4000)
    WHERE Status = 'PENDENTE' AND UPPER(LTRIM(RTRIM(Operador))) = UPPER(LTRIM(RTRIM(@nome)))`, { nome: r[0].Nome, por: s.nome }).catch(() => undefined);
}
