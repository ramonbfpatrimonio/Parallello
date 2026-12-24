// ============================================================
// AUTORIZAÇÃO DO SUPERVISOR
// Os usuários com perfil de supervisor (menos o SUPERVISOR fixo) só abrem as funções da tela da
// supervisão (menu, cards e atalhos) com a senha do SUPERVISOR: na hora (vale só daquela vez) ou
// liberadas de vez na tela "Liberar acesso". Tudo fica na auditoria.
// ============================================================
import { consultar, executar } from '../db';
import { auditar } from './auditoria';
import { conferirHash, ehUsuarioPadrao, exigirSupervisor, normalizarPerfil, USUARIO_PADRAO } from './usuarios';

const CFG_GRUPO = 'ACESSO';
const CFG_EXIGIR = 'Exigir senha do SUPERVISOR nas funções';

async function exigeAutorizacao(): Promise<boolean> {
  const r = await consultar<{ Valor: string }>('SELECT Valor FROM dbo.Cob_Config WHERE Grupo = @g AND Chave = @c', { g: CFG_GRUPO, c: CFG_EXIGIR }).catch(() => []);
  return String(r[0]?.Valor ?? 'SIM').toUpperCase() !== 'NÃO';
}

/** Confere a senha do SUPERVISOR fixo (aceita pa / PA enquanto for a padrão). */
export async function senhaDoSupervisorOk(senha: string): Promise<boolean> {
  const r = await consultar<{ SenhaHash: string | null }>('SELECT SenhaHash FROM dbo.Cob_Usuarios WHERE UPPER(LTRIM(RTRIM(Nome))) = @n', { n: USUARIO_PADRAO });
  const h = r[0]?.SenhaHash ?? null;
  const s = String(senha ?? '');
  return (await conferirHash(s, h)) || (s.toLowerCase() === 'pa' && await conferirHash('pa', h));
}

/** A função já está liberada para quem está logado? */
export async function verificar(funcao: string): Promise<{ liberado: boolean }> {
  const s = exigirSupervisor();
  if (ehUsuarioPadrao(s.nome) || !(await exigeAutorizacao())) return { liberado: true };
  const r = await consultar<{ N: number }>("SELECT COUNT(*) AS N FROM dbo.Cob_Permissoes WHERE Usuario = @u AND (Funcao = @f OR Funcao = '*')",
    { u: s.nome, f: String(funcao ?? '').slice(0, 150) });
  return { liberado: (r[0]?.N ?? 0) > 0 };
}

/** Senha do SUPERVISOR digitada na janela: libera agora e, se pedido, de vez. */
export async function autorizar(funcao: string, senha: string, sempre: boolean): Promise<string> {
  const s = exigirSupervisor();
  const f = String(funcao ?? '').slice(0, 150);
  if (!(await senhaDoSupervisorOk(senha))) {
    await auditar('ACESSO NEGADO', `${f} para ${s.nome}: senha do supervisor incorreta`, false, '', s.nome);
    throw new Error('Senha do SUPERVISOR incorreta.');
  }
  darPasse(s.nome, f);
  if (sempre) {
    await executar(`IF NOT EXISTS (SELECT 1 FROM dbo.Cob_Permissoes WHERE Usuario = @u AND Funcao = @f)
      INSERT INTO dbo.Cob_Permissoes (Usuario, Funcao, LiberadoPor) VALUES (@u, @f, @p)`, { u: s.nome, f, p: USUARIO_PADRAO });
  }
  await auditar('ACESSO LIBERADO', `${f} para ${s.nome}${sempre ? ' (liberado de vez)' : ' (só desta vez)'}`, true, '', s.nome);
  return sempre ? `${f} liberado de vez para ${s.nome}.` : 'Liberado.';
}

// ---------------------------------------------------------------- bloqueio no servidor
// A tela pede a senha antes de abrir cada função; o servidor confere de novo em cada gravação/consulta
// da área do supervisor. Senha digitada "só desta vez" vale por PASSE_MIN minutos naquela função.
const PASSE_MIN = 30;
const passes = new Map<string, Map<string, number>>();   // USUÁRIO -> função -> válido até (ms)

function darPasse(usuario: string, funcao: string): void {
  const u = usuario.toUpperCase();
  if (!passes.has(u)) passes.set(u, new Map());
  passes.get(u)!.set(funcao, Date.now() + PASSE_MIN * 60000);
}

/** Canais da área do supervisor e as funções (itens do menu) que dão direito a eles. */
const CARDS = 'Cards e atalhos da Visão do dia';
const MAPA_CANAIS: [RegExp, string[]][] = [
  [/^usu:(salvar|excluir|limparSenha)$/, ['Usuários']],
  [/^(banco:(salvar|testar)|bases:(incluir|renomear|remover))$/, ['Servidor do banco']],
  [/^cfg:salvar$/, ['Configurações']],
  [/^(auto:(salvar|executarRegua|rodar)|backup:(restaurar|conferir)|limpeza:)/, ['Automação e backup']],
  [/^aud:/, ['Auditoria']],
  [/^lgpd:(salvar|exportarDados|anonimizar)$/, ['Privacidade (LGPD)']],
  [/^alertas:(salvar|testar)$/, ['Alertas']],
  [/^integ:email:(salvar|testar)$/, ['E-mail (SMTP)']],
  [/^integ:whats:(salvar|testar)$/, ['WhatsApp (API)']],
  [/^(pix:(salvar|testar)|portal:salvar)$/, ['PIX e autoatendimento']],
  [/^tel:salvar$/, ['Telefonia']],
  [/^(vend:(salvar|salvarVendedor|excluirVendedor|enviar))$/, ['Vendedores']],
  [/^cad:(salvarResultado|excluirResultado)$/, ['Resultados de contato']],
  [/^cad:(salvarSituacao|excluirSituacao|moverSituacao|situacoesPadrao)$/, ['Situações']],
  [/^cad:salvarClassesAtraso$/, ['Classificação por atraso']],
  [/^cad:salvarNiveis$/, ['Perfis de cobrador']],
  [/^empresa:salvar$/, ['Dados da empresa']],
  [/^modelos:salvar$/, ['Modelos de mensagem']],
  [/^textos:(salvar|restaurar)$/, ['Textos prontos']],
  [/^roteiros:(salvar|restaurar)$/, ['Roteiros de abordagem']],
  [/^transc:salvar$/, ['Transcrição de ligações']],
  [/^recado:(enviar|apagar)$/, ['Recados para a equipe']],
  [/^comp:(listar|extrato|creditos|ligarCredito)$/, ['Pagos, aguardando baixa', 'Comprovantes de pagamento']],
  [/^baixa:(lista|executar)$/, ['Baixar contas a receber']],
  [/^qual:(reavaliar|pendentes)$/, ['Qualidade das ligações']],
  [/^retorno:(importar|vincular)$/, ['Retorno do banco']],
  [/^optout:(marcar|remover)$/, ['Não querem receber']],
  [/^terc:(enviar|enviarLote|salvarEscritorio|fase|salvarRepasse|excluirRepasse|encerrar)$/, ['Assessoria e jurídico', 'Negativação e protesto', CARDS]],
  [/^neg:(salvarConfig|notificar|avisoManual|mover)$/, ['Negativação e protesto', CARDS]],
  [/^tarefas:(distribuir|redistribuir|criarManuais)$/, ['Distribuir agora', 'Redistribuir pendentes', 'Nova tarefa manual', 'Painel de tarefas', 'Ver tarefas', CARDS]],
  [/^rel:comissao(Config|Salvar)$/, ['Comissão']],
  [/^metas:(salvar|salvarMes|autoSalvar)$/, ['Metas da equipe']],
  [/^erp:(salvarIntegracao|testarOrigem|previsualizar|carga)$/, ['Integração com o ERP']],
];

/**
 * Confere no servidor se quem está logado pode usar o canal. Só vale para usuário com perfil de supervisor
 * que não é o SUPERVISOR fixo, e só quando a autorização está ligada. Erro = bloqueado.
 */
export async function conferirCanal(canal: string, usuario: string | undefined, perfil: string | undefined): Promise<void> {
  if (!usuario || ehUsuarioPadrao(usuario)) return;
  const regra = MAPA_CANAIS.find(([re]) => re.test(canal));
  if (!regra) return;
  if (normalizarPerfil(perfil ?? '') === 'OPERADOR') return;   // o próprio serviço já barra quem não é supervisor
  if (!(await exigeAutorizacao())) return;
  const funcoes = regra[1];
  const meus = passes.get(usuario.toUpperCase());
  const valida = meus ? funcoes.find((f) => (meus.get(f) ?? 0) > Date.now()) : undefined;
  if (valida) { darPasse(usuario, valida); return; }   // usando, o prazo renova
  const r = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Permissoes WHERE Usuario = @u AND (Funcao = '*' OR Funcao IN (${funcoes.map((_, i) => `@f${i}`).join(',')}))`,
    Object.fromEntries([['u', usuario], ...funcoes.map((f, i) => [`f${i}`, f])]));
  if ((r[0]?.N ?? 0) > 0) return;
  await auditar('ACESSO BLOQUEADO', `${canal} (${funcoes[0]}) para ${usuario}: sem autorização do SUPERVISOR`, false, '', usuario);
  throw new Error(`Para usar "${funcoes[0]}" é preciso a autorização do SUPERVISOR. Abra a função de novo pelo menu e digite a senha dele.`);
}

export interface AcessoUsuario { nome: string; perfil: string; funcoes: string[] }

/** Usuários com perfil de supervisor (menos o SUPERVISOR fixo) e o que cada um já tem liberado. */
export async function listar(): Promise<{ exigir: boolean; usuarios: AcessoUsuario[] }> {
  exigirSupervisor();
  const [us, ps] = await Promise.all([
    consultar<{ Nome: string; Perfil: string; Ativo: boolean }>('SELECT Nome, Perfil, Ativo FROM dbo.Cob_Usuarios ORDER BY Nome'),
    consultar<{ Usuario: string; Funcao: string }>('SELECT Usuario, Funcao FROM dbo.Cob_Permissoes'),
  ]);
  const usuarios = us.filter((u) => u.Ativo && normalizarPerfil(u.Perfil) !== 'OPERADOR' && !ehUsuarioPadrao(u.Nome))
    .map((u) => ({ nome: u.Nome, perfil: normalizarPerfil(u.Perfil), funcoes: ps.filter((p) => p.Usuario.toUpperCase() === u.Nome.toUpperCase()).map((p) => p.Funcao) }));
  return { exigir: await exigeAutorizacao(), usuarios };
}

/** Salva o que fica liberado para cada usuário. Quem não é o SUPERVISOR fixo precisa da senha dele. */
export async function salvar(lista: AcessoUsuario[], exigir: boolean, senha: string): Promise<string> {
  const s = exigirSupervisor();
  if (!ehUsuarioPadrao(s.nome) && !(await senhaDoSupervisorOk(senha))) throw new Error('Senha do SUPERVISOR incorreta.');
  for (const u of lista ?? []) {
    const nome = String(u.nome ?? '').trim();
    if (!nome || ehUsuarioPadrao(nome)) continue;
    await executar('DELETE FROM dbo.Cob_Permissoes WHERE Usuario = @u', { u: nome });
    for (const f of [...new Set((u.funcoes ?? []).map((x) => String(x).slice(0, 150)))]) {
      await executar('INSERT INTO dbo.Cob_Permissoes (Usuario, Funcao, LiberadoPor) VALUES (@u, @f, @p)', { u: nome, f, p: s.nome });
    }
  }
  await executar(`MERGE dbo.Cob_Config AS T USING (SELECT @g AS Grupo, @c AS Chave) AS O ON T.Grupo = O.Grupo AND T.Chave = O.Chave
    WHEN MATCHED THEN UPDATE SET Valor = @v, AlteradoEm = GETDATE(), AlteradoPor = @u
    WHEN NOT MATCHED THEN INSERT (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES (@g, @c, @v, 0, GETDATE(), @u);`,
    { g: CFG_GRUPO, c: CFG_EXIGIR, v: exigir ? 'SIM' : 'NÃO', u: s.nome });
  await auditar('PERMISSÕES ALTERADAS', (lista ?? []).map((u) => `${u.nome}: ${u.funcoes.includes('*') ? 'tudo' : `${u.funcoes.length} função(ões)`}`).join('; ') + (exigir ? '' : ' · autorização DESLIGADA'), true, '', s.nome);
  return 'Acessos salvos.';
}
