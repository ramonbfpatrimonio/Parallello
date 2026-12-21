// ============================================================
// SIMULADOR DE ACORDO: limites, conferência do cálculo e gravação
// ============================================================
import { consultar, executar, transacao } from '../db';
import { EXPR_RECEBIDO, basesErp, sqlDocsAbertos, sqlRecebidas } from '../erp';
import type { AcordoAcompanhado, AcordoPendente, AgendaAcordos, LinhaAgendaAcordo, ResumoAgendaAcordo, NovoAcordo, ParametrosAcordo, ParcelaAcompanhada, StatusAcordo, StatusParcela } from '../../shared/types';
import { calcularAcordo } from '../core/acordo';
import { codPadrao, dataSemHora, fmtData, lerData } from '../core/regras';
import { lerConfiguracao } from './configuracoes';
import { registrarOcorrencia } from './historico';
import { contexto, exigirSessao, exigirSupervisor } from './usuarios';

const n = (v: unknown, padrao: number) => {
  const s = String(v ?? '').trim().replace(',', '.');
  const x = Number(s);
  return s !== '' && Number.isFinite(x) ? x : padrao;
};

export async function parametrosAcordo(): Promise<ParametrosAcordo> {
  const s = exigirSessao();
  const c = await lerConfiguracao('METAS');
  return {
    maxDescJuros: n(c['Acordo: desconto máximo em juros (%)'], 100),
    maxDescMulta: n(c['Acordo: desconto máximo em multa (%)'], 100),
    maxDescPrincipal: n(c['Acordo: desconto máximo no valor original (%)'], 0),
    maxParcelas: Math.max(1, Math.round(n(c['Acordo: máximo de parcelas'], 12))),
    parcelaMinima: n(c['Acordo: valor mínimo da parcela (R$)'], 50),
    taxaMes: n(c['Acordo: juros do parcelamento (% ao mês)'], 0),
    prazoPrimeira: Math.max(0, Math.round(n(c['Acordo: prazo máximo da primeira parcela (dias)'], 30))),
    codigoResultado: (String(c['Códigos de promessa de pagamento'] ?? '15').split(',')[0] || '15').trim().padStart(2, '0'),
    podePassarLimite: s.ehSupervisor,
  };
}

/** Confere o acordo contra os limites. Devolve a lista de problemas (vazia = dentro dos limites). */
export function conferirLimites(a: NovoAcordo, p: ParametrosAcordo, hoje: Date): string[] {
  const erros: string[] = [];
  if (a.descJuros > p.maxDescJuros) erros.push(`Desconto em juros de ${a.descJuros}% passa do limite de ${p.maxDescJuros}%.`);
  if (a.descMulta > p.maxDescMulta) erros.push(`Desconto em multa de ${a.descMulta}% passa do limite de ${p.maxDescMulta}%.`);
  if (a.descPrincipal > p.maxDescPrincipal) erros.push(`Desconto no valor original de ${a.descPrincipal}% passa do limite de ${p.maxDescPrincipal}%.`);
  if (a.parcelas.length > p.maxParcelas) erros.push(`${a.parcelas.length} parcelas passam do máximo de ${p.maxParcelas}.`);
  if (a.parcelas.some((x) => x.valor < p.parcelaMinima)) erros.push(`Há parcela menor que o mínimo de R$ ${p.parcelaMinima.toFixed(2).replace('.', ',')}.`);
  if (Math.abs(a.taxaMes - p.taxaMes) > 0.0001) erros.push(`Juros do parcelamento diferente do configurado (${p.taxaMes}% ao mês).`);
  const primeira = a.entrada > 0 ? lerData(a.dataEntrada) : lerData(a.parcelas[0]?.vencimento ?? '');
  if (primeira) {
    const dias = Math.round((dataSemHora(primeira).getTime() - dataSemHora(hoje).getTime()) / 86400000);
    if (dias > p.prazoPrimeira) erros.push(`O primeiro pagamento fica para daqui a ${dias} dias; o máximo é ${p.prazoPrimeira}.`);
  }
  return erros;
}

export async function registrarAcordo(a: NovoAcordo): Promise<string> {
  const s = exigirSessao();
  const hoje = new Date();
  if (!a.titulos.length) throw new Error('Escolha pelo menos um título para o acordo.');
  if (!a.resultadoContato.trim()) throw new Error('Escolha o resultado do contato.');
  for (const k of ['descJuros', 'descMulta', 'descPrincipal'] as const) {
    if (!(a[k] >= 0 && a[k] <= 100)) throw new Error('Os descontos precisam ficar entre 0% e 100%.');
  }

  // datas
  const dataEntrada = a.entrada > 0 ? lerData(a.dataEntrada) : null;
  if (a.entrada > 0 && !dataEntrada) throw new Error('Informe a data da entrada (dd/mm/aaaa).');
  const venc = a.parcelas.map((p) => lerData(p.vencimento));
  if (venc.some((d) => !d)) throw new Error('Há parcela com data inválida.');
  const primeira = dataEntrada ?? venc[0];
  if (!primeira) throw new Error('Informe a entrada ou pelo menos uma parcela.');
  if (dataSemHora(primeira) < dataSemHora(hoje)) throw new Error('O primeiro pagamento não pode ficar para antes de hoje.');

  // o cálculo da tela é refeito aqui
  const soma = (k: 'original' | 'juros' | 'multa') => a.titulos.reduce((x, t) => x + (Number(t[k]) || 0), 0);
  const calc = calcularAcordo({
    original: soma('original'), juros: soma('juros'), multa: soma('multa'),
    descPrincipal: a.descPrincipal, descJuros: a.descJuros, descMulta: a.descMulta,
    entrada: a.entrada, parcelas: a.parcelas.length, taxaMes: a.taxaMes,
  });
  const totalTela = a.entrada + a.parcelas.reduce((x, p) => x + p.valor, 0);
  if (Math.abs(totalTela - calc.totalPagar) > 0.05) throw new Error('Os valores do acordo não conferem. Feche e abra o simulador de novo.');

  const p = await parametrosAcordo();
  const problemas = conferirLimites(a, p, hoje);
  const cod = codPadrao(a.codigo);
  if (problemas.length && !p.podePassarLimite) {
    // operador: fica guardado esperando o supervisor aprovar
    const id = await gravarAcordo(a, calc, dataEntrada, venc as Date[], s.nome, 'PENDENTE', 'PENDENTE', a.observacao.trim().toUpperCase(), problemas);
    return `PENDENTE:Acordo nº ${id} enviado para aprovação do supervisor (${problemas.length} ponto(s) fora do limite). Você recebe um aviso quando ele decidir.`;
  }
  const acima = problemas.length > 0;
  const obs = (a.observacao.trim() + (acima ? ` | ACIMA DO LIMITE, APROVADO POR ${s.nome}` : '')).toUpperCase();
  await gravarAcordo(a, calc, dataEntrada, venc as Date[], s.nome, 'ATIVO', acima ? 'APROVADO' : null, obs, []);
  await registrarNosTitulos(a, cod, obs, primeira);
  return `Acordo registrado em ${a.titulos.length} título(s). Primeiro pagamento em ${fmtData(primeira)}.${acima ? ' (acima do limite, aprovado por você)' : ''}`;
}

type Calc = ReturnType<typeof calcularAcordo>;

async function gravarAcordo(a: NovoAcordo, calc: Calc, dataEntrada: Date | null, venc: Date[], usuario: string, status: string, aprovacao: string | null, obs: string, problemas: string[]): Promise<number> {
  const soma = (k: 'original' | 'juros' | 'multa') => a.titulos.reduce((x, t) => x + (Number(t[k]) || 0), 0);
  let id = 0;
  await transacao(async (tx) => {
    const r = await tx.consultar<{ Id: number }>(`
      INSERT INTO dbo.Cob_Acordos
        (Usuario, CodCliente, Cliente, Documentos, ValorOriginal, Juros, Multa, DescPrincipalPerc, DescJurosPerc, DescMultaPerc,
         Desconto, ValorAcordo, Entrada, DataEntrada, QtdParcelas, TaxaMes, TotalPagar, AcimaDoLimite, Observacao, Status, Aprovacao, DadosPendentes, MotivoAprovacao)
      OUTPUT INSERTED.Id
      VALUES (@u, @cod, @nome, @docs, @orig, @juros, @multa, @dp, @dj, @dm, @desc, @valor, @ent, @dent, @qtd, @taxa, @total, @acima, @obs, @st, @apr, @dados, @mot)`,
    {
      u: usuario, cod: codPadrao(a.codigo), nome: a.nome, docs: a.titulos.map((t) => t.documento).join(', '),
      orig: soma('original'), juros: soma('juros'), multa: soma('multa'),
      dp: a.descPrincipal, dj: a.descJuros, dm: a.descMulta, desc: calc.desconto, valor: calc.valorAcordo,
      ent: a.entrada, dent: dataEntrada, qtd: a.parcelas.length, taxa: a.taxaMes, total: calc.totalPagar, acima: problemas.length || aprovacao === 'APROVADO' ? 1 : 0, obs,
      st: status, apr: aprovacao, dados: status === 'PENDENTE' ? JSON.stringify(a) : null, mot: problemas.length ? problemas.join(' | ').slice(0, 500) : null,
    });
    id = r[0].Id;
    if (dataEntrada) await tx.executar('INSERT INTO dbo.Cob_AcordoParcelas (AcordoId, Numero, Vencimento, Valor) VALUES (@id, 0, @d, @v)', { id, d: dataEntrada, v: a.entrada });
    for (let i = 0; i < a.parcelas.length; i++) {
      await tx.executar('INSERT INTO dbo.Cob_AcordoParcelas (AcordoId, Numero, Vencimento, Valor) VALUES (@id, @n, @d, @v)',
        { id, n: i + 1, d: venc[i], v: a.parcelas[i].valor });
    }
  });
  return id;
}

/** Um registro de cobrança em cada título. Não agenda: a cobrança das datas do acordo é feita pelo botão "Acordos agendados". */
async function registrarNosTitulos(a: NovoAcordo, cod: string, obs: string, primeira: Date): Promise<void> {
  // houve ligação: conta UMA ligação atendida para o acordo (no primeiro título), não uma por título
  const contato = a.ligacao === 'SIM' ? 'ATENDIDA' : a.ligacao === 'NAO' ? '' : (a.ligacao ?? '');
  const ROT_CONTATO: Record<string, string> = { ATENDIDA: 'LIGAÇÃO ATENDIDA', NAO_ATENDIDA: 'LIGAÇÃO NÃO ATENDIDA', WHATSAPP: 'WHATSAPP', EMAIL: 'E-MAIL', PRESENCIAL: 'PRESENCIAL' };
  if (ROT_CONTATO[contato]) obs = `CONTATO: ${ROT_CONTATO[contato]} | ${obs}`;
  let primeiro = true;
  for (const t of a.titulos) {
    const ligacaoAcordo = a.ligacao === undefined ? undefined
      : primeiro && (contato === 'ATENDIDA' || contato === 'NAO_ATENDIDA') ? contato : 'NENHUMA';
    primeiro = false;
    await registrarOcorrencia({
      codigo: cod, nome: a.nome, documento: t.documento, valor: t.valorTexto, vendedor: t.vendedor, parcela: t.parcela, vencimento: t.vencimento, ignorarAgenda: true, viaAcordo: true, ligacaoAcordo,
      observacao: obs, resultadoContato: a.resultadoContato, proxima: 'NÃO', dataPrevista: '', horaPrevista: '', situacao: a.situacao,
    });
  }
}

// ---------------------------------------------------------------- aprovação (acordos fora do limite propostos pelo operador)
export async function acordosPendentes(): Promise<AcordoPendente[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>("SELECT * FROM dbo.Cob_Acordos WHERE Status = 'PENDENTE' ORDER BY Id");
  const ps = r.length ? await consultar<{ AcordoId: number; Numero: number; Vencimento: Date; Valor: number }>(
    `SELECT AcordoId, Numero, Vencimento, Valor FROM dbo.Cob_AcordoParcelas WHERE AcordoId IN (${r.map((x) => Number(x.Id)).join(',')}) ORDER BY AcordoId, Numero`) : [];
  return r.map((x) => ({
    id: x.Id, dataHora: fmtData(new Date(x.DataHora)), usuario: String(x.Usuario ?? ''), codigo: String(x.CodCliente), cliente: String(x.Cliente ?? ''),
    documentos: String(x.Documentos ?? '').split(',').map((d) => d.trim()).filter(Boolean), valorOriginal: Number(x.ValorOriginal), juros: Number(x.Juros), multa: Number(x.Multa),
    descPrincipal: Number(x.DescPrincipalPerc), descJuros: Number(x.DescJurosPerc), descMulta: Number(x.DescMultaPerc), desconto: Number(x.Desconto), totalPagar: Number(x.TotalPagar),
    entrada: Number(x.Entrada), qtdParcelas: Number(x.QtdParcelas), problemas: String(x.MotivoAprovacao ?? '').split(' | ').filter(Boolean), observacao: String(x.Observacao ?? ''),
    parcelas: ps.filter((p) => p.AcordoId === x.Id).map((p) => ({ numero: p.Numero, vencimento: fmtData(new Date(p.Vencimento)), valor: Number(p.Valor) })),
  }));
}

export async function contarPendentes(): Promise<number> {
  const r = await consultar<{ N: number }>("SELECT COUNT(*) AS N FROM dbo.Cob_Acordos WHERE Status = 'PENDENTE'").catch(() => [{ N: 0 }]);
  return Number(r[0]?.N ?? 0);
}

/** Aprova: o acordo passa a valer e os títulos recebem o registro em nome do operador que negociou. */
export async function aprovarAcordo(id: number, comentario: string): Promise<{ msg: string; operador: string }> {
  const s = exigirSupervisor();
  const r = (await consultar<Record<string, any>>("SELECT * FROM dbo.Cob_Acordos WHERE Id = @id AND Status = 'PENDENTE'", { id }))[0];
  if (!r) throw new Error('Este acordo não está mais aguardando aprovação.');
  const a = JSON.parse(String(r.DadosPendentes ?? '{}')) as NovoAcordo;
  const parcelas = await consultar<{ Vencimento: Date }>('SELECT Vencimento FROM dbo.Cob_AcordoParcelas WHERE AcordoId = @id ORDER BY Numero', { id });
  const primeira = parcelas[0] ? new Date(parcelas[0].Vencimento) : new Date();
  if (dataSemHora(primeira) < dataSemHora(new Date())) throw new Error(`O primeiro pagamento era para ${fmtData(primeira)}, que já passou. Recuse e peça ao operador para refazer a proposta com novas datas.`);
  const extra = ` | ACIMA DO LIMITE, APROVADO POR ${s.nome}${comentario.trim() ? `: ${comentario.trim()}` : ''}`.toUpperCase();
  const obs = (String(r.Observacao ?? '') + extra).toUpperCase();
  await executar(`UPDATE dbo.Cob_Acordos SET Status = 'ATIVO', Aprovacao = 'APROVADO', AprovadoPor = @u, AprovadoEm = GETDATE(), Observacao = @obs, DadosPendentes = NULL, DataHora = GETDATE()
    WHERE Id = @id AND Status = 'PENDENTE'`, { u: s.nome, obs, id });
  const operador = String(r.Usuario ?? '');
  // registra em nome do operador (o recebimento conta para ele)
  const atual = contexto.getStore();
  await contexto.run({ id: atual?.id ?? '', maquina: atual?.maquina ?? '', local: atual?.local ?? false, sessao: { nome: operador, perfil: 'OPERADOR', ehSupervisor: false, ehOperador: true } },
    () => registrarNosTitulos(a, codPadrao(r.CodCliente), obs, primeira));
  return { msg: `Acordo nº ${id} de ${r.Cliente} aprovado. Os títulos foram registrados em nome de ${operador}.`, operador };
}

export async function recusarAcordo(id: number, motivo: string): Promise<{ msg: string; operador: string; cliente: string }> {
  const s = exigirSupervisor();
  if (!motivo.trim()) throw new Error('Escreva o motivo da recusa: o operador vai ver.');
  const r = (await consultar<{ Usuario: string; Cliente: string }>("SELECT Usuario, Cliente FROM dbo.Cob_Acordos WHERE Id = @id AND Status = 'PENDENTE'", { id }))[0];
  if (!r) throw new Error('Este acordo não está mais aguardando aprovação.');
  await executar(`UPDATE dbo.Cob_Acordos SET Status = 'CANCELADO', StatusCalculado = 'CANCELADO', Aprovacao = 'RECUSADO', AprovadoPor = @u, AprovadoEm = GETDATE(),
    MotivoAprovacao = @m, DadosPendentes = NULL, CanceladoPor = @u, DataStatus = GETDATE() WHERE Id = @id`, { u: s.nome, m: motivo.trim().slice(0, 500), id });
  return { msg: `Acordo nº ${id} recusado.`, operador: String(r.Usuario ?? ''), cliente: String(r.Cliente ?? '') };
}

/** Decisões dos últimos dias sobre as propostas do operador (para ele ver na tela). */
export async function minhasPropostas(): Promise<{ id: number; cliente: string; status: string; quem: string; quando: string; motivo: string }[]> {
  const s = exigirSessao();
  const r = await consultar<Record<string, any>>(`SELECT TOP 20 Id, Cliente, Status, Aprovacao, AprovadoPor, AprovadoEm, MotivoAprovacao FROM dbo.Cob_Acordos
    WHERE UPPER(Usuario) = UPPER(@u) AND (Status = 'PENDENTE' OR (Aprovacao IN ('APROVADO','RECUSADO') AND AprovadoEm >= DATEADD(day, -7, GETDATE()) AND AprovadoPor <> Usuario))
    ORDER BY Id DESC`, { u: s.nome });
  return r.map((x) => ({
    id: x.Id, cliente: String(x.Cliente ?? ''), status: x.Status === 'PENDENTE' ? 'AGUARDANDO' : String(x.Aprovacao), quem: String(x.AprovadoPor ?? ''),
    quando: x.AprovadoEm ? fmtData(new Date(x.AprovadoEm)) : '', motivo: x.Aprovacao === 'RECUSADO' ? String(x.MotivoAprovacao ?? '') : '',
  }));
}

/** Acordos do cliente (para mostrar no painel). */
export async function acordosDoCliente(codigo: string): Promise<{ id: number; dataHora: string; usuario: string; valorAcordo: number; qtdParcelas: number; entrada: number; status: string }[]> {
  exigirSessao();
  const r = await consultar<{ Id: number; DataHora: Date; Usuario: string; ValorAcordo: number; QtdParcelas: number; Entrada: number; Status: string }>(
    'SELECT TOP 5 Id, DataHora, Usuario, ValorAcordo, QtdParcelas, Entrada, Status FROM dbo.Cob_Acordos WHERE CodCliente = @c ORDER BY Id DESC', { c: codPadrao(codigo) });
  return r.map((x) => ({ id: x.Id, dataHora: fmtData(new Date(x.DataHora)), usuario: String(x.Usuario ?? ''), valorAcordo: Number(x.ValorAcordo), qtdParcelas: x.QtdParcelas, entrada: Number(x.Entrada), status: x.Status }));
}

// ============================================================
// ACOMPANHAMENTO DOS ACORDOS: quanto foi pago e a situação de cada parcela
// Pago = recebimentos dos títulos do acordo a partir da data do acordo (Contas Recebidas).
// As parcelas são cobertas em ordem (entrada, 1ª, 2ª...). Se nenhum título do acordo
// continua em aberto no ERP, o acordo é considerado quitado.
// ============================================================
export async function acompanharAcordos(opcoes: { usuario?: string; codigo?: string; incluirEncerrados?: boolean } = {}): Promise<AcordoAcompanhado[]> {
  const filtros: string[] = [];
  const prm: Record<string, unknown> = {};
  if (opcoes.usuario) { filtros.push('UPPER(LTRIM(RTRIM(A.Usuario))) = UPPER(@u)'); prm.u = opcoes.usuario.trim(); }
  if (opcoes.codigo) { filtros.push('A.CodCliente = @c'); prm.c = codPadrao(opcoes.codigo); }
  filtros.push("A.Status <> 'PENDENTE'");
  if (!opcoes.incluirEncerrados) filtros.push("A.Status <> 'CANCELADO' AND ISNULL(A.StatusCalculado, '') <> 'QUITADO'");
  const acs = await consultar<{
    Id: number; DataHora: Date; Usuario: string; CodCliente: string; Cliente: string; Documentos: string; ValorAcordo: number; TotalPagar: number;
    Desconto: number; Status: string; StatusCalculado: string | null; AcimaDoLimite: boolean; Observacao: string | null;
  }>(`SELECT TOP 2000 A.* FROM dbo.Cob_Acordos A ${filtros.length ? `WHERE ${filtros.join(' AND ')}` : ''} ORDER BY A.Id DESC`, prm);
  if (!acs.length) return [];

  const ids = acs.map((a) => a.Id);
  const parcelas = await consultar<{ AcordoId: number; Numero: number; Vencimento: Date; Valor: number }>(
    `SELECT AcordoId, Numero, Vencimento, Valor FROM dbo.Cob_AcordoParcelas WHERE AcordoId IN (${ids.join(',')}) ORDER BY AcordoId, Numero`);
  const docsDe = new Map(acs.map((a) => [a.Id, String(a.Documentos ?? '').split(',').map((d) => d.trim().toUpperCase()).filter(Boolean)]));
  const todosDocs = [...new Set([...docsDe.values()].flat())];

  // pagamentos e títulos ainda em aberto (em lotes de 900 parâmetros)
  const [recebidas, abertos, bases] = await Promise.all([sqlRecebidas(), sqlDocsAbertos(), basesErp()]);
  const pagos: { Doc: string; DataPag: Date; V: number }[] = [];
  const emAberto = new Set<string>();
  for (let i = 0; i < todosDocs.length; i += 900) {
    const parte = todosDocs.slice(i, i + 900);
    const p: Record<string, unknown> = {};
    const nomes = parte.map((d, j) => { p[`d${j}`] = d; return `@d${j}`; });
    const [r1, r2] = await Promise.all([
      consultar<{ Doc: string; DataPag: Date; V: number }>(`SELECT R.[Doc], R.[DataPag], ${EXPR_RECEBIDO} AS V FROM ${recebidas} AS R WHERE R.[Doc] IN (${nomes.join(',')})`, p),
      consultar<{ Doc: string }>(`SELECT DISTINCT C.[Doc] FROM ${abertos} AS C WHERE C.[Doc] IN (${nomes.join(',')})`, p),
    ]);
    pagos.push(...r1);
    r2.forEach((x) => emAberto.add(String(x.Doc).toUpperCase()));
  }

  const c = await lerConfiguracao('METAS');
  const diasQuebra = Math.max(0, Math.round(n(c['Acordo: dias de atraso para considerar quebrado'], 5)));
  const hoje = dataSemHora(new Date());
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    return m ? bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1] : principal;
  };

  const res: AcordoAcompanhado[] = [];
  const mudancas: { id: number; st: StatusAcordo }[] = [];
  for (const a of acs) {
    const docs = docsDe.get(a.Id) ?? [];
    const inicio = dataSemHora(new Date(a.DataHora));
    const pago = Math.round(pagos.filter((p) => docs.includes(String(p.Doc).toUpperCase()) && dataSemHora(new Date(p.DataPag)) >= inicio)
      .reduce((s, p) => s + (Number(p.V) || 0), 0) * 100) / 100;
    const abertosAcordo = docs.filter((d) => emAberto.has(d)).length;
    let resto = pago;
    let maiorAtraso = 0;
    const ps: ParcelaAcompanhada[] = parcelas.filter((p) => p.AcordoId === a.Id).map((p) => {
      const v = Number(p.Valor) || 0;
      const cobre = Math.min(v, Math.max(0, resto));
      resto = Math.round((resto - cobre) * 100) / 100;
      const venc = dataSemHora(new Date(p.Vencimento));
      const atraso = Math.round((hoje.getTime() - venc.getTime()) / 86400000);
      let st: StatusParcela;
      if (cobre >= v - 0.01) st = 'PAGA';
      else if (atraso > 0) st = 'ATRASADA';
      else if (cobre > 0) st = 'PARCIAL';
      else st = atraso === 0 ? 'VENCE HOJE' : 'A VENCER';
      if (st === 'ATRASADA') maiorAtraso = Math.max(maiorAtraso, atraso);
      return { numero: p.Numero, vencimento: fmtData(venc), valor: v, pago: Math.round(cobre * 100) / 100, status: st, diasAtraso: st === 'ATRASADA' ? atraso : 0 };
    });
    const total = Number(a.TotalPagar) || 0;
    let status: StatusAcordo;
    if (a.Status === 'CANCELADO') status = 'CANCELADO';
    else if (pago >= total - 0.01 || (docs.length > 0 && abertosAcordo === 0)) status = 'QUITADO';
    else if (maiorAtraso > diasQuebra) status = 'QUEBRADO';
    else if (maiorAtraso > 0) status = 'ATRASADO';
    else status = 'EM DIA';
    if (status !== 'CANCELADO' && status !== (a.StatusCalculado ?? '')) mudancas.push({ id: a.Id, st: status });
    if (status === 'QUITADO') {
      // títulos já saíram do contas a receber: nada mais a cobrar neste acordo
      for (const p of ps) if (p.status !== 'PAGA') { p.status = 'PAGA'; p.diasAtraso = 0; }
      maiorAtraso = 0;
    }
    const prox = status === 'QUITADO' || status === 'CANCELADO' ? undefined : ps.find((p) => p.status !== 'PAGA');
    res.push({
      id: a.Id, dataHora: fmtData(new Date(a.DataHora)), usuario: String(a.Usuario ?? '').trim(), codigo: codPadrao(a.CodCliente), cliente: String(a.Cliente ?? ''),
      documentos: docs, empresa: docs[0] ? empresaDoDoc(docs[0]) : '', valorAcordo: Number(a.ValorAcordo) || 0, totalPagar: total, pago,
      saldo: Math.max(0, Math.round((total - pago) * 100) / 100), desconto: Number(a.Desconto) || 0, status, diasAtraso: maiorAtraso,
      docsAbertos: abertosAcordo, acimaDoLimite: !!a.AcimaDoLimite, observacao: String(a.Observacao ?? ''), parcelas: ps,
      proxima: prox ? { numero: prox.numero, vencimento: prox.vencimento, valor: Math.round((prox.valor - prox.pago) * 100) / 100 } : null,
    });
  }
  // guarda o último status (o resumo diário e o aviso de "acordo quebrou" usam a mudança)
  for (const m of mudancas) {
    await executar('UPDATE dbo.Cob_Acordos SET StatusCalculado = @s, DataStatus = GETDATE() WHERE Id = @id', { s: m.st, id: m.id }).catch(() => undefined);
  }
  return res;
}

/** Lista para a tela de acordos (supervisão vê todos; operador vê os dele). */
export async function listaAcordos(incluirEncerrados: boolean): Promise<AcordoAcompanhado[]> {
  const s = exigirSessao();
  return acompanharAcordos({ usuario: s.ehSupervisor ? undefined : s.nome, incluirEncerrados });
}

export async function cancelarAcordo(id: number, motivo: string): Promise<string> {
  const s = exigirSessao();
  if (!s.ehSupervisor) throw new Error('Só o supervisor pode cancelar um acordo.');
  if (String(motivo ?? '').trim().length < 10) throw new Error('Explique o motivo do cancelamento (pelo menos 10 caracteres).');
  const n2 = await executar(`UPDATE dbo.Cob_Acordos SET Status = 'CANCELADO', StatusCalculado = 'CANCELADO', DataStatus = GETDATE(), CanceladoPor = @u,
    Observacao = ISNULL(Observacao, '') + @obs WHERE Id = @id AND Status <> 'CANCELADO'`,
  { id, u: s.nome, obs: ` | CANCELADO POR ${s.nome}: ${String(motivo).trim().toUpperCase()}` });
  if (!n2) throw new Error('Acordo não encontrado ou já cancelado.');
  return 'Acordo cancelado.';
}

/** Documentos que fazem parte de um acordo ativo do cliente (acompanhamento pode manter a situação de acordo). */
export async function docsEmAcordoAtivo(codigo: string): Promise<Set<string>> {
  const r = await consultar<{ Documentos: string }>(
    "SELECT Documentos FROM dbo.Cob_Acordos WHERE CodCliente = @c AND Status = 'ATIVO' AND ISNULL(StatusCalculado, '') NOT IN ('QUITADO', 'CANCELADO')", { c: codPadrao(codigo) });
  return new Set(r.flatMap((x) => String(x.Documentos ?? '').split(',').map((d) => d.trim().toUpperCase()).filter(Boolean)));
}

/** Uma vez: tira dos "Agendados para hoje" os agendamentos que o acordo criava (data do 1º pagamento). */
export async function removerAgendasDeAcordo(): Promise<number> {
  return executar(`
    UPDATE H SET Proxima = 'NÃO', DataPrevista = NULL, HoraPrevista = NULL
    FROM dbo.Cob_Historico H
    JOIN dbo.Cob_Acordos A ON A.CodCliente = H.CodCliente AND A.Status <> 'PENDENTE'
    JOIN dbo.Cob_AcordoParcelas P ON P.AcordoId = A.Id AND P.Numero = (SELECT MIN(Numero) FROM dbo.Cob_AcordoParcelas WHERE AcordoId = A.Id)
    WHERE H.Tipo = 'REGISTRO' AND H.DataPrevista = P.Vencimento
      AND H.DataHora BETWEEN DATEADD(MINUTE, -10, A.DataHora) AND DATEADD(MINUTE, 10, A.DataHora)
      AND ',' + REPLACE(UPPER(ISNULL(A.Documentos, '')), ' ', '') + ',' LIKE '%,' + REPLACE(UPPER(LTRIM(RTRIM(H.Documento))), ' ', '') + ',%'`);
}

/** Supervisão → Acompanhamento de agendamentos, aba "Acordos": entradas e parcelas com vencimento no período. */
export async function agendaAcordos(de: string, ate: string): Promise<AgendaAcordos> {
  const sess = exigirSessao();   // operador vê só os acordos dele; supervisão vê todos
  const d1 = lerData(String(de ?? '').trim()), d2 = lerData(String(ate ?? '').trim());
  if (!d1 || !d2) throw new Error('Informe o período (dd/mm/aaaa).');
  const ini = dataSemHora(d1).getTime(), fim = dataSemHora(d2).getTime();
  const hoje = dataSemHora(new Date()).getTime();
  const acs = (await acompanharAcordos({ incluirEncerrados: true, usuario: sess.ehSupervisor ? undefined : sess.nome })).filter((a) => a.status !== 'CANCELADO');
  const linhas: LinhaAgendaAcordo[] = [];
  for (const a of acs) {
    const qtd = a.parcelas.filter((p) => p.numero > 0).length;
    for (const p of a.parcelas) {
      const v = lerData(p.vencimento);
      if (!v) continue;
      const t = dataSemHora(v).getTime();
      if (t < ini || t > fim) continue;
      linhas.push({
        acordoId: a.id, operador: a.usuario || '-', codigo: a.codigo, cliente: a.cliente, empresa: a.empresa,
        numero: p.numero, parcela: p.numero === 0 ? 'Entrada' : `${p.numero}ª de ${qtd}`, vencimento: p.vencimento,
        valor: p.valor, pago: p.pago, status: p.status, diasAtraso: p.diasAtraso, statusAcordo: a.status, cobrado: '',
      });
    }
  }
  // parcela vencida e não paga: houve registro de cobrança do cliente a partir do vencimento?
  const pend = linhas.filter((l) => l.status !== 'PAGA' && (lerData(l.vencimento)?.getTime() ?? Infinity) <= hoje + 86400000 - 1);
  const cods = [...new Set(pend.map((l) => l.codigo))];
  const regs: { CodCliente: string; DataHora: Date; Usuario: string }[] = [];
  for (let i = 0; i < cods.length; i += 900) {
    const parte = cods.slice(i, i + 900);
    const prm: Record<string, unknown> = { ini: new Date(ini) };
    const nomes = parte.map((c, j) => { prm[`c${j}`] = c; return `@c${j}`; });
    regs.push(...await consultar<{ CodCliente: string; DataHora: Date; Usuario: string }>(
      `SELECT CodCliente, DataHora, Usuario FROM dbo.Cob_Historico WHERE Tipo = 'REGISTRO' AND DataHora >= @ini AND CodCliente IN (${nomes.join(',')}) ORDER BY DataHora`, prm));
  }
  for (const l of pend) {
    const v = dataSemHora(lerData(l.vencimento)!).getTime();
    const r = regs.find((x) => codPadrao(x.CodCliente) === l.codigo && dataSemHora(new Date(x.DataHora)).getTime() >= v);
    if (r) l.cobrado = `${fmtData(new Date(r.DataHora))} ${String(new Date(r.DataHora).toTimeString()).slice(0, 5)} · ${String(r.Usuario ?? '').trim()}`;
  }
  linhas.sort((a, b) => (lerData(a.vencimento)!.getTime() - lerData(b.vencimento)!.getTime()) || a.cliente.localeCompare(b.cliente));

  const resumir = (operador: string, ls: LinhaAgendaAcordo[]): ResumoAgendaAcordo => {
    const pagas = ls.filter((l) => l.status === 'PAGA').length;
    const atrasadas = ls.filter((l) => l.status === 'ATRASADA').length;
    return {
      operador, parcelas: ls.length, pagas, atrasadas,
      venceHoje: ls.filter((l) => l.status === 'VENCE HOJE').length,
      aVencer: ls.filter((l) => l.status === 'A VENCER' || l.status === 'PARCIAL').length,
      previsto: Math.round(ls.reduce((x, l) => x + l.valor, 0) * 100) / 100,
      recebido: Math.round(ls.reduce((x, l) => x + l.pago, 0) * 100) / 100,
      taxa: pagas + atrasadas > 0 ? (pagas / (pagas + atrasadas)) * 100 : 0,
    };
  };
  const ops = [...new Set(linhas.map((l) => l.operador))].sort();
  return {
    kpis: { ...resumir('', linhas), semCobranca: pend.filter((l) => !l.cobrado && l.status === 'ATRASADA').length },
    porOperador: ops.map((o) => resumir(o, linhas.filter((l) => l.operador === o))),
    linhas,
  };
}
