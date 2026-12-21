// ============================================================
// AUDITORIA: registra cada ação que muda algo (quem, quando, de qual máquina, com quais dados).
// Senhas, tokens e segredos nunca são gravados.
// ============================================================
import { consultar, executar } from '../db';
import type { LinhaAuditoria } from '../../shared/types';
import { fmtDataHora } from '../core/regras';
import { exigirSupervisor, maquinaAtual, sessaoAtual } from './usuarios';

const VERBOS = /(salvar|excluir|remover|incluir|renomear|registrar|cancelar|protestar|enviar|disparo7|disparoHoje|executarRegua|rodar|marcar(?!Lidas)|gerar|notificar|avisoManual|mover|recalcular|direcionar|reagendar|distribuir|redistribuir|criarManuais|acao|prazoPadrao|limparSenha|restaurar|importar|vincular|aprovar|recusar|encerrar|anonimizar|exportarDados|limpar|testar|login|criarSenha|primeiroSupervisor|trocarSenha|sair|conferirAgora|link)/i;
const SEGREDO = /senha|secret|token|password|passphrase|chave(api)?$|clienttoken/i;

export function deveAuditar(canal: string): boolean {
  const verbo = canal.split(':').pop() ?? '';
  return VERBOS.test(verbo) && !/^(app|inicio):/.test(canal);
}

/** Resume os argumentos sem segredos e com tamanho limitado. */
export function resumirArgs(canal: string, args: unknown[]): string {
  if (canal.startsWith('auth:')) return args.length ? `usuário: ${String(args[0] ?? '')}` : '';
  // autorização do supervisor: a senha vai como argumento solto, nunca grava
  if (canal.startsWith('perm:')) return canal === 'perm:salvar' ? `${Array.isArray(args[0]) ? args[0].length : 0} usuário(s), exigir senha: ${args[1] !== false ? 'sim' : 'não'}` : `função: ${String(args[0] ?? '')}`;
  if (canal === 'retorno:importar') return `arquivo: ${String(args[0] ?? '')} (${String(args[1] ?? '').length} caracteres)`;
  const limpar = (v: unknown, prof = 0): unknown => {
    if (prof > 4) return '…';
    if (Array.isArray(v)) return v.length > 30 ? [...v.slice(0, 30).map((x) => limpar(x, prof + 1)), `(+${v.length - 30})`] : v.map((x) => limpar(x, prof + 1));
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === 'titulos' && Array.isArray(x) && canal !== 'acordo:registrar') { o[k] = `${x.length} título(s)`; continue; }
        o[k] = SEGREDO.test(k) ? (x ? '***' : '') : limpar(x, prof + 1);
      }
      return o;
    }
    if (typeof v === 'string' && v.length > 300) return v.slice(0, 300) + '…';
    return v;
  };
  const t = JSON.stringify(args.map((a) => limpar(a)));
  return t.length > 4000 ? t.slice(0, 4000) + '…' : t;
}

export async function auditar(acao: string, detalhe: string, ok: boolean, erro = '', usuario?: string): Promise<void> {
  const s = sessaoAtual();
  await executar('INSERT INTO dbo.Cob_Auditoria (Usuario, Maquina, Acao, Detalhe, Ok, Erro) VALUES (@u, @m, @a, @d, @ok, @e)', {
    u: usuario ?? s?.nome ?? '', m: maquinaAtual().slice(0, 100), a: acao.slice(0, 60), d: detalhe, ok, e: erro.slice(0, 500),
  }).catch((e) => console.error('[auditoria]', (e as Error).message));
}

export async function listarAuditoria(de: string, ate: string, usuario: string, texto: string): Promise<LinhaAuditoria[]> {
  exigirSupervisor();
  const data = (br: string, fim: boolean) => {
    const [d, m, a] = String(br ?? '').split('/').map(Number);
    if (!a) return null;
    return new Date(a, m - 1, d + (fim ? 1 : 0));
  };
  const ini = data(de, false) ?? new Date(Date.now() - 7 * 86400000);
  const fim = data(ate, true) ?? new Date(Date.now() + 86400000);
  const r = await consultar<{ DataHora: Date; Usuario: string; Maquina: string; Acao: string; Detalhe: string; Ok: boolean; Erro: string }>(`
    SELECT TOP 3000 DataHora, Usuario, Maquina, Acao, Detalhe, Ok, Erro FROM dbo.Cob_Auditoria
    WHERE DataHora >= @ini AND DataHora < @fim
      AND (@u = '' OR UPPER(Usuario) = UPPER(@u))
      AND (@t = '' OR Acao LIKE @tl OR Detalhe LIKE @tl OR Erro LIKE @tl)
    ORDER BY Id DESC`, { ini, fim, u: String(usuario ?? '').trim(), t: String(texto ?? '').trim(), tl: `%${String(texto ?? '').trim()}%` });
  return r.map((x) => ({
    dataHora: fmtDataHora(new Date(x.DataHora)), usuario: String(x.Usuario ?? ''), maquina: String(x.Maquina ?? ''), acao: x.Acao,
    detalhe: String(x.Detalhe ?? ''), ok: !!x.Ok, erro: String(x.Erro ?? ''),
  }));
}

/** Nomes para o filtro "Usuário": os cadastrados e quem já aparece na auditoria (ex.: supervisor, Sistema). */
export async function usuariosAuditoria(): Promise<string[]> {
  exigirSupervisor();
  const [cad, aud] = await Promise.all([
    consultar<{ Nome: string }>('SELECT Nome FROM dbo.Cob_Usuarios').catch(() => []),
    consultar<{ Usuario: string }>("SELECT DISTINCT Usuario FROM dbo.Cob_Auditoria WHERE ISNULL(Usuario, '') <> ''").catch(() => []),
  ]);
  const mapa = new Map<string, string>();
  for (const n of [...cad.map((x) => x.Nome), ...aud.map((x) => x.Usuario)]) {
    const t = String(n ?? '').trim();
    if (t && !mapa.has(t.toUpperCase())) mapa.set(t.toUpperCase(), t);
  }
  return [...mapa.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
