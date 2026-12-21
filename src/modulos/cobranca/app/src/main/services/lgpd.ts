// ============================================================
// PRIVACIDADE (LGPD)
// - Exportar todos os dados que o sistema de cobrança guarda de um cliente (pedido de acesso).
// - Anonimizar um cliente que não deve mais nada (pedido de eliminação): nomes, telefones,
//   e-mails e textos livres viram "ANONIMIZADO"; valores e datas ficam para a contabilidade.
// - Prazo de guarda: apagar histórico, mensagens e ligações mais antigos que N anos;
//   arquivo dos comprovantes de pagamento e conversas transcritas mais antigos que N dias.
// O cadastro do cliente no ERP não é alterado: isso continua sendo feito no ERP.
// ============================================================
import { consultar, executar, transacao } from '../db';
import type { ConfigLgpd } from '../../shared/types';
import { codPadrao } from '../core/regras';
import { sqlReceber } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { exigirSupervisor } from './usuarios';

/** Colunas com dado pessoal que são trocadas na anonimização (quando existem na tabela). */
const PESSOAIS = ['Cliente', 'Nome', 'CnpjCpf', 'Telefone', 'Email', 'Destino', 'Pagador', 'Texto', 'Observacao', 'Obs', 'Mensagem', 'Contato', 'Resumo', 'NomeArquivo'];
const ANON = 'ANONIMIZADO';
export const DIAS_COMPROVANTE = 180;
export const DIAS_CONVERSA = 90;

async function tabelasDoCliente(): Promise<{ tabela: string; colunas: string[] }[]> {
  const r = await consultar<{ T: string; C: string }>(`
    SELECT t.name AS T, c.name AS C FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id
    WHERE t.name LIKE 'Cob[_]%' AND t.object_id IN (SELECT object_id FROM sys.columns WHERE name = 'CodCliente')
      AND c.is_computed = 0 AND TYPE_NAME(c.user_type_id) IN ('varchar','nvarchar','char','nchar','text','ntext')`);
  const m = new Map<string, string[]>();
  for (const x of r) m.set(x.T, [...(m.get(x.T) ?? []), x.C]);
  return [...m.entries()].filter(([t]) => /^Cob_[A-Za-z0-9_]+$/.test(t)).map(([tabela, colunas]) => ({ tabela, colunas }));
}

/** Tudo o que o sistema guarda do cliente, tabela por tabela. */
export async function exportarDadosCliente(codigo: string): Promise<{ nome: string; conteudo: string }> {
  exigirSupervisor();
  const cod = codPadrao(codigo);
  if (!cod) throw new Error('Informe o código do cliente.');
  const saida: Record<string, unknown> = { cliente: cod, geradoEm: new Date().toISOString(), observacao: 'Dados do sistema de cobrança. O cadastro e os títulos ficam no ERP.' };
  for (const { tabela } of await tabelasDoCliente()) {
    // o arquivo do comprovante (imagem/PDF) não vai no JSON: só o tamanho; ele pode ser baixado na tela Comprovantes de pagamento
    const linhas = tabela === 'Cob_Comprovante'
      ? await consultar(`SELECT Id, CodCliente, Cliente, Valor, DataPagamento, Obs, NomeArquivo, Tipo, DATALENGTH(Arquivo) AS BytesArquivo, Usuario, CriadoEm, LimiteEm, Status, ConferidoPor, ConferidoEm, Motivo FROM dbo.Cob_Comprovante WHERE CodCliente = @c`, { c: cod })
      : await consultar(`SELECT * FROM dbo.[${tabela}] WHERE CodCliente = @c`, { c: cod });
    if (linhas.length) saida[tabela.replace(/^Cob_/, '')] = linhas;
  }
  const acs = (saida['Acordos'] as { Id: number }[] | undefined) ?? [];
  if (acs.length) saida['AcordoParcelas'] = await consultar(`SELECT * FROM dbo.Cob_AcordoParcelas WHERE AcordoId IN (${acs.map((a) => Number(a.Id)).join(',')})`);
  return { nome: `dados-cliente-${cod}.json`, conteudo: JSON.stringify(saida, null, 2) };
}

export async function anonimizarCliente(codigo: string, confirmacao: string): Promise<string> {
  const s = exigirSupervisor();
  const cod = codPadrao(codigo);
  if (String(confirmacao ?? '').trim().toUpperCase() !== 'ANONIMIZAR') throw new Error('Digite ANONIMIZAR para confirmar.');
  const abertos = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM ${await sqlReceber()} AS R WHERE R.Codigo = @c`, { c: cod });
  if ((abertos[0]?.N ?? 0) > 0) throw new Error('O cliente ainda tem títulos em aberto no ERP: a cobrança precisa desses dados. Só dá para anonimizar depois que tudo for pago ou baixado.');
  let linhas = 0;
  const tabelas = await tabelasDoCliente();
  await transacao(async (tx) => {
    for (const { tabela, colunas } of tabelas) {
      const alvo = colunas.filter((c) => PESSOAIS.includes(c));
      if (!alvo.length) continue;
      linhas += await tx.executar(`UPDATE dbo.[${tabela}] SET ${alvo.map((c) => `[${c}] = CASE WHEN [${c}] IS NULL THEN NULL ELSE '${ANON}' END`).join(', ')} WHERE CodCliente = @c`, { c: cod });
    }
    await tx.executar("UPDATE dbo.Cob_Acordos SET DadosPendentes = NULL WHERE CodCliente = @c", { c: cod }).catch(() => 0);
    // comprovantes: o arquivo tem dado bancário e é apagado; conversas transcritas: o texto também
    await tx.executar('UPDATE dbo.Cob_Comprovante SET Arquivo = 0x, Tamanho = 0 WHERE CodCliente = @c', { c: cod }).catch(() => 0);
    await tx.executar("UPDATE dbo.Cob_LigacaoTranscrita SET Texto = '', PontoForte = NULL, Melhorar = NULL, Itens = NULL WHERE CodCliente = @c", { c: cod }).catch(() => 0);
  });
  return `Cliente ${cod} anonimizado no sistema de cobrança (${linhas} registro(s)), por ${s.nome}. Lembre de tratar também o cadastro no ERP, se for o caso.`;
}

// ---------------------------------------------------------------- prazo de guarda
export async function lerConfigLgpd(): Promise<ConfigLgpd> {
  const c = await lerConfiguracao('LGPD');
  const n = (k: string, pad = '0') => Math.max(0, parseInt(String(c[k] ?? pad), 10) || 0);
  return {
    anosHistorico: n('Apagar histórico de cobrança com mais de (anos)'), anosMensagens: n('Apagar mensagens e ligações com mais de (anos)'), anosAuditoria: n('Apagar auditoria com mais de (anos)'),
    // dados novos com mais risco: já vêm com prazo (comprovante tem dado bancário; conversa tem tudo o que foi falado)
    diasComprovante: n('Apagar arquivo do comprovante depois de (dias)', String(DIAS_COMPROVANTE)),
    diasConversa: n('Apagar conversa transcrita depois de (dias)', String(DIAS_CONVERSA)),
  };
}

export async function salvarConfigLgpd(c: ConfigLgpd): Promise<string> {
  const s = exigirSupervisor();
  for (const v of [c.anosHistorico, c.anosMensagens, c.anosAuditoria]) if (v !== 0 && v < 2) throw new Error('Use 0 (não apagar) ou pelo menos 2 anos: o histórico recente é usado nos indicadores e na cobrança.');
  const dc = Math.round(Number(c.diasComprovante ?? DIAS_COMPROVANTE)), dv = Math.round(Number(c.diasConversa ?? DIAS_CONVERSA));
  if (dc !== 0 && dc < 30) throw new Error('Comprovante: use 0 (não apagar) ou pelo menos 30 dias (o supervisor precisa conferir os que ficaram sem baixa).');
  if (dv !== 0 && dv < 7) throw new Error('Conversa transcrita: use 0 (não apagar) ou pelo menos 7 dias (a qualidade das ligações usa a conversa).');
  await salvarGrupo('LGPD', {
    'Apagar histórico de cobrança com mais de (anos)': String(Math.round(c.anosHistorico)),
    'Apagar mensagens e ligações com mais de (anos)': String(Math.round(c.anosMensagens)),
    'Apagar auditoria com mais de (anos)': String(Math.round(c.anosAuditoria)),
    'Apagar arquivo do comprovante depois de (dias)': String(dc),
    'Apagar conversa transcrita depois de (dias)': String(dv),
  }, s.nome);
  return 'Prazos de guarda salvos. A limpeza roda sozinha toda madrugada.';
}

/** Tarefa diária: apaga o que passou do prazo de guarda (só se configurado). */
export async function limparAntigos(): Promise<string> {
  const c = await lerConfigLgpd();
  const partes: string[] = [];
  const apagar = async (rot: string, sql: string, anos: number) => {
    if (!anos) return;
    const n = await executar(sql, { a: anos });
    if (n) partes.push(`${n} ${rot}`);
  };
  await apagar('registro(s) de histórico', 'DELETE FROM dbo.Cob_Historico WHERE DataHora < DATEADD(year, -@a, GETDATE())', c.anosHistorico);
  await apagar('envio(s) da régua', 'DELETE FROM dbo.Cob_ReguaEnvios WHERE DataHora < DATEADD(year, -@a, GETDATE())', c.anosMensagens);
  await apagar('mensagem(ns) recebida(s)', 'DELETE FROM dbo.Cob_WhatsRecebidas WHERE DataHora < DATEADD(year, -@a, GETDATE())', c.anosMensagens);
  await apagar('ligação(ões)', 'DELETE FROM dbo.Cob_Ligacoes WHERE DataHora < DATEADD(year, -@a, GETDATE())', c.anosMensagens);
  await apagar('registro(s) de auditoria', 'DELETE FROM dbo.Cob_Auditoria WHERE DataHora < DATEADD(year, -@a, GETDATE())', c.anosAuditoria);
  // comprovante: só o arquivo é apagado (o registro, os títulos e o valor ficam); nunca enquanto aguarda a baixa
  if (c.diasComprovante) {
    const n = await executar(`UPDATE dbo.Cob_Comprovante SET Arquivo = 0x, Tamanho = 0
      WHERE Status <> 'AGUARDANDO' AND DATALENGTH(Arquivo) > 0 AND ISNULL(ConferidoEm, CriadoEm) < DATEADD(day, -@d, GETDATE())`, { d: c.diasComprovante }).catch(() => 0);
    if (n) partes.push(`${n} arquivo(s) de comprovante`);
  }
  // conversa transcrita: só o texto (a nota, o checklist e o resumo ficam para os indicadores)
  if (c.diasConversa) {
    const n = await executar(`UPDATE dbo.Cob_LigacaoTranscrita SET Texto = '' WHERE Texto <> '' AND DataHora < DATEADD(day, -@d, GETDATE())`, { d: c.diasConversa }).catch(() => 0);
    if (n) partes.push(`${n} conversa(s) transcrita(s)`);
  }
  return partes.length ? `Prazo de guarda: apagados ${partes.join(', ')}.` : 'Prazo de guarda: nada para apagar.';
}
