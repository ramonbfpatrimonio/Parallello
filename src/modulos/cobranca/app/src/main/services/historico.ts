// ============================================================
// REGISTRO DE OCORRÊNCIA, HISTÓRICO, LOG DE LIGAÇÕES E PROTESTO
// (SalvarHistorico, GravarRegistroNoExcel, GravarLogLigacao,
//  GravarWhatsAppNoExcel, GravarEmailNoExcel, ProtestarTitulo)
// ============================================================
import { consultar, executar, transacao } from '../db';
import type { EdicaoRegistro, LinhaHistorico, RegistroOcorrencia } from '../../shared/types';
import {
  dataSemHora, codPadrao, codResultado, fmtData, fmtDataHora, lerData, normalizarHora, validarRegistro,
} from '../core/regras';
import { exigirSessao } from './usuarios';
import { clienteNaTarefaDe, concluirTarefasAutomatico } from './tarefas';
import { gruposSituacao, statusLigacaoCadastro } from './cadastros';
import { grupoDaSituacao } from '../core/painel';
import { docsEmAcordoAtivo } from './acordos';
import { marcarProtestado } from '../erp';
import { auditar } from './auditoria';
import { SQL_MUDA_DONO } from '../core/agenda';

export async function registrarOcorrencia(r: RegistroOcorrencia): Promise<string> {
  const s = exigirSessao();
  const erro = validarRegistro(r.observacao, r.situacao);
  if (erro) throw new Error(erro.mensagem);
  if (!r.viaAcordo && grupoDaSituacao(r.situacao, await gruposSituacao()) === 'ACORDO'
      && !(await docsEmAcordoAtivo(r.codigo)).has(String(r.documento ?? '').trim().toUpperCase())) {
    throw new Error(`A situação "${r.situacao}" é de acordo. Para fechar acordo use o botão "Simular acordo", que calcula as parcelas e grava o acordo.`);
  }

  const cod = codPadrao(r.codigo);
  const doc = String(r.documento ?? '').trim();
  if (!cod || !doc) throw new Error('Cliente ou documento não informado.');

  const proxima = String(r.proxima ?? '').toUpperCase() === 'NÃO' ? 'NÃO' : String(r.proxima ?? '').toUpperCase() === 'SIM' ? 'SIM' : '';
  let dataPrev: Date | null = null;
  let horaPrev = '';
  if (proxima !== 'NÃO') {
    if (r.dataPrevista.trim()) {
      dataPrev = lerData(r.dataPrevista);
      if (!dataPrev) throw new Error('Data prevista inválida. Use dd/mm/aaaa.');
    }
    if (r.horaPrevista.trim()) {
      horaPrev = normalizarHora(r.horaPrevista);
      if (!horaPrev) throw new Error('Hora prevista inválida. Use hh:mm.');
    }
  }
  if (proxima === 'SIM' && !dataPrev) throw new Error('Informe a data da próxima cobrança.');
  const proximaFinal = proxima || (dataPrev ? 'SIM' : '');
  // vencimento do título: dois títulos podem ter o mesmo número de documento
  const venc = /^\d{4}-\d{2}-\d{2}$/.test(String(r.vencimento ?? '')) ? new Date(`${r.vencimento}T00:00:00`) : null;
  const filtroVenc = venc ? 'AND (Vencimento IS NULL OR Vencimento = @venc)' : '';

  // O mesmo documento pode ser registrado várias vezes no dia (ex.: ligou de manhã e
  // o cliente pediu retorno à tarde). Só bloqueia o registro idêntico gravado há
  // menos de 2 minutos, que normalmente é um clique duplo no botão Salvar.
  const repetido = await consultar<{ n: number }>(`
    SELECT COUNT(*) AS n FROM dbo.Cob_Historico
    WHERE Tipo = 'REGISTRO' AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc)
      AND UPPER(ISNULL(Observacao, '')) = UPPER(@obs) AND DataHora >= DATEADD(MINUTE, -2, GETDATE())
      ${venc ? 'AND (Vencimento IS NULL OR Vencimento = @venc)' : ''}`,
  { cod, doc, obs: r.observacao.toUpperCase(), venc });
  if ((repetido[0]?.n ?? 0) > 0) {
    throw new Error('Este mesmo registro acabou de ser gravado (menos de 2 minutos atrás). Confira o histórico antes de gravar de novo.');
  }

  const usuario = s.nome;

  // Ligação feita por agendamento: o último registro deste documento marcou a
  // próxima cobrança para hoje (ou para um dia anterior que ficou pendente).
  const agenda = await consultar<{ DataPrevista: Date | null; HoraPrevista: string | null }>(`
    SELECT TOP 1 DataPrevista, HoraPrevista FROM dbo.Cob_Historico
    WHERE Tipo IN ('REGISTRO', 'AGENDA') AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc) ${filtroVenc}
    ORDER BY Id DESC`, { cod, doc, venc });
  let origem: string | null = null;
  const ag = agenda[0];
  // título agendado: só registra no dia, pelo botão "Agendados para hoje" (acordo pode sempre)
  if (ag?.DataPrevista && !r.ignorarAgenda) {
    const dia = dataSemHora(new Date(ag.DataPrevista)).getTime();
    const hoje = dataSemHora(new Date()).getTime();
    const hora = String(ag.HoraPrevista ?? '').trim();
    if (dia > hoje) {
      throw new Error(`O título ${doc} está agendado para ${fmtData(new Date(ag.DataPrevista))}${hora ? ` às ${hora}` : ''}. Ele só pode ser registrado nesse dia, pelo botão "Agendados para hoje" (ou "Promessas para hoje", se for promessa).`);
    }
    if (dia === hoje && !r.viaAgendados && !(r.viaTarefa && await clienteNaTarefaDe(cod, s.nome))) {
      // o agendamento é de quem o marcou: só ele vê o título no "Agendados para hoje"
      const quem = (await consultar<{ Usuario: string | null }>(`
        SELECT TOP 1 Usuario FROM dbo.Cob_Historico
        WHERE ${SQL_MUDA_DONO('Cob_Historico')}
          AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc) ${filtroVenc}
        ORDER BY Id DESC`, { cod, doc, venc }))[0]?.Usuario?.trim() ?? '';
      const outro = !!quem && quem.toUpperCase() !== s.nome.trim().toUpperCase();
      throw new Error(outro
        ? `O título ${doc} está agendado para hoje${hora ? ` às ${hora}` : ''} por ${quem}. O agendamento é de ${quem}: ele registra pelo botão "Agendados para hoje".`
        : `O título ${doc} está agendado para hoje${hora ? ` às ${hora}` : ''}. Registre pelo botão "Agendados para hoje" (ou "Promessas para hoje", se for promessa).`);
    }
  }
  if (ag?.DataPrevista && new Date(ag.DataPrevista) <= new Date()) {
    const hora = String(ag.HoraPrevista ?? '').trim();
    origem = `AGENDAMENTO ${fmtData(new Date(ag.DataPrevista))}${hora ? ` ${hora}` : ''}`;
  }

  await transacao(async (tx) => {
    // histórico do sistema (a tabela HistoricoCobrancas do ERP não é mais alterada)
    await tx.executar(`
      INSERT INTO dbo.Cob_Historico
        (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, ResultadoContato, Proxima,
         DataPrevista, HoraPrevista, Situacao, Usuario, Tipo, Origem, Vencimento)
      VALUES (GETDATE(), @cod, @nome, @doc, @valor, @vend, @parc, @obs, @res, @prox, @dprev, @hprev, @sit, @usuario, 'REGISTRO', @origem, @venc)`,
    {
      cod, nome: r.nome, doc, valor: r.valor, vend: r.vendedor, parc: r.parcela, obs: r.observacao.toUpperCase(),
      res: r.resultadoContato, prox: proximaFinal, dprev: dataPrev, hprev: horaPrev, sit: r.situacao, usuario, origem, venc,
    });

    // log de ligações (só resultados que contam como ligação)
    const status = r.semLigacao ? null : r.viaAcordo && r.ligacaoAcordo
      ? (r.ligacaoAcordo === 'ATENDIDA' ? 'ATENDIDA' as const : r.ligacaoAcordo === 'NAO_ATENDIDA' ? 'NÃO ATENDIDA' as const : null)
      : await statusLigacaoCadastro(r.resultadoContato);
    if (status) {
      const res = r.resultadoContato.replace(/ /g, ' ').trim();
      await tx.executar(`
        INSERT INTO dbo.Cob_LogLigacoes (DataHora, Operador, CodCliente, Cliente, Documento, Valor, CodResultado, Resultado, Status, Observacao)
        VALUES (GETDATE(), @usuario, @cod, @nome, @doc, @valor, @codRes, @res, @status, @obs)`,
      { usuario, cod, nome: r.nome, doc, valor: r.valor, codRes: codResultado(res), res: res.slice(2).replace(/^\s*-\s*/, '').trim(), status, obs: r.observacao });
    }
  });

  try { await concluirTarefasAutomatico(); } catch { /* não impede o registro */ }
  return origem
    ? 'Histórico gravado como ligação de reagendamento.'
    : 'Histórico gravado no sistema de cobrança.';
}

/** Um registro igual em vários títulos do mesmo cliente (um lançamento no histórico para cada título). */
export async function registrarVarios(base: RegistroOcorrencia, titulos: { documento: string; valor: string; vendedor: string; parcela: string; vencimento?: string }[]): Promise<string> {
  exigirSessao();
  if (!titulos.length) throw new Error('Nenhum título escolhido.');
  const erros: string[] = [];
  let ok = 0, reag = 0;
  for (const t of titulos) {
    try {
      // uma ligação só: os títulos foram cobrados na mesma conversa
      const r = await registrarOcorrencia({ ...base, documento: t.documento, valor: t.valor, vendedor: t.vendedor, parcela: t.parcela, vencimento: t.vencimento, semLigacao: ok > 0 });
      ok++;
      if (r.includes('reagendamento')) reag++;
    } catch (e) { erros.push(`${t.documento}: ${(e as Error).message}`); }
  }
  if (!ok) throw new Error(erros.join('\n'));
  return `Registro gravado em ${ok} título(s)${reag ? ` (${reag} vindo(s) de reagendamento)` : ''}.${erros.length ? `\n\nNão gravados:\n${erros.join('\n')}` : ''}`;
}

/** Registra um envio automático (WhatsApp ou e-mail) no histórico. */
export async function gravarEnvio(
  tipo: 'WHATSAPP' | 'EMAIL', cod: string, nome: string, doc: string, valor: string, vendedor: string, parcela: string, obs: string,
): Promise<void> {
  const s = exigirSessao();
  await executar(`
    INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Vendedor, Parcela, Observacao, Situacao, Usuario, Tipo)
    VALUES (GETDATE(), @cod, @nome, @doc, @valor, @vend, @parc, @obs, @sit, @usuario, @tipo)`,
  {
    cod: codPadrao(cod), nome, doc, valor, vend: vendedor, parc: parcela, obs,
    sit: tipo === 'WHATSAPP' ? 'WHATSAPP ENVIADO' : 'E-MAIL ENVIADO', usuario: s.nome, tipo,
  });
}

export async function historicoCliente(codigo: string): Promise<LinhaHistorico[]> {
  const s = exigirSessao();
  const r = await consultar<Record<string, unknown>>(
    'SELECT * FROM dbo.Cob_Historico WHERE CodCliente = @cod ORDER BY DataHora DESC, Id DESC', { cod: codPadrao(codigo) });
  // quais registros dá para corrigir: o último de cada título (o que vale para o agendamento), do próprio usuário
  // e de hoje; o supervisor corrige qualquer um
  const ultimoDoTitulo = new Set<number>();
  const vistos = new Set<string>();
  for (const l of r) {
    const tipo = String(l.Tipo ?? '');
    if (tipo !== 'REGISTRO' && tipo !== 'AGENDA') continue;
    const k = `${String(l.Documento ?? '').trim().toUpperCase()}|${l.Vencimento ? new Date(l.Vencimento as Date).toISOString().slice(0, 10) : ''}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    if (tipo === 'REGISTRO') ultimoDoTitulo.add(Number(l.Id));
  }
  const hoje = dataSemHora(new Date()).getTime();
  const podeEditar = (l: Record<string, unknown>) => ultimoDoTitulo.has(Number(l.Id)) && (s.ehSupervisor
    || (String(l.Usuario ?? '').trim().toUpperCase() === s.nome.trim().toUpperCase() && !!l.DataHora && dataSemHora(new Date(l.DataHora as Date)).getTime() === hoje));
  // respostas do cliente no WhatsApp entram no histórico (tipo RESPOSTA)
  const w = await consultar<Record<string, unknown>>(
    'SELECT TOP 200 Id, DataHora, CodCliente, Cliente, Texto, Telefone, Lida FROM dbo.Cob_WhatsRecebidas WHERE CodCliente = @cod', { cod: codPadrao(codigo) }).catch(() => []);
  const resp: LinhaHistorico[] = w.map((m) => ({
    id: -Number(m.Id), dataHora: fmtDataHora(new Date(m.DataHora as Date)), codigo: String(m.CodCliente ?? ''), cliente: String(m.Cliente ?? ''),
    documento: '', valor: '', vendedor: '', parcela: '', observacao: String(m.Texto ?? ''), resultado: 'Resposta do cliente no WhatsApp',
    proxima: '', dataPrevista: '', horaPrevista: '', situacao: 'WHATSAPP RECEBIDO', usuario: `CLIENTE (+${String(m.Telefone ?? '')})`, tipo: 'RESPOSTA', origem: '',
  }));
  const ord = (l: LinhaHistorico) => { const [d, h] = l.dataHora.split(' '); const [dd, mm, aa] = (d ?? '').split('/'); return `${aa}${mm}${dd}${h ?? ''}`; };
  return [...r.map((l) => ({ ...paraLinha(l), editavel: podeEditar(l) })), ...resp].sort((a, b) => ord(b).localeCompare(ord(a)));
}

/**
 * Registro que vale para o agendamento de um título (o último dele), para o botão "Editar agendamento" do título.
 * Devolve o motivo quando não dá para editar.
 */
export async function registroDoTitulo(codigo: string, documento: string, vencimento: string): Promise<{ linha: LinhaHistorico | null; motivo: string }> {
  const s = exigirSessao();
  const doc = String(documento ?? '').trim();
  const venc = /^\d{4}-\d{2}-\d{2}/.test(String(vencimento ?? '')) ? String(vencimento).slice(0, 10) : '';
  const l = (await consultar<Record<string, unknown>>(`
    SELECT TOP 1 * FROM dbo.Cob_Historico
    WHERE Tipo IN ('REGISTRO', 'AGENDA') AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc)
      ${venc ? 'AND (Vencimento IS NULL OR CONVERT(date, Vencimento) = CONVERT(date, @venc, 23))' : ''}
    ORDER BY Id DESC`, { cod: codPadrao(codigo), doc, venc }))[0];
  if (!l) return { linha: null, motivo: `O título ${doc} não tem agendamento registrado.` };
  if (String(l.Tipo ?? '') === 'AGENDA') return { linha: null, motivo: `O título ${doc} foi reagendado pela supervisão. Esse agendamento é da supervisão: peça ao supervisor para mudar.` };
  const dono = String(l.Usuario ?? '').trim();
  const doDia = !!l.DataHora && dataSemHora(new Date(l.DataHora as Date)).getTime() === dataSemHora(new Date()).getTime();
  if (!s.ehSupervisor) {
    if (dono.toUpperCase() !== s.nome.trim().toUpperCase()) return { linha: null, motivo: `Este agendamento foi feito por ${dono}: só ele (no mesmo dia) ou o supervisor podem editar.` };
    if (!doDia) return { linha: null, motivo: 'Este agendamento foi registrado em outro dia: só o supervisor pode editar.' };
  }
  return { linha: { ...paraLinha(l), editavel: true }, motivo: '' };
}

export function paraLinha(l: Record<string, unknown>): LinhaHistorico {
  const t = (k: string) => (l[k] === null || l[k] === undefined ? '' : String(l[k]));
  const dh = l.DataHora ? new Date(l.DataHora as Date) : null;
  const dp = l.DataPrevista ? new Date(l.DataPrevista as Date) : null;
  return {
    id: Number(l.Id), dataHora: fmtDataHora(dh), codigo: t('CodCliente'), cliente: t('Cliente'), documento: t('Documento'),
    valor: t('Valor'), vendedor: t('Vendedor'), parcela: t('Parcela'), observacao: t('Observacao'),
    resultado: t('ResultadoContato'), proxima: t('Proxima'), dataPrevista: fmtData(dp), horaPrevista: t('HoraPrevista'),
    situacao: t('Situacao'), usuario: t('Usuario'), tipo: t('Tipo'), origem: t('Origem'),
    editadoPor: t('EditadoPor'), editadoEm: l.EditadoEm ? fmtDataHora(new Date(l.EditadoEm as Date)) : '',
  };
}

/**
 * Corrige um registro de cobrança já gravado: resultado do contato, situação, próxima cobrança (data e hora) e observação.
 * Mudando o resultado, o log de ligações acompanha (taxa de atendimento): atualiza, cria ou apaga a ligação do registro.
 * Regras: só o último registro do título; o operador só o próprio e no mesmo dia; o supervisor qualquer um.
 * Registro feito em vários títulos de uma vez (mesmo usuário, cliente, observação, no mesmo instante) é corrigido junto.
 */
export async function editarRegistro(id: number, e: EdicaoRegistro): Promise<string> {
  const s = exigirSessao();
  const atual = (await consultar<Record<string, unknown>>('SELECT * FROM dbo.Cob_Historico WHERE Id = @id', { id: Number(id) }))[0];
  if (!atual) throw new Error('Registro não encontrado. Atualize o histórico.');
  if (String(atual.Tipo ?? '') !== 'REGISTRO') throw new Error('Só dá para corrigir registro de cobrança (não WhatsApp, e-mail ou reagendamento da supervisão).');
  const dono = String(atual.Usuario ?? '').trim();
  const hoje = dataSemHora(new Date()).getTime();
  const doDia = !!atual.DataHora && dataSemHora(new Date(atual.DataHora as Date)).getTime() === hoje;
  if (!s.ehSupervisor) {
    if (dono.toUpperCase() !== s.nome.trim().toUpperCase()) throw new Error(`Este registro é de ${dono}: só ele (no mesmo dia) ou o supervisor podem corrigir.`);
    if (!doDia) throw new Error('Registro de outro dia: só o supervisor pode corrigir.');
  }
  const cod = String(atual.CodCliente ?? '');
  const doc = String(atual.Documento ?? '').trim();
  const venc = atual.Vencimento ? new Date(atual.Vencimento as Date) : null;
  const filtroVenc = venc ? 'AND (Vencimento IS NULL OR Vencimento = @venc)' : '';
  const ultimo = (await consultar<{ Id: number }>(`
    SELECT TOP 1 Id FROM dbo.Cob_Historico
    WHERE Tipo IN ('REGISTRO', 'AGENDA') AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc) ${filtroVenc}
    ORDER BY Id DESC`, { cod, doc, venc }))[0];
  if (ultimo && Number(ultimo.Id) !== Number(id)) throw new Error(`Já existe um registro mais novo para o título ${doc}: corrija o último (é ele que vale para o agendamento).`);

  // mesmas validações do registro
  const obs = String(e.observacao ?? '').trim();
  const sit = String(e.situacao ?? '').trim();
  const erro = validarRegistro(obs, sit);
  if (erro) throw new Error(erro.mensagem);
  const grupos = await gruposSituacao();
  if (grupoDaSituacao(sit, grupos) === 'ACORDO' && grupoDaSituacao(String(atual.Situacao ?? ''), grupos) !== 'ACORDO') {
    throw new Error(`A situação "${sit}" é de acordo. Para fechar acordo use o botão "Simular acordo", que calcula as parcelas e grava o acordo.`);
  }
  const proxima = String(e.proxima ?? '').toUpperCase() === 'NÃO' ? 'NÃO' : String(e.proxima ?? '').toUpperCase() === 'SIM' ? 'SIM' : '';
  let dataPrev: Date | null = null;
  let horaPrev = '';
  if (proxima !== 'NÃO') {
    if (String(e.dataPrevista ?? '').trim()) {
      dataPrev = lerData(e.dataPrevista);
      if (!dataPrev) throw new Error('Data da próxima cobrança inválida. Use dd/mm/aaaa.');
      if (dataSemHora(dataPrev).getTime() < hoje) throw new Error('A próxima cobrança não pode ser em data que já passou.');
    }
    if (String(e.horaPrevista ?? '').trim()) {
      horaPrev = normalizarHora(e.horaPrevista);
      if (!horaPrev) throw new Error('Hora inválida. Use hh:mm.');
    }
  }
  if (proxima === 'SIM' && !dataPrev) throw new Error('Informe a data da próxima cobrança.');
  const proximaFinal = proxima || (dataPrev ? 'SIM' : '');
  const resAntes = String(atual.ResultadoContato ?? '').trim();
  const res = String(e.resultado ?? '').trim() || resAntes;
  if (res !== resAntes && !codResultado(res)) throw new Error('Escolha o resultado do contato na lista.');

  // títulos registrados juntos (registro em vários títulos): mesmo usuário, cliente e observação, gravados no mesmo instante
  const juntos = await consultar<{ Id: number; Documento: string }>(`
    SELECT Id, Documento FROM dbo.Cob_Historico
    WHERE Tipo = 'REGISTRO' AND CodCliente = @cod AND ISNULL(Usuario, '') = @u AND ISNULL(Observacao, '') = @obsAntes
      AND ABS(DATEDIFF(SECOND, DataHora, @dh)) <= 5`, { cod, u: String(atual.Usuario ?? ''), obsAntes: String(atual.Observacao ?? ''), dh: atual.DataHora });
  // de cada um, só se ainda for o último registro do seu título
  const ids: number[] = [];
  for (const j of juntos.length ? juntos : [{ Id: Number(id), Documento: doc }]) {
    const u = (await consultar<{ Id: number }>(`SELECT TOP 1 Id FROM dbo.Cob_Historico
      WHERE Tipo IN ('REGISTRO', 'AGENDA') AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@d) ORDER BY Id DESC`,
    { cod, d: String(j.Documento ?? '').trim() }))[0];
    if (!u || Number(u.Id) === Number(j.Id)) ids.push(Number(j.Id));
  }
  if (!ids.includes(Number(id))) ids.push(Number(id));

  const antes = `resultado "${resAntes}", situação "${String(atual.Situacao ?? '')}", próxima ${String(atual.Proxima ?? '') || '-'} ${atual.DataPrevista ? fmtData(new Date(atual.DataPrevista as Date)) : ''} ${String(atual.HoraPrevista ?? '')}, obs "${String(atual.Observacao ?? '')}"`;
  const depois = `resultado "${res}", situação "${sit}", próxima ${proximaFinal || '-'} ${dataPrev ? fmtData(dataPrev) : ''} ${horaPrev}, obs "${obs.toUpperCase()}"`;
  const linhas = await consultar<{ Id: number; Documento: string; DataHora: Date; Valor: string | null; Cliente: string | null }>(
    `SELECT Id, Documento, DataHora, Valor, Cliente FROM dbo.Cob_Historico WHERE Id IN (${ids.map((_, i) => `@i${i}`).join(', ')})`,
    Object.fromEntries(ids.map((v, i) => [`i${i}`, v])));
  const statusNovo = res !== resAntes ? await statusLigacaoCadastro(res) : null;
  await transacao(async (tx) => {
    await tx.executar(`
      UPDATE dbo.Cob_Historico SET ResultadoContato = @res, Situacao = @sit, Proxima = @prox, DataPrevista = @dprev, HoraPrevista = @hprev, Observacao = @obs,
        EditadoEm = GETDATE(), EditadoPor = @quem
      WHERE Id IN (${ids.map((_, i) => `@i${i}`).join(', ')})`, {
      res, sit, prox: proximaFinal, dprev: dataPrev, hprev: horaPrev, obs: obs.toUpperCase(), quem: s.nome.trim(),
      ...Object.fromEntries(ids.map((v, i) => [`i${i}`, v])),
    });
    if (res === resAntes) return;
    // resultado mudou: a ligação de cada título (gravada no mesmo instante do registro) acompanha
    const codRes = codResultado(res);
    const descRes = res.slice(2).replace(/^\s*-\s*/, '').trim();
    for (const l of linhas) {
      const prm = { u: dono, cod, doc: String(l.Documento ?? '').trim(), dh: l.DataHora };
      const onde = `Operador = @u AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc) AND ABS(DATEDIFF(SECOND, DataHora, @dh)) <= 5`;
      const tem = (await tx.consultar<{ N: number }>(`SELECT COUNT(*) AS N FROM dbo.Cob_LogLigacoes WHERE ${onde}`, prm))[0]?.N ?? 0;
      if (statusNovo && tem) {
        await tx.executar(`UPDATE dbo.Cob_LogLigacoes SET CodResultado = @cr, Resultado = @rs, Status = @st WHERE ${onde}`, { ...prm, cr: codRes, rs: descRes, st: statusNovo });
      } else if (statusNovo) {
        await tx.executar(`INSERT INTO dbo.Cob_LogLigacoes (DataHora, Operador, CodCliente, Cliente, Documento, Valor, CodResultado, Resultado, Status, Observacao)
          VALUES (@dh, @u, @cod, @cli, @doc, @valor, @cr, @rs, @st, @obs)`, { ...prm, cli: l.Cliente, valor: l.Valor, cr: codRes, rs: descRes, st: statusNovo, obs: obs.toUpperCase() });
      } else if (tem) {
        // o novo resultado não conta como ligação: tira a ligação do log
        await tx.executar(`DELETE FROM dbo.Cob_LogLigacoes WHERE ${onde}`, prm);
      }
    }
  });
  void auditar('REGISTRO_EDITADO', `Cliente ${cod} · ${ids.length} título(s) · registro de ${dono} em ${fmtDataHora(new Date(atual.DataHora as Date))} · ANTES: ${antes} · DEPOIS: ${depois}`.slice(0, 3900), true, '', s.nome);
  try { await concluirTarefasAutomatico(); } catch { /* não impede */ }
  return ids.length > 1 ? `Registro corrigido nos ${ids.length} títulos registrados juntos.` : 'Registro corrigido.';
}

export async function protestarTitulo(documento: string): Promise<string> {
  exigirSessao();
  const doc = String(documento ?? '').trim();
  if (!doc) throw new Error('Documento não encontrado nesta linha.');
  const n = await marcarProtestado(doc);
  if (!n) throw new Error(`Título ${doc} não encontrado no Contas a Receber.`);
  return `Título ${doc} protestado com sucesso e banco de dados atualizado!`;
}

/** Uma vez: no log de ligações, junta as linhas repetidas de um mesmo registro feito em vários títulos. */
export async function juntarLigacoesRepetidas(): Promise<number> {
  return executar(`
    ;WITH X AS (
      SELECT Id, ROW_NUMBER() OVER (
        PARTITION BY ISNULL(Operador, ''), ISNULL(CodCliente, ''), ISNULL(Status, ''), CAST(ISNULL(Observacao, '') AS NVARCHAR(400)),
                     DATEADD(MINUTE, DATEDIFF(MINUTE, 0, DataHora), 0)
        ORDER BY Id) AS rn
      FROM dbo.Cob_LogLigacoes
    )
    DELETE FROM X WHERE rn > 1`);
}


/** O título tem agendamento para hoje (ou atrasado) feito no último registro dele? (exceção da regra da tarefa) */
export async function tituloComAgendaAteHoje(codigo: string, documento: string): Promise<boolean> {
  const r = await consultar<{ DataPrevista: Date | null }>(`
    SELECT TOP 1 DataPrevista FROM dbo.Cob_Historico
    WHERE Tipo IN ('REGISTRO', 'AGENDA') AND CodCliente = @cod AND UPPER(LTRIM(RTRIM(Documento))) = UPPER(@doc)
    ORDER BY Id DESC`, { cod: codPadrao(codigo), doc: String(documento ?? '').trim() });
  const d = r[0]?.DataPrevista;
  return !!d && dataSemHora(new Date(d)).getTime() <= dataSemHora(new Date()).getTime();
}
