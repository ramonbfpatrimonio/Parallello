// ============================================================
// MONITORAMENTO: e-mail de alerta quando algo para de funcionar
// - tarefa automática que falhou (backup, régua, resumo...)
// - banco de dados fora do ar por mais de 5 minutos (e quando volta)
// - último backup com mais de 2 dias
// - pouco espaço em disco na pasta de dados
// - erro inesperado no servidor
// O e-mail usa o SMTP do sistema; a configuração fica guardada em memória para funcionar
// mesmo com o banco fora do ar.
// ============================================================
import * as fs from 'fs';
import * as os from 'os';
import type * as nodemailer from 'nodemailer';
import { consultar } from '../db';
import type { ConfigAlertas } from '../../shared/types';
import { pastaDados } from '../config';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { transporteSistema } from './integracoes';
import { exigirSupervisor } from './usuarios';

const t = (v: unknown) => String(v ?? '').trim();
let guardado: { cfg: ConfigAlertas; tr: { transporte: nodemailer.Transporter; de: string } | null; quando: number } | null = null;
const ultimoEnvio = new Map<string, number>();

export async function lerConfigAlertas(): Promise<ConfigAlertas> {
  const c = await lerConfiguracao('ALERTAS');
  return {
    ativo: t(c['Alertas por e-mail']).toUpperCase() === 'SIM', emails: t(c['E-mails']),
    diasBackup: Math.max(1, parseInt(t(c['Avisar se o backup tiver mais de (dias)']), 10) || 2),
    discoMinimoGb: Math.max(0, Number(t(c['Avisar com espaço livre abaixo de (GB)']).replace(',', '.')) || 2),
  };
}

export async function salvarConfigAlertas(c: ConfigAlertas): Promise<string> {
  const s = exigirSupervisor();
  const emails = c.emails.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  if (c.ativo && (!emails.length || !emails.every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))) throw new Error('Informe os e-mails que recebem os alertas, separados por vírgula.');
  await salvarGrupo('ALERTAS', {
    'Alertas por e-mail': c.ativo ? 'SIM' : 'NÃO', 'E-mails': emails.join(', '),
    'Avisar se o backup tiver mais de (dias)': String(Math.round(c.diasBackup)), 'Avisar com espaço livre abaixo de (GB)': String(c.discoMinimoGb),
  }, s.nome);
  guardado = null;
  await atualizarGuardado();
  return 'Alertas salvos.';
}

/** Lê e guarda em memória a configuração (chamado a cada volta do agendador, com o banco no ar). */
export async function atualizarGuardado(): Promise<void> {
  if (guardado && Date.now() - guardado.quando < 10 * 60000) return;
  try {
    const cfg = await lerConfigAlertas();
    let tr: { transporte: nodemailer.Transporter; de: string } | null = null;
    try { tr = await transporteSistema(); } catch { tr = null; }
    guardado = { cfg, tr, quando: Date.now() };
  } catch { /* banco fora: mantém o que tinha */ }
}

/** Envia o alerta (no máximo um por assunto a cada 6 horas). */
export async function alertar(chave: string, assunto: string, texto: string, forcar = false): Promise<string> {
  const g = guardado;
  if (!g || (!g.cfg.ativo && !forcar)) return 'Alertas desligados.';
  if (!g.tr) return 'Sem SMTP do sistema configurado: o alerta não foi enviado.';
  const agora = Date.now();
  if (!forcar && agora - (ultimoEnvio.get(chave) ?? 0) < 6 * 3600000) return 'Alerta já enviado há pouco.';
  ultimoEnvio.set(chave, agora);
  const para = g.cfg.emails;
  if (!para) return 'Nenhum e-mail para alertas.';
  await g.tr.transporte.sendMail({
    from: g.tr.de, to: para, subject: `[Cobrança] ${assunto}`,
    text: `${texto}\n\nServidor: ${os.hostname()}\nQuando: ${new Date().toLocaleString('pt-BR')}\n\nAlerta automático do sistema de cobrança. Para mudar os destinatários: Supervisão → Alertas.`,
  });
  return `Alerta enviado para ${para}.`;
}

// ---------------------------------------------------------------- verificações periódicas
let bancoForaDesde = 0;
let avisouBancoFora = false;
let ultimaVerificacaoLonga = 0;

/** Chamado a cada minuto pelo agendador. */
export async function verificar(bancoNoAr: boolean): Promise<void> {
  if (!bancoNoAr) {
    if (!bancoForaDesde) bancoForaDesde = Date.now();
    if (!avisouBancoFora && Date.now() - bancoForaDesde > 5 * 60000) {
      avisouBancoFora = true;
      await alertar('banco', 'Banco de dados fora do ar', `O sistema de cobrança não consegue falar com o SQL Server desde ${new Date(bancoForaDesde).toLocaleString('pt-BR')}. A equipe não consegue trabalhar até o banco voltar.`).catch(() => undefined);
    }
    return;
  }
  if (bancoForaDesde) {
    if (avisouBancoFora) await alertar('banco-volta', 'Banco de dados voltou', `A conexão com o SQL Server voltou às ${new Date().toLocaleTimeString('pt-BR')} (estava fora desde ${new Date(bancoForaDesde).toLocaleString('pt-BR')}).`, true).catch(() => undefined);
    bancoForaDesde = 0; avisouBancoFora = false;
  }
  await atualizarGuardado();
  if (Date.now() - ultimaVerificacaoLonga < 3600000) return;   // o resto, uma vez por hora
  ultimaVerificacaoLonga = Date.now();
  const cfg = guardado?.cfg;
  if (!cfg?.ativo) return;
  const r = await consultar<{ Fim: Date | null }>("SELECT MAX(Fim) AS Fim FROM dbo.Cob_Execucoes WHERE Tarefa = 'BACKUP' AND Ok = 1").catch(() => []);
  const ult = r[0]?.Fim ? new Date(r[0].Fim) : null;
  if (!ult || Date.now() - ult.getTime() > cfg.diasBackup * 86400000) {
    await alertar('backup-velho', 'Backup atrasado', ult ? `O último backup que deu certo foi em ${ult.toLocaleString('pt-BR')}.` : 'Nenhum backup feito ainda.').catch(() => undefined);
  }
  try {
    const st = fs.statfsSync(pastaDados());
    const livreGb = (st.bavail * st.bsize) / 1073741824;
    if (cfg.discoMinimoGb > 0 && livreGb < cfg.discoMinimoGb) {
      await alertar('disco', 'Pouco espaço em disco', `Restam ${livreGb.toFixed(1).replace('.', ',')} GB livres no disco da pasta ${pastaDados()}. O backup pode parar de funcionar.`).catch(() => undefined);
    }
  } catch { /* statfs indisponível */ }
}

/** Erro inesperado que derrubaria o servidor. */
export function erroInesperado(e: unknown): void {
  const m = e instanceof Error ? `${e.message}\n\n${e.stack ?? ''}` : String(e);
  console.error('[erro inesperado]', m);
  void alertar('erro', 'Erro inesperado no servidor', m.slice(0, 4000)).catch(() => undefined);
}

export function estadoSaude(bancoNoAr: boolean, versao: string): { ok: boolean; banco: boolean; versao: string; noArDesde: string } {
  return { ok: bancoNoAr, banco: bancoNoAr, versao, noArDesde: new Date(Date.now() - process.uptime() * 1000).toISOString() };
}
