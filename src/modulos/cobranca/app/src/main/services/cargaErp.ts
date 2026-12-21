// ============================================================
// CARGA DO ERP → TABELAS PADRÃO (Cob_ErpClientes, Cob_ErpTiposDoc, Cob_ErpReceber, Cob_ErpRecebidas)
//
// De tempos em tempos (Integração com o ERP → intervalo) o sistema lê o banco do ERP de cada base
// (só leitura) usando o de-para configurado e grava nas tabelas padrão:
//   - tipos de documento: relê tudo;
//   - clientes: relê tudo a cada X horas (e na hora, se aparecer título de cliente que ainda não veio);
//   - contas a receber (em aberto): relê tudo e substitui (o que foi pago sai sozinho);
//   - contas recebidas: relê só as baixas dos últimos X dias (pega baixa lançada atrasada e estorno).
// A carga completa traz as baixas dos últimos X meses.
// SQL Server deste servidor: a cópia é feita dentro do próprio SQL Server (INSERT ... SELECT).
// Outros bancos: lê pelo conector e grava em lote.
// ============================================================
import { consultar, executar, transacao, conectado, type ColunaLote } from '../db';
import {
  INTEGRACAO_PADRAO, cifrarSegredo, lerIntegracaoErp, salvarIntegracaoErp, senhaOrigem,
  type EntidadeErp, type IntegracaoErp, type MapaEntidade, type OrigemErp, type TipoBancoErp,
} from '../config';
import { basesErp, colunaNomeTipo, colunaTipoRec, id, limparCacheBases, sqlClientes, temColuna } from '../erp';
import { DIALETOS, NOME_TIPO, PORTA_PADRAO, abrirConexao, valorDe, type Conexao, type Dialeto } from '../integracao/conectores';
import { exigirSupervisor } from './usuarios';
import { auditar } from './auditoria';

// ---------- esquema das tabelas padrão ----------
export interface ColunaPadrao { nome: string; tipo: ColunaLote['tipo']; tamanho?: number; obrigatoria?: boolean; rotulo: string; ajuda?: string; maiuscula?: boolean }
export const ESQUEMA: Record<EntidadeErp, { tabela: string; rotulo: string; colunas: ColunaPadrao[] }> = {
  clientes: { tabela: 'Cob_ErpClientes', rotulo: 'Clientes', colunas: [
    { nome: 'Codigo', tipo: 'texto', tamanho: 40, obrigatoria: true, rotulo: 'Código do cliente' },
    { nome: 'Nome', tipo: 'texto', tamanho: 200, obrigatoria: true, rotulo: 'Nome (fantasia ou razão social)' },
    { nome: 'Documento', tipo: 'texto', tamanho: 40, rotulo: 'CNPJ/CPF', ajuda: 'junta o mesmo cliente das várias empresas' },
    { nome: 'Telefone', tipo: 'texto', tamanho: 100, rotulo: 'Telefone' },
    { nome: 'Email', tipo: 'texto', tamanho: 300, rotulo: 'E-mail' },
    { nome: 'RazaoSocial', tipo: 'texto', tamanho: 200, rotulo: 'Razão social', ajuda: 'para negativação (opcional)' },
    { nome: 'Endereco', tipo: 'texto', tamanho: 200, rotulo: 'Endereço (rua)', ajuda: 'para negativação: o birô manda o aviso por carta (opcional)' },
    { nome: 'Numero', tipo: 'texto', tamanho: 20, rotulo: 'Número' },
    { nome: 'Complemento', tipo: 'texto', tamanho: 100, rotulo: 'Complemento' },
    { nome: 'Bairro', tipo: 'texto', tamanho: 100, rotulo: 'Bairro' },
    { nome: 'Cidade', tipo: 'texto', tamanho: 100, rotulo: 'Cidade' },
    { nome: 'UF', tipo: 'texto', tamanho: 2, rotulo: 'UF', maiuscula: true },
    { nome: 'CEP', tipo: 'texto', tamanho: 10, rotulo: 'CEP' },
  ] },
  tipos: { tabela: 'Cob_ErpTiposDoc', rotulo: 'Tipos de documento', colunas: [
    { nome: 'Codigo', tipo: 'texto', tamanho: 20, obrigatoria: true, rotulo: 'Código do tipo' },
    { nome: 'Sigla', tipo: 'texto', tamanho: 30, obrigatoria: true, rotulo: 'Sigla (BO, DP...)' },
    { nome: 'Descricao', tipo: 'texto', tamanho: 100, rotulo: 'Nome do tipo' },
  ] },
  receber: { tabela: 'Cob_ErpReceber', rotulo: 'Contas a receber (em aberto)', colunas: [
    { nome: 'Documento', tipo: 'texto', tamanho: 60, obrigatoria: true, rotulo: 'Número do documento', ajuda: 'único na empresa (ex.: título + parcela)', maiuscula: true },
    { nome: 'Cliente', tipo: 'texto', tamanho: 40, obrigatoria: true, rotulo: 'Código do cliente' },
    { nome: 'Vencimento', tipo: 'data', obrigatoria: true, rotulo: 'Vencimento' },
    { nome: 'Valor', tipo: 'decimal', obrigatoria: true, rotulo: 'Valor em aberto' },
    { nome: 'TipoDoc', tipo: 'texto', tamanho: 20, rotulo: 'Código do tipo de documento' },
    { nome: 'NotaFiscal', tipo: 'texto', tamanho: 30, rotulo: 'Nota fiscal' },
    { nome: 'Parcela', tipo: 'texto', tamanho: 10, rotulo: 'Parcela' },
    { nome: 'Vendedor', tipo: 'texto', tamanho: 30, rotulo: 'Código do vendedor' },
    { nome: 'Emissao', tipo: 'data', rotulo: 'Emissão' },
    { nome: 'JurosDia', tipo: 'decimal', rotulo: 'Juros ao dia (%)' },
    { nome: 'Multa', tipo: 'decimal', rotulo: 'Valor da multa' },
    { nome: 'Protestado', tipo: 'bit', rotulo: 'Protestado (1/S = sim)' },
  ] },
  recebidas: { tabela: 'Cob_ErpRecebidas', rotulo: 'Contas recebidas (baixas)', colunas: [
    { nome: 'Documento', tipo: 'texto', tamanho: 60, obrigatoria: true, rotulo: 'Número do documento', maiuscula: true },
    { nome: 'Cliente', tipo: 'texto', tamanho: 40, obrigatoria: true, rotulo: 'Código do cliente' },
    { nome: 'Pagamento', tipo: 'data', obrigatoria: true, rotulo: 'Data do pagamento' },
    { nome: 'Valor', tipo: 'decimal', obrigatoria: true, rotulo: 'Valor do título pago' },
    { nome: 'Vencimento', tipo: 'data', rotulo: 'Vencimento' },
    { nome: 'TipoDoc', tipo: 'texto', tamanho: 20, rotulo: 'Código do tipo de documento' },
    { nome: 'FormaPagamento', tipo: 'texto', tamanho: 60, rotulo: 'Forma de pagamento (texto)' },
    { nome: 'Multa', tipo: 'decimal', rotulo: 'Multa paga' },
    { nome: 'Juros', tipo: 'decimal', rotulo: 'Juros pagos' },
    { nome: 'Acrescimos', tipo: 'decimal', rotulo: 'Outros acréscimos' },
    { nome: 'TaxaCobranca', tipo: 'decimal', rotulo: 'Taxa de cobrança' },
    { nome: 'Desconto', tipo: 'decimal', rotulo: 'Desconto' },
  ] },
};
export const ENTIDADES: EntidadeErp[] = ['tipos', 'clientes', 'receber', 'recebidas'];

/** De-para do ERP atual (tabelas Clientes, Contas a Receber...). É o ponto de partida de toda base. */
export const MAPA_PADRAO: Record<EntidadeErp, MapaEntidade> = {
  clientes: { tabela: 'Clientes', colunas: { Codigo: 'Codigo', Nome: 'Nome_Fanta', Documento: 'NroInsc', Telefone: 'Tel', Email: 'email' } },
  tipos: { tabela: 'Tipos de Documentos a Receber', colunas: { Codigo: 'Codigo', Sigla: 'Abrev_Doc', Descricao: '' } },
  receber: { tabela: 'Contas a Receber', colunas: {
    Documento: 'DocPag', Cliente: 'Codigo', Vencimento: 'DataVen', Valor: 'ValPre', TipoDoc: 'TipoDoc', NotaFiscal: 'NroNF', Parcela: 'NroParc',
    Vendedor: 'Vendedor', Emissao: 'DataEmi', JurosDia: 'Juros_Dia', Multa: 'ValorMulta', Protestado: 'Protestado' } },
  recebidas: { tabela: 'Contas Recebidas', colunas: {
    Documento: 'DocPag', Cliente: 'Codigo', Pagamento: 'DataPag', Valor: 'ValPre', Vencimento: 'DataVen', TipoDoc: '', FormaPagamento: '',
    Multa: 'ValorMulta', Juros: 'Juros', Acrescimos: 'OutrosAcre', TaxaCobranca: 'TaxCob', Desconto: 'Desconto' } },
};

// ---------- origem de cada base ----------
export function origemDa(base: string, cfg = lerIntegracaoErp()): OrigemErp {
  return cfg.origens.find((o) => o.base.toUpperCase() === base.toUpperCase()) ?? { base, tipo: 'SQLSERVER_MESMO' };
}
/** Ponto de partida do de-para: no SQL Server, o ERP atual; nos outros bancos, em branco. */
export function mapaInicial(tipo: TipoBancoErp, e: EntidadeErp): MapaEntidade {
  const p = MAPA_PADRAO[e];
  if (tipo === 'SQLSERVER_MESMO' || tipo === 'SQLSERVER') return { ...p, colunas: { ...p.colunas } };
  return { tabela: '', colunas: Object.fromEntries(ESQUEMA[e].colunas.map((c) => [c.nome, ''])) };
}

export function mapaDe(o: OrigemErp, e: EntidadeErp): MapaEntidade {
  const m = o.mapa?.[e];
  const p = mapaInicial(o.tipo, e);
  if (!m) return { ...p, colunas: { ...p.colunas } };
  return { tabela: m.tabela ?? p.tabela, colunas: { ...p.colunas, ...(m.colunas ?? {}) }, filtro: m.filtro, consulta: m.consulta };
}

const simples = /^[A-Za-z_][A-Za-z0-9_$#]*(\.[A-Za-z_][A-Za-z0-9_$#]*)?$/;
const ehNome = (v: string) => simples.test(v.trim()) || /^\[[^\]]+\]$/.test(v.trim());

/** Expressão do ERP para uma coluna padrão (nome de coluna vira nome com aspas; o resto é usado como está). */
function expr(d: Dialeto, v: string): string {
  const t = v.trim();
  if (/^\[[^\]]+\]$/.test(t)) return t;
  return simples.test(t) ? d.nome(t) : `(${t})`;
}

/** Monta o SELECT que lê uma tabela do ERP já com os nomes das colunas padrão. */
export async function montarSelect(o: OrigemErp, e: EntidadeErp, opcoes: { desde?: Date; limite?: number; cliente?: string } = {}): Promise<{ texto: string; params: unknown[]; colunas: ColunaPadrao[] }> {
  const d = DIALETOS[o.tipo];
  const m = mapaDe(o, e);
  const mesmo = o.tipo === 'SQLSERVER_MESMO';
  const tabelaErp = (t: string) => (mesmo && !t.includes('.') ? `${id(o.base)}.dbo.${id(t)}` : mesmo && t.split('.').length === 2 ? `${id(o.base)}.${t.split('.').map(id).join('.')}` : d.nome(t));
  // colunas que o SQL Server deste servidor descobre sozinho quando o de-para está vazio
  const auto: Record<string, string> = {};
  if (mesmo && !m.consulta) {
    if (e === 'tipos' && !m.colunas.Descricao?.trim()) { const c = await colunaNomeTipo(o.base, true); if (c) auto.Descricao = id(c); }
    if (e === 'recebidas') {
      if (!m.colunas.TipoDoc?.trim() && await temColuna(o.base, 'Contas Recebidas', 'TipoDoc', true)) auto.TipoDoc = '[TipoDoc]';
      if (!m.colunas.FormaPagamento?.trim()) {
        const t = await colunaTipoRec(o.base, true);
        if (t.coluna) auto.FormaPagamento = t.temTabelaTipos
          ? `COALESCE((SELECT TOP 1 NULLIF(LTRIM(RTRIM(TR.[Abrev_Doc])), '') FROM ${id(o.base)}.dbo.[Tipos de Documentos a Receber] AS TR WHERE TR.[Codigo] = O.${id(t.coluna)}), CAST(O.${id(t.coluna)} AS NVARCHAR(60)))`
          : `O.${id(t.coluna)}`;
      }
    }
  }
  const cols = ESQUEMA[e].colunas.filter((c) => auto[c.nome] || m.colunas[c.nome]?.trim());
  if (!m.consulta?.trim() && !m.tabela?.trim()) throw new Error(`${ESQUEMA[e].rotulo}: falta dizer qual é a tabela do ERP no de-para.`);
  for (const c of ESQUEMA[e].colunas) if (c.obrigatoria && !cols.includes(c)) throw new Error(`${ESQUEMA[e].rotulo}: falta dizer de onde vem "${c.rotulo}" no de-para.`);
  const params: unknown[] = [];
  let texto: string;
  if (m.consulta?.trim()) {
    // consulta pronta: precisa devolver as colunas com os nomes padrão
    const onde = [m.filtro?.trim() ? `(${m.filtro})` : ''];
    if (opcoes.desde) { params.push(opcoes.desde); onde.push(`X.${d.apelido('Pagamento')} >= ${d.ph(params.length)}`); }
    if (opcoes.cliente !== undefined) { params.push(opcoes.cliente); onde.push(`${d.texto(`X.${d.apelido(e === 'clientes' ? 'Codigo' : 'Cliente')}`)} = ${d.ph(params.length)}`); }
    const w = onde.filter(Boolean);
    texto = `SELECT ${cols.map((c) => `X.${d.apelido(c.nome)} AS ${d.apelido(c.nome)}`).join(', ')} FROM (${m.consulta.trim().replace(/;\s*$/, '')}) X${w.length ? ` WHERE ${w.join(' AND ')}` : ''}`;
  } else {
    const sel = cols.map((c) => `${auto[c.nome] ?? expr(d, m.colunas[c.nome])} AS ${d.apelido(c.nome)}`);
    const onde = [m.filtro?.trim() ? `(${m.filtro})` : ''];
    if (opcoes.desde) { params.push(opcoes.desde); onde.push(`${auto.Pagamento ?? expr(d, m.colunas.Pagamento)} >= ${d.ph(params.length)}`); }
    if (opcoes.cliente !== undefined) { params.push(opcoes.cliente); onde.push(`${d.texto(expr(d, e === 'clientes' ? m.colunas.Codigo : m.colunas.Cliente))} = ${d.ph(params.length)}`); }
    const w = onde.filter(Boolean);
    texto = `SELECT ${sel.join(', ')} FROM ${tabelaErp(m.tabela)} O${w.length ? ` WHERE ${w.join(' AND ')}` : ''}`;
  }
  if (opcoes.limite) texto = d.limitar(texto, opcoes.limite);
  return { texto, params, colunas: cols };
}

// ---------- conversão dos valores (outros bancos) ----------
function converter(c: ColunaPadrao, v: unknown): unknown {
  if (v === undefined || v === null || v === '') return null;
  switch (c.tipo) {
    case 'texto': { let s = String(v instanceof Date ? v.toISOString().slice(0, 10) : v).trim(); if (c.maiuscula) s = s.toUpperCase(); return s.slice(0, c.tamanho ?? 200) || null; }
    case 'data': {
      if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
      const s = String(v).trim();
      const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
      const d = br ? new Date(Number(br[3]), Number(br[2]) - 1, Number(br[1])) : new Date(s.length === 10 ? `${s}T00:00:00` : s);
      return isNaN(d.getTime()) ? null : d;
    }
    case 'decimal': {
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      let s = String(v).trim();
      if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
    case 'bit': return /^(1|S|SIM|T|TRUE|Y|YES|V)$/i.test(String(v).trim()) || v === true ? true : false;
  }
}

/** Expressão de conversão no SQL Server (cópia dentro do mesmo servidor). */
function converterSql(c: ColunaPadrao, col: string): string {
  switch (c.tipo) {
    case 'texto': {
      const t = `LTRIM(RTRIM(CAST(${col} AS NVARCHAR(4000)))) COLLATE DATABASE_DEFAULT`;
      return `NULLIF(LEFT(${c.maiuscula ? `UPPER(${t})` : t}, ${c.tamanho ?? 200}), '')`;
    }
    case 'data': return `TRY_CONVERT(DATE, ${col})`;
    case 'decimal': return `TRY_CONVERT(DECIMAL(18,6), ${col})`;
    case 'bit': return `CAST(CASE WHEN UPPER(LTRIM(RTRIM(CAST(${col} AS NVARCHAR(10))))) IN ('1','S','SIM','T','TRUE','Y','V') THEN 1 ELSE 0 END AS BIT)`;
  }
}

// ---------- carga de uma tabela de uma base ----------
async function carregarEntidade(o: OrigemErp, e: EntidadeErp, conexao: Conexao | null, desde?: Date, cliente?: string): Promise<number> {
  const esq = ESQUEMA[e];
  const { texto, params, colunas } = await montarSelect(o, e, { desde, cliente });
  const porCliente = cliente !== undefined ? ` AND ${e === 'clientes' ? 'Codigo' : 'Cliente'} = @cli` : '';
  const apagar = e === 'recebidas' && desde
    ? { sql: `DELETE FROM dbo.${esq.tabela} WHERE Base = @base AND Pagamento >= @desde${porCliente}`, p: { base: o.base, desde, cli: cliente ?? null } }
    : { sql: `DELETE FROM dbo.${esq.tabela} WHERE Base = @base${porCliente}`, p: { base: o.base, cli: cliente ?? null } };
  const obrig = colunas.filter((c) => c.obrigatoria);
  if (o.tipo === 'SQLSERVER_MESMO') {
    const lista = colunas.map((c) => c.nome);
    const sqlIns = `INSERT INTO dbo.${esq.tabela} (Base, ${lista.join(', ')})
      SELECT @base, ${colunas.map((c) => converterSql(c, `S.[${c.nome}]`)).join(', ')}
      FROM (${texto.replace(/@p(\d+)/g, (_x, n) => `@p${n}`)}) AS S
      WHERE ${obrig.map((c) => `${converterSql(c, `S.[${c.nome}]`)} IS NOT NULL`).join(' AND ')}`;
    return transacao(async (tx) => {
      await tx.executar(apagar.sql, apagar.p);
      return tx.executar(sqlIns, { base: o.base, ...Object.fromEntries(params.map((v, i) => [`p${i + 1}`, v])) });
    });
  }
  if (!conexao) throw new Error('Sem conexão com o banco do ERP.');
  const linhas = await conexao.consultar(texto, params);
  const dados: unknown[][] = [];
  for (const l of linhas) {
    const vals = colunas.map((c) => converter(c, valorDe(l, c.nome)));
    if (obrig.some((c) => vals[colunas.indexOf(c)] === null)) continue;
    dados.push([o.base, ...vals]);
  }
  const defs: ColunaLote[] = [{ nome: 'Base', tipo: 'texto', tamanho: 128 }, ...colunas.map((c) => ({ nome: c.nome, tipo: c.tipo, tamanho: c.tamanho }))];
  return transacao(async (tx) => {
    await tx.executar(apagar.sql, apagar.p);
    return tx.lote(`dbo.${esq.tabela}`, defs, dados);
  });
}

// ---------- uma rodada de carga (todas as bases) ----------
let rodando = false;
let ultimaRodada = 0;
export interface ResultadoCarga { base: string; tabela: EntidadeErp; linhas: number; ok: boolean; erro?: string; segundos: number }

async function registrar(base: string, tabela: EntidadeErp, completa: boolean, fn: () => Promise<number>): Promise<ResultadoCarga> {
  const ini = Date.now();
  const r = await consultar<{ Id: number }>(`INSERT INTO dbo.Cob_ErpCarga (Base, Tabela, Inicio, Completa) OUTPUT INSERTED.Id VALUES (@b, @t, GETDATE(), @c)`, { b: base, t: tabela, c: completa });
  const idCarga = r[0]?.Id;
  try {
    const n = await fn();
    await executar('UPDATE dbo.Cob_ErpCarga SET Fim = GETDATE(), Linhas = @n, Ok = 1 WHERE Id = @id', { n, id: idCarga });
    return { base, tabela, linhas: n, ok: true, segundos: (Date.now() - ini) / 1000 };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 990);
    await executar('UPDATE dbo.Cob_ErpCarga SET Fim = GETDATE(), Ok = 0, Erro = @e WHERE Id = @id', { e: msg, id: idCarga }).catch(() => undefined);
    return { base, tabela, linhas: 0, ok: false, erro: msg, segundos: (Date.now() - ini) / 1000 };
  }
}

export async function executarCarga(completa = false, usuario = 'automático'): Promise<ResultadoCarga[]> {
  if (rodando) throw new Error('Já tem uma carga rodando. Aguarde terminar.');
  rodando = true;
  ultimaRodada = Date.now();
  const res: ResultadoCarga[] = [];
  try {
    const cfg = lerIntegracaoErp();
    const bases = await basesErp();
    const hoje = new Date();
    const desde = completa
      ? new Date(hoje.getFullYear(), hoje.getMonth() - Math.max(1, cfg.mesesInicial || 24), 1)
      : new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - Math.max(1, cfg.diasRecebidas || 7));
    for (const b of bases) {
      const o = origemDa(b.banco, cfg);
      let con: Conexao | null = null;
      try {
        if (o.tipo !== 'SQLSERVER_MESMO') con = await abrirConexao(o, senhaOrigem(o));
      } catch (e) {
        for (const t of ENTIDADES) res.push(await registrar(b.banco, t, completa, async () => { throw new Error(`Não conectou no banco do ERP: ${(e as Error).message}`); }));
        continue;
      }
      try {
        res.push(await registrar(b.banco, 'tipos', completa, () => carregarEntidade(o, 'tipos', con)));
        // tudo o que o sistema mostra é relido em toda carga (nada fica para depois):
        // tipos, cadastro de clientes (nome, CNPJ, telefone, e-mail) e títulos em aberto inteiros;
        // baixas dos últimos X dias (a carga completa diária relê os últimos meses)
        res.push(await registrar(b.banco, 'clientes', completa, () => carregarEntidade(o, 'clientes', con)));
        res.push(await registrar(b.banco, 'receber', completa, () => carregarEntidade(o, 'receber', con)));
        res.push(await registrar(b.banco, 'recebidas', completa, () => carregarEntidade(o, 'recebidas', con, desde)));
      } finally {
        await con?.fechar();
      }
    }
    const erros = res.filter((x) => !x.ok);
    if (completa || erros.length) await auditar('CARGA DO ERP', `${completa ? 'completa' : 'normal'} · ${res.filter((x) => x.ok).reduce((a, x) => a + x.linhas, 0)} linha(s) · ${erros.length} erro(s)`, !erros.length, erros.map((x) => `${x.base}/${x.tabela}: ${x.erro}`).join(' | ').slice(0, 900), usuario);
    return res;
  } finally {
    rodando = false;
  }
}

// ---------- agendador ----------
let timer: NodeJS.Timeout | null = null;
export function iniciarAgendadorCarga(): void {
  if (timer) return;
  timer = setInterval(() => {
    const cfg = lerIntegracaoErp();
    if (cfg.modo !== 'PADRAO' || rodando || !conectado()) return;
    void (async () => {
      // carga completa automática uma vez por dia (a partir das 19h, ou se passou mais de 30h da última):
      // pega baixa lançada com data de pagamento antiga e baixa estornada no ERP
      const u = await consultar<{ U: Date | null }>("SELECT MAX(Fim) AS U FROM dbo.Cob_ErpCarga WHERE Completa = 1 AND Ok = 1").catch(() => [{ U: null }]);
      const ult = u[0]?.U ? new Date(u[0].U) : null;
      const agora = new Date();
      const horas = ult ? (agora.getTime() - ult.getTime()) / 3600000 : Infinity;
      const hojeJaFez = !!ult && ult.toDateString() === agora.toDateString() && ult.getHours() >= 19;
      if (horas > 30 || (agora.getHours() >= 19 && !hojeJaFez && horas > 2)) {
        await executarCarga(true, 'completa automática (diária)');
        return;
      }
      if (Date.now() - ultimaRodada < Math.max(1, cfg.intervaloMin || 10) * 60000) return;
      await executarCarga(false);
    })().catch((e) => console.error('[carga do ERP]', (e as Error).message));
  }, 60000);
  timer.unref();
}

// ---------- tela ----------
export interface OrigemTela extends Omit<OrigemErp, 'senhaCifrada'> { temSenha: boolean; nomeBase: string; ativa: boolean }
export interface StatusIntegracao {
  config: Omit<IntegracaoErp, 'origens'>;
  origens: OrigemTela[];
  esquema: typeof ESQUEMA; mapaPadrao: typeof MAPA_PADRAO; mapaEmBranco: Record<EntidadeErp, MapaEntidade>;
  tipos: { tipo: TipoBancoErp; nome: string; porta?: number }[];
  ultimas: { base: string; tabela: string; inicio: string; fim: string | null; linhas: number | null; ok: boolean; erro: string | null; completa: boolean }[];
  contagem: { base: string; clientes: number; tipos: number; receber: number; recebidas: number }[];
  rodando: boolean; ultimaOk: string | null;
}

export async function statusIntegracao(): Promise<StatusIntegracao> {
  exigirSupervisor();
  const cfg = lerIntegracaoErp();
  const bases = await basesErp();
  const [ultimas, cont] = await Promise.all([
    consultar<{ Base: string; Tabela: string; Inicio: Date; Fim: Date | null; Linhas: number | null; Ok: boolean; Erro: string | null; Completa: boolean }>(`
      SELECT C.Base, C.Tabela, C.Inicio, C.Fim, C.Linhas, C.Ok, C.Erro, C.Completa FROM dbo.Cob_ErpCarga C
      WHERE C.Id IN (SELECT MAX(Id) FROM dbo.Cob_ErpCarga GROUP BY Base, Tabela)`).catch(() => []),
    consultar<{ Base: string; T: string; N: number }>(`
      SELECT Base, 'clientes' AS T, COUNT(*) AS N FROM dbo.Cob_ErpClientes GROUP BY Base UNION ALL
      SELECT Base, 'tipos', COUNT(*) FROM dbo.Cob_ErpTiposDoc GROUP BY Base UNION ALL
      SELECT Base, 'receber', COUNT(*) FROM dbo.Cob_ErpReceber GROUP BY Base UNION ALL
      SELECT Base, 'recebidas', COUNT(*) FROM dbo.Cob_ErpRecebidas GROUP BY Base`).catch(() => []),
  ]);
  const fmt = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  const { origens: _o, ...resto } = cfg;
  return {
    config: resto,
    origens: bases.map((b) => {
      const o = origemDa(b.banco, cfg);
      const { senhaCifrada, ...semSenha } = o;
      return { ...semSenha, mapa: Object.fromEntries(ENTIDADES.map((e) => [e, mapaDe(o, e)])), temSenha: !!senhaCifrada, nomeBase: b.nome, ativa: b.ativa };
    }),
    esquema: ESQUEMA, mapaPadrao: MAPA_PADRAO, mapaEmBranco: Object.fromEntries(ENTIDADES.map((e) => [e, mapaInicial('ORACLE', e)])) as Record<EntidadeErp, MapaEntidade>,
    tipos: (Object.keys(NOME_TIPO) as TipoBancoErp[]).map((t) => ({ tipo: t, nome: NOME_TIPO[t], porta: PORTA_PADRAO[t] })),
    ultimas: ultimas.map((u) => ({ base: u.Base, tabela: u.Tabela.trim(), inicio: fmt(u.Inicio)!, fim: fmt(u.Fim), linhas: u.Linhas, ok: !!u.Ok, erro: u.Erro, completa: !!u.Completa })),
    contagem: bases.map((b) => {
      const n = (t: string) => cont.find((c) => c.Base.toUpperCase() === b.banco.toUpperCase() && c.T === t)?.N ?? 0;
      return { base: b.banco, clientes: n('clientes'), tipos: n('tipos'), receber: n('receber'), recebidas: n('recebidas') };
    }),
    rodando, ultimaOk: await ultimaCargaOk(),
  };
}

/** Hora da última carga certa dos títulos em aberto (para mostrar "dados do ERP de tal hora"). */
export async function ultimaCargaOk(): Promise<string | null> {
  if (lerIntegracaoErp().modo !== 'PADRAO') return null;
  const r = await consultar<{ U: Date | null }>(`SELECT MIN(U) AS U FROM (SELECT Base, MAX(Fim) AS U FROM dbo.Cob_ErpCarga WHERE Tabela = 'receber' AND Ok = 1 GROUP BY Base) X`).catch(() => []);
  return r[0]?.U ? new Date(r[0].U).toISOString() : null;
}

export interface OrigemSalvar extends Omit<OrigemErp, 'senhaCifrada'> { senha?: string }

export async function salvarIntegracao(dados: { config: Omit<IntegracaoErp, 'origens'>; origens: OrigemSalvar[] }): Promise<string> {
  const s = exigirSupervisor();
  const atual = lerIntegracaoErp();
  const n = (v: unknown, p: number, min: number) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= min ? x : p; };
  const origens: OrigemErp[] = (dados.origens ?? []).map((o) => {
    const ant = atual.origens.find((x) => x.base.toUpperCase() === o.base.toUpperCase());
    const { senha, ...resto } = o;
    // guarda só o que difere do de-para padrão
    const mapa: OrigemErp['mapa'] = {};
    for (const e of ENTIDADES) {
      const m = o.mapa?.[e]; if (!m) continue;
      const p = mapaInicial(o.tipo, e);
      const cols: Record<string, string> = {};
      for (const [k, v] of Object.entries(m.colunas ?? {})) if ((v ?? '').trim() !== (p.colunas[k] ?? '')) cols[k] = (v ?? '').trim();
      const dif = m.tabela?.trim() !== p.tabela || Object.keys(cols).length || m.filtro?.trim() || m.consulta?.trim();
      if (dif) mapa[e] = { tabela: m.tabela?.trim() || p.tabela, colunas: cols, filtro: m.filtro?.trim() || undefined, consulta: m.consulta?.trim() || undefined };
    }
    return { ...resto, mapa, senhaCifrada: senha ? cifrarSegredo(senha) : ant?.senhaCifrada };
  });
  const nova: IntegracaoErp = {
    modo: dados.config.modo === 'PADRAO' ? 'PADRAO' : 'DIRETO',
    intervaloMin: n(dados.config.intervaloMin, INTEGRACAO_PADRAO.intervaloMin, 1),
    diasRecebidas: n(dados.config.diasRecebidas, INTEGRACAO_PADRAO.diasRecebidas, 1),
    mesesInicial: n(dados.config.mesesInicial, INTEGRACAO_PADRAO.mesesInicial, 1),
    horasClientes: n(dados.config.horasClientes, INTEGRACAO_PADRAO.horasClientes, 1),
    vigiaSeg: Number(dados.config.vigiaSeg) === 0 ? 0 : n(dados.config.vigiaSeg, INTEGRACAO_PADRAO.vigiaSeg, 10),
    origens,
  };
  if (nova.modo === 'PADRAO' && atual.modo !== 'PADRAO') {
    // só liga depois de uma carga certa dos títulos em aberto de todas as bases da carteira
    const bases = (await basesErp()).filter((b) => b.ativa);
    const ok = await consultar<{ Base: string }>(`SELECT DISTINCT Base FROM dbo.Cob_ErpCarga WHERE Tabela = 'receber' AND Ok = 1`);
    const faltam = bases.filter((b) => !ok.some((x) => x.Base.toUpperCase() === b.banco.toUpperCase()));
    if (faltam.length) throw new Error(`Antes de usar as tabelas padrão, rode a carga completa e confira se deu certo. Falta carregar: ${faltam.map((b) => b.nome).join(', ')}.`);
  }
  salvarIntegracaoErp(nova);
  limparCacheBases();
  await auditar('INTEGRAÇÃO ERP', `modo ${nova.modo} · a cada ${nova.intervaloMin} min · ${origens.map((o) => `${o.base}=${o.tipo}`).join(', ')}`, true, '', s.nome);
  return nova.modo === 'PADRAO' ? 'Salvo. O sistema está lendo das tabelas padrão.' : 'Salvo.';
}

/** Testa a conexão com o banco do ERP de uma base (com a senha digitada ou a guardada). */
export async function testarOrigem(o: OrigemSalvar): Promise<string> {
  exigirSupervisor();
  const atual = origemDa(o.base);
  const senha = o.senha || senhaOrigem(atual);
  if (o.tipo === 'SQLSERVER_MESMO') {
    await consultar(`SELECT TOP 1 1 AS ok FROM ${id(o.base)}.dbo.[Contas a Receber]`).catch((e) => { throw new Error(`Não achei o banco ${o.base} neste servidor ou a tabela Contas a Receber: ${(e as Error).message}`); });
    return `Banco ${o.base} encontrado neste servidor.`;
  }
  const c = await abrirConexao(o as OrigemErp, senha);
  try {
    const teste: Record<string, string> = { ORACLE: 'SELECT 1 AS OK FROM DUAL', FIREBIRD: 'SELECT 1 AS OK FROM RDB$DATABASE' };
    await c.consultar(teste[o.tipo] ?? 'SELECT 1 AS OK');
    return `Conectado em ${NOME_TIPO[o.tipo]} (${o.host}).`;
  } finally { await c.fechar(); }
}

/** Mostra as primeiras linhas que a carga traria (para conferir o de-para) e o SQL montado. */
export async function previsualizar(o: OrigemSalvar, e: EntidadeErp): Promise<{ sql: string; colunas: string[]; linhas: Record<string, unknown>[]; colunasErp: string[] }> {
  exigirSupervisor();
  if (!ENTIDADES.includes(e)) throw new Error('Tabela inválida.');
  const atual = origemDa(o.base);
  const origem: OrigemErp = { ...(o as OrigemErp), senhaCifrada: atual.senhaCifrada };
  const senha = o.senha || senhaOrigem(atual);
  const sel = await montarSelect(origem, e, { limite: 20, desde: e === 'recebidas' ? new Date(Date.now() - 365 * 86400000) : undefined });
  const d = DIALETOS[origem.tipo];
  const m = mapaDe(origem, e);
  const tabelaErp = origem.tipo === 'SQLSERVER_MESMO' && !m.tabela.includes('.') ? `${id(origem.base)}.dbo.${id(m.tabela)}` : d.nome(m.tabela);
  let linhas: Record<string, unknown>[], colunasErp: string[] = [];
  if (origem.tipo === 'SQLSERVER_MESMO') {
    linhas = await consultar(sel.texto, Object.fromEntries(sel.params.map((v, i) => [`p${i + 1}`, v])));
    if (!m.consulta) colunasErp = Object.keys((await consultar(`SELECT TOP 1 * FROM ${tabelaErp}`).catch(() => []))[0] ?? {});
  } else {
    const c = await abrirConexao(origem, senha);
    try {
      linhas = await c.consultar(sel.texto, sel.params);
      if (!m.consulta) colunasErp = Object.keys((await c.consultar(d.limitar(`SELECT * FROM ${tabelaErp}`, 1)).catch(() => []))[0] ?? {});
    } finally { await c.fechar(); }
  }
  const conv = linhas.map((l) => Object.fromEntries(sel.colunas.map((c) => [c.nome, converter(c, valorDe(l, c.nome))])));
  return { sql: sel.texto, colunas: sel.colunas.map((c) => c.nome), linhas: conv, colunasErp };
}

export async function cargaManual(completa: boolean): Promise<ResultadoCarga[]> {
  const s = exigirSupervisor();
  return executarCarga(completa, s.nome);
}

// ============================================================
// QUASE NA HORA: vigia de mudanças e atualização de um cliente
// ============================================================
/** Conexões abertas reaproveitadas pelo vigia (uma por base). */
const conexoesVigia = new Map<string, Conexao>();
const ultimaImpressao = new Map<string, string>();

/** "Impressão digital" leve do ERP de uma base: quantidade e soma dos títulos em aberto e das baixas recentes. */
async function impressaoDigital(o: OrigemErp, desde: Date): Promise<string> {
  const d = DIALETOS[o.tipo];
  const partes: string[] = [];
  for (const e of ['receber', 'recebidas'] as const) {
    const sel = await montarSelect(o, e, e === 'recebidas' ? { desde } : {});
    const temMulta = sel.colunas.some((c) => c.nome === 'Multa');
    const agg = (comSoma: boolean) => `SELECT COUNT(*) AS ${d.apelido('N')}${comSoma ? `, SUM(X.${d.apelido('Valor')}) AS ${d.apelido('S')}${temMulta ? `, SUM(X.${d.apelido('Multa')}) AS ${d.apelido('M')}` : ''}` : ''} FROM (${sel.texto}) X`;
    const rodar = async (t: string) => {
      if (o.tipo === 'SQLSERVER_MESMO') return consultar(t, Object.fromEntries(sel.params.map((v, i) => [`p${i + 1}`, v])));
      let c = conexoesVigia.get(o.base);
      if (!c) { c = await abrirConexao(o, senhaOrigem(o)); conexoesVigia.set(o.base, c); }
      return c.consultar(t, sel.params);
    };
    let r: Record<string, unknown>[];
    try { r = await rodar(agg(true)); } catch { r = await rodar(agg(false)); }   // coluna em texto: fica só a quantidade
    const l = r[0] ?? {};
    partes.push(`${e}:${valorDe(l, 'N')}:${Number(valorDe(l, 'S') ?? 0).toFixed(2)}:${Number(valorDe(l, 'M') ?? 0).toFixed(2)}`);
  }
  return partes.join('|');
}

let vigiando = false;
let timerVigia: NodeJS.Timeout | null = null;
async function rodadaVigia(): Promise<void> {
  const cfg = lerIntegracaoErp();
  if (cfg.modo !== 'PADRAO' || rodando || vigiando || !conectado()) return;
  vigiando = true;
  try {
    const hoje = new Date();
    const desde = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - Math.max(1, cfg.diasRecebidas || 7));
    let mudou = false;
    for (const b of await basesErp()) {
      const o = origemDa(b.banco, cfg);
      try {
        const imp = await impressaoDigital(o, desde);
        const ant = ultimaImpressao.get(o.base);
        ultimaImpressao.set(o.base, imp);
        if (ant !== undefined && ant !== imp) mudou = true;
      } catch {
        // conexão caiu: fecha e tenta de novo na próxima volta (a carga normal avisa o erro)
        const c = conexoesVigia.get(o.base); conexoesVigia.delete(o.base); await c?.fechar().catch(() => undefined);
      }
    }
    if (mudou && !rodando) {
      await executarCarga(false, 'vigia de mudanças').catch((e) => console.error('[vigia do ERP]', (e as Error).message));
      // depois da carga, a impressão de referência é a atual (não dispara de novo à toa)
      for (const b of await basesErp()) { try { ultimaImpressao.set(b.banco, await impressaoDigital(origemDa(b.banco, cfg), desde)); } catch { /* próxima volta */ } }
    }
  } finally { vigiando = false; }
}

export function iniciarVigiaErp(): void {
  if (timerVigia) return;
  let proxima = 0;
  timerVigia = setInterval(() => {
    const seg = lerIntegracaoErp().vigiaSeg;
    if (!seg || seg <= 0 || Date.now() < proxima) return;
    proxima = Date.now() + Math.max(10, seg) * 1000;
    void rodadaVigia();
  }, 5000);
  timerVigia.unref();
}

/**
 * Traz na hora, do ERP, os títulos em aberto e as baixas recentes de um cliente (chave do painel).
 * Usado ao abrir o cliente para cobrar. Devolve se alguma coisa mudou.
 */
export async function atualizarCliente(chave: string): Promise<{ mudou: boolean }> {
  const cfg = lerIntegracaoErp();
  if (cfg.modo !== 'PADRAO' || !conectado()) return { mudou: false };
  const cods = await consultar<{ Ordem: number; CodigoErp: string }>(`SELECT K.Ordem, K.CodigoErp FROM ${await sqlClientes()} AS K WHERE K.Chave = @c`, { c: String(chave ?? '').trim() });
  if (!cods.length) return { mudou: false };
  const bases = await basesErp();
  const hoje = new Date();
  const desde = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - Math.max(1, cfg.diasRecebidas || 7));
  const foto = async (base: string, cli: string) => JSON.stringify([
    await consultar(`SELECT Documento, Valor, Multa, JurosDia, Vencimento FROM dbo.Cob_ErpReceber WHERE Base = @b AND Cliente = @c ORDER BY Documento`, { b: base, c: cli }),
    await consultar(`SELECT Nome, Documento, Telefone, Email FROM dbo.Cob_ErpClientes WHERE Base = @b AND Codigo = @c`, { b: base, c: cli }),
  ]);
  let mudou = false;
  for (const k of cods) {
    const b = bases.find((x) => x.ordem === Number(k.Ordem));
    if (!b) continue;
    const o = origemDa(b.banco, cfg);
    const cli = String(k.CodigoErp).trim();
    const antes = await foto(b.banco, cli);
    let con: Conexao | null = null;
    try {
      if (o.tipo !== 'SQLSERVER_MESMO') { con = conexoesVigia.get(o.base) ?? null; if (!con) { con = await abrirConexao(o, senhaOrigem(o)); conexoesVigia.set(o.base, con); } }
      // cadastro do cliente (telefone, e-mail, nome) também na hora: a carga geral só relê os clientes a cada X horas
      await carregarEntidade(o, 'clientes', con, undefined, cli);
      await carregarEntidade(o, 'receber', con, undefined, cli);
      await carregarEntidade(o, 'recebidas', con, desde, cli);
    } catch (e) {
      const c = conexoesVigia.get(o.base); conexoesVigia.delete(o.base); await c?.fechar().catch(() => undefined);
      throw new Error(`Não consegui atualizar o cliente no ERP: ${(e as Error).message}`);
    }
    if ((await foto(b.banco, cli)) !== antes) mudou = true;
  }
  return { mudou };
}
