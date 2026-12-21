// ============================================================
// CADASTROS DO SISTEMA: RESULTADOS DE CONTATO E SITUAÇÕES
// Ficam nas tabelas próprias Cob_Resultados e Cob_Situacoes
// (o sistema não lê mais HistoricoCobrancasSituacoes do ERP).
// ============================================================
import { consultar, executar, transacao } from '../db';
import { codResultado } from '../core/regras';
import { exigirSessao, exigirSupervisor } from './usuarios';
import { lerConfiguracao } from './configuracoes';
import type { ClasseAtraso, CorClasse, NivelCobrador } from '../../shared/types';

export type TipoResultado = 'ATENDIDO' | 'NAO_ATENDIDO' | 'OUTRO';

export interface ResultadoCadastro { id: number; codigo: string; descricao: string; tipo: TipoResultado; ativo: boolean; ordem: number; contaRecuperado: boolean }
export interface SituacaoCadastro { id: number; codigo: string; descricao: string; ativo: boolean; ordem: number; grupo: '' | 'ACORDO' | 'NEGOCIACAO' | 'PROMESSA' }

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const TIPOS: TipoResultado[] = ['ATENDIDO', 'NAO_ATENDIDO', 'OUTRO'];

/** "01 - Atendido - Conversa Realizada" (formato gravado no histórico). */
export function textoResultado(r: { codigo: string; descricao: string }): string {
  return `${r.codigo} - ${r.descricao}`;
}

/** "Acordo (3)" (formato gravado no histórico; o código vai entre parênteses). */
export function textoSituacao(s: { codigo: string; descricao: string }): string {
  return `${s.descricao} (${s.codigo})`;
}

// ---------- resultados de contato ----------
export async function listarResultados(): Promise<ResultadoCadastro[]> {
  exigirSessao();
  const r = await consultar<{ Id: number; Codigo: string; Descricao: string; Tipo: string; Ativo: boolean; Ordem: number; ContaRecuperado: boolean | null }>(
    'SELECT Id, Codigo, Descricao, Tipo, Ativo, Ordem, ContaRecuperado FROM dbo.Cob_Resultados ORDER BY Codigo');
  return r.map((l) => ({
    id: l.Id, codigo: txt(l.Codigo), descricao: txt(l.Descricao),
    tipo: (TIPOS.includes(txt(l.Tipo) as TipoResultado) ? txt(l.Tipo) : 'OUTRO') as TipoResultado,
    ativo: !!l.Ativo, ordem: l.Ordem,
    // "Não atendido" nunca conta como cobrança no recuperado
    contaRecuperado: txt(l.Tipo) !== 'NAO_ATENDIDO' && l.ContaRecuperado !== false && (l.ContaRecuperado as unknown) !== 0,
  }));
}

/** Lista usada no formulário de registro (só os ativos). */
export async function resultadosAtivos(): Promise<string[]> {
  return (await listarResultados()).filter((r) => r.ativo).map(textoResultado);
}

export async function salvarResultado(r: { id?: number; codigo: string; descricao: string; tipo: TipoResultado; ativo: boolean; contaRecuperado?: boolean }): Promise<string> {
  const s = exigirSupervisor();
  const cod = txt(r.codigo).replace(/\D/g, '');
  if (!cod || cod.length > 2) throw new Error('O código deve ter 1 ou 2 números (ex.: 07, 34).');
  const codigo = cod.padStart(2, '0');
  const descricao = txt(r.descricao).replace(/\s+/g, ' ');
  if (descricao.length < 3) throw new Error('Digite a descrição do resultado.');
  if (descricao.length > 150) throw new Error('A descrição pode ter no máximo 150 caracteres.');
  const tipo = TIPOS.includes(r.tipo) ? r.tipo : 'OUTRO';
  const outro = await consultar<{ Id: number }>('SELECT Id FROM dbo.Cob_Resultados WHERE Codigo = @codigo', { codigo });
  if (outro[0] && outro[0].Id !== r.id) throw new Error(`Já existe um resultado com o código ${codigo}.`);
  const p = { codigo, descricao, tipo, ativo: !!r.ativo, por: s.nome, conta: r.contaRecuperado !== false };
  if (r.id) {
    await executar(`UPDATE dbo.Cob_Resultados SET Codigo=@codigo, Descricao=@descricao, Tipo=@tipo, Ativo=@ativo, ContaRecuperado=@conta,
      AlteradoEm=GETDATE(), AlteradoPor=@por WHERE Id=@id`, { ...p, id: r.id });
  } else {
    await executar(`INSERT INTO dbo.Cob_Resultados (Codigo, Descricao, Tipo, Ativo, Ordem, AlteradoEm, AlteradoPor, ContaRecuperado)
      VALUES (@codigo, @descricao, @tipo, @ativo, 0, GETDATE(), @por, @conta)`, p);
  }
  return `Resultado ${codigo} - ${descricao} salvo.`;
}

export async function excluirResultado(id: number): Promise<string> {
  exigirSupervisor();
  await executar('DELETE FROM dbo.Cob_Resultados WHERE Id=@id', { id });
  return 'Resultado excluído. Os registros antigos continuam com o texto que foi gravado.';
}

/** Como o resultado conta no log de ligações (null = não é ligação). */
export async function statusLigacaoCadastro(resultado: string): Promise<'ATENDIDA' | 'NÃO ATENDIDA' | null> {
  const codigo = codResultado(resultado);
  if (!codigo) return null;
  const r = await consultar<{ Tipo: string }>('SELECT Tipo FROM dbo.Cob_Resultados WHERE Codigo = @codigo', { codigo });
  const tipo = txt(r[0]?.Tipo);
  if (tipo === 'ATENDIDO') return 'ATENDIDA';
  if (tipo === 'NAO_ATENDIDO') return 'NÃO ATENDIDA';
  return null;
}

/** Códigos por tipo, no formato "01,02,03" (usado em Não atendidos). */
export async function codigosPorTipo(tipo: TipoResultado): Promise<string> {
  const r = await consultar<{ Codigo: string }>('SELECT Codigo FROM dbo.Cob_Resultados WHERE Tipo = @tipo', { tipo });
  return r.map((l) => txt(l.Codigo)).join(',');
}

// ---------- situações ----------
export async function listarSituacoes(): Promise<SituacaoCadastro[]> {
  exigirSessao();
  const r = await consultar<{ Id: number; Codigo: string; Descricao: string; Ativo: boolean; Ordem: number; Grupo: string | null }>(
    'SELECT Id, Codigo, Descricao, Ativo, Ordem, Grupo FROM dbo.Cob_Situacoes ORDER BY CASE WHEN Ordem > 0 THEN Ordem ELSE 100000 END, Descricao');
  return r.map((l) => ({ id: l.Id, codigo: txt(l.Codigo), descricao: txt(l.Descricao), ativo: !!l.Ativo, ordem: l.Ordem, grupo: grupoValido(l.Grupo) }));
}

type Grupo = 'ACORDO' | 'NEGOCIACAO' | 'PROMESSA';
const grupoValido = (g: unknown): '' | Grupo => (g === 'ACORDO' || g === 'NEGOCIACAO' || g === 'PROMESSA' ? g : '');

let cacheGrupos: { quando: number; mapa: Map<string, Grupo> } | null = null;
/** Código da situação -> ACORDO / NEGOCIACAO, como marcado no cadastro (usado nos filtros e na régua). */
export async function gruposSituacao(): Promise<Map<string, Grupo>> {
  if (cacheGrupos && Date.now() - cacheGrupos.quando < 60000) return cacheGrupos.mapa;
  const r = await consultar<{ Codigo: string; Grupo: string | null }>("SELECT Codigo, Grupo FROM dbo.Cob_Situacoes WHERE Grupo IN ('ACORDO','NEGOCIACAO','PROMESSA')").catch(() => []);
  const mapa = new Map(r.map((x) => [txt(x.Codigo).toUpperCase(), grupoValido(x.Grupo) as Grupo]));
  cacheGrupos = { quando: Date.now(), mapa };
  return mapa;
}

/** Lista usada no formulário de registro (só as ativas). */
export async function situacoesAtivas(): Promise<string[]> {
  return (await listarSituacoes()).filter((s) => s.ativo).map(textoSituacao);
}

/**
 * Situações mais usadas em cobrança, na ordem em que aparecem no registro.
 * "achar" reconhece uma situação que já existe com outro nome (para não duplicar).
 */
export const SITUACOES_PADRAO: { descricao: string; achar: RegExp; grupo?: Grupo }[] = [
  { descricao: 'Em cobrança', achar: /^EM COBRAN|^COBRAN.A EM ANDAMENTO/ },
  { descricao: 'Negociação em andamento', achar: /NEGOCIA/, grupo: 'NEGOCIACAO' },
  { descricao: 'Promessa de pagamento', achar: /PROMESSA|PROMETEU/, grupo: 'PROMESSA' },
  { descricao: 'Acordo fechado', achar: /ACORDO/, grupo: 'ACORDO' },
  { descricao: 'Aguardando comprovante', achar: /COMPROVANTE/ },
  { descricao: 'Boleto atualizado enviado', achar: /BOLETO|2. VIA|SEGUNDA VIA/ },
  { descricao: 'Pago - aguardando baixa', achar: /^PAGO|PAGAMENTO EFETUADO|J. PAGOU|AGUARDANDO BAIXA/ },
  { descricao: 'Contestação do débito', achar: /CONTEST|DIVERG|DESCONHEC/ },
  { descricao: 'Cliente não localizado', achar: /N.O LOCALIZADO|SEM CONTATO|TELEFONE INV/ },
  { descricao: 'Recusa de pagamento', achar: /RECUS|SE NEGA|N.O VAI PAGAR/ },
  { descricao: 'Encaminhado ao jurídico', achar: /JUR.DIC|ASSESSORIA|ADVOGAD/ },
  { descricao: 'Negativado ou protestado', achar: /NEGATIV|PROTEST|SERASA|SPC/ },
];

const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();

/**
 * Coloca as situações padrão em ordem: as que já existem (mesmo com outro nome) só ganham a posição;
 * as que faltam são criadas. As demais ficam depois, em ordem alfabética. Nada é apagado.
 */
export async function aplicarSituacoesPadrao(usuario: string): Promise<string> {
  const atuais = await consultar<{ Id: number; Codigo: string; Descricao: string }>('SELECT Id, Codigo, Descricao FROM dbo.Cob_Situacoes ORDER BY Id');
  const codigos = new Set(atuais.map((a) => txt(a.Codigo).toUpperCase()));
  const usados = new Set<number>();
  let criadas = 0, ordenadas = 0;
  for (let i = 0; i < SITUACOES_PADRAO.length; i++) {
    const p = SITUACOES_PADRAO[i];
    const ja = atuais.find((a) => !usados.has(a.Id) && (normal(a.Descricao) === normal(p.descricao) || p.achar.test(normal(a.Descricao))));
    if (ja) {
      usados.add(ja.Id);
      // a que já existe ganha a posição; o grupo (acordo/negociação) só é marcado se ainda estiver em branco
      await executar('UPDATE dbo.Cob_Situacoes SET Ordem = @o, Grupo = ISNULL(Grupo, @g), AlteradoEm = GETDATE(), AlteradoPor = @u WHERE Id = @id', { o: i + 1, g: p.grupo ?? null, u: usuario, id: ja.Id });
      ordenadas++;
      continue;
    }
    let n = i + 1, cod = String(n).padStart(2, '0');
    while (codigos.has(cod)) { n++; cod = String(n).padStart(2, '0'); }
    codigos.add(cod);
    await executar(`INSERT INTO dbo.Cob_Situacoes (Codigo, Descricao, Ativo, Ordem, Grupo, AlteradoEm, AlteradoPor) VALUES (@c, @d, 1, @o, @g, GETDATE(), @u)`,
      { c: cod, d: p.descricao, o: i + 1, g: p.grupo ?? null, u: usuario });
    criadas++;
  }
  // as outras vêm depois das padrão, em ordem alfabética
  const resto = atuais.filter((a) => !usados.has(a.Id)).sort((a, b) => txt(a.Descricao).localeCompare(txt(b.Descricao)));
  for (let k = 0; k < resto.length; k++) await executar('UPDATE dbo.Cob_Situacoes SET Ordem = @o WHERE Id = @id', { o: 100 + k, id: resto[k].Id });
  cacheGrupos = null;
  return `Situações padrão aplicadas: ${ordenadas} já existiam e foram colocadas na ordem, ${criadas} criada(s). As outras ${resto.length} ficaram depois, em ordem alfabética.`;
}

export async function situacoesPadraoTela(): Promise<string> {
  const s = exigirSupervisor();
  return aplicarSituacoesPadrao(s.nome);
}

/** Uma vez: marca como promessa as situações com "promessa" no nome que ainda não têm marcação. */
export async function marcarPromessasPorNome(): Promise<void> {
  await executar("UPDATE dbo.Cob_Situacoes SET Grupo = 'PROMESSA' WHERE Grupo IS NULL AND (UPPER(Descricao) LIKE '%PROMESSA%' OR UPPER(Descricao) LIKE '%PROMETEU%')");
  cacheGrupos = null;
}

/** Move uma situação uma posição para cima ou para baixo. */
export async function moverSituacao(id: number, direcao: -1 | 1): Promise<void> {
  exigirSupervisor();
  const lista = await consultar<{ Id: number; Ordem: number; Descricao: string }>(
    'SELECT Id, Ordem, Descricao FROM dbo.Cob_Situacoes ORDER BY CASE WHEN Ordem > 0 THEN Ordem ELSE 100000 END, Descricao');
  const i = lista.findIndex((x) => x.Id === id);
  const j = i + direcao;
  if (i < 0 || j < 0 || j >= lista.length) return;
  [lista[i], lista[j]] = [lista[j], lista[i]];
  for (let k = 0; k < lista.length; k++) await executar('UPDATE dbo.Cob_Situacoes SET Ordem = @o WHERE Id = @id', { o: k + 1, id: lista[k].Id });
}

export async function salvarSituacao(r: { id?: number; codigo: string; descricao: string; ativo: boolean; grupo?: string }): Promise<string> {
  const s = exigirSupervisor();
  const codigo = txt(r.codigo).toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(codigo)) throw new Error('O código deve ter de 1 a 10 letras ou números, sem espaços.');
  const descricao = txt(r.descricao).replace(/\s+/g, ' ');
  if (descricao.length < 2) throw new Error('Digite a descrição da situação.');
  if (/[()]/.test(descricao)) throw new Error('A descrição não pode ter parênteses (o código já aparece entre parênteses).');
  if (descricao.length > 150) throw new Error('A descrição pode ter no máximo 150 caracteres.');
  const outro = await consultar<{ Id: number }>('SELECT Id FROM dbo.Cob_Situacoes WHERE Codigo = @codigo', { codigo });
  if (outro[0] && outro[0].Id !== r.id) throw new Error(`Já existe uma situação com o código ${codigo}.`);
  const p = { codigo, descricao, ativo: !!r.ativo, por: s.nome, grupo: grupoValido(r.grupo) || null };
  if (r.id) {
    await executar(`UPDATE dbo.Cob_Situacoes SET Codigo=@codigo, Descricao=@descricao, Ativo=@ativo, Grupo=@grupo,
      AlteradoEm=GETDATE(), AlteradoPor=@por WHERE Id=@id`, { ...p, id: r.id });
  } else {
    await executar(`INSERT INTO dbo.Cob_Situacoes (Codigo, Descricao, Ativo, Ordem, Grupo, AlteradoEm, AlteradoPor)
      VALUES (@codigo, @descricao, @ativo, (SELECT ISNULL(MAX(Ordem), 0) + 1 FROM dbo.Cob_Situacoes), @grupo, GETDATE(), @por)`, p);
  }
  cacheGrupos = null;
  return `Situação ${descricao} (${codigo}) salva.`;
}

export async function excluirSituacao(id: number): Promise<string> {
  exigirSupervisor();
  await executar('DELETE FROM dbo.Cob_Situacoes WHERE Id=@id', { id });
  return 'Situação excluída. Os registros antigos continuam com o texto que foi gravado.';
}

/** Para o formulário de registro: quais situações e resultados alimentam os cards (promessa / negociação / acordo). */
export async function marcasRegistro(): Promise<{ situacoes: Record<string, Grupo>; promessa: string[] }> {
  exigirSessao();
  cacheGrupos = null;
  const [grupos, cfg] = await Promise.all([gruposSituacao(), lerConfiguracao('METAS').catch(() => ({} as Record<string, string>))]);
  const promessa = String(cfg['Códigos de promessa de pagamento'] ?? '15,18').split(',').map((c) => c.trim()).filter(Boolean).map((c) => c.padStart(2, '0'));
  return { situacoes: Object.fromEntries(grupos), promessa };
}

// ---------------------------------------------------------------- classificação por dias de atraso
const CORES: CorClasse[] = ['VERDE', 'AZUL', 'AMARELO', 'LARANJA', 'VERMELHO', 'ROXO', 'CINZA'];

export async function listarClassesAtraso(): Promise<ClasseAtraso[]> {
  exigirSessao();
  const r = await consultar<{ Id: number; Nome: string; DiasDe: number; DiasAte: number | null; Cor: string | null }>(
    'SELECT Id, Nome, DiasDe, DiasAte, Cor FROM dbo.Cob_ClassAtraso ORDER BY DiasDe').catch(() => []);
  return r.map((x) => ({ id: x.Id, nome: txt(x.Nome), diasDe: x.DiasDe, diasAte: x.DiasAte, cor: (CORES.includes(txt(x.Cor) as CorClasse) ? txt(x.Cor) : 'CINZA') as CorClasse }));
}

/** Grava a lista inteira (substitui a anterior). As faixas de dias não podem se sobrepor. */
export async function salvarClassesAtraso(lista: ClasseAtraso[]): Promise<string> {
  exigirSupervisor();
  const l = (Array.isArray(lista) ? lista : []).map((c) => ({
    id: Number(c.id) || 0,
    nome: txt(c.nome).toUpperCase().replace(/\s+/g, ' ').slice(0, 40),
    diasDe: Math.round(Number(c.diasDe)),
    diasAte: c.diasAte === null || c.diasAte === undefined || String(c.diasAte).trim() === '' ? null : Math.round(Number(c.diasAte)),
    cor: (CORES.includes(c.cor) ? c.cor : 'CINZA') as CorClasse,
  })).sort((a, b) => a.diasDe - b.diasDe);
  for (const c of l) {
    if (!c.nome) throw new Error('Toda classificação precisa de um nome.');
    if (!Number.isFinite(c.diasDe) || c.diasDe < 0) throw new Error(`${c.nome}: "de" precisa ser um número de dias (0 ou mais).`);
    if (c.diasAte !== null && (!Number.isFinite(c.diasAte) || c.diasAte < c.diasDe)) throw new Error(`${c.nome}: "até" precisa ser maior ou igual a "de" (ou vazio para sem limite).`);
  }
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i];
    if (a.diasAte === null || b.diasDe <= a.diasAte) throw new Error(`As faixas de ${a.nome} e ${b.nome} se sobrepõem. Ajuste os dias.`);
  }
  const antigas = await consultar<{ Id: number; Nome: string }>('SELECT Id, Nome FROM dbo.Cob_ClassAtraso');
  await transacao(async (tx) => {
    // renomeou uma classificação: atualiza os perfis de cobrador que a usam
    for (const c of l) {
      const a = antigas.find((x) => x.Id === c.id);
      const velho = a ? txt(a.Nome).toUpperCase() : '';
      if (a && velho !== c.nome) {
        const ns = await tx.consultar<{ Id: number; Classes: string }>('SELECT Id, Classes FROM dbo.Cob_NiveisCobrador');
        for (const n of ns) {
          const cl = String(n.Classes ?? '').split(',').map((x) => x.trim().toUpperCase());
          if (cl.includes(velho)) await tx.executar('UPDATE dbo.Cob_NiveisCobrador SET Classes = @c WHERE Id = @id', { c: cl.map((x) => (x === velho ? c.nome : x)).join(','), id: n.Id });
        }
      }
    }
    await tx.executar('DELETE FROM dbo.Cob_ClassAtraso');
    for (const c of l) {
      await tx.executar('INSERT INTO dbo.Cob_ClassAtraso (Nome, DiasDe, DiasAte, Cor) VALUES (@n, @de, @ate, @cor)', { n: c.nome, de: c.diasDe, ate: c.diasAte, cor: c.cor });
    }
  });
  return `Classificação salva (${l.length} faixa(s)).`;
}

// ---------------------------------------------------------------- perfis de cobrador (júnior, pleno, sênior)
export async function listarNiveis(): Promise<NivelCobrador[]> {
  exigirSessao();
  const r = await consultar<{ Id: number; Nome: string; Classes: string; Descricao: string | null }>(
    'SELECT Id, Nome, Classes, Descricao FROM dbo.Cob_NiveisCobrador ORDER BY Id').catch(() => []);
  return r.map((x) => {
    const cl = String(x.Classes ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
    return { id: x.Id, nome: txt(x.Nome), classes: cl.includes('TODAS') ? [] : cl, descricao: txt(x.Descricao) };
  });
}

/** Grava a lista inteira. Usuários de um perfil que sumiu ficam sem perfil (voltam a usar as faixas do cadastro). */
export async function salvarNiveis(lista: NivelCobrador[]): Promise<string> {
  exigirSupervisor();
  const l = (Array.isArray(lista) ? lista : []).map((n) => ({
    id: Number(n.id) || 0,
    nome: txt(n.nome).toUpperCase().replace(/\s+/g, ' ').slice(0, 40),
    classes: (Array.isArray(n.classes) ? n.classes : []).map((c) => txt(c).toUpperCase()).filter(Boolean),
    descricao: txt(n.descricao).slice(0, 200),
  }));
  const nomes = new Set<string>();
  for (const n of l) {
    if (!n.nome) throw new Error('Todo perfil de cobrador precisa de um nome.');
    if (nomes.has(n.nome)) throw new Error(`O perfil ${n.nome} aparece duas vezes.`);
    nomes.add(n.nome);
  }
  const antigos = await consultar<{ Id: number; Nome: string }>('SELECT Id, Nome FROM dbo.Cob_NiveisCobrador');
  await transacao(async (tx) => {
    // renomeou um perfil: leva os usuários junto
    for (const n of l) {
      const a = antigos.find((x) => x.Id === n.id);
      if (a && txt(a.Nome).toUpperCase() !== n.nome) await tx.executar('UPDATE dbo.Cob_Usuarios SET Nivel = @novo WHERE UPPER(Nivel) = UPPER(@velho)', { novo: n.nome, velho: txt(a.Nome) });
    }
    await tx.executar('DELETE FROM dbo.Cob_NiveisCobrador');
    for (const n of l) {
      await tx.executar('INSERT INTO dbo.Cob_NiveisCobrador (Nome, Classes, Descricao) VALUES (@n, @c, @d)', { n: n.nome, c: n.classes.length ? n.classes.join(',') : 'TODAS', d: n.descricao || null });
    }
    if (nomes.size) {
      const p: Record<string, unknown> = {};
      const ins = [...nomes].map((x, i) => { p[`n${i}`] = x; return `@n${i}`; });
      await tx.executar(`UPDATE dbo.Cob_Usuarios SET Nivel = NULL WHERE Nivel IS NOT NULL AND UPPER(Nivel) NOT IN (${ins.join(',')})`, p);
    } else {
      await tx.executar('UPDATE dbo.Cob_Usuarios SET Nivel = NULL');
    }
  });
  return `Perfis de cobrador salvos (${l.length}).`;
}
