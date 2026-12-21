// ============================================================
// ASSESSORIA DE COBRANÇA e JURÍDICO
// O cliente enviado para um escritório externo sai da fila, da régua, da distribuição de tarefas,
// da negativação e do aviso aos vendedores enquanto estiver lá. O sistema acompanha quanto o
// escritório recuperou (pagamentos dos títulos enviados) e gera o dossiê para mandar ao escritório.
// ============================================================
import { consultar, executar } from '../db';
import type { DossieCliente, TituloDoc, Escritorio, LinhaTerceirizacao, ModeloEscritorio, RepasseTerc, TituloTerc } from '../../shared/types';
import { codPadrao, fmtData, fmtDataHora, moeda, round2 } from '../core/regras';
import { EXPR_RECEBIDO, basesErp, sqlReceber, sqlRecebidas } from '../erp';
import { exigirSupervisor } from './usuarios';

let cache: { quando: number; set: Set<string> } | null = null;

/** Clientes que estão hoje com assessoria/jurídico (ficam fora da cobrança interna). */
export async function codigosTerceirizados(): Promise<Set<string>> {
  if (cache && Date.now() - cache.quando < 60000) return cache.set;
  const r = await consultar<{ CodCliente: string }>("SELECT DISTINCT CodCliente FROM dbo.Cob_Terceirizacao WHERE Status = 'ATIVO'").catch(() => []);
  cache = { quando: Date.now(), set: new Set(r.map((x) => codPadrao(x.CodCliente))) };
  return cache.set;
}

export interface EnvioTerc { codigo: string; destino: 'ASSESSORIA' | 'JURIDICO'; escritorioId: number; fase: 'EXTRAJUDICIAL' | 'JUDICIAL'; processo: string; observacao: string;
  /** títulos escolhidos (vazio = todos os vencidos) */ documentos?: string[]; borderoId?: number }
export interface EnvioLote { clientes: { codigo: string; documentos: string[] }[]; destino: 'ASSESSORIA' | 'JURIDICO'; escritorioId: number; fase: 'EXTRAJUDICIAL' | 'JUDICIAL'; processo: string; observacao: string }

/** Títulos vencidos em aberto dos clientes, para escolher o que vai para o escritório. */
export async function titulosParaEnvio(codigos: string[]): Promise<Record<string, { nome: string; jaNoEscritorio: boolean; titulos: (TituloDoc & { dias: number })[] }>> {
  exigirSupervisor();
  const cods = [...new Set((codigos ?? []).map(codPadrao).filter(Boolean))].slice(0, 300);
  if (!cods.length) return {};
  const p: Record<string, unknown> = {};
  const nomes = cods.map((c, i) => { p[`c${i}`] = c; return `@c${i}`; });
  const r = await consultar<Record<string, any>>(`SELECT R.Codigo, R.Nome_Fanta, R.Doc, R.Base, R.NroNF, R.NroParc, R.DataEmi, R.DataVen, R.ValPre FROM ${await sqlReceber()} AS R
    WHERE R.Codigo IN (${nomes.join(',')}) AND CAST(R.DataVen AS DATE) < CAST(GETDATE() AS DATE) ORDER BY R.Codigo, R.DataVen`, p);
  const terc = await codigosTerceirizados();
  const hoje = Date.now();
  const out: Record<string, { nome: string; jaNoEscritorio: boolean; titulos: (TituloDoc & { dias: number })[] }> = {};
  for (const c of cods) out[c] = { nome: '', jaNoEscritorio: terc.has(c), titulos: [] };
  for (const x of r) {
    const o = out[codPadrao(x.Codigo)];
    if (!o) continue;
    o.nome = String(x.Nome_Fanta ?? '');
    o.titulos.push({ documento: String(x.Doc), empresa: String(x.Base ?? ''), nf: String(x.NroNF ?? '').trim(), parcela: String(x.NroParc ?? '').trim(),
      emissao: x.DataEmi ? fmtData(new Date(x.DataEmi)) : '', vencimento: x.DataVen ? fmtData(new Date(x.DataVen)) : '', valor: round2(Number(x.ValPre) || 0),
      dias: x.DataVen ? Math.max(0, Math.floor((hoje - new Date(x.DataVen).getTime()) / 86400000)) : 0 });
  }
  return out;
}

/** Envia vários clientes para o mesmo escritório num borderô só. */
export async function enviarLote(e: EnvioLote): Promise<{ borderoId: number; enviados: number; erros: string[] }> {
  const s = exigirSupervisor();
  const lista = (e.clientes ?? []).filter((c) => c.codigo && (c.documentos ?? []).length);
  if (!lista.length) throw new Error('Escolha pelo menos um cliente e um título.');
  const esc = (await listarEscritorios()).find((x) => x.id === Number(e.escritorioId));
  if (!esc) throw new Error('Escolha o escritório (cadastre em "Escritórios e contratos").');
  const b = await consultar<{ Id: number }>('INSERT INTO dbo.Cob_Borderos (EscritorioId, Escritorio, Destino, Usuario) OUTPUT INSERTED.Id VALUES (@e, @n, @d, @u)',
    { e: esc.id, n: esc.nome, d: e.destino === 'JURIDICO' ? 'JURIDICO' : 'ASSESSORIA', u: s.nome });
  const borderoId = b[0].Id;
  const erros: string[] = [];
  let enviados = 0;
  for (const c of lista) {
    try { await enviarTerceirizacao({ ...e, codigo: c.codigo, documentos: c.documentos, borderoId }); enviados++; } catch (err) { erros.push(`${c.codigo}: ${(err as Error).message}`); }
  }
  if (!enviados) { await executar('DELETE FROM dbo.Cob_Borderos WHERE Id = @id', { id: borderoId }); throw new Error(`Nenhum cliente foi enviado.\n${erros.join('\n')}`); }
  return { borderoId, enviados, erros };
}

export async function enviarTerceirizacao(e: EnvioTerc): Promise<{ id: number; mensagem: string }> {
  const s = exigirSupervisor();
  const cod = codPadrao(e.codigo);
  const destino = e.destino === 'JURIDICO' ? 'JURIDICO' : 'ASSESSORIA';
  const observacao = String(e.observacao ?? '');
  const esc = (await listarEscritorios()).find((x) => x.id === Number(e.escritorioId));
  if (!esc) throw new Error('Escolha o escritório (cadastre em "Escritórios e contratos").');
  if (!esc.ativo) throw new Error(`O escritório ${esc.nome} está inativo.`);
  if (esc.contratoVencido) throw new Error(`O contrato com ${esc.nome} venceu em ${fmtData(new Date(esc.vigenciaFim + 'T12:00:00'))}. Atualize a vigência no cadastro.`);
  const escritorio = esc.nome;
  const fase = destino === 'JURIDICO' && e.fase === 'JUDICIAL' ? 'JUDICIAL' : 'EXTRAJUDICIAL';
  const pagaEmpresa = esc.modelo !== 'HONORARIOS';
  if ((await codigosTerceirizados()).has(cod)) throw new Error('Este cliente já está com uma assessoria ou com o jurídico.');
  const escolhidos = new Set((e.documentos ?? []).map((d) => String(d).toUpperCase()));
  const t = (await consultar<{ Doc: string; Nome_Fanta: string; ValPre: number; Base: string; NroNF: string; NroParc: string; DataEmi: Date; DataVen: Date }>(
    `SELECT R.Doc, R.Nome_Fanta, R.ValPre, R.Base, R.NroNF, R.NroParc, R.DataEmi, R.DataVen FROM ${await sqlReceber()} AS R
     WHERE R.Codigo = @c AND CAST(R.DataVen AS DATE) < CAST(GETDATE() AS DATE) ORDER BY R.DataVen`, { c: cod }))
    .filter((x) => !escolhidos.size || escolhidos.has(String(x.Doc).toUpperCase()));
  if (!t.length) throw new Error(escolhidos.size ? 'Os títulos escolhidos não estão mais vencidos em aberto.' : 'O cliente não tem títulos vencidos em aberto.');
  const nome = String(t[0].Nome_Fanta ?? '');
  const valor = round2(t.reduce((x, y) => x + (Number(y.ValPre) || 0), 0));
  const novo = await consultar<{ Id: number }>(`INSERT INTO dbo.Cob_Terceirizacao (CodCliente, Cliente, Destino, Escritorio, Documentos, ValorEnviado, ComissaoPerc, EnviadoPor, Status, Observacao,
      EscritorioId, Modelo, ComissaoPercJud, PercHonorarios, PrazoRepasseDias, PrazoDevolucaoDias, Fase, Processo, FaseJudicialEm, TitulosEnvio, BorderoId)
    OUTPUT INSERTED.Id
    VALUES (@c, @n, @d, @e, @docs, @v, @p, @u, 'ATIVO', @o, @eid, @mod, @pj, @ph, @prep, @pdev, @fase, @proc, ${fase === 'JUDICIAL' ? 'GETDATE()' : 'NULL'}, @tit, @bor)`, {
    bor: Number(e.borderoId) || null,
    tit: JSON.stringify(t.map((x): TituloDoc => ({ documento: String(x.Doc), empresa: String(x.Base ?? ''), nf: String(x.NroNF ?? '').trim(), parcela: String(x.NroParc ?? '').trim(),
      emissao: x.DataEmi ? fmtData(new Date(x.DataEmi)) : '', vencimento: x.DataVen ? fmtData(new Date(x.DataVen)) : '', valor: round2(Number(x.ValPre) || 0) }))),
    c: cod, n: nome, d: destino, e: escritorio.slice(0, 150), docs: t.map((x) => x.Doc).join(','), v: valor, p: pagaEmpresa ? esc.percComissao : 0, u: s.nome, o: observacao.trim() || null,
    eid: esc.id, mod: esc.modelo, pj: pagaEmpresa ? esc.percComissaoJud : 0, ph: esc.modelo === 'COMISSAO' ? 0 : esc.percHonorarios,
    prep: esc.prazoRepasseDias || null, pdev: esc.prazoDevolucaoDias || null, fase, proc: String(e.processo ?? '').trim().slice(0, 60) || null,
  });
  await executar(`UPDATE dbo.Cob_Tarefas SET Status = 'CANCELADA', EncerradaEm = GETDATE(),
      Observacao = CASE WHEN ISNULL(Observacao,'') = '' THEN @m ELSE Observacao + ' | ' + @m END
    WHERE CodCliente = @c AND Status = 'PENDENTE'`, { c: cod, m: `Cliente enviado para ${destino === 'JURIDICO' ? 'o jurídico' : 'assessoria'}` });
  await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
    VALUES (GETDATE(), @c, @n, @doc, @v, @o, @sit, @u, 'TERCEIRIZACAO')`, {
    c: cod, n: nome, doc: t.length === 1 ? t[0].Doc : `${t.length} TÍTULOS`, v: moeda(valor),
    o: `ENVIADO PARA ${destino === 'JURIDICO' ? 'O JURÍDICO' : 'ASSESSORIA'}${fase === 'JUDICIAL' ? ' (JUDICIAL)' : ''}: ${escritorio.toUpperCase()} - ${descreverContrato(esc).toUpperCase()}${observacao.trim() ? ` - ${observacao.trim().toUpperCase()}` : ''}`,
    sit: destino === 'JURIDICO' ? 'JURÍDICO' : 'ASSESSORIA', u: s.nome,
  });
  cache = null;
  return { id: novo[0]?.Id ?? 0, mensagem: `${nome} enviado para ${escritorio} (${t.length} título(s), ${moeda(valor)}). Saiu da fila e da régua.` };
}

/** Casos antigos gravavam o motivo do encerramento no fim da observação do envio (na última linha): separa os dois. */
const textoNovo = (m: string) => m.replace(/^PAGO NO ERP/i, 'BAIXADO NO ERP').replace(/último pagamento em/i, 'última baixa em');
function separarMotivo(x: Record<string, any>): { observacao: string; motivoEncerramento: string } {
  const r = separarMotivoBruto(x);
  return { ...r, motivoEncerramento: textoNovo(r.motivoEncerramento) };
}
function separarMotivoBruto(x: Record<string, any>): { observacao: string; motivoEncerramento: string } {
  const obs = String(x.Observacao ?? '');
  if (x.MotivoEncerramento != null) return { observacao: obs, motivoEncerramento: String(x.MotivoEncerramento) };
  if (x.Status === 'ATIVO' || !obs) return { observacao: obs, motivoEncerramento: '' };
  const linhas = obs.split(/\r?\n/);
  return linhas.length > 1 ? { observacao: linhas.slice(0, -1).join('\n'), motivoEncerramento: linhas[linhas.length - 1] } : { observacao: '', motivoEncerramento: obs };
}

export async function listarTerceirizacao(incluirEncerrados: boolean): Promise<LinhaTerceirizacao[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>(`SELECT T.*, RP.Qtd AS RepQtd, RP.Repassado AS RepRepassado, RP.Honorarios AS RepHonorarios, RP.JurosMulta AS RepJuros,
      RP.Comissao AS RepComissao, RP.Desconto AS RepDesconto
    FROM dbo.Cob_Terceirizacao AS T
    LEFT JOIN (SELECT TercId, COUNT(*) AS Qtd, SUM(Repassado) AS Repassado, SUM(Honorarios) AS Honorarios, SUM(JurosMulta) AS JurosMulta, SUM(Comissao) AS Comissao, SUM(Desconto) AS Desconto
      FROM dbo.Cob_TercRepasses GROUP BY TercId) AS RP ON RP.TercId = T.Id
    ${incluirEncerrados ? '' : "WHERE T.Status = 'ATIVO'"} ORDER BY T.EnviadoEm DESC`);
  if (!r.length) return [];
  const todosDocs = [...new Set(r.flatMap((x) => String(x.Documentos ?? '').split(',').map((d) => d.trim().toUpperCase()).filter(Boolean)))];
  const abertos = new Map<string, number>();
  const pagos: { Doc: string; DataPag: Date; V: number }[] = [];
  for (let i = 0; i < todosDocs.length; i += 900) {
    const p: Record<string, unknown> = {};
    const nomes = todosDocs.slice(i, i + 900).map((d, j) => { p[`d${j}`] = d; return `@d${j}`; });
    (await consultar<{ Doc: string; ValPre: number }>(`SELECT R.Doc, R.ValPre FROM ${await sqlReceber()} AS R WHERE R.Doc IN (${nomes.join(',')})`, p))
      .forEach((x) => abertos.set(String(x.Doc).toUpperCase(), (abertos.get(String(x.Doc).toUpperCase()) ?? 0) + (Number(x.ValPre) || 0)));
    pagos.push(...await consultar<{ Doc: string; DataPag: Date; V: number }>(`SELECT R.Doc, R.DataPag, ${EXPR_RECEBIDO} AS V FROM ${await sqlRecebidas()} AS R WHERE R.Doc IN (${nomes.join(',')})`, p));
  }
  // empresa da dívida: prefixo do documento (sem prefixo = empresa principal)
  const bases = await basesErp();
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    if (!m) return principal;
    return bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1].toUpperCase();
  };
  return r.map((x) => {
    const docs = String(x.Documentos ?? '').split(',').map((d) => d.trim()).filter(Boolean);
    const empresas = [...new Set(docs.map(empresaDoDoc).filter(Boolean))];
    const desde = new Date(x.EnviadoEm);
    const ateQuando = x.EncerradoEm ? new Date(x.EncerradoEm) : null;
    const rec = pagos.filter((p) => docs.some((d) => d.toUpperCase() === String(p.Doc).toUpperCase()) && new Date(p.DataPag) >= new Date(desde.getFullYear(), desde.getMonth(), desde.getDate())
      && (!ateQuando || new Date(p.DataPag) <= ateQuando));
    const recuperado = round2(rec.reduce((s, p) => s + (Number(p.V) || 0), 0));
    const emAberto = round2(docs.reduce((s, d) => s + (abertos.get(d.toUpperCase()) ?? 0), 0));
    const dias = Math.floor((Date.now() - desde.getTime()) / 86400000);
    // comissão: cada pagamento usa o % da fase em que estava (extrajudicial ou judicial)
    const perc = Number(x.ComissaoPerc) || 0;
    const percJud = x.ComissaoPercJud == null ? perc : Number(x.ComissaoPercJud) || 0;
    const judEm = x.FaseJudicialEm ? new Date(x.FaseJudicialEm) : null;
    const comissao = round2(rec.reduce((s, p) => s + (Number(p.V) || 0) * (judEm && new Date(p.DataPag) >= judEm ? percJud : perc) / 100, 0));
    const qtdRepasses = Number(x.RepQtd) || 0;
    const repassado = round2(Number(x.RepRepassado) || 0);
    const comissaoDescontada = round2(Number(x.RepComissao) || 0);
    const diferenca = qtdRepasses ? round2(recuperado - repassado - comissaoDescontada) : 0;
    const conferencia: LinhaTerceirizacao['conferencia'] = recuperado <= 0.01 && !qtdRepasses ? 'SEM_RECEBIMENTO'
      : !qtdRepasses ? 'SEM_PRESTACAO' : Math.abs(diferenca) <= 1 ? 'CONFERE' : 'DIFERENCA';
    const prazoDev = Number(x.PrazoDevolucaoDias) || 0;
    const titulos: TituloTerc[] = docs.map((d) => {
      const pg = rec.filter((p) => String(p.Doc).toUpperCase() === d.toUpperCase());
      return { documento: d, empresa: empresaDoDoc(d), emAberto: round2(abertos.get(d.toUpperCase()) ?? 0), pago: round2(pg.reduce((s, p) => s + (Number(p.V) || 0), 0)),
        dataPagamento: pg.length ? fmtData(new Date(Math.max(...pg.map((p) => new Date(p.DataPag).getTime())))) : '' };
    });
    return {
      id: x.Id, codigo: String(x.CodCliente), cliente: String(x.Cliente ?? ''), destino: x.Destino, escritorio: String(x.Escritorio ?? ''), documentos: docs, empresas,
      valorEnviado: Number(x.ValorEnviado) || 0, emAberto, recuperado, comissaoPerc: perc, comissao,
      enviadoEm: fmtData(desde), enviadoPor: String(x.EnviadoPor ?? ''), dias, status: x.Status, encerradoEm: x.EncerradoEm ? fmtData(new Date(x.EncerradoEm)) : '',
      ultimoPagamento: rec.length ? fmtData(new Date(Math.max(...rec.map((p) => new Date(p.DataPag).getTime())))) : '', ...separarMotivo(x),
      escritorioId: x.EscritorioId == null ? null : Number(x.EscritorioId), modelo: (x.Modelo || 'COMISSAO') as ModeloEscritorio, comissaoPercJud: percJud,
      percHonorarios: Number(x.PercHonorarios) || 0, fase: x.Fase === 'JUDICIAL' ? 'JUDICIAL' : 'EXTRAJUDICIAL', processo: String(x.Processo ?? ''),
      faseJudicialEm: judEm ? fmtData(judEm) : '', prazoRepasseDias: Number(x.PrazoRepasseDias) || 0, prazoDevolucaoDias: prazoDev,
      repassado, honorariosDevedor: round2(Number(x.RepHonorarios) || 0), jurosMulta: round2(Number(x.RepJuros) || 0), descontos: round2(Number(x.RepDesconto) || 0), qtdRepasses,
      diferenca, conferencia, borderoId: x.BorderoId == null ? null : Number(x.BorderoId), semResultadoVencido: x.Status === 'ATIVO' && prazoDev > 0 && dias > prazoDev && recuperado <= 0.01 && !qtdRepasses, titulos,
    };
  });
}

/** DEVOLVIDO = volta para a cobrança interna; ENCERRADO = caso fechado (pago, acordo judicial, perda). */
export async function encerrarTerceirizacao(id: number, status: 'DEVOLVIDO' | 'ENCERRADO', motivo: string): Promise<string> {
  const s = exigirSupervisor();
  const r = (await consultar<{ CodCliente: string; Cliente: string; Escritorio: string }>("SELECT CodCliente, Cliente, Escritorio FROM dbo.Cob_Terceirizacao WHERE Id = @id AND Status = 'ATIVO'", { id }))[0];
  if (!r) throw new Error('Este envio não está mais ativo.');
  await executar(`UPDATE dbo.Cob_Terceirizacao SET Status = @st, EncerradoEm = GETDATE(), EncerradoPor = @u, MotivoEncerramento = @m WHERE Id = @id`,
    { st: status, u: s.nome, m: motivo.trim().slice(0, 500) || null, id });
  await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
    VALUES (GETDATE(), @c, @n, '', '', @o, @sit, @u, 'TERCEIRIZACAO')`, {
    c: r.CodCliente, n: r.Cliente, o: `${status === 'DEVOLVIDO' ? 'DEVOLVIDO PELO ESCRITÓRIO' : 'ENCERRADO NO ESCRITÓRIO'} ${String(r.Escritorio).toUpperCase()}${motivo.trim() ? `: ${motivo.trim().toUpperCase()}` : ''}`,
    sit: status === 'DEVOLVIDO' ? 'DEVOLVIDO DA ASSESSORIA' : 'ENCERRADO NA ASSESSORIA', u: s.nome,
  });
  cache = null;
  return status === 'DEVOLVIDO' ? `${r.Cliente} voltou para a cobrança interna.` : `Caso de ${r.Cliente} encerrado.`;
}

/** Dossiê do cliente para mandar ao escritório: títulos em aberto, histórico de cobrança e acordos. */
export async function dossieCliente(codigo: string): Promise<DossieCliente> {
  exigirSupervisor();
  const cod = codPadrao(codigo);
  const t = await consultar<Record<string, any>>(`SELECT R.Doc, R.Nome_Fanta, R.NroInsc, R.Tel, R.email, R.NroNF, R.NroParc, R.DataEmi, R.DataVen, R.ValPre, R.Vendedor, R.Base
    FROM ${await sqlReceber()} AS R WHERE R.Codigo = @c ORDER BY R.DataVen`, { c: cod });
  const h = await consultar<Record<string, any>>(`SELECT TOP 300 DataHora, Usuario, Documento, ResultadoContato, Situacao, Observacao, Tipo FROM dbo.Cob_Historico WHERE CodCliente = @c ORDER BY DataHora DESC, Id DESC`, { c: cod });
  const a = await consultar<Record<string, any>>(`SELECT Id, DataHora, Usuario, ValorAcordo, QtdParcelas, Status, StatusCalculado FROM dbo.Cob_Acordos WHERE CodCliente = @c AND Status <> 'PENDENTE' ORDER BY Id DESC`, { c: cod });
  const hoje = new Date();
  return {
    codigo: cod, cliente: String(t[0]?.Nome_Fanta ?? h[0]?.Cliente ?? ''), cnpj: String(t[0]?.NroInsc ?? ''), telefone: String(t[0]?.Tel ?? ''), email: String(t[0]?.email ?? ''),
    geradoEm: fmtDataHora(hoje),
    titulos: t.map((x) => ({
      documento: String(x.Doc), empresa: String(x.Base ?? ''), nf: String(x.NroNF ?? ''), parcela: String(x.NroParc ?? ''), emissao: x.DataEmi ? fmtData(new Date(x.DataEmi)) : '',
      vencimento: x.DataVen ? fmtData(new Date(x.DataVen)) : '', dias: x.DataVen ? Math.max(0, Math.floor((hoje.getTime() - new Date(x.DataVen).getTime()) / 86400000)) : 0,
      valor: Number(x.ValPre) || 0, vendedor: String(x.Vendedor ?? ''),
    })),
    historico: h.map((x) => ({ dataHora: fmtDataHora(new Date(x.DataHora)), usuario: String(x.Usuario ?? ''), documento: String(x.Documento ?? ''), resultado: String(x.ResultadoContato ?? ''), situacao: String(x.Situacao ?? ''), observacao: String(x.Observacao ?? '') })),
    acordos: a.map((x) => ({ id: x.Id, data: fmtData(new Date(x.DataHora)), usuario: String(x.Usuario ?? ''), valor: Number(x.ValorAcordo) || 0, parcelas: Number(x.QtdParcelas) || 0, status: String(x.StatusCalculado || x.Status) })),
  };
}

// ============================================================
// ESCRITÓRIOS E CONTRATOS
// ============================================================
const iso = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
const MODELOS: Record<ModeloEscritorio, string> = { COMISSAO: 'comissão paga pela empresa', HONORARIOS: 'honorários pagos pelo devedor', MISTO: 'honorários do devedor + comissão' };

/** Resumo em uma linha das condições do contrato. */
export function descreverContrato(e: Pick<Escritorio, 'modelo' | 'percComissao' | 'percComissaoJud' | 'percHonorarios'>): string {
  const com = `${e.percComissao}%${e.percComissaoJud && e.percComissaoJud !== e.percComissao ? ` (judicial ${e.percComissaoJud}%)` : ''}`;
  if (e.modelo === 'HONORARIOS') return `honorários de ${e.percHonorarios}% pagos pelo devedor, sem custo para a empresa`;
  if (e.modelo === 'MISTO') return `honorários de ${e.percHonorarios}% pagos pelo devedor + comissão de ${com} sobre o recuperado`;
  return `comissão de ${com} sobre o recuperado, paga pela empresa`;
}

export async function listarEscritorios(): Promise<Escritorio[]> {
  const r = await consultar<Record<string, any>>(`SELECT E.*, (SELECT COUNT(*) FROM dbo.Cob_Terceirizacao T WHERE T.EscritorioId = E.Id AND T.Status = 'ATIVO') AS Ativos
    FROM dbo.Cob_Escritorios E ORDER BY E.Ativo DESC, E.Nome`).catch(() => []);
  const agora = new Date();
  const hoje = new Date(agora.getTime() - agora.getTimezoneOffset() * 60000).toISOString().slice(0, 10);   // dia local (não UTC)
  return r.map((x) => ({
    id: x.Id, nome: String(x.Nome), tipo: x.Tipo, documento: String(x.Documento ?? ''), contato: String(x.Contato ?? ''), telefone: String(x.Telefone ?? ''), email: String(x.Email ?? ''),
    nroContrato: String(x.NroContrato ?? ''), vigenciaInicio: iso(x.VigenciaInicio), vigenciaFim: iso(x.VigenciaFim),
    modelo: (x.Modelo || 'COMISSAO') as ModeloEscritorio, percComissao: Number(x.PercComissao) || 0, percComissaoJud: Number(x.PercComissaoJud) || 0, percHonorarios: Number(x.PercHonorarios) || 0,
    jurosMultaDe: x.JurosMultaDe === 'ESCRITORIO' ? 'ESCRITORIO' : 'CREDOR', descontoMaxPerc: Number(x.DescontoMaxPerc) || 0, descontoSaiDe: x.DescontoSaiDe === 'PRINCIPAL' ? 'PRINCIPAL' : 'HONORARIOS',
    prazoRepasseDias: Number(x.PrazoRepasseDias) || 0, prestacaoContasDias: Number(x.PrestacaoContasDias) || 0, prazoDevolucaoDias: Number(x.PrazoDevolucaoDias) || 0,
    custasPor: x.CustasPor === 'ESCRITORIO' ? 'ESCRITORIO' : 'CREDOR', ativo: !!x.Ativo, observacao: String(x.Observacao ?? ''),
    casosAtivos: Number(x.Ativos) || 0, contratoVencido: !!x.VigenciaFim && iso(x.VigenciaFim) < hoje,
  }));
}

export async function salvarEscritorio(e: Escritorio): Promise<string> {
  const s = exigirSupervisor();
  const nome = String(e.nome ?? '').trim();
  if (!nome) throw new Error('Informe o nome do escritório.');
  const modelo: ModeloEscritorio = e.modelo === 'HONORARIOS' || e.modelo === 'MISTO' ? e.modelo : 'COMISSAO';
  const n = (v: unknown, max = 100) => { const x = Number(v) || 0; if (x < 0 || x > max) throw new Error(`Percentual inválido: ${x}. Use de 0 a ${max}.`); return x; };
  const p = {
    nome: nome.slice(0, 150), tipo: ['ASSESSORIA', 'JURIDICO', 'AMBOS'].includes(e.tipo) ? e.tipo : 'AMBOS', doc: String(e.documento ?? '').slice(0, 30) || null,
    contato: String(e.contato ?? '').slice(0, 150) || null, tel: String(e.telefone ?? '').slice(0, 40) || null, email: String(e.email ?? '').slice(0, 150) || null,
    ctr: String(e.nroContrato ?? '').slice(0, 60) || null, vi: e.vigenciaInicio || null, vf: e.vigenciaFim || null, modelo,
    pc: modelo === 'HONORARIOS' ? 0 : n(e.percComissao), pcj: modelo === 'HONORARIOS' ? 0 : n(e.percComissaoJud), ph: modelo === 'COMISSAO' ? 0 : n(e.percHonorarios),
    jm: e.jurosMultaDe === 'ESCRITORIO' ? 'ESCRITORIO' : 'CREDOR', dm: n(e.descontoMaxPerc), ds: e.descontoSaiDe === 'PRINCIPAL' ? 'PRINCIPAL' : 'HONORARIOS',
    pr: Math.max(0, Math.round(Number(e.prazoRepasseDias) || 0)), pcd: Math.max(0, Math.round(Number(e.prestacaoContasDias) || 0)), pd: Math.max(0, Math.round(Number(e.prazoDevolucaoDias) || 0)),
    cu: e.custasPor === 'ESCRITORIO' ? 'ESCRITORIO' : 'CREDOR', at: e.ativo === false ? 0 : 1, obs: String(e.observacao ?? '') || null, u: s.nome, id: Number(e.id) || 0,
  };
  if (modelo !== 'COMISSAO' && !p.ph) throw new Error('Informe o percentual de honorários cobrado do devedor.');
  if (p.vi && p.vf && p.vf < p.vi) throw new Error('O fim da vigência é antes do início.');
  const dup = await consultar<{ Id: number }>('SELECT Id FROM dbo.Cob_Escritorios WHERE UPPER(Nome) = UPPER(@nome) AND Id <> @id', p);
  if (dup.length) throw new Error('Já existe um escritório com esse nome.');
  const campos = `Nome=@nome, Tipo=@tipo, Documento=@doc, Contato=@contato, Telefone=@tel, Email=@email, NroContrato=@ctr, VigenciaInicio=@vi, VigenciaFim=@vf, Modelo=@modelo,
    PercComissao=@pc, PercComissaoJud=@pcj, PercHonorarios=@ph, JurosMultaDe=@jm, DescontoMaxPerc=@dm, DescontoSaiDe=@ds, PrazoRepasseDias=@pr, PrestacaoContasDias=@pcd,
    PrazoDevolucaoDias=@pd, CustasPor=@cu, Ativo=@at, Observacao=@obs, AtualizadoEm=GETDATE(), AtualizadoPor=@u`;
  if (p.id) await executar(`UPDATE dbo.Cob_Escritorios SET ${campos} WHERE Id=@id`, p);
  else await executar(`INSERT INTO dbo.Cob_Escritorios (Nome, Tipo, Documento, Contato, Telefone, Email, NroContrato, VigenciaInicio, VigenciaFim, Modelo, PercComissao, PercComissaoJud,
      PercHonorarios, JurosMultaDe, DescontoMaxPerc, DescontoSaiDe, PrazoRepasseDias, PrestacaoContasDias, PrazoDevolucaoDias, CustasPor, Ativo, Observacao, AtualizadoEm, AtualizadoPor)
    VALUES (@nome, @tipo, @doc, @contato, @tel, @email, @ctr, @vi, @vf, @modelo, @pc, @pcj, @ph, @jm, @dm, @ds, @pr, @pcd, @pd, @cu, @at, @obs, GETDATE(), @u)`, p);
  return `${nome} salvo. As novas condições valem para os próximos envios; os casos já enviados mantêm o contrato da época.`;
}

// ============================================================
// FASE (extrajudicial → judicial)
// ============================================================
export async function mudarFase(id: number, fase: 'EXTRAJUDICIAL' | 'JUDICIAL', processo: string): Promise<string> {
  const s = exigirSupervisor();
  const r = (await consultar<{ CodCliente: string; Cliente: string; Escritorio: string; Fase: string | null }>("SELECT CodCliente, Cliente, Escritorio, Fase FROM dbo.Cob_Terceirizacao WHERE Id = @id AND Status = 'ATIVO'", { id }))[0];
  if (!r) throw new Error('Este envio não está mais ativo.');
  const proc = String(processo ?? '').trim().slice(0, 60);
  await executar(`UPDATE dbo.Cob_Terceirizacao SET Fase = @f, Processo = @p, Destino = CASE WHEN @f = 'JUDICIAL' THEN 'JURIDICO' ELSE Destino END,
      FaseJudicialEm = CASE WHEN @f = 'JUDICIAL' THEN ISNULL(FaseJudicialEm, GETDATE()) ELSE NULL END WHERE Id = @id`, { f: fase, p: proc || null, id });
  await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
    VALUES (GETDATE(), @c, @n, '', '', @o, 'JURÍDICO', @u, 'TERCEIRIZACAO')`, {
    c: r.CodCliente, n: r.Cliente, u: s.nome,
    o: fase === 'JUDICIAL' ? `AJUIZADO PELO ESCRITÓRIO ${String(r.Escritorio).toUpperCase()}${proc ? ` - PROCESSO ${proc}` : ''}` : `VOLTOU PARA A FASE EXTRAJUDICIAL (${String(r.Escritorio).toUpperCase()})`,
  });
  return fase === 'JUDICIAL' ? `${r.Cliente}: caso marcado como judicial. Os pagamentos a partir de hoje usam o % judicial do contrato.` : `${r.Cliente}: voltou para a fase extrajudicial.`;
}

// ============================================================
// PRESTAÇÃO DE CONTAS (repasses do escritório)
// ============================================================
export async function listarRepasses(tercId: number): Promise<RepasseTerc[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>(`SELECT R.*, T.PrazoRepasseDias FROM dbo.Cob_TercRepasses R JOIN dbo.Cob_Terceirizacao T ON T.Id = R.TercId
    WHERE R.TercId = @id ORDER BY R.DataRepasse DESC, R.Id DESC`, { id: tercId });
  return r.map((x) => {
    const atraso = x.DataPagamento ? Math.round((new Date(x.DataRepasse).getTime() - new Date(x.DataPagamento).getTime()) / 86400000) : 0;
    return {
      id: x.Id, tercId: x.TercId, dataPagamento: iso(x.DataPagamento), dataRepasse: iso(x.DataRepasse), pagoDevedor: Number(x.PagoDevedor) || 0, principal: Number(x.Principal) || 0,
      jurosMulta: Number(x.JurosMulta) || 0, honorarios: Number(x.Honorarios) || 0, comissao: Number(x.Comissao) || 0, desconto: Number(x.Desconto) || 0, repassado: Number(x.Repassado) || 0,
      observacao: String(x.Observacao ?? ''), usuario: String(x.Usuario ?? ''),
      atrasoDias: x.PrazoRepasseDias && atraso > Number(x.PrazoRepasseDias) ? atraso - Number(x.PrazoRepasseDias) : 0,
    };
  });
}

export async function salvarRepasse(rp: RepasseTerc): Promise<string> {
  const s = exigirSupervisor();
  const t = (await consultar<{ Cliente: string; CodCliente: string; Escritorio: string }>('SELECT Cliente, CodCliente, Escritorio FROM dbo.Cob_Terceirizacao WHERE Id = @id', { id: Number(rp.tercId) }))[0];
  if (!t) throw new Error('Caso não encontrado.');
  const v = (x: unknown) => { const n = round2(Number(x) || 0); if (n < 0) throw new Error('Os valores não podem ser negativos.'); return n; };
  const p = {
    id: Number(rp.id) || 0, t: Number(rp.tercId), dp: rp.dataPagamento || null, dr: rp.dataRepasse, pd: v(rp.pagoDevedor), pr: v(rp.principal), jm: v(rp.jurosMulta),
    ho: v(rp.honorarios), co: v(rp.comissao), de: v(rp.desconto), re: v(rp.repassado), o: String(rp.observacao ?? '').slice(0, 500) || null, u: s.nome,
  };
  if (!p.dr) throw new Error('Informe a data do repasse.');
  if (!p.re && !p.pd) throw new Error('Informe o valor pago pelo devedor e o valor repassado.');
  if (p.dp && p.dp > p.dr) throw new Error('A data do pagamento do devedor é depois da data do repasse.');
  if (p.id) await executar(`UPDATE dbo.Cob_TercRepasses SET DataPagamento=@dp, DataRepasse=@dr, PagoDevedor=@pd, Principal=@pr, JurosMulta=@jm, Honorarios=@ho, Comissao=@co,
      Desconto=@de, Repassado=@re, Observacao=@o, Usuario=@u WHERE Id=@id AND TercId=@t`, p);
  else {
    await executar(`INSERT INTO dbo.Cob_TercRepasses (TercId, DataPagamento, DataRepasse, PagoDevedor, Principal, JurosMulta, Honorarios, Comissao, Desconto, Repassado, Observacao, Usuario)
      VALUES (@t, @dp, @dr, @pd, @pr, @jm, @ho, @co, @de, @re, @o, @u)`, p);
    await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
      VALUES (GETDATE(), @c, @n, '', @v, @o, 'ASSESSORIA', @u, 'TERCEIRIZACAO')`, {
      c: t.CodCliente, n: t.Cliente, v: moeda(p.re), u: s.nome,
      o: `REPASSE DO ESCRITÓRIO ${String(t.Escritorio).toUpperCase()}: DEVEDOR PAGOU ${moeda(p.pd)}, REPASSADO ${moeda(p.re)}${p.ho ? `, HONORÁRIOS ${moeda(p.ho)}` : ''}${p.co ? `, COMISSÃO ${moeda(p.co)}` : ''}`,
    });
  }
  return 'Repasse registrado. Faça a baixa dos títulos no ERP; o sistema confere o valor baixado com a prestação de contas.';
}

export async function excluirRepasse(id: number): Promise<string> {
  exigirSupervisor();
  await executar('DELETE FROM dbo.Cob_TercRepasses WHERE Id = @id', { id });
  return 'Repasse excluído.';
}
