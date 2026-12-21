// ============================================================
// LIMPAR DADOS DO SISTEMA DE COBRANÇA
// Apaga o movimento (histórico, tarefas, acordos, PIX, mensagens...) e mantém o que é
// configuração ou não pode ser apagado. Faz um backup antes. O ERP não é tocado.
// ============================================================
import { consultar, transacao } from '../db';
import type { GrupoLimpeza } from '../../shared/types';
import { fazerBackup } from './backup';
import { exigirSupervisor, USUARIO_PADRAO } from './usuarios';

/** Apagar só parte de uma tabela (o resto fica). */
interface Parcial { tabela: string; onde: string }
/** Usuários: todos menos o SUPERVISOR fixo (ele é o dono do sistema e nunca é apagado). */
const SEM_SUPERVISOR = (col: string) => `UPPER(LTRIM(RTRIM(${col}))) <> '${USUARIO_PADRAO}'`;
/** Metas: só os valores (carteira, empresas, operadores, ligações); as regras de promessa e acordo do mesmo grupo ficam. */
const CHAVES_METAS = "((Grupo = 'METAS' AND (Chave LIKE 'Meta %' OR Chave LIKE 'Metas %')) OR (Grupo = 'METAS_AUTO' AND Chave = 'Aplicado em'))";

/** O que pode ser apagado, em grupos. A ordem das tabelas respeita as ligações (parcelas antes dos acordos). */
const GRUPOS: { id: string; nome: string; descricao: string; tabelas: string[]; parciais?: Parcial[] }[] = [
  { id: 'HISTORICO', nome: 'Histórico de cobrança', descricao: 'Registros, promessas, agendamentos, envios de e-mail/WhatsApp e o log de ligações', tabelas: ['Cob_Historico', 'Cob_LogLigacoes'] },
  { id: 'TAREFAS', nome: 'Tarefas dos operadores', descricao: 'Tarefas distribuídas e manuais (pendentes e concluídas)', tabelas: ['Cob_Tarefas'] },
  { id: 'ACORDOS', nome: 'Acordos', descricao: 'Acordos, parcelas e pedidos de aprovação', tabelas: ['Cob_AcordoParcelas', 'Cob_Acordos'] },
  { id: 'PIX', nome: 'PIX e links do cliente', descricao: 'PIX gerados/pagos e links de autoatendimento enviados', tabelas: ['Cob_Pix', 'Cob_Links'] },
  { id: 'RETORNO', nome: 'Retorno do banco', descricao: 'Pagamentos importados dos arquivos de retorno', tabelas: ['Cob_Retorno'] },
  { id: 'NEGATIVACAO', nome: 'Negativação e protesto', descricao: 'Funil de avisos, envios e baixas (a marca de protestado no ERP continua)', tabelas: ['Cob_Negativacao'] },
  { id: 'ASSESSORIA', nome: 'Assessoria e jurídico', descricao: 'Clientes enviados para escritórios (eles voltam para a fila)', tabelas: ['Cob_TercRepasses', 'Cob_Terceirizacao'] },
  { id: 'MENSAGENS', nome: 'Mensagens', descricao: 'Envios da régua e respostas recebidas no WhatsApp', tabelas: ['Cob_ReguaEnvios', 'Cob_WhatsRecebidas'] },
  { id: 'LIGACOES', nome: 'Ligações pelo sistema', descricao: 'Cliques em "ligar" (telefonia)', tabelas: ['Cob_Ligacoes'] },
  { id: 'AUDITORIA', nome: 'Auditoria', descricao: 'Registro de quem fez o quê. A própria limpeza fica registrada logo depois, como primeira linha da auditoria nova', tabelas: ['Cob_Auditoria'] },
  { id: 'COMPROVANTES', nome: 'Comprovantes de pagamento', descricao: 'Comprovantes anexados pelos operadores e os arquivos (os títulos marcados voltam a ser cobrados)', tabelas: ['Cob_ComprovanteDoc', 'Cob_Comprovante'] },
  { id: 'QUALIDADE', nome: 'Ligações transcritas', descricao: 'Conversas transcritas, resumos e notas da Qualidade das ligações', tabelas: ['Cob_LigacaoTranscrita'] },
  { id: 'EQUIPE', nome: 'Recados e pausas', descricao: 'Recados do supervisor para a equipe e as pausas declaradas pelos operadores', tabelas: ['Cob_Recado', 'Cob_Pausas'] },
  { id: 'ANOTACOES', nome: 'Anotações dos clientes', descricao: 'Notas fixas e telefones/contatos extras cadastrados pelos operadores', tabelas: ['Cob_NotaCliente', 'Cob_ContatoCliente'] },
  { id: 'METAS', nome: 'Metas', descricao: 'Metas da carteira, por empresa e por operador (recuperação e ligações) e o histórico das metas de cada mês. As regras de promessa e acordo continuam', tabelas: ['Cob_MetasMes'],
    parciais: [{ tabela: 'Cob_Config', onde: CHAVES_METAS }] },
  { id: 'USUARIOS', nome: 'Usuários (menos o SUPERVISOR)', descricao: 'Apaga os usuários cadastrados e as liberações de acesso deles. O usuário SUPERVISOR fica, com a senha atual. O histórico continua mostrando o nome de quem fez; tarefas pendentes deles aparecem como de operador inativo no Quadro de tarefas', tabelas: [],
    parciais: [{ tabela: 'Cob_Permissoes', onde: SEM_SUPERVISOR('Usuario') }, { tabela: 'Cob_Usuarios', onde: SEM_SUPERVISOR('Nome') }] },
  { id: 'CALCULOS', nome: 'Cálculos automáticos', descricao: 'Perfil de pagamento, fotos diárias da carteira e quem está online (são refeitos sozinhos)', tabelas: ['Cob_PerfilCliente', 'Cob_Snapshot', 'Cob_Presenca'] },
];

/** Nunca apagados por aqui. */
export const PROTEGIDAS: { tabela: string; motivo: string }[] = [
  { tabela: 'Cob_Usuarios', motivo: 'o usuário SUPERVISOR e a senha dele (os demais usuários podem ser apagados no grupo Usuários)' },
  { tabela: 'Cob_Config', motivo: 'as configurações (SMTP, WhatsApp, PIX, régua, regras de promessa e acordo...; só os valores das metas podem ser apagados no grupo Metas)' },
  { tabela: 'Cob_Resultados', motivo: 'cadastro de resultados de contato' },
  { tabela: 'Cob_Situacoes', motivo: 'cadastro de situações' },
  { tabela: 'Cob_ClassAtraso', motivo: 'classificação das tarefas por atraso' },
  { tabela: 'Cob_Vendedores', motivo: 'cadastro de vendedores' },
  { tabela: 'Cob_NiveisCobrador', motivo: 'perfis de cobrador (júnior, pleno, sênior)' },
  { tabela: 'Cob_Modelos', motivo: 'modelos de mensagem' },
  { tabela: 'Cob_OptOut', motivo: 'pedidos dos clientes para não receber mensagens (precisa ser respeitado)' },
  { tabela: 'Cob_Execucoes', motivo: 'registro das tarefas automáticas (evita que a régua rode duas vezes no mesmo dia)' },
];

async function contar(tabelas: string[], parciais: Parcial[] = []): Promise<number> {
  let n = 0;
  for (const t of tabelas) {
    const r = await consultar<{ N: number }>(`SELECT COUNT_BIG(*) AS N FROM dbo.[${t}]`).catch(() => [{ N: 0 }]);
    n += Number(r[0]?.N ?? 0);
  }
  for (const p of parciais) {
    const r = await consultar<{ N: number }>(`SELECT COUNT_BIG(*) AS N FROM dbo.[${p.tabela}] WHERE ${p.onde}`).catch(() => [{ N: 0 }]);
    n += Number(r[0]?.N ?? 0);
  }
  return n;
}

export async function previaLimpeza(): Promise<{ grupos: GrupoLimpeza[]; protegidas: { tabela: string; motivo: string }[] }> {
  exigirSupervisor();
  const grupos: GrupoLimpeza[] = [];
  for (const g of GRUPOS) grupos.push({ id: g.id, nome: g.nome, descricao: g.descricao, linhas: await contar(g.tabelas, g.parciais) });
  return { grupos, protegidas: PROTEGIDAS };
}

export async function limparDados(ids: string[], confirmacao: string): Promise<string> {
  const s = exigirSupervisor();
  if (String(confirmacao ?? '').trim().toUpperCase() !== 'LIMPAR') throw new Error('Digite LIMPAR para confirmar.');
  const escolhidos = GRUPOS.filter((g) => ids.includes(g.id));
  if (!escolhidos.length) throw new Error('Escolha pelo menos um grupo para limpar.');
  // quem apaga os usuários precisa ser o SUPERVISOR (senão apagaria a si mesmo no meio do caminho)
  if (escolhidos.some((g) => g.id === 'USUARIOS') && s.nome.trim().toUpperCase() !== USUARIO_PADRAO)
    throw new Error(`Para apagar os usuários, entre com o usuário ${USUARIO_PADRAO}: você também seria apagado.`);
  const existentes = new Set((await consultar<{ name: string }>("SELECT name FROM sys.tables WHERE name LIKE 'Cob[_]%'")).map((t) => t.name));
  // segurança: nada protegido entra, mesmo que a lista mude no futuro
  const tabelas = escolhidos.flatMap((g) => g.tabelas).filter((t) => existentes.has(t) && !PROTEGIDAS.some((p) => p.tabela === t));
  const backup = await fazerBackup('', 0, '-antes-limpeza');
  const apagadas: string[] = [];
  await transacao(async (tx) => {
    for (const t of tabelas) {
      const n = await tx.executar(`DELETE FROM dbo.[${t}]`);
      apagadas.push(`${t.replace('Cob_', '')}: ${n.toLocaleString('pt-BR')}`);
    }
    // parte de tabelas protegidas: só o que o grupo diz (o SUPERVISOR e as outras configurações ficam)
    for (const p of escolhidos.flatMap((g) => g.parciais ?? [])) {
      if (!existentes.has(p.tabela)) continue;
      const n = await tx.executar(`DELETE FROM dbo.[${p.tabela}] WHERE ${p.onde}`);
      apagadas.push(`${p.tabela.replace('Cob_', '')} (parte): ${n.toLocaleString('pt-BR')}`);
    }
  });
  return `Limpeza feita por ${s.nome}: ${escolhidos.map((g) => g.nome).join(', ')}.\n\nLinhas apagadas — ${apagadas.join(' · ')}.\n\nAntes de apagar foi feito um backup (dá para voltar em Automação e backup → Restaurar):\n${backup}\n\nReinicie o serviço (parar.bat e ligar.bat) e recalcule o perfil de pagamento.`;
}
