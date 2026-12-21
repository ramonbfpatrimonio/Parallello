// ============================================================
// PAGOS, AGUARDANDO BAIXA NO ERP (comprovantes de pagamento)
// O operador anexa o comprovante que o cliente mandou, ou informa que conferiu o pagamento no
// extrato (sem arquivo), e marca os títulos. A lista da supervisão junta também os PIX gerados
// pelo sistema e pagos e os boletos pagos do retorno do banco.
// Enquanto espera a baixa no ERP (prazo em Configurações), os títulos não são cobrados:
// ficam apagados na fila, saem da distribuição de tarefas e da régua automática.
//   AGUARDANDO → BAIXADO   (todos os títulos saíram do Contas a Receber)
//   AGUARDANDO → SEM_BAIXA (passou o prazo e o título continua em aberto: volta a ser cobrado)
//   confirmado pelo supervisor (botão "Confirmar pagamento"): fica AGUARDANDO sem prazo, "falta baixar no ERP",
//   não volta mais para a cobrança e vai para a tela "Baixar contas a receber".
//   Conciliado com o extrato (OFX) e ainda não confirmado: também não volta para a cobrança (o dinheiro está no banco),
//   mas só vai para a baixa depois de confirmado.
//   AGUARDANDO → COBRAR    (o supervisor recusou o comprovante: volta a ser cobrado)
// ============================================================
import { consultar, executar, transacao } from '../db';
import { EXPR_RECEBIDO, basesErp, sqlReceber, sqlRecebidas } from '../erp';
import { senhaDoSupervisorOk } from './permissoes';
import { codPadrao, codResultado, fmtData, fmtDataHora, moeda } from '../core/regras';
import { listarResultados, listarSituacoes, textoResultado, textoSituacao } from './cadastros';
// tarefas.ts também importa daqui: o uso é só dentro das funções, então o ciclo não atrapalha
import { concluirTarefasAutomatico } from './tarefas';
import { lerConfiguracao } from './configuracoes';
import { exigirSessao, exigirSupervisor, sessaoAtual } from './usuarios';
import { auditar } from './auditoria';
import type { CanalPagamento, Comprovante, NovoComprovante, StatusComprovante } from '../../shared/types';
import { listarPix } from './pix';
import { listarRetorno } from './cnab';

export const MEIOS_PAGTO = ['PIX', 'TED', 'DEPÓSITO', 'BOLETO', 'OUTRO'];

/** Por onde o cliente informou o pagamento: texto que vai para a ocorrência no histórico. */
export const CANAIS_PAGAMENTO: Record<CanalPagamento, string> = {
  LIGACAO: 'POR LIGAÇÃO', WHATSAPP: 'POR WHATSAPP', EMAIL: 'POR E-MAIL',
  COMPROVANTE: 'MANDANDO O COMPROVANTE', EXTRATO: 'SEM CONTATO: CONFERIDO NO EXTRATO DA EMPRESA',
};

/** Resultado de contato e situação da ocorrência "já pagou" (os do cadastro; sem cadastro, o padrão). */
async function marcasPagamento(): Promise<{ resultado: string; situacao: string }> {
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const [res, sits] = await Promise.all([listarResultados().catch(() => []), listarSituacoes().catch(() => [])]);
  const r = res.find((x) => x.ativo && /J. PAGOU|CONFIRMAR BAIXA/.test(norm(x.descricao))) ?? res.find((x) => x.codigo === '09');
  const s = sits.find((x) => x.ativo && /AGUARDANDO BAIXA|J. PAGOU|PAGAMENTO EFETUADO/.test(norm(x.descricao)))
    ?? sits.find((x) => x.ativo && /^PAGO/.test(norm(x.descricao)));
  return { resultado: r ? textoResultado(r) : '09 - Cliente Já Pagou - Confirmar Baixa', situacao: s ? textoSituacao(s) : 'Pago - aguardando baixa' };
}

const txt = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const MAX_BYTES = 6 * 1024 * 1024;
const TIPOS = /^(image\/(png|jpe?g|webp|gif|bmp)|application\/pdf)$/i;
const DOC = (alias: string) => `UPPER(LTRIM(RTRIM(${alias})))`;

/** Alçada do Já pagou: desconto máximo em juros e multa (os mesmos do acordo) e o valor do extrato que o supervisor confirma. */
export async function limitesJaPagou(): Promise<{ jurosMax: number; multaMax: number; origMax: number; extratoConferir: number }> {
  const [m, d] = await Promise.all([lerConfiguracao('METAS').catch(() => ({} as Record<string, string>)), lerConfiguracao('DISTRIBUICAO').catch(() => ({} as Record<string, string>))]);
  const n = (v: string | undefined, pad: number) => { const x = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(x) && String(v ?? '').trim() !== '' ? x : pad; };
  return { jurosMax: n(m['Acordo: desconto máximo em juros (%)'], 100), multaMax: n(m['Acordo: desconto máximo em multa (%)'], 100), origMax: n(m['Acordo: desconto máximo no valor original (%)'], 0), extratoConferir: n(d['Extrato: valor para o supervisor confirmar (R$)'], 3000) };
}

async function diasEspera(): Promise<number> {
  const c = await lerConfiguracao('DISTRIBUICAO').catch(() => ({} as Record<string, string>));
  const n = parseInt(txt(c['Comprovante: dias para esperar a baixa']) || '3', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(30, n) : 3;
}

function lerData(br: string): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(txt(br));
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function anexarComprovante(n: NovoComprovante): Promise<string> {
  const s = exigirSessao();
  const r2 = (v: unknown) => Math.round(num(v) * 100) / 100;
  const docs = (n.documentos ?? []).map((d) => ({
    documento: txt(d.documento).slice(0, 60), valor: r2(d.valor),
    original: d.original === undefined ? null : r2(d.original), juros: d.juros === undefined ? null : Math.max(0, r2(d.juros)), multa: d.multa === undefined ? null : Math.max(0, r2(d.multa)),
    jurosCalc: d.jurosCalc === undefined ? null : Math.max(0, r2(d.jurosCalc)), multaCalc: d.multaCalc === undefined ? null : Math.max(0, r2(d.multaCalc)),
    pagoJuros: n.parcial && d.pagoJuros !== undefined ? Math.max(0, r2(d.pagoJuros)) : null, pagoMulta: n.parcial && d.pagoMulta !== undefined ? Math.max(0, r2(d.pagoMulta)) : null,
    pagoPrincipal: n.parcial && d.pagoPrincipal !== undefined ? Math.max(0, r2(d.pagoPrincipal)) : null, saldo: n.parcial && d.saldo !== undefined ? Math.max(0, r2(d.saldo)) : null,
    vencimento: txt(d.vencimento), vendedor: txt(d.vendedor).slice(0, 100), parcela: txt(d.parcela).slice(0, 20),
  })).filter((d) => d.documento);
  if (!docs.length) throw new Error('Marque os títulos que o cliente pagou.');
  // todo "já pagou" vira ocorrência no histórico: precisa dizer por onde o cliente informou
  const canal = txt(n.canal).toUpperCase() as CanalPagamento;
  if (!(canal in CANAIS_PAGAMENTO)) throw new Error('Informe como o cliente avisou do pagamento (ligação, WhatsApp, e-mail, mandou o comprovante ou só conferido no extrato).');
  const semArq = !!n.semArquivo;
  const tipo = semArq ? null : txt(n.tipo).toLowerCase();
  let arq: Buffer | null = null;
  if (!semArq) {
    if (!TIPOS.test(tipo!)) throw new Error('Anexe uma imagem (foto ou print) ou um PDF.');
    arq = Buffer.from(txt(n.base64).replace(/^data:[^,]*,/, ''), 'base64');
    if (!arq.length) throw new Error('Arquivo vazio.');
    if (arq.length > MAX_BYTES) throw new Error('Arquivo grande demais (máximo 6 MB). Mande um print ou uma foto menor.');
  }
  const meio = txt(n.meio).toUpperCase();
  if (semArq) {
    if (!(n.valor && n.valor > 0)) throw new Error('Informe o valor que aparece no extrato.');
    if (!txt(n.dataPagamento)) throw new Error('Informe a data do pagamento que aparece no extrato.');
    if (!MEIOS_PAGTO.includes(meio)) throw new Error('Escolha como o cliente pagou (PIX, TED, depósito, boleto).');
  }
  const pago = lerData(n.dataPagamento);
  if (n.dataPagamento && !pago) throw new Error('Data do pagamento inválida (use dd/mm/aaaa).');
  if (pago && pago.getTime() > Date.now() + 86400000) throw new Error('A data do pagamento não pode ser no futuro.');
  // alçada: isentar juros/multa acima do desconto máximo do acordo (Configurações → Metas) precisa da senha do SUPERVISOR
  const lim = await limitesJaPagou();
  const passou = docs.filter((d) => {
    const dj = d.jurosCalc && d.juros !== null ? ((d.jurosCalc - d.juros) / d.jurosCalc) * 100 : 0;
    const dm = d.multaCalc && d.multa !== null ? ((d.multaCalc - d.multa) / d.multaCalc) * 100 : 0;
    return dj > lim.jurosMax + 0.01 || dm > lim.multaMax + 0.01;
  });
  // quitou pagando menos que o total (não é parcial): a diferença é desconto no valor original, com o limite do acordo
  const totalDocs = r2(docs.reduce((a, d) => a + d.valor, 0));
  const somaOrig = docs.reduce((a, d) => a + (d.original ?? d.valor), 0);
  const descQuit = !n.parcial && n.valor && n.valor > 0 && n.valor + 0.01 < totalDocs ? r2(totalDocs - n.valor) : 0;
  const descQuitPct = descQuit && somaOrig > 0 ? (descQuit / somaOrig) * 100 : 0;
  const passouQuit = descQuit > 0 && descQuitPct > lim.origMax + 0.01;
  const motivoAlcada = [passou.length ? `isenção de juros/multa acima do limite (juros até ${lim.jurosMax}%, multa até ${lim.multaMax}%)` : '', passouQuit ? `quitação com desconto de ${moeda(descQuit)} (${descQuitPct.toFixed(1).replace('.', ',')}% do original; limite ${lim.origMax}%)` : ''].filter(Boolean).join(' e ');
  let autorizadoPor: string | null = null;
  let aprovar = false;
  if (motivoAlcada) {
    if (sessaoAtual()?.ehSupervisor) autorizadoPor = s.nome.trim();
    else if (n.pedirAprovacao) aprovar = true;
    else {
      if (!txt(n.senhaSupervisor)) throw new Error(`${motivoAlcada[0].toUpperCase()}${motivoAlcada.slice(1)}: precisa da aprovação do supervisor.`);
      if (!(await senhaDoSupervisorOk(txt(n.senhaSupervisor)))) { void auditar('ISENCAO NEGADA', `Cliente ${codPadrao(txt(n.codigo))}: senha do supervisor incorreta`, false, '', s.nome); throw new Error('Senha do SUPERVISOR incorreta.'); }
      autorizadoPor = 'SUPERVISOR';
    }
  }
  // extrato sem comprovante: soma o que o operador já lançou "no extrato" para o cliente hoje (não dá para dividir para fugir do valor)
  let somaDia = n.valor ?? 0;
  if (semArq) {
    const q = await consultar<{ V: number | null }>(`SELECT SUM(Valor) AS V FROM dbo.Cob_Comprovante WHERE Forma = 'EXTRATO' AND CodCliente = @c AND CAST(CriadoEm AS DATE) = CAST(GETDATE() AS DATE) AND Status <> 'COBRAR'`, { c: codPadrao(txt(n.codigo)) }).catch(() => []);
    somaDia += num(q[0]?.V);
  }
  const conferir = semArq && somaDia >= lim.extratoConferir;
  if (conferir && !txt(n.identificacao)) throw new Error(`Pagamento conferido no extrato${somaDia > (n.valor ?? 0) + 0.01 ? ` (somando com o que já foi lançado hoje para este cliente: ${moeda(somaDia)})` : ''} a partir de ${moeda(lim.extratoConferir)}: informe a identificação (ID do PIX, nome do pagador ou final da conta).`);
  if (conferir) await executar(`UPDATE dbo.Cob_Comprovante SET Conferir = 1 WHERE Forma = 'EXTRATO' AND CodCliente = @c AND CAST(CriadoEm AS DATE) = CAST(GETDATE() AS DATE) AND ConciliadoEm IS NULL AND Status <> 'COBRAR'`, { c: codPadrao(txt(n.codigo)) }).catch(() => undefined);
  const dias = await diasEspera();
  // ocorrência no histórico (uma por título, como no registro de vários títulos): grava junto com o pagamento
  const marcas = await marcasPagamento();
  const valorTxt = n.valor && n.valor > 0 ? moeda(n.valor) : '';
  const obsHist = [
    canal === 'EXTRATO' ? 'PAGAMENTO CONFERIDO NO EXTRATO DA EMPRESA, SEM CONTATO COM O CLIENTE' : `CLIENTE INFORMOU O PAGAMENTO ${CANAIS_PAGAMENTO[canal]}`,
    [valorTxt ? `VALOR ${valorTxt}` : '', pago ? `PAGO EM ${fmtData(pago)}` : '', meio && MEIOS_PAGTO.includes(meio) ? `VIA ${meio}` : '', txt(n.identificacao) ? `IDENTIFICAÇÃO: ${txt(n.identificacao)}` : ''].filter(Boolean).join(', '),
    semArq ? '' : 'COMPROVANTE ANEXADO',
    n.parcial ? 'PAGAMENTO PARCIAL: O SALDO CONTINUA EM COBRANÇA' : '',
    aprovar ? `AGUARDANDO APROVAÇÃO DO SUPERVISOR (${motivoAlcada.toUpperCase()})` : 'AGUARDANDO BAIXA NO ERP',
    txt(n.obs) ? `OBS.: ${txt(n.obs)}` : '',
  ].filter(Boolean).join('. ').toUpperCase() + '.';
  const r = await transacao(async (tx) => {
    const ins = await tx.consultar<{ Id: number }>(`
    INSERT INTO dbo.Cob_Comprovante (CodCliente, Cliente, Valor, DataPagamento, Obs, Arquivo, NomeArquivo, Tipo, Tamanho, Usuario, CriadoEm, LimiteEm, Status, Forma, MeioPagto, Identificacao, AutorizadoPor, Parcial, Conferir, Aprovar, DescontoQuitacao, RegraParcial, Canal)
    OUTPUT INSERTED.Id
    VALUES (@cod, @cli, @valor, @pago, @obs, ${arq ? '@arq' : 'NULL'}, @nome, @tipo, @tam, @u, GETDATE(), DATEADD(day, @dias, CAST(GETDATE() AS DATE)), 'AGUARDANDO', @forma, @meio, @ident, @aut, @parcial, @conferir, @aprovar, @descq, @regra, @canal)`, {
    canal,
    regra: n.parcial ? (txt(n.regraParcial) === 'PROPORCIONAL' ? 'PROPORCIONAL' : 'ENCARGOS') : null,
    aut: autorizadoPor, parcial: n.parcial ? 1 : 0, conferir: conferir ? 1 : 0, aprovar: aprovar ? 1 : 0, descq: descQuit || null,
    cod: codPadrao(txt(n.codigo)), cli: txt(n.cliente).slice(0, 150), valor: n.valor && n.valor > 0 ? Math.round(n.valor * 100) / 100 : null,
    pago, obs: txt(n.obs).slice(0, 300) || null, ...(arq ? { arq } : {}), nome: semArq ? null : txt(n.nomeArquivo).slice(0, 200) || null, tipo, tam: arq ? arq.length : 0, u: s.nome.trim(), dias,
    forma: semArq ? 'EXTRATO' : 'ARQUIVO', meio: MEIOS_PAGTO.includes(meio) ? meio : null, ident: txt(n.identificacao).slice(0, 80) || null,
    });
    const novo = ins[0]?.Id;
    if (!novo) throw new Error('Não foi possível guardar o comprovante.');
    for (const d of docs) await tx.executar('INSERT INTO dbo.Cob_ComprovanteDoc (IdComprovante, Documento, Valor, ValorOriginal, Juros, Multa, JurosCalculado, MultaCalculada, PagoJuros, PagoMulta, PagoPrincipal, Saldo) VALUES (@id, @d, @v, @o, @j, @m, @jc, @mc, @pj, @pm, @pp, @sd)', { id: novo, d: d.documento, v: d.valor || null, o: d.original, j: d.juros, m: d.multa, jc: d.jurosCalc, mc: d.multaCalc, pj: d.pagoJuros, pm: d.pagoMulta, pp: d.pagoPrincipal, sd: d.saldo });
    // a ocorrência no histórico, na mesma transação: não existe pagamento informado sem o registro de quem informou e por onde
    for (const d of docs) {
      const venc = /^\d{4}-\d{2}-\d{2}$/.test(d.vencimento) ? new Date(`${d.vencimento}T00:00:00`) : null;
      await tx.executar(`
        INSERT INTO dbo.Cob_Historico
          (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, ResultadoContato, Proxima,
           DataPrevista, HoraPrevista, Situacao, Usuario, Tipo, Origem, Vencimento)
        VALUES (GETDATE(), @cod, @cli, @doc, @valor, @vend, @parc, @obs, @res, 'NÃO', NULL, '', @sit, @u, 'REGISTRO', 'JÁ PAGOU', @venc)`, {
        cod: codPadrao(txt(n.codigo)), cli: txt(n.cliente).slice(0, 200), doc: d.documento, valor: moeda(d.valor || d.original || 0),
        vend: d.vendedor || null, parc: d.parcela || null, obs: obsHist, res: marcas.resultado, sit: marcas.situacao, u: s.nome.trim(), venc,
      });
    }
    // contou como ligação atendida (log de ligações, taxa de atendimento): só quando foi por telefone
    if (canal === 'LIGACAO') {
      await tx.executar(`
        INSERT INTO dbo.Cob_LogLigacoes (DataHora, Operador, CodCliente, Cliente, Documento, Valor, CodResultado, Resultado, Status, Observacao)
        VALUES (GETDATE(), @u, @cod, @cli, @doc, @valor, @codRes, @res, 'ATENDIDA', @obs)`, {
        u: s.nome.trim(), cod: codPadrao(txt(n.codigo)), cli: txt(n.cliente).slice(0, 200), doc: docs[0].documento, valor: valorTxt || moeda(docs[0].valor || 0),
        codRes: codResultado(marcas.resultado), res: marcas.resultado.slice(2).replace(/^\s*-\s*/, '').trim(), obs: obsHist,
      });
    }
    return novo;
  });
  if (!r) throw new Error('Não foi possível guardar o comprovante.');
  // a ocorrência pode encerrar a tarefa do cliente (igual ao registro)
  void concluirTarefasAutomatico().catch(() => undefined);
  if (motivoAlcada) void auditar(aprovar ? 'ISENCAO PARA APROVAR' : 'ISENCAO AUTORIZADA', `Cliente ${codPadrao(txt(n.codigo))} · ${motivoAlcada} · ${passou.map((d) => `${d.documento}: juros ${moeda(d.juros ?? 0)} de ${moeda(d.jurosCalc ?? 0)}, multa ${moeda(d.multa ?? 0)} de ${moeda(d.multaCalc ?? 0)}`).join('; ')}${aprovar ? ' · enviado para aprovação' : ` · autorizado por ${autorizadoPor}`}`, true, '', s.nome);
  if (aprovar) return `Enviado para aprovação do supervisor (${motivoAlcada}). Até ele aprovar, ${docs.length === 1 ? 'o título continua' : 'os títulos continuam'} na cobrança; aprovado, ${docs.length === 1 ? 'sai' : 'saem'} sozinho${docs.length === 1 ? '' : 's'}.`;
  void auditar(semArq ? 'PAGAMENTO_CONFERIDO_EXTRATO' : 'COMPROVANTE_ANEXADO', `Cliente ${codPadrao(txt(n.codigo))} · ${docs.map((d) => d.documento).join(', ')} · ${n.valor ? moeda(n.valor) : 'sem valor'}${meio ? ` · ${meio}` : ''}`, true, '', s.nome);
  if (n.parcial) return `Pagamento parcial registrado na lista Pagos, aguardando baixa. ${docs.length === 1 ? 'O título continua' : 'Os títulos continuam'} sendo cobrados pelo saldo.`;
  return `${semArq ? 'Pagamento conferido no extrato registrado' : 'Comprovante anexado'}. ${docs.length === 1 ? 'O título fica' : `Os ${docs.length} títulos ficam`} sem cobrança por ${dias} dia(s), esperando a baixa no ERP, e entra na lista Pagos, aguardando baixa.${conferir ? ' Pelo valor, o supervisor precisa confirmar (ou a conciliação do extrato confirma sozinha).' : ''}`;
}

/** Atualiza as situações: título baixado no ERP → BAIXADO; passou o prazo sem baixa → SEM_BAIXA. */
let ultimaAtualizacao = 0;
export async function atualizarSituacoes(forcar = false): Promise<void> {
  if (!forcar && Date.now() - ultimaAtualizacao < 60_000) return;
  ultimaAtualizacao = Date.now();
  const receber = await sqlReceber();
  // se o ERP não respondeu (nenhum título em aberto), não marca nada como baixado
  const tem = await consultar<{ N: number }>(`SELECT TOP 1 1 AS N FROM ${receber} AS V`).catch(() => []);
  if (tem.length) {
    await executar(`
      UPDATE C SET Status = 'BAIXADO', ConferidoPor = ISNULL(C.ConferidoPor, 'ERP'), ConferidoEm = ISNULL(C.ConferidoEm, GETDATE())
      FROM dbo.Cob_Comprovante C
      WHERE C.Status IN ('AGUARDANDO', 'SEM_BAIXA')
        AND NOT EXISTS (SELECT 1 FROM dbo.Cob_ComprovanteDoc D INNER JOIN ${receber} AS V ON ${DOC('V.[Doc]')} = ${DOC('D.Documento')} WHERE D.IdComprovante = C.Id)`).catch(() => undefined);
    // pagamento parcial: o título continua em aberto no ERP, então vale a baixa parcial lançada
    // (baixa em Contas Recebidas a partir de 3 dias antes do pagamento, ou o valor em aberto diminuiu)
    const temParcial = await consultar<{ N: number }>(`SELECT TOP 1 1 AS N FROM dbo.Cob_Comprovante WHERE Status IN ('AGUARDANDO', 'SEM_BAIXA') AND Parcial = 1`).catch(() => []);
    const recebidas = temParcial.length ? await sqlRecebidas().catch(() => '') : '';
    if (temParcial.length) await executar(`
      UPDATE C SET Status = 'BAIXADO', ConferidoPor = ISNULL(C.ConferidoPor, 'ERP (baixa parcial)'), ConferidoEm = ISNULL(C.ConferidoEm, GETDATE())
      FROM dbo.Cob_Comprovante C
      WHERE C.Status IN ('AGUARDANDO', 'SEM_BAIXA') AND ISNULL(C.Parcial, 0) = 1
        AND EXISTS (SELECT 1 FROM dbo.Cob_ComprovanteDoc D WHERE D.IdComprovante = C.Id AND (
          ${recebidas ? `EXISTS (SELECT 1 FROM ${recebidas} AS R WHERE ${DOC('R.[Doc]')} = ${DOC('D.Documento')} AND R.[DataPag] >= DATEADD(day, -3, ISNULL(C.DataPagamento, CAST(C.CriadoEm AS DATE)))) OR` : ''}
          (D.ValorOriginal IS NOT NULL AND EXISTS (SELECT 1 FROM ${receber} AS V WHERE ${DOC('V.[Doc]')} = ${DOC('D.Documento')} AND V.[ValPre] < D.ValorOriginal - 0.01))))`).catch((e) => console.error('[comprovantes] parcial:', e));
  }
  // pagamento confirmado (pelo supervisor ou pelo extrato do banco) não tem prazo: só falta baixar no ERP
  await executar(`UPDATE dbo.Cob_Comprovante SET Status = 'SEM_BAIXA' WHERE Status = 'AGUARDANDO' AND LimiteEm < CAST(GETDATE() AS DATE)
    AND ConfirmadoEm IS NULL AND ConciliadoEm IS NULL`).catch(() => undefined);
}

/** Documentos com comprovante aguardando baixa (para a fila, as tarefas e a régua). */
export async function docsComComprovante(): Promise<Map<string, { id: number; texto: string }>> {
  await atualizarSituacoes().catch(() => undefined);
  const r = await consultar<{ Id: number; Documento: string; Valor: number | null; DataPagamento: Date | null; CriadoEm: Date; Forma: string | null; MeioPagto: string | null }>(`
    SELECT C.Id, D.Documento, C.Valor, C.DataPagamento, C.CriadoEm, C.Forma, C.MeioPagto FROM dbo.Cob_Comprovante C
    INNER JOIN dbo.Cob_ComprovanteDoc D ON D.IdComprovante = C.Id
    WHERE C.Status = 'AGUARDANDO' AND ISNULL(C.Parcial, 0) = 0 AND ISNULL(C.Aprovar, 0) = 0`).catch(() => []);
  const m = new Map<string, { id: number; texto: string }>();
  for (const x of r) {
    const quando = x.DataPagamento ? `pago em ${fmtData(new Date(x.DataPagamento))}` : `enviado em ${fmtData(new Date(x.CriadoEm))}`;
    const nome = txt(x.Forma) === 'EXTRATO' ? `Pagamento${x.MeioPagto ? ` por ${txt(x.MeioPagto)}` : ''} conferido no extrato` : 'Comprovante';
    m.set(txt(x.Documento).toUpperCase(), { id: x.Id, texto: `${nome}${x.Valor ? ` de ${moeda(num(x.Valor))}` : ''} ${quando}` });
  }
  return m;
}

/** Filtro SQL para tirar da distribuição os títulos com comprovante aguardando baixa. */
export const SQL_SEM_COMPROVANTE = (alias: string) =>
  `AND ${DOC(`${alias}.[Doc]`)} NOT IN (SELECT ${DOC('D.Documento')} FROM dbo.Cob_ComprovanteDoc D INNER JOIN dbo.Cob_Comprovante C ON C.Id = D.IdComprovante WHERE C.Status = 'AGUARDANDO' AND ISNULL(C.Parcial, 0) = 0 AND ISNULL(C.Aprovar, 0) = 0)`;

async function linhas(where: string, prm: Record<string, unknown>): Promise<Comprovante[]> {
  const receber = await sqlReceber();
  const r = await consultar<Record<string, unknown>>(`
    SELECT TOP 3000 C.Id, C.CodCliente, C.Cliente, C.Valor, C.DataPagamento, C.Obs, C.NomeArquivo, C.Tipo, C.Tamanho, C.Usuario, C.CriadoEm,
           C.LimiteEm, C.Status, C.ConferidoPor, C.ConferidoEm, C.Motivo, C.Forma, C.MeioPagto, C.Identificacao,
           C.AutorizadoPor, C.Parcial, C.Conferir, C.ConciliadoEm, C.ConciliadoCom, C.Aprovar, C.DescontoQuitacao, C.RegraParcial, C.Canal, C.ConfirmadoEm, C.ConfirmadoPor
    FROM dbo.Cob_Comprovante C WHERE ${where} ORDER BY C.Id DESC`, prm);
  if (!r.length) return [];
  const ids = r.map((x) => Number(x.Id));
  // em blocos, para não montar uma consulta enorme com milhares de números
  type LinhaDoc = { IdComprovante: number; Documento: string; Valor: number | null; Aberto: number; ValorOriginal: number | null; Juros: number | null; Multa: number | null; JurosCalculado: number | null; MultaCalculada: number | null; PagoJuros: number | null; PagoMulta: number | null; PagoPrincipal: number | null; Saldo: number | null };
  const docs: LinhaDoc[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    docs.push(...await consultar<LinhaDoc>(`
      SELECT D.IdComprovante, D.Documento, D.Valor, D.ValorOriginal, D.Juros, D.Multa, D.JurosCalculado, D.MultaCalculada, D.PagoJuros, D.PagoMulta, D.PagoPrincipal, D.Saldo,
             CASE WHEN EXISTS (SELECT 1 FROM ${receber} AS V WHERE ${DOC('V.[Doc]')} = ${DOC('D.Documento')}) THEN 1 ELSE 0 END AS Aberto
      FROM dbo.Cob_ComprovanteDoc D WHERE D.IdComprovante IN (${ids.slice(i, i + 500).join(',')})`));
  }
  // baixados: quanto o ERP registrou de verdade, para mostrar diferença com o que foi informado
  const baixados = [...new Set(docs.filter((d) => !d.Aberto).map((d) => txt(d.Documento).toUpperCase()))];
  const erp = new Map<string, number>();
  if (baixados.length) {
    const rec = await sqlRecebidas().catch(() => '');
    for (let i = 0; rec && i < baixados.length; i += 400) {
      const p: Record<string, unknown> = {};
      const nomes = baixados.slice(i, i + 400).map((d, j) => { p[`b${j}`] = d; return `@b${j}`; });
      (await consultar<{ Doc: string; V: number }>(`SELECT UPPER(LTRIM(RTRIM(R.[Doc]))) AS Doc, SUM(${EXPR_RECEBIDO.replace(/\[/g, 'R.[')}) AS V FROM ${rec} AS R WHERE UPPER(LTRIM(RTRIM(R.[Doc]))) IN (${nomes.join(',')}) GROUP BY UPPER(LTRIM(RTRIM(R.[Doc])))`, p).catch(() => []))
        .forEach((y) => erp.set(txt(y.Doc), num(y.V)));
    }
  }
  return r.map((x) => ({
    id: Number(x.Id), codigo: txt(x.CodCliente), cliente: txt(x.Cliente), valor: x.Valor === null ? null : num(x.Valor),
    dataPagamento: x.DataPagamento ? fmtData(new Date(x.DataPagamento as Date)) : '', obs: txt(x.Obs),
    nomeArquivo: txt(x.NomeArquivo), tipo: txt(x.Tipo), tamanho: num(x.Tamanho), usuario: txt(x.Usuario),
    criadoEm: fmtDataHora(new Date(x.CriadoEm as Date)), limite: fmtData(new Date(x.LimiteEm as Date)),
    status: txt(x.Status) as StatusComprovante, conferidoPor: txt(x.ConferidoPor),
    conferidoEm: x.ConferidoEm ? fmtDataHora(new Date(x.ConferidoEm as Date)) : '', motivo: txt(x.Motivo),
    documentos: docs.filter((d) => d.IdComprovante === Number(x.Id)).map((d) => ({ documento: txt(d.Documento), valor: d.Valor === null ? null : num(d.Valor), aberto: !!d.Aberto,
      original: d.ValorOriginal === null ? null : num(d.ValorOriginal), juros: d.Juros === null ? null : num(d.Juros), multa: d.Multa === null ? null : num(d.Multa),
      jurosCalc: d.JurosCalculado === null ? null : num(d.JurosCalculado), multaCalc: d.MultaCalculada === null ? null : num(d.MultaCalculada),
      erpPago: erp.has(txt(d.Documento).toUpperCase()) ? erp.get(txt(d.Documento).toUpperCase())! : null,
      pagoJuros: d.PagoJuros === null ? null : num(d.PagoJuros), pagoMulta: d.PagoMulta === null ? null : num(d.PagoMulta),
      pagoPrincipal: d.PagoPrincipal === null ? null : num(d.PagoPrincipal), saldo: d.Saldo === null ? null : num(d.Saldo) })),
    regraParcial: txt(x.RegraParcial),
    origem: txt(x.Forma) === 'EXTRATO' ? 'EXTRATO' as const : 'COMPROVANTE' as const, meio: txt(x.MeioPagto), identificacao: txt(x.Identificacao), canal: txt(x.Canal),
    autorizadoPor: txt(x.AutorizadoPor), parcial: !!x.Parcial, conferir: !!x.Conferir && !x.ConciliadoEm,
    aprovar: !!x.Aprovar && txt(x.Status) === 'AGUARDANDO', descontoQuitacao: x.DescontoQuitacao === null || x.DescontoQuitacao === undefined ? 0 : num(x.DescontoQuitacao),
    conciliadoEm: x.ConciliadoEm ? fmtDataHora(new Date(x.ConciliadoEm as Date)) : '', conciliadoCom: txt(x.ConciliadoCom),
    confirmadoEm: x.ConfirmadoEm ? fmtDataHora(new Date(x.ConfirmadoEm as Date)) : '', confirmadoPor: txt(x.ConfirmadoPor),
  }));
}

export async function comprovantesDoCliente(codigo: string): Promise<Comprovante[]> {
  exigirSessao();
  await atualizarSituacoes().catch(() => undefined);
  return comEmpresa(await linhas('C.CodCliente = @c AND C.CriadoEm >= DATEADD(day, -180, GETDATE())', { c: codPadrao(txt(codigo)) }));
}

/** Empresa (base do ERP) de cada título, pelo prefixo do documento (E2:...); sem prefixo = empresa principal.
 *  Quem faz a baixa precisa saber em qual empresa do ERP baixar. */
async function comEmpresa(l: Comprovante[]): Promise<Comprovante[]> {
  const bases = await basesErp().catch(() => []);
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const emp = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc.trim());
    if (!m) return principal;
    return bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1];
  };
  for (const x of l) for (const d of x.documentos) d.empresa = emp(d.documento);
  return l;
}

/** Relatório: período (de/até, pela data em que foi anexado), situação e operador. */
export async function listarComprovantes(f: { status?: string; de?: string; ate?: string; operador?: string }): Promise<Comprovante[]> {
  exigirSupervisor();
  await atualizarSituacoes(true).catch(() => undefined);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const de = lerData(txt(f?.de)) ?? new Date(hoje.getTime() - 29 * 86400000);
  const ate = lerData(txt(f?.ate)) ?? hoje;
  if (ate < de) throw new Error('A data final é antes da inicial.');
  const prm: Record<string, unknown> = { de, ate: new Date(ate.getTime() + 86400000) };
  let where = 'C.CriadoEm >= @de AND C.CriadoEm < @ate';
  const st = txt(f?.status).toUpperCase();
  if (st && st !== 'TODOS') { where += ' AND C.Status = @st'; prm.st = st; }
  if (txt(f?.operador)) { where += ' AND UPPER(LTRIM(RTRIM(C.Usuario))) = UPPER(@op)'; prm.op = txt(f?.operador); }
  const proprios = await linhas(where, prm);
  // PIX do sistema e boletos do retorno do banco entram sozinhos (só nas situações que eles têm)
  if (st && !['TODOS', 'AGUARDANDO', 'BAIXADO'].includes(st)) return comEmpresa(proprios);
  const auto = (await automaticos(de, new Date(ate.getTime() + 86400000)).catch(() => []))
    .filter((x) => (!st || st === 'TODOS' || x.status === st) && (!txt(f?.operador) || x.usuario.toUpperCase() === txt(f?.operador).toUpperCase()));
  return comEmpresa([...proprios, ...auto].sort((a, b) => dataHora(b.criadoEm) - dataHora(a.criadoEm)));
}

const dataHora = (br: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(br); return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0)).getTime() : 0; };

/** PIX gerados pelo sistema e pagos + boletos pagos no retorno do banco, no formato da lista. */
async function automaticos(de: Date, ateExcl: Date): Promise<Comprovante[]> {
  const dias = Math.max(1, Math.ceil((Date.now() - de.getTime()) / 86400000) + 1);
  const [pix, ret] = await Promise.all([listarPix(dias).catch(() => []), listarRetorno(dias).catch(() => [])]);
  const noPeriodo = (br: string) => { const t = dataHora(br); return t >= de.getTime() && t < ateExcl.getTime(); };
  const base = { obs: '', nomeArquivo: '', tipo: '', tamanho: 0, limite: '', conferidoPor: '', conferidoEm: '', motivo: '', identificacao: '' };
  const out: Comprovante[] = [];
  for (const p of pix) {
    if (!p.pagoEm || !noPeriodo(p.pagoEm)) continue;
    const aberto = p.docsAbertos > 0;
    out.push({ ...base, id: -1, codigo: p.codigo, cliente: p.cliente, valor: p.valorPago || p.valor, dataPagamento: p.pagoEm.slice(0, 10),
      usuario: p.usuario || 'PIX', criadoEm: p.pagoEm, status: aberto ? 'AGUARDANDO' : 'BAIXADO', conferidoPor: aberto ? '' : 'ERP',
      documentos: p.documentos.map((d) => ({ documento: d, valor: null, aberto })), origem: 'PIX', meio: 'PIX', identificacao: p.txid,
      obs: p.pagador ? `Pagador: ${p.pagador}` : '' });
  }
  for (const r of ret) {
    if (r.situacao === 'NAO_ENCONTRADO' || !noPeriodo(r.importadoEm)) continue;
    const aberto = r.situacao === 'FALTA_BAIXAR';
    out.push({ ...base, id: -1, origemId: r.id, codigo: r.codigo, cliente: r.cliente, valor: r.valorPago, dataPagamento: r.dataPagamento,
      usuario: 'Retorno do banco', criadoEm: r.importadoEm, status: aberto ? 'AGUARDANDO' : 'BAIXADO', conferidoPor: aberto ? '' : 'ERP',
      documentos: [{ documento: r.documento, valor: r.valorPago, aberto, original: r.valorTitulo, juros: r.valorPago > r.valorTitulo ? Math.round((r.valorPago - r.valorTitulo) * 100) / 100 : 0, multa: null }], origem: 'RETORNO', meio: 'BOLETO', identificacao: `${r.arquivo} · nosso nº ${r.nossoNumero}` });
  }
  return out;
}

/** Total pago e ainda sem baixa (card Meta do mês): comprovantes e extrato aguardando + PIX e retorno do banco sem baixa (30 dias).
 *  Com a baixa, vira recebido; e recuperado se foi pago em atraso depois de uma cobrança de operador. */
export async function totalAguardandoBaixa(): Promise<{ valor: number; qtd: number }> {
  await atualizarSituacoes().catch(() => undefined);
  const r = await consultar<{ N: number; V: number }>(`SELECT COUNT(*) AS N, SUM(ISNULL(Valor, 0)) AS V FROM dbo.Cob_Comprovante WHERE Status = 'AGUARDANDO'`).catch(() => []);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const auto = (await automaticos(new Date(hoje.getTime() - 29 * 86400000), new Date(hoje.getTime() + 86400000)).catch(() => [])).filter((x) => x.status === 'AGUARDANDO');
  return { qtd: num(r[0]?.N) + auto.length, valor: Math.round((num(r[0]?.V) + auto.reduce((a, x) => a + (x.valor ?? 0), 0)) * 100) / 100 };
}

/** Recado para o operador que lançou (aprovação/recusa). */
async function avisarOperador(usuario: string, texto: string): Promise<void> {
  const u = txt(usuario);
  if (!u) return;
  const s = sessaoAtual();
  const g = await consultar<{ G: number | null }>('SELECT ISNULL(MAX(Grupo), 0) + 1 AS G FROM dbo.Cob_Recado').catch(() => []);
  await executar('INSERT INTO dbo.Cob_Recado (Grupo, De, Para, Texto, Urgente, CriadoEm) VALUES (@g, @de, @p, @t, 0, GETDATE())', { g: g[0]?.G ?? 1, de: s?.nome?.trim() || 'SUPERVISOR', p: u, t: texto.slice(0, 600) }).catch(() => undefined);
}

/** Isenções/descontos acima do limite esperando o supervisor aprovar. */
export async function contarParaAprovar(): Promise<number> {
  exigirSessao();
  const r = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Comprovante WHERE Aprovar = 1 AND Status = 'AGUARDANDO'`).catch(() => []);
  return num(r[0]?.N);
}

/** Operadores com 2 ou mais lançamentos no mês que não viraram baixa (sem baixa no prazo ou recusados). */
export async function operadoresSemBaixa(): Promise<{ operador: string; qtd: number; valor: number }[]> {
  exigirSessao();
  const r = await consultar<{ Usuario: string; N: number; V: number | null }>(`
    SELECT Usuario, COUNT(*) AS N, SUM(ISNULL(Valor, 0)) AS V FROM dbo.Cob_Comprovante
    WHERE Status IN ('SEM_BAIXA', 'COBRAR') AND CriadoEm >= DATEFROMPARTS(YEAR(GETDATE()), MONTH(GETDATE()), 1)
    GROUP BY Usuario HAVING COUNT(*) >= 2 ORDER BY COUNT(*) DESC`).catch(() => []);
  return r.map((x) => ({ operador: txt(x.Usuario), qtd: num(x.N), valor: num(x.V) }));
}

/** Títulos com pagamento parcial lançado e ainda sem baixa (selo no painel do operador). */
export async function docsParciais(): Promise<Map<string, string>> {
  const r = await consultar<{ Documento: string; Valor: number | null; DataPagamento: Date | null; CriadoEm: Date; N: number; Saldo: number | null; Pago: number | null }>(`
    SELECT D.Documento, C.Valor, C.DataPagamento, C.CriadoEm, D.Saldo, ISNULL(D.PagoJuros, 0) + ISNULL(D.PagoMulta, 0) + ISNULL(D.PagoPrincipal, 0) AS Pago, (SELECT COUNT(*) FROM dbo.Cob_ComprovanteDoc X WHERE X.IdComprovante = C.Id) AS N
    FROM dbo.Cob_Comprovante C INNER JOIN dbo.Cob_ComprovanteDoc D ON D.IdComprovante = C.Id
    WHERE C.Status IN ('AGUARDANDO', 'SEM_BAIXA') AND ISNULL(C.Parcial, 0) = 1`).catch(() => []);
  const m = new Map<string, string>();
  for (const x of r) {
    const k = txt(x.Documento).toUpperCase();
    const t = x.Saldo !== null && x.Saldo !== undefined
      ? `recebeu ${moeda(num(x.Pago))} em ${fmtData(new Date(x.DataPagamento ?? x.CriadoEm))} · saldo ${moeda(num(x.Saldo))} + juros novos`
      : `recebeu ${moeda(num(x.Valor))}${num(x.N) > 1 ? ` (em ${num(x.N)} títulos)` : ''} em ${fmtData(new Date(x.DataPagamento ?? x.CriadoEm))}`;
    m.set(k, m.has(k) ? `${m.get(k)}; ${t}` : t);
  }
  return m;
}

/** Pagamentos "conferido no extrato" acima do valor, esperando o supervisor confirmar (alerta da Visão do dia). */
export async function contarParaConfirmar(): Promise<number> {
  exigirSessao();
  const r = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Comprovante WHERE Conferir = 1 AND ConciliadoEm IS NULL AND Status IN ('AGUARDANDO', 'SEM_BAIXA')`).catch(() => []);
  return num(r[0]?.N);
}

/** Pendências do "Já pagou" para a Visão do dia: lançados pelos operadores que o supervisor ainda não confirmou
 *  (inclui os conciliados no extrato sem confirmação) e confirmados que esperam a baixa em "Baixar contas a receber". */
export async function pendenciasPagamento(): Promise<{ aConfirmar: number; valorConfirmar: number; paraBaixar: number; valorBaixar: number }> {
  exigirSessao();
  await atualizarSituacoes().catch(() => undefined);
  const r = await consultar<{ AC: number; VC: number | null; PB: number; VB: number | null }>(`
    SELECT SUM(CASE WHEN ConfirmadoEm IS NULL THEN 1 ELSE 0 END) AS AC,
           SUM(CASE WHEN ConfirmadoEm IS NULL THEN ISNULL(Valor, 0) ELSE 0 END) AS VC,
           SUM(CASE WHEN ConfirmadoEm IS NOT NULL AND Status = 'AGUARDANDO' THEN 1 ELSE 0 END) AS PB,
           SUM(CASE WHEN ConfirmadoEm IS NOT NULL AND Status = 'AGUARDANDO' THEN ISNULL(Valor, 0) ELSE 0 END) AS VB
    FROM dbo.Cob_Comprovante
    WHERE Status IN ('AGUARDANDO', 'SEM_BAIXA') AND ISNULL(Aprovar, 0) = 0`).catch(() => []);
  return { aConfirmar: num(r[0]?.AC), valorConfirmar: num(r[0]?.VC), paraBaixar: num(r[0]?.PB), valorBaixar: num(r[0]?.VB) };
}

/** Quantos passaram do prazo sem baixa (alerta da Visão do dia). */
export async function contarSemBaixa(): Promise<number> {
  exigirSessao();
  await atualizarSituacoes().catch(() => undefined);
  const r = await consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_Comprovante WHERE Status = 'SEM_BAIXA' AND ConferidoEm IS NULL`).catch(() => []);
  return num(r[0]?.N);
}

export async function arquivoComprovante(id: number): Promise<{ nome: string; tipo: string; base64: string }> {
  exigirSessao();
  const r = await consultar<{ Arquivo: Buffer; NomeArquivo: string; Tipo: string }>('SELECT Arquivo, NomeArquivo, Tipo FROM dbo.Cob_Comprovante WHERE Id = @id', { id: Number(id) });
  if (!r[0]) throw new Error('Comprovante não encontrado.');
  if (!r[0].Arquivo && !txt(r[0].NomeArquivo)) throw new Error('Este pagamento foi conferido no extrato: não tem arquivo de comprovante.');
  if (!r[0].Arquivo || !Buffer.from(r[0].Arquivo).length) throw new Error('O arquivo deste comprovante já foi apagado pelo prazo de guarda (Privacidade/LGPD). O registro, os títulos e o valor continuam aqui.');
  return { nome: txt(r[0].NomeArquivo) || `comprovante-${id}`, tipo: txt(r[0].Tipo), base64: Buffer.from(r[0].Arquivo).toString('base64') };
}

/** COBRAR: volta a cobrar (comprovante recusado) · PRAZO: espera mais N dias · CIENTE: supervisor viu o "sem baixa" · EXCLUIR. */
export async function acaoComprovante(id: number, acao: string, motivo: string, dias?: number): Promise<string> {
  const s = exigirSessao();
  const r = await consultar<{ Usuario: string; CriadoEm: Date; Status: string; CodCliente: string }>('SELECT Usuario, CriadoEm, Status, CodCliente FROM dbo.Cob_Comprovante WHERE Id = @id', { id: Number(id) });
  if (!r[0]) throw new Error('Comprovante não encontrado.');
  const supervisor = !!sessaoAtual()?.ehSupervisor;
  const proprioHoje = txt(r[0].Usuario).toUpperCase() === s.nome.trim().toUpperCase() && fmtData(new Date(r[0].CriadoEm)) === fmtData(new Date());
  const a = txt(acao).toUpperCase();
  if (a === 'EXCLUIR') {
    if (!supervisor && !proprioHoje) throw new Error('Só o supervisor pode excluir (o operador pode excluir o que ele mesmo anexou hoje).');
    await executar('DELETE FROM dbo.Cob_ComprovanteDoc WHERE IdComprovante = @id; DELETE FROM dbo.Cob_Comprovante WHERE Id = @id', { id: Number(id) });
    void auditar('COMPROVANTE_EXCLUIDO', `Comprovante ${id} do cliente ${r[0].CodCliente}`, true, '', s.nome);
    return 'Comprovante excluído: os títulos voltam a ser cobrados.';
  }
  exigirSupervisor();
  if (a === 'COBRAR') {
    await executar(`UPDATE dbo.Cob_Comprovante SET Status = 'COBRAR', ConferidoPor = @u, ConferidoEm = GETDATE(), Motivo = @m WHERE Id = @id`, { u: s.nome.trim(), m: txt(motivo).slice(0, 300) || null, id: Number(id) });
    void auditar('COMPROVANTE_RECUSADO', `Comprovante ${id} do cliente ${r[0].CodCliente}: ${txt(motivo)}`, true, '', s.nome);
    void avisarOperador(r[0].Usuario, `Recusado pelo supervisor: o pagamento lançado do cliente ${r[0].CodCliente}${txt(motivo) ? ` (${txt(motivo)})` : ''}. Os títulos voltaram a ser cobrados.`);
    return 'Pronto: os títulos voltam a ser cobrados.';
  }
  if (a === 'PRAZO') {
    const n = Math.min(30, Math.max(1, Math.round(num(dias) || 2)));
    await executar(`UPDATE dbo.Cob_Comprovante SET Status = 'AGUARDANDO', LimiteEm = DATEADD(day, @n, CAST(GETDATE() AS DATE)), ConferidoPor = NULL, ConferidoEm = NULL WHERE Id = @id`, { n, id: Number(id) });
    return `Prazo estendido: os títulos ficam sem cobrança por mais ${n} dia(s).`;
  }
  if (a === 'APROVAR') {
    await executar(`UPDATE dbo.Cob_Comprovante SET Aprovar = 0, AutorizadoPor = @u WHERE Id = @id`, { u: s.nome.trim(), id: Number(id) });
    void auditar('ISENCAO AUTORIZADA', `Lançamento ${id} do cliente ${r[0].CodCliente} aprovado`, true, '', s.nome);
    void avisarOperador(r[0].Usuario, `Aprovado: a isenção/desconto do pagamento do cliente ${r[0].CodCliente}. Os títulos saíram da cobrança, aguardando a baixa no ERP.`);
    return 'Aprovado: os títulos saem da cobrança e aguardam a baixa no ERP.';
  }
  if (a === 'CONFIRMAR') {
    // confirmado: sai do prazo de espera e não volta mais para a cobrança; fica só esperando a baixa no ERP
    if (!['AGUARDANDO', 'SEM_BAIXA'].includes(txt(r[0].Status))) throw new Error('Só dá para confirmar um pagamento que ainda está esperando a baixa.');
    await executar(`UPDATE dbo.Cob_Comprovante SET Conferir = 0, ConciliadoCom = ISNULL(ConciliadoCom, @c), ConfirmadoEm = GETDATE(), ConfirmadoPor = @u,
      Status = 'AGUARDANDO', ConferidoPor = CASE WHEN Status = 'SEM_BAIXA' THEN NULL ELSE ConferidoPor END, ConferidoEm = CASE WHEN Status = 'SEM_BAIXA' THEN NULL ELSE ConferidoEm END
      WHERE Id = @id`, { c: `confirmado por ${s.nome.trim()} em ${fmtDataHora(new Date())}`, u: s.nome.trim(), id: Number(id) });
    void auditar('PAGAMENTO_CONFIRMADO', `Lançamento ${id} do cliente ${r[0].CodCliente}`, true, '', s.nome);
    return 'Pagamento confirmado: os títulos não voltam mais para a cobrança. Falta só a baixa no ERP.';
  }
  if (a === 'CIENTE') {
    await executar(`UPDATE dbo.Cob_Comprovante SET ConferidoPor = @u, ConferidoEm = GETDATE() WHERE Id = @id`, { u: s.nome.trim(), id: Number(id) });
    return 'Marcado como visto.';
  }
  throw new Error('Ação inválida.');
}

// ============================================================ conciliação com o extrato do banco (OFX)
interface CreditoOfx { fitId: string; data: Date; valor: number; descricao: string; conta: string }

/** Lê os lançamentos de um arquivo OFX (SGML antigo ou XML). Só os créditos (valor positivo) interessam. */
export function lerOfx(conteudo: string): CreditoOfx[] {
  const conta = (/<ACCTID>([^<\r\n]+)/i.exec(conteudo)?.[1] ?? '').trim();
  const out: CreditoOfx[] = [];
  const blocos = conteudo.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) ?? [];
  const campo = (b: string, t: string) => (new RegExp(`<${t}>([^<\\r\\n]*)`, 'i').exec(b)?.[1] ?? '').trim();
  for (const b of blocos) {
    const valor = Number(campo(b, 'TRNAMT').replace(',', '.'));
    const dt = campo(b, 'DTPOSTED');
    if (!Number.isFinite(valor) || valor <= 0 || !/^\d{8}/.test(dt)) continue;
    const data = new Date(+dt.slice(0, 4), +dt.slice(4, 6) - 1, +dt.slice(6, 8));
    const fitId = campo(b, 'FITID') || `${dt.slice(0, 8)}-${valor.toFixed(2)}-${campo(b, 'CHECKNUM')}-${campo(b, 'MEMO').slice(0, 30)}`;
    out.push({ fitId: fitId.slice(0, 120), data, valor: Math.round(valor * 100) / 100, descricao: [campo(b, 'NAME'), campo(b, 'MEMO')].filter(Boolean).join(' · ').slice(0, 300), conta });
  }
  return out;
}

/** Importa o extrato (OFX) e liga cada crédito a um pagamento lançado (comprovante ou conferido no extrato)
 *  de mesmo valor, pago até 3 dias antes ou depois. Só liga quando há um único par possível. */
export async function importarExtrato(nomeArquivo: string, conteudo: string): Promise<{ lidos: number; novos: number; conciliados: number; semPar: { data: string; valor: number; descricao: string }[] }> {
  const s = exigirSupervisor();
  const creditos = lerOfx(String(conteudo ?? ''));
  if (!creditos.length) throw new Error('Nenhum crédito encontrado no arquivo. Baixe o extrato no formato OFX (Money/Quicken) no internet banking.');
  let novos = 0;
  for (const c of creditos) {
    const r = await consultar<{ N: number }>(`IF NOT EXISTS (SELECT 1 FROM dbo.Cob_ExtratoBanco WHERE FitId = @f AND Data = @d AND Valor = @v)
      BEGIN INSERT INTO dbo.Cob_ExtratoBanco (FitId, Conta, Data, Valor, Descricao, Arquivo, ImportadoEm, Usuario) VALUES (@f, @c, @d, @v, @t, @a, GETDATE(), @u); SELECT 1 AS N; END
      ELSE SELECT 0 AS N`, { f: c.fitId, c: c.conta || null, d: c.data, v: c.valor, t: c.descricao || null, a: txt(nomeArquivo).slice(0, 200), u: s.nome.trim() });
    novos += num(r[0]?.N);
  }
  const conciliados = await conciliar();
  const sem = await consultar<{ Data: Date; Valor: number; Descricao: string | null }>(`
    SELECT TOP 50 Data, Valor, Descricao FROM dbo.Cob_ExtratoBanco WHERE IdComprovante IS NULL AND Data >= DATEADD(day, -15, CAST(GETDATE() AS DATE)) ORDER BY Data DESC, Valor DESC`);
  void auditar('EXTRATO_IMPORTADO', `${txt(nomeArquivo)}: ${creditos.length} crédito(s), ${novos} novo(s), ${conciliados} conciliado(s)`, true, '', s.nome);
  return { lidos: creditos.length, novos, conciliados, semPar: sem.map((x) => ({ data: fmtData(new Date(x.Data)), valor: num(x.Valor), descricao: txt(x.Descricao) })) };
}

/** Liga créditos do extrato ainda sem par aos lançamentos ainda não conciliados. */
async function conciliar(): Promise<number> {
  const creds = await consultar<{ Id: number; Data: Date; Valor: number; Descricao: string | null }>(`SELECT Id, Data, Valor, Descricao FROM dbo.Cob_ExtratoBanco WHERE IdComprovante IS NULL AND Data >= DATEADD(day, -60, CAST(GETDATE() AS DATE))`);
  const lanc = await consultar<{ Id: number; Valor: number | null; DataPagamento: Date | null; CriadoEm: Date }>(`
    SELECT Id, Valor, DataPagamento, CriadoEm FROM dbo.Cob_Comprovante WHERE ConciliadoEm IS NULL AND Valor IS NOT NULL AND Status IN ('AGUARDANDO', 'SEM_BAIXA', 'BAIXADO') AND CriadoEm >= DATEADD(day, -60, GETDATE())`);
  const usados = new Set<number>();
  let n = 0;
  for (const c of creds) {
    const dc = new Date(c.Data).getTime();
    const pares = lanc.filter((l) => !usados.has(l.Id) && Math.abs(num(l.Valor) - num(c.Valor)) <= 0.01
      && Math.abs(new Date(l.DataPagamento ?? l.CriadoEm).setHours(0, 0, 0, 0) - dc) <= 3 * 86400000);
    if (pares.length !== 1) continue;   // nenhum ou mais de um candidato: fica para olhar
    const l = pares[0];
    usados.add(l.Id);
    await executar(`UPDATE dbo.Cob_ExtratoBanco SET IdComprovante = @l WHERE Id = @c;
      UPDATE dbo.Cob_Comprovante SET ConciliadoEm = GETDATE(), ConciliadoCom = @t, Conferir = 0 WHERE Id = @l`,
      { l: l.Id, c: c.Id, t: `extrato ${fmtData(new Date(c.Data))} · ${moeda(num(c.Valor))}${c.Descricao ? ` · ${txt(c.Descricao).slice(0, 200)}` : ''}` });
    n++;
  }
  return n;
}

export interface CreditoExtrato { id: number; data: string; valor: number; descricao: string; arquivo: string;
  candidatos: { id: number; cliente: string; valor: number; data: string; usuario: string; forma: string }[] }

/** Créditos do extrato ainda sem lançamento ligado (últimos N dias), cada um com os lançamentos que podem ser dele. */
export async function creditosSemPar(dias = 60): Promise<CreditoExtrato[]> {
  exigirSupervisor();
  const d = Math.min(180, Math.max(1, Math.round(num(dias) || 60)));
  const creds = await consultar<{ Id: number; Data: Date; Valor: number; Descricao: string | null; Arquivo: string | null }>(`
    SELECT TOP 500 Id, Data, Valor, Descricao, Arquivo FROM dbo.Cob_ExtratoBanco WHERE IdComprovante IS NULL AND Data >= DATEADD(day, -@d, CAST(GETDATE() AS DATE)) ORDER BY Data DESC, Valor DESC`, { d });
  const lanc = await consultar<{ Id: number; Cliente: string | null; CodCliente: string; Valor: number | null; DataPagamento: Date | null; CriadoEm: Date; Usuario: string; Forma: string | null }>(`
    SELECT Id, Cliente, CodCliente, Valor, DataPagamento, CriadoEm, Usuario, Forma FROM dbo.Cob_Comprovante
    WHERE ConciliadoEm IS NULL AND Valor IS NOT NULL AND Status <> 'COBRAR' AND CriadoEm >= DATEADD(day, -@d - 10, GETDATE())`, { d });
  return creds.map((c) => {
    const dc = new Date(c.Data).getTime();
    const cand = lanc.filter((l) => Math.abs(num(l.Valor) - num(c.Valor)) <= Math.max(0.01, num(c.Valor) * 0.02)
      && Math.abs(new Date(l.DataPagamento ?? l.CriadoEm).setHours(0, 0, 0, 0) - dc) <= 10 * 86400000)
      .sort((a, b) => Math.abs(num(a.Valor) - num(c.Valor)) - Math.abs(num(b.Valor) - num(c.Valor)))
      .slice(0, 10);
    return { id: c.Id, data: fmtData(new Date(c.Data)), valor: num(c.Valor), descricao: txt(c.Descricao), arquivo: txt(c.Arquivo),
      candidatos: cand.map((l) => ({ id: l.Id, cliente: `${txt(l.CodCliente)} · ${txt(l.Cliente)}`, valor: num(l.Valor), data: fmtData(new Date(l.DataPagamento ?? l.CriadoEm)), usuario: txt(l.Usuario), forma: txt(l.Forma) === 'EXTRATO' ? 'extrato' : 'comprovante' })) };
  });
}

/** Liga à mão um crédito do extrato a um lançamento (quando o automático não conseguiu decidir). */
export async function ligarCredito(idCredito: number, idComprovante: number): Promise<string> {
  const s = exigirSupervisor();
  const c = await consultar<{ Data: Date; Valor: number; Descricao: string | null; IdComprovante: number | null }>('SELECT Data, Valor, Descricao, IdComprovante FROM dbo.Cob_ExtratoBanco WHERE Id = @i', { i: Number(idCredito) });
  if (!c[0]) throw new Error('Crédito não encontrado.');
  if (c[0].IdComprovante) throw new Error('Este crédito já está ligado a um lançamento.');
  const l = await consultar<{ CodCliente: string; ConciliadoEm: Date | null }>('SELECT CodCliente, ConciliadoEm FROM dbo.Cob_Comprovante WHERE Id = @i', { i: Number(idComprovante) });
  if (!l[0]) throw new Error('Lançamento não encontrado.');
  if (l[0].ConciliadoEm) throw new Error('Este lançamento já está conciliado com outro crédito.');
  await executar(`UPDATE dbo.Cob_ExtratoBanco SET IdComprovante = @l WHERE Id = @c;
    UPDATE dbo.Cob_Comprovante SET ConciliadoEm = GETDATE(), ConciliadoCom = @t, Conferir = 0 WHERE Id = @l`,
    { l: Number(idComprovante), c: Number(idCredito), t: `extrato ${fmtData(new Date(c[0].Data))} · ${moeda(num(c[0].Valor))}${c[0].Descricao ? ` · ${txt(c[0].Descricao).slice(0, 150)}` : ''} (ligado por ${s.nome.trim()})` });
  void auditar('EXTRATO_LIGADO', `Crédito ${idCredito} (${moeda(num(c[0].Valor))}) ligado ao lançamento ${idComprovante} do cliente ${l[0].CodCliente}`, true, '', s.nome);
  return 'Crédito ligado: o lançamento ficou conciliado.';
}
