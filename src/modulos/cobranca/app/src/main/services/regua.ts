// ============================================================
// RÉGUA DE COBRANÇA AUTOMÁTICA e LEMBRETE DE PARCELA DE ACORDO
// Cada etapa (ex.: 3 dias antes, no dia, 1 dia depois...) vai uma única vez por título
// e vencimento, por canal. Tudo fica no histórico do cliente com usuário SISTEMA.
// ============================================================
import { consultar, executar } from '../db';
import type { ClientePainel, LinhaPreviaRegua, Titulo } from '../../shared/types';
import { grupoDaSituacao, montarPainel } from '../core/painel';
import { diasValidadePix, fmtData, formatarTelefone, moeda, montarRodape, round2, valorPixTitulo } from '../core/regras';
import { chaveFaixaEmail, emailTodosVencidos, mensagemWhatsApp, textoAVencer, textoVenceHoje } from '../core/mensagens';
import { sqlReceber } from '../erp';
import { acompanharAcordos } from './acordos';
import { lerAutomacao } from './automacao';
import { lerConfiguracao } from './configuracoes';
import { enviarEmailSMTP } from './email';
import { gravarEnvio } from './historico';
import { enviarPelaApi, lerConfigWhats } from './integracoes';
import { varsLista, varsTitulo } from './email';
import { aplicarModelo } from './modelos';
import { bloqueios } from './optout';
import { docsComPixPago } from './pix';
import { linkCliente } from './portalLink';
import { empresa, lerEntrada } from './painel';

const dia0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const diasAte = (iso: string, hoje: Date) => Math.round((new Date(iso + 'T00:00:00').getTime() - dia0(hoje).getTime()) / 86400000);
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const rotuloEtapa = (d: number) => (d < 0 ? `${-d} dia(s) antes do vencimento` : d === 0 ? 'no dia do vencimento' : `${d} dia(s) após o vencimento`);

interface Envio { linha: LinhaPreviaRegua; cli?: ClientePainel; titulos: Titulo[]; etapaDoc?: Map<string, number>; vencimento?: string; texto?: string; assunto?: string; acordoId?: number; parcela?: number }

/** Calcula o que a régua faria hoje. Com enviar=true, envia de fato. */
export async function executarRegua(enviar: boolean): Promise<{ linhas: LinhaPreviaRegua[]; resumo: string }> {
  const cfg = await lerAutomacao();
  const [w, fin, emp] = await Promise.all([lerConfigWhats(), lerConfiguracao('FINANCEIRO'), empresa()]);
  const hoje = new Date();
  const envios: Envio[] = [];
  const rodapeSaida = cfg.regua.fraseSaida ? `\n\n_${cfg.regua.fraseSaida}_` : '';
  const rodapeSaidaEmail = cfg.regua.fraseSaida ? `\n\n${cfg.regua.fraseSaida.replace(/responda SAIR/i, 'responda este e-mail com a palavra SAIR')}` : '';

  // ---------- régua ----------
  if (cfg.regua.ativo || !enviar) {
    const entrada = await lerEntrada();
    const painel = montarPainel(entrada, 'TODOS', hoje, false);
    const grupos = entrada.gruposSituacao;
    const enviados = new Set((await consultar<{ Documento: string; Etapa: number; Canal: string; Vencimento: Date | null }>(
      "SELECT Documento, Etapa, Canal, Vencimento FROM dbo.Cob_ReguaEnvios WHERE Tipo = 'REGUA' AND Ok = 1 AND DataHora >= DATEADD(day, -400, GETDATE())"))
      .map((r) => `${String(r.Documento).toUpperCase()}|${r.Etapa}|${r.Canal}|${r.Vencimento ? fmtData(new Date(r.Vencimento)) : ''}`));
    const hojeBR = fmtData(hoje);
    const bloq = await bloqueios();
    const pixPagos = await docsComPixPago();
    const nDia = (br: string | null) => { if (!br) return 0; const [d, m, a] = br.split('/').map(Number); return a * 10000 + m * 100 + d; };

    for (const etapa of cfg.regua.etapas.filter((e) => e.ativo)) {
      for (const c of painel.clientes) {
        const doDia = c.titulos.filter((t) => diasAte(t.vencimento, hoje) === -etapa.dias);
        if (!doDia.length) continue;
        const pulos: string[] = [];
        const titulos = doDia.filter((t) => {
          if (t.protesto === 'PROTESTADO') { pulos.push('protestado'); return false; }
          if (pixPagos.has(t.documento.toUpperCase())) { pulos.push(pixPagos.get(t.documento.toUpperCase())!.startsWith('Comprovante') ? 'enviou comprovante' : 'já pagou por PIX'); return false; }
          if (t.valorAtual < cfg.regua.valorMinimo) { pulos.push('abaixo do valor mínimo'); return false; }
          if (cfg.regua.pularAcordoPromessa) {
            if (grupoDaSituacao(t.situacao || '', grupos)) { pulos.push('em acordo/negociação'); return false; }
            if (t.proxContato && nDia(t.proxContato) >= nDia(hojeBR)) { pulos.push(`contato agendado para ${t.proxContato}`); return false; }
          }
          return true;
        });
        const canais: ('EMAIL' | 'WHATSAPP')[] = etapa.canal === 'AMBOS' ? ['EMAIL', 'WHATSAPP'] : [etapa.canal];
        for (const canal of canais) {
          const base: LinhaPreviaRegua = {
            codigo: c.codigo, cliente: c.nome, etapa: etapa.dias, canal, documentos: doDia.map((t) => t.documento),
            valor: round2(doDia.reduce((s, t) => s + t.valorAtual, 0)), destino: '', situacao: 'PULAR', motivo: '',
          };
          if (!titulos.length) { envios.push({ linha: { ...base, motivo: [...new Set(pulos)].join(', ') }, titulos: [] }); continue; }
          const pendentes = titulos.filter((t) => !enviados.has(`${t.documento.toUpperCase()}|${etapa.dias}|${canal}|${fmtData(new Date(t.vencimento + 'T00:00:00'))}`));
          const linha: LinhaPreviaRegua = { ...base, documentos: titulos.map((t) => t.documento), valor: round2(titulos.reduce((s, t) => s + t.valorAtual, 0)) };
          if (!pendentes.length) { envios.push({ linha: { ...linha, situacao: 'ENVIADO', motivo: 'já enviado nesta etapa' }, titulos: [] }); continue; }
          if (bloq.get(c.codigo)?.has(canal)) { envios.push({ linha: { ...linha, motivo: 'cliente pediu para não receber' }, titulos: [] }); continue; }
          if (canal === 'EMAIL') {
            if (!emailOk(c.email || '')) { envios.push({ linha: { ...linha, motivo: 'cliente sem e-mail' }, titulos: [] }); continue; }
            envios.push({ linha: { ...linha, documentos: pendentes.map((t) => t.documento), destino: c.email.trim(), situacao: 'ENVIAR' }, cli: c, titulos: pendentes });
          } else {
            const tel = formatarTelefone(c.telefone);
            if (w.modo !== 'API') { envios.push({ linha: { ...linha, motivo: 'WhatsApp não está no modo API' }, titulos: [] }); continue; }
            if (!tel || tel.length < 12) { envios.push({ linha: { ...linha, motivo: 'cliente sem celular válido' }, titulos: [] }); continue; }
            envios.push({ linha: { ...linha, documentos: pendentes.map((t) => t.documento), destino: `+${tel}`, situacao: 'ENVIAR' }, cli: c, titulos: pendentes });
          }
        }
      }
    }
  }

  // ---------- lembrete de parcela de acordo ----------
  if (cfg.lembrete.ativo || !enviar) {
    const alvo = fmtData(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + cfg.lembrete.diasAntes));
    const acs = (await acompanharAcordos()).filter((a) => a.status === 'EM DIA' || a.status === 'ATRASADO');
    const jaLembrou = new Set((await consultar<{ Documento: string; Etapa: number; Canal: string }>(
      "SELECT Documento, Etapa, Canal FROM dbo.Cob_ReguaEnvios WHERE Tipo = 'LEMBRETE' AND Ok = 1")).map((r) => `${r.Documento}|${r.Etapa}|${r.Canal}`));
    let contatos: Map<string, { tel: string; email: string }> | null = null;
    const bloqLembrete = await bloqueios();
    for (const a of acs) {
      const p = a.parcelas.find((x) => x.vencimento === alvo && x.status !== 'PAGA');
      if (!p) continue;
      if (!contatos) {
        const r = await consultar<{ Codigo: string; Tel: string; email: string }>(
          `SELECT DISTINCT R.Codigo, R.Tel, R.email FROM ${await sqlReceber()} AS R`);
        contatos = new Map(r.map((x) => [String(x.Codigo), { tel: String(x.Tel ?? ''), email: String(x.email ?? '') }]));
      }
      const ct = contatos.get(a.codigo) ?? { tel: '', email: '' };
      const valor = round2(p.valor - p.pago);
      const nomeParc = p.numero === 0 ? 'a entrada' : `a parcela ${p.numero} de ${a.parcelas.filter((x) => x.numero > 0).length}`;
      const link = await linkCliente(a.codigo);
      const varsL = { nome: a.cliente, parcela: nomeParc, valor: moeda(valor), vencimento: p.vencimento, acordo: a.id, empresa: emp.nome, link };
      const padraoL = `Olá, ${a.cliente}!\n\nPassando para lembrar que ${nomeParc} do seu acordo, no valor de ${moeda(valor)}, vence em ${p.vencimento}.`
        + '\n\nSe já pagou, desconsidere esta mensagem. Obrigado!';
      const mW = await aplicarModelo('LEMBRETE_PARCELA', varsL, { assunto: `Lembrete: ${nomeParc} do seu acordo vence em ${p.vencimento}`, corpo: padraoL + '\n' + montarRodape(fin, 'WHATSAPP', 0, hoje) }, '\n' + montarRodape(fin, 'WHATSAPP', 0, hoje));
      const mE = await aplicarModelo('LEMBRETE_PARCELA', varsL, { assunto: `Lembrete: ${nomeParc} do seu acordo vence em ${p.vencimento}`, corpo: padraoL + montarRodape(fin, 'EMAIL', 0, hoje) }, montarRodape(fin, 'EMAIL', 0, hoje));
      const texto = mW.corpo + rodapeSaida;
      const canais: ('EMAIL' | 'WHATSAPP')[] = cfg.lembrete.canal === 'AMBOS' ? ['EMAIL', 'WHATSAPP'] : [cfg.lembrete.canal];
      for (const canal of canais) {
        const linha: LinhaPreviaRegua = {
          codigo: a.codigo, cliente: a.cliente, etapa: -cfg.lembrete.diasAntes, canal, documentos: [`Acordo nº ${a.id} · ${p.numero === 0 ? 'entrada' : `parcela ${p.numero}`}`],
          valor, destino: '', situacao: 'ENVIAR', motivo: 'lembrete de parcela de acordo',
        };
        if (jaLembrou.has(`ACORDO-${a.id}|${p.numero}|${canal}`)) { envios.push({ linha: { ...linha, situacao: 'ENVIADO', motivo: 'lembrete já enviado' }, titulos: [] }); continue; }
        if (bloqLembrete.get(a.codigo)?.has(canal)) { envios.push({ linha: { ...linha, situacao: 'PULAR', motivo: 'cliente pediu para não receber' }, titulos: [] }); continue; }
        if (canal === 'EMAIL' && !emailOk(ct.email)) { envios.push({ linha: { ...linha, situacao: 'PULAR', motivo: 'cliente sem e-mail' }, titulos: [] }); continue; }
        const tel = formatarTelefone(ct.tel);
        if (canal === 'WHATSAPP' && (w.modo !== 'API' || !tel || tel.length < 12)) {
          envios.push({ linha: { ...linha, situacao: 'PULAR', motivo: w.modo !== 'API' ? 'WhatsApp não está no modo API' : 'cliente sem celular válido' }, titulos: [] }); continue;
        }
        envios.push({
          linha: { ...linha, destino: canal === 'EMAIL' ? ct.email.trim() : `+${tel}` }, titulos: [], acordoId: a.id, parcela: p.numero,
          texto: canal === 'EMAIL' ? mE.corpo : texto,
          assunto: mE.assunto,
        });
      }
    }
  }

  // ---------- junta as etapas do mesmo cliente e canal numa mensagem só ----------
  for (const e of envios) if (e.cli && e.linha.situacao === 'ENVIAR') e.etapaDoc = new Map(e.titulos.map((t) => [t.documento, e.linha.etapa]));
  const grupos = new Map<string, Envio>();
  for (let i = 0; i < envios.length; i++) {
    const e = envios[i];
    if (!e.cli || e.linha.situacao !== 'ENVIAR') continue;
    const k = `${e.linha.codigo}|${e.linha.canal}`;
    const g = grupos.get(k);
    if (!g) { grupos.set(k, e); continue; }
    g.titulos.push(...e.titulos);
    e.titulos.forEach((t) => g.etapaDoc!.set(t.documento, e.linha.etapa));
    g.linha.documentos.push(...e.linha.documentos);
    g.linha.valor = round2(g.linha.valor + e.linha.valor);
    g.linha.motivo = 'várias etapas numa mensagem só';
    envios.splice(i--, 1);
  }

  // ---------- envio ----------
  const aEnviar = envios.filter((e) => e.linha.situacao === 'ENVIAR');
  if (aEnviar.length > cfg.regua.maxEnvios) {
    for (const e of aEnviar.slice(cfg.regua.maxEnvios)) { e.linha.situacao = 'PULAR'; e.linha.motivo = `limite de ${cfg.regua.maxEnvios} envios por dia`; }
  }
  let ok = 0, falha = 0;
  if (enviar) {
    const validade = diasValidadePix(fin);
    for (const e of envios.filter((x) => x.linha.situacao === 'ENVIAR')) {
      const l = e.linha;
      try {
        if (e.acordoId !== undefined) {
          if (l.canal === 'EMAIL') await enviarEmailSMTP(l.destino, e.assunto ?? 'Lembrete de parcela', e.texto ?? '', 0);
          else await enviarPelaApi(l.destino, e.texto ?? '', { nome: l.cliente, valor: moeda(l.valor), qtd: 1 });
          await registrarEnvio('LEMBRETE', e.parcela ?? 0, `ACORDO-${e.acordoId}`, null, l.canal, l.codigo, true, '');
          await gravarEnvio(l.canal, l.codigo, l.cliente, `ACORDO ${e.acordoId}`, moeda(l.valor), '', String(e.parcela ?? ''), `Lembrete automático de parcela (${l.documentos[0]})`);
        } else if (e.cli) {
          const cli = { ...e.cli, titulos: e.titulos };
          const vPix = round2(e.titulos.reduce((s, t) => s + valorPixTitulo(t.valorAtual, t.dias, t.juros, validade), 0));
          if (l.canal === 'EMAIL') {
            const etapas = new Set(e.etapaDoc?.values() ?? [l.etapa]);
            const padrao = emailDaEtapa(cli, etapas.size > 1 ? Number.NaN : l.etapa, emp.nome, fin, vPix, hoje);
            const link = await linkCliente(cli.codigo);
            const rod = montarRodape(fin, 'EMAIL', vPix, hoje);
            const msg = e.titulos.length === 1 && etapas.size === 1 && l.etapa <= 0
              ? await aplicarModelo([chaveFaixaEmail(e.titulos[0].faixa), 'EMAIL_TITULO'], varsTitulo(cli, e.titulos[0], emp.nome, link), padrao, rod)
              : await aplicarModelo('EMAIL_VENCIDOS', varsLista(cli.nome, e.titulos, emp.nome, 'EMAIL', link), padrao, rod);
            await enviarEmailSMTP(l.destino, msg.assunto, msg.corpo + rodapeSaidaEmail, vPix);
          } else {
            const mw = await aplicarModelo('WHATSAPP_COBRANCA', varsLista(cli.nome, e.titulos, emp.nome, 'WHATSAPP', await linkCliente(cli.codigo)),
              { corpo: mensagemWhatsApp(cli.nome, e.titulos, fin, vPix, hoje) }, '\n' + montarRodape(fin, 'WHATSAPP', vPix, hoje));
            await enviarPelaApi(l.destino, mw.corpo + rodapeSaida,
              { nome: cli.nome, valor: moeda(l.valor), qtd: e.titulos.length, vencimento: fmtData(new Date(e.titulos[0].vencimento + 'T00:00:00')) });
            await esperar(1500);   // espaça as mensagens para não parecer disparo em massa
          }
          for (const t of e.titulos) {
            const et = e.etapaDoc?.get(t.documento) ?? l.etapa;
            await registrarEnvio('REGUA', et, t.documento, new Date(t.vencimento + 'T00:00:00'), l.canal, l.codigo, true, '');
            await gravarEnvio(l.canal, l.codigo, l.cliente, t.documento, moeda(t.valorAtual), t.vendedor, String(t.parcela), `Régua automática: ${rotuloEtapa(et)}`);
          }
        }
        l.situacao = 'ENVIADO'; l.motivo = 'enviado agora'; ok++;
      } catch (err) {
        l.situacao = 'FALHA'; l.motivo = (err as Error).message.slice(0, 300); falha++;
        for (const doc of e.acordoId !== undefined ? [`ACORDO-${e.acordoId}`] : e.titulos.map((t) => t.documento)) {
          await registrarEnvio(e.acordoId !== undefined ? 'LEMBRETE' : 'REGUA', e.acordoId !== undefined ? e.parcela ?? 0 : e.etapaDoc?.get(doc) ?? l.etapa, doc, null, l.canal, l.codigo, false, l.motivo).catch(() => undefined);
        }
      }
    }
  }
  const linhas = envios.map((e) => e.linha).sort((a, b) => a.etapa - b.etapa || a.cliente.localeCompare(b.cliente));
  const qtd = (s: LinhaPreviaRegua['situacao']) => linhas.filter((l) => l.situacao === s).length;
  const resumo = enviar
    ? `${ok} mensagem(ns) enviada(s)${falha ? `, ${falha} com falha` : ''}${qtd('PULAR') ? `, ${qtd('PULAR')} pulada(s)` : ''}.`
    : `${qtd('ENVIAR')} mensagem(ns) seriam enviadas hoje${qtd('PULAR') ? `, ${qtd('PULAR')} pulada(s)` : ''}${qtd('ENVIADO') ? `, ${qtd('ENVIADO')} já enviada(s)` : ''}.`;
  return { linhas, resumo };
}

function emailDaEtapa(cli: ClientePainel, etapa: number, empresaNome: string, fin: Record<string, string>, vPix: number, hoje: Date): { assunto: string; corpo: string } {
  const misto = Number.isNaN(etapa);
  if (etapa > 0) {
    const e = emailTodosVencidos(cli, empresaNome, fin, vPix, hoje);
    if (e) return e;
  }
  const venc = (t: Titulo) => fmtData(new Date(t.vencimento + 'T00:00:00'));
  if (cli.titulos.length === 1 && !misto) {
    const t = cli.titulos[0];
    const b = etapa === 0 ? textoVenceHoje(cli.nome, t.documento, moeda(t.valorAtual), venc(t), empresaNome, t.nf) : textoAVencer(cli.nome, t.documento, moeda(t.valorAtual), venc(t), empresaNome, t.nf);
    return { assunto: b.assunto, corpo: b.corpo + montarRodape(fin, 'EMAIL', vPix, hoje) };
  }
  const lista = cli.titulos.map((t) => `Documento: ${t.documento} | Vencimento: ${venc(t)} | Valor: ${moeda(t.valorAtual)}`).join('\n');
  const total = moeda(round2(cli.titulos.reduce((s, t) => s + t.valorAtual, 0)));
  const assin = empresaNome.trim() ? `${empresaNome.trim()} – Contas a Receber.` : 'Departamento Financeiro – Contas a Receber.';
  return {
    assunto: misto ? 'Títulos em aberto' : etapa === 0 ? 'Aviso de Vencimento Hoje' : 'Notificação de Títulos a Vencer',
    corpo: `Prezado(a) ${cli.nome},\n\n` + (misto
      ? 'Seguem os compromissos financeiros que vencem ou venceram recentemente. Solicitamos, por gentileza, que verifique e programe o pagamento.\n\n'
      : etapa === 0
      ? 'Informamos que hoje é a data de vencimento dos compromissos abaixo. Solicitamos que o pagamento seja feito dentro do prazo para evitar encargos.\n\n'
      : 'Informamos que os compromissos abaixo estão próximos do vencimento. Solicitamos, por gentileza, que programe o pagamento dentro do prazo.\n\n')
      + `${lista}\n\nTotal: ${total}\n\nAgradecemos pela atenção e parceria.\n\nAtenciosamente,\n${assin}` + montarRodape(fin, 'EMAIL', vPix, hoje),
  };
}

async function registrarEnvio(tipo: 'REGUA' | 'LEMBRETE', etapa: number, doc: string, venc: Date | null, canal: string, cod: string, ok: boolean, erro: string): Promise<void> {
  await executar(`INSERT INTO dbo.Cob_ReguaEnvios (Tipo, Etapa, Documento, Vencimento, Canal, CodCliente, Ok, Erro)
    VALUES (@tipo, @etapa, @doc, @venc, @canal, @cod, @ok, @erro)`,
  { tipo, etapa, doc: doc.toUpperCase(), venc, canal, cod, ok: ok ? 1 : 0, erro: erro || null });
}
