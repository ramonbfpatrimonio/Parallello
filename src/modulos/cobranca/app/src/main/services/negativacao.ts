// ============================================================
// NEGATIVAÇÃO E PROTESTO — funil completo
// Candidato → Notificado (aviso prévio, prazo para pagar) → Pronto → Enviado ao birô/cartório
// → Negativado/Protestado → (pagou) Baixar → Baixado.
// O envio ao Serasa/SPC/cartório continua sendo feito no portal deles: o sistema gera a planilha
// e controla prazos, para não negativar sem aviso nem esquecer de tirar o nome depois do pagamento.
// ============================================================
import { consultar, executar } from '../db';
import type { ClientePainel, ConfigNegativacao, LinhaNegativacao, StatusNegativacao, Titulo } from '../../shared/types';
import { grupoDaSituacao, montarPainel } from '../core/painel';
import { codPadrao, fmtData, formatarTelefone, moeda, round2 } from '../core/regras';
import { basesErp, marcarProtestado } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { enviarEmailSMTP } from './email';
import { gravarEnvio } from './historico';
import { enviarPelaApi, lerConfigWhats } from './integracoes';
import { aplicarModelo } from './modelos';
import { empresa, lerEntrada } from './painel';
import { exigirSessao, exigirSupervisor } from './usuarios';

const n = (v: unknown, p: number) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? x : p; };
const br = (d: unknown) => (d ? fmtData(new Date(d as string)) : '');
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((e || '').trim());
const ATIVOS: StatusNegativacao[] = ['NOTIFICADO', 'ENVIADO', 'NEGATIVADO', 'PROTESTADO'];

export async function lerConfigNegativacao(): Promise<ConfigNegativacao> {
  const c = await lerConfiguracao('NEGATIVACAO');
  const canal = String(c['Canal do aviso'] ?? '').toUpperCase();
  return {
    diasMinimos: Math.max(1, Math.round(n(c['Dias de atraso mínimos'], 60))),
    valorMinimo: Math.max(0, n(c['Valor mínimo'], 100)),
    prazoDias: Math.max(1, Math.round(n(c['Prazo após o aviso (dias)'], 10))),
    canal: canal === 'WHATSAPP' || canal === 'AMBOS' ? canal : 'EMAIL',
  };
}

export async function salvarConfigNegativacao(c: ConfigNegativacao): Promise<string> {
  const s = exigirSupervisor();
  if (c.prazoDias < 10) throw new Error('O prazo entre o aviso e a negativação precisa ser de pelo menos 10 dias (prática exigida pelos birôs, com base no art. 43 do CDC).');
  await salvarGrupo('NEGATIVACAO', {
    'Dias de atraso mínimos': String(Math.round(c.diasMinimos)), 'Valor mínimo': String(round2(c.valorMinimo)),
    'Prazo após o aviso (dias)': String(Math.round(c.prazoDias)), 'Canal do aviso': c.canal,
  }, s.nome);
  return 'Regras de negativação salvas.';
}

interface Registro { Id: number; Tipo: string; CodCliente: string; Cliente: string; CnpjCpf: string; Documento: string; Valor: number; Vencimento: Date | null; Status: string;
  NotificadoEm: Date | null; NotificadoPor: string | null; PrazoAte: Date | null; EfetivadoEm: Date | null; Usuario: string | null; Observacao: string | null; AnuenciaEm?: Date | null;
  LoteInclusao?: number | null; ExclusaoEnviadaEm?: Date | null; RetornoBiro?: string | null }

async function registros(): Promise<Registro[]> {
  return consultar<Registro>("SELECT * FROM dbo.Cob_Negativacao WHERE Status <> 'CANCELADO' AND (Status <> 'BAIXADO' OR BaixadoEm >= DATEADD(day, -60, GETDATE())) ORDER BY Id");
}

/** O funil inteiro: candidatos (ainda sem registro) + tudo o que já está em andamento. */
export async function funilNegativacao(): Promise<{ linhas: LinhaNegativacao[]; config: ConfigNegativacao }> {
  exigirSessao();
  const cfg = await lerConfigNegativacao();
  const hoje = new Date();
  const entrada = await lerEntrada();
  const grupos = entrada.gruposSituacao;
  const painel = montarPainel(entrada, 'TODOS', hoje, false);
  const abertos = new Map<string, { c: ClientePainel; t: Titulo }>();
  for (const c of painel.clientes) for (const t of c.titulos) abertos.set(t.documento.toUpperCase(), { c, t });

  const regs = await registros();
  const bases = await basesErp().catch(() => []);
  const principal = bases.find((b) => b.ordem === 1)?.nome ?? '';
  const empresaDoDoc = (doc: string) => {
    const m = /^([A-Z0-9]{1,6}):/i.exec(doc);
    return m ? bases.find((b) => b.prefixo.toUpperCase() === m[1].toUpperCase())?.nome ?? m[1] : principal;
  };
  const comRegistro = new Set(regs.filter((r) => r.Status !== 'BAIXADO').map((r) => String(r.Documento).toUpperCase()));
  const linhas: LinhaNegativacao[] = [];
  const hoje0 = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()).getTime();

  for (const r of regs) {
    const doc = String(r.Documento).toUpperCase();
    const ab = abertos.get(doc);
    let status = r.Status as StatusNegativacao;
    if (!ab && (status === 'NEGATIVADO' || status === 'PROTESTADO' || status === 'ENVIADO')) status = 'BAIXAR';      // pagou: tirar o nome
    else if (!ab && status === 'NOTIFICADO') status = 'BAIXADO';                                                   // pagou depois do aviso
    else if (status === 'NOTIFICADO' && r.PrazoAte && new Date(r.PrazoAte).getTime() < hoje0) status = 'PRONTO';    // prazo venceu sem pagar
    linhas.push({
      id: r.Id, tipo: (r.Tipo as LinhaNegativacao['tipo']) || '', codigo: String(r.CodCliente), cliente: String(r.Cliente ?? ''), cnpj: String(r.CnpjCpf ?? ''),
      documento: String(r.Documento), valor: ab ? ab.t.valorAtual : Number(r.Valor), vencimento: br(r.Vencimento), dias: ab ? ab.t.dias : 0, status,
      notificadoEm: br(r.NotificadoEm), notificadoPor: String(r.NotificadoPor ?? ''), prazoAte: br(r.PrazoAte), efetivadoEm: br(r.EfetivadoEm),
      usuario: String(r.Usuario ?? ''), observacao: String(r.Observacao ?? ''), email: ab?.c.email ?? '', telefone: ab?.c.telefone ?? '', emAberto: !!ab,
      empresa: ab?.t.base || empresaDoDoc(String(r.Documento)), anuenciaEm: br(r.AnuenciaEm),
      loteInclusao: r.LoteInclusao ?? 0, exclusaoEnviadaEm: br(r.ExclusaoEnviadaEm), retornoBiro: String(r.RetornoBiro ?? ''),
    });
  }
  for (const { c, t } of abertos.values()) {
    if (comRegistro.has(t.documento.toUpperCase())) continue;
    if (t.dias < cfg.diasMinimos || t.valorAtual < cfg.valorMinimo || t.protesto === 'PROTESTADO') continue;
    if (grupoDaSituacao(t.situacao || '', grupos) === 'ACORDO') continue;
    linhas.push({
      id: 0, tipo: '', codigo: c.codigo, cliente: c.nome, cnpj: c.cnpj, documento: t.documento, valor: t.valorAtual, vencimento: fmtData(new Date(t.vencimento + 'T00:00:00')),
      dias: t.dias, status: 'CANDIDATO', notificadoEm: '', notificadoPor: '', prazoAte: '', efetivadoEm: '', usuario: '', observacao: '', email: c.email, telefone: c.telefone, emAberto: true,
      empresa: t.base || empresaDoDoc(t.documento), anuenciaEm: '',
    });
  }
  linhas.sort((a, b) => ordem(a.status) - ordem(b.status) || b.dias - a.dias || a.cliente.localeCompare(b.cliente));
  return { linhas, config: cfg };
}

const ORDEM: StatusNegativacao[] = ['BAIXAR', 'PRONTO', 'CANDIDATO', 'NOTIFICADO', 'ENVIADO', 'NEGATIVADO', 'PROTESTADO', 'BAIXADO', 'CANCELADO'];
const ordem = (s: StatusNegativacao) => ORDEM.indexOf(s);

/** Texto do aviso prévio (modelo editável AVISO_NEGATIVACAO). */
async function textoAviso(cliente: string, titulos: LinhaNegativacao[], prazo: string, formato: 'EMAIL' | 'WHATSAPP') {
  const emp = await empresa();
  const lista = titulos.map((t) => formato === 'WHATSAPP' ? `• ${t.documento} — venc. ${t.vencimento} — ${moeda(t.valor)}` : `Documento: ${t.documento} | Vencimento: ${t.vencimento} | Valor: ${moeda(t.valor)}`).join('\n');
  const total = moeda(round2(titulos.reduce((s, t) => s + t.valor, 0)));
  return aplicarModelo('AVISO_NEGATIVACAO', { nome: cliente, lista, total, prazo, empresa: emp.nome, qtd: titulos.length }, {
    assunto: `Aviso de débito em aberto - ${emp.nome}`,
    corpo: `Prezado(a) ${cliente},\n\nConstam em aberto os títulos abaixo:\n\n${lista}\nTotal: ${total}\n\n`
      + `Caso o pagamento ou um acordo não seja feito até ${prazo}, o débito poderá ser registrado nos órgãos de proteção ao crédito e/ou enviado a protesto.\n\n`
      + `Se já pagou, desconsidere este aviso e nos envie o comprovante.\n\nAtenciosamente,\n${emp.nome}`,
  }, '');
}

/** Envia o aviso prévio e abre o prazo. Agrupa os títulos do mesmo cliente numa mensagem só. */
export async function notificarNegativacao(documentos: string[]): Promise<string> {
  const s = exigirSupervisor();
  const cfg = await lerConfigNegativacao();
  const { linhas } = await funilNegativacao();
  const sel = linhas.filter((l) => l.status === 'CANDIDATO' && documentos.some((d) => d.toUpperCase() === l.documento.toUpperCase()));
  if (!sel.length) return 'Nenhum dos títulos escolhidos está como candidato.';
  const w = await lerConfigWhats();
  const hoje = new Date();
  const prazoD = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + cfg.prazoDias);
  const prazo = fmtData(prazoD);
  const porCliente = new Map<string, LinhaNegativacao[]>();
  for (const l of sel) porCliente.set(l.codigo, [...(porCliente.get(l.codigo) ?? []), l]);
  let ok = 0; const falhas: string[] = [];
  for (const [codigo, ts] of porCliente) {
    const c = ts[0];
    const canais: ('EMAIL' | 'WHATSAPP')[] = cfg.canal === 'AMBOS' ? ['EMAIL', 'WHATSAPP'] : [cfg.canal];
    const usados: string[] = [];
    for (const canal of canais) {
      try {
        if (canal === 'EMAIL') {
          if (!emailOk(c.email)) continue;
          const m = await textoAviso(c.cliente, ts, prazo, 'EMAIL');
          await enviarEmailSMTP(c.email.trim(), m.assunto, m.corpo, 0);
        } else {
          const tel = formatarTelefone(c.telefone);
          if (w.modo !== 'API' || !tel || tel.length < 12) continue;
          const m = await textoAviso(c.cliente, ts, prazo, 'WHATSAPP');
          await enviarPelaApi(`+${tel}`, m.corpo, { nome: c.cliente, valor: moeda(ts.reduce((x, t) => x + t.valor, 0)), qtd: ts.length });
        }
        usados.push(canal);
        for (const t of ts) await gravarEnvio(canal, codigo, c.cliente, t.documento, moeda(t.valor), '', '', `Aviso prévio de negativação/protesto (prazo até ${prazo})`);
      } catch (e) { falhas.push(`${c.cliente} (${canal}): ${(e as Error).message.slice(0, 120)}`); }
    }
    if (!usados.length) { if (!falhas.some((f) => f.startsWith(c.cliente))) falhas.push(`${c.cliente}: sem e-mail/celular para o aviso`); continue; }
    for (const t of ts) {
      await executar(`INSERT INTO dbo.Cob_Negativacao (Tipo, CodCliente, Cliente, CnpjCpf, Documento, Valor, Vencimento, Status, NotificadoEm, NotificadoPor, PrazoAte, Usuario)
        VALUES ('', @c, @n, @cnpj, @d, @v, @venc, 'NOTIFICADO', GETDATE(), @por, @prazo, @u)`, {
        c: codPadrao(codigo), n: c.cliente, cnpj: c.cnpj, d: t.documento, v: t.valor, venc: dataBr(t.vencimento), por: usados.join('+'), prazo: prazoD, u: s.nome,
      });
    }
    ok++;
  }
  return `Aviso enviado para ${ok} cliente(s); prazo até ${prazo}.${falhas.length ? `\n\nNão enviados:\n${falhas.join('\n')}` : ''}`;
}

const dataBr = (t: string): Date | null => { const [d, m, a] = t.split('/').map(Number); return a ? new Date(a, m - 1, d) : null; };

/** Registra aviso feito por fora (carta/AR, cartório) para títulos candidatos. */
export async function registrarAvisoManual(documentos: string[], meio: string): Promise<string> {
  const s = exigirSupervisor();
  const cfg = await lerConfigNegativacao();
  const { linhas } = await funilNegativacao();
  const sel = linhas.filter((l) => l.status === 'CANDIDATO' && documentos.some((d) => d.toUpperCase() === l.documento.toUpperCase()));
  const hoje = new Date();
  const prazoD = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + cfg.prazoDias);
  for (const t of sel) {
    await executar(`INSERT INTO dbo.Cob_Negativacao (Tipo, CodCliente, Cliente, CnpjCpf, Documento, Valor, Vencimento, Status, NotificadoEm, NotificadoPor, PrazoAte, Usuario)
      VALUES ('', @c, @n, @cnpj, @d, @v, @venc, 'NOTIFICADO', GETDATE(), @por, @prazo, @u)`, {
      c: codPadrao(t.codigo), n: t.cliente, cnpj: t.cnpj, d: t.documento, v: t.valor, venc: dataBr(t.vencimento), por: (meio || 'CARTA').toUpperCase().slice(0, 20), prazo: prazoD, u: s.nome,
    });
  }
  return `${sel.length} título(s) marcados como avisados; prazo até ${fmtData(prazoD)}.`;
}

/** Avança os registros escolhidos para a próxima situação. */
export async function moverNegativacao(ids: number[], para: 'ENVIADO' | 'NEGATIVADO' | 'PROTESTADO' | 'BAIXADO' | 'CANCELADO', tipo: 'NEGATIVACAO' | 'PROTESTO' | '', obs: string): Promise<string> {
  const s = exigirSupervisor();
  if (!ids.length) return 'Escolha ao menos um título.';
  const { linhas } = await funilNegativacao();
  const sel = linhas.filter((l) => l.id && ids.includes(l.id));
  const permitido: Record<string, StatusNegativacao[]> = {
    ENVIADO: ['PRONTO'], NEGATIVADO: ['PRONTO', 'ENVIADO'], PROTESTADO: ['PRONTO', 'ENVIADO'],
    BAIXADO: ['BAIXAR', 'NEGATIVADO', 'PROTESTADO', 'ENVIADO', 'NOTIFICADO', 'PRONTO'], CANCELADO: ['NOTIFICADO', 'PRONTO', 'ENVIADO'],
  };
  const validos = sel.filter((l) => permitido[para].includes(l.status));
  if (!validos.length) return 'Nenhum dos títulos escolhidos pode ir para essa situação.';
  let protestados = 0;
  for (const l of validos) {
    const tp = para === 'PROTESTADO' ? 'PROTESTO' : para === 'NEGATIVADO' ? 'NEGATIVACAO' : tipo || l.tipo;
    await executar(`UPDATE dbo.Cob_Negativacao SET Status = @st, Tipo = @tp, Usuario = @u, AtualizadoEm = GETDATE(),
        EnviadoEm = CASE WHEN @st = 'ENVIADO' THEN GETDATE() ELSE EnviadoEm END,
        EfetivadoEm = CASE WHEN @st IN ('NEGATIVADO','PROTESTADO') THEN GETDATE() ELSE EfetivadoEm END,
        BaixadoEm = CASE WHEN @st = 'BAIXADO' THEN GETDATE() ELSE BaixadoEm END,
        Observacao = CASE WHEN @obs = '' THEN Observacao ELSE CONCAT(ISNULL(Observacao + CHAR(10), ''), @obs) END
      WHERE Id = @id`, { st: para, tp, u: s.nome, obs: obs.trim().slice(0, 500), id: l.id });
    if (para === 'PROTESTADO' && l.emAberto) { try { await marcarProtestado(l.documento); protestados++; } catch { /* segue: o controle fica no sistema */ } }
  }
  const nome: Record<string, string> = { ENVIADO: 'enviados', NEGATIVADO: 'marcados como negativados', PROTESTADO: 'marcados como protestados', BAIXADO: 'baixados (nome retirado)', CANCELADO: 'cancelados' };
  return `${validos.length} título(s) ${nome[para]}.${protestados ? ` ${protestados} também marcados como protestados no ERP.` : ''}${validos.length < sel.length ? ` ${sel.length - validos.length} ignorado(s) por estarem em outra etapa.` : ''}`;
}

/** Quantos estão pendentes de ação (para o aviso na supervisão e no resumo diário). */
export async function pendenciasNegativacao(): Promise<{ baixar: number; prontos: number }> {
  const { linhas } = await funilNegativacao();
  return { baixar: linhas.filter((l) => l.status === 'BAIXAR').length, prontos: linhas.filter((l) => l.status === 'PRONTO').length };
}
export { ATIVOS };
