// ============================================================
// AUTOMAÇÃO: configuração, agendador e registro das execuções
// Tarefas: BACKUP, REGUA (régua de cobrança + lembrete de parcela de acordo), RESUMO (e-mail ao supervisor).
// Cada tarefa roda no máximo uma vez por dia no horário configurado (ou depois, se o servidor estava desligado).
// ============================================================
import { tarefaLiberada } from './licenca';
import { consultar, executar } from '../db';
import type { CanalRegua, ConfigVendedores, ConfigAutomacao, EstadoAutomacao, EtapaRegua, ExecucaoTarefa } from '../../shared/types';
import { fazerBackup, listarBackups, pastaBackup } from './backup';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { lerConfigWhats } from './integracoes';
import { exigirSupervisor } from './usuarios';

export type Tarefa = 'BACKUP' | 'REGUA' | 'RESUMO' | 'SEMANAL' | 'RESULTADO' | 'PERFIL' | 'VENDEDORES' | 'SNAPSHOT' | 'LIMPEZA';
const t = (v: unknown) => String(v ?? '').trim();
const sim = (v: unknown, padrao: boolean) => (t(v) === '' ? padrao : t(v).toUpperCase().startsWith('S'));
const hora = (v: unknown, padrao: string) => (/^\d{1,2}:\d{2}$/.test(t(v)) ? t(v).padStart(5, '0') : padrao);
const inteiro = (v: unknown, padrao: number) => { const n = parseInt(t(v), 10); return Number.isFinite(n) ? n : padrao; };
const canal = (v: unknown, padrao: CanalRegua): CanalRegua => (['EMAIL', 'WHATSAPP', 'AMBOS'].includes(t(v).toUpperCase()) ? t(v).toUpperCase() as CanalRegua : padrao);

export const ETAPAS_PADRAO = '-3:EMAIL:S; 0:AMBOS:S; 1:WHATSAPP:S; 7:AMBOS:S; 15:EMAIL:S; 30:AMBOS:N';

export function lerEtapas(texto: string): EtapaRegua[] {
  return t(texto).split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
    const [d, c, a] = p.split(':');
    return { dias: parseInt(d, 10), canal: canal(c, 'EMAIL'), ativo: (a ?? 'S').trim().toUpperCase() !== 'N' };
  }).filter((e) => Number.isFinite(e.dias) && e.dias >= -30 && e.dias <= 365).sort((a, b) => a.dias - b.dias);
}
const etapasTexto = (e: EtapaRegua[]) => e.map((x) => `${x.dias}:${x.canal}:${x.ativo ? 'S' : 'N'}`).join('; ');

export async function lerAutomacao(): Promise<ConfigAutomacao> {
  const c = await lerConfiguracao('AUTOMACAO');
  return {
    backup: { ativo: sim(c['Backup automático'], true), horario: hora(c['Horário do backup'], '23:30'), manterDias: inteiro(c['Backup: manter (dias)'], 30), pastaExtra: t(c['Backup: pasta extra']) },
    regua: {
      ativo: sim(c['Régua automática'], false), horario: hora(c['Horário da régua'], '09:00'), ate: hora(c['Régua: não enviar depois das'], '18:00'),
      etapas: lerEtapas(t(c['Régua: etapas']) || ETAPAS_PADRAO),
      sabado: sim(c['Régua: aos sábados'], false), domingo: sim(c['Régua: aos domingos'], false),
      pularAcordoPromessa: sim(c['Régua: pular acordo e promessa'], true),
      valorMinimo: Number(t(c['Régua: valor mínimo (R$)']).replace(',', '.')) || 0,
      maxEnvios: inteiro(c['Régua: máximo de envios por dia'], 300),
      fraseSaida: c['Régua: frase para descadastro'] === undefined ? 'Para não receber mais estes lembretes, responda SAIR.' : t(c['Régua: frase para descadastro']),
    },
    lembrete: { ativo: sim(c['Lembrete de parcela'], false), diasAntes: inteiro(c['Lembrete: dias antes'], 1), canal: canal(c['Lembrete: canal'], 'WHATSAPP') },
    resumo: { ativo: sim(c['Resumo diário'], false), horario: hora(c['Horário do resumo'], '07:30'), destinatarios: t(c['Resumo: destinatários']), semanal: sim(c['Relatório semanal'], true) },
  };
}

/** Aviso diário aos vendedores (fica aqui para o agendador ler sem import circular). */
export async function lerConfigVendedores(): Promise<ConfigVendedores> {
  const c = await lerConfiguracao('VENDEDORES');
  return {
    ativo: sim(c['Aviso aos vendedores'], false), horario: hora(c['Horário do aviso'], '08:00'),
    diasAtraso: Math.max(1, inteiro(c['Avisar a partir de (dias de atraso)'], 5)), diasBloqueio: Math.max(1, inteiro(c['Sugerir bloqueio a partir de (dias)'], 30)),
    emails: t(c['E-mails dos vendedores']), copia: t(c['Cópia para']),
  };
}

export async function salvarConfigVendedores(c: ConfigVendedores): Promise<string> {
  const s = exigirSupervisor();
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(c.horario)) throw new Error('Horário: use o formato HH:MM.');
  await salvarGrupo('VENDEDORES', {
    'Aviso aos vendedores': c.ativo ? 'SIM' : 'NÃO', 'Horário do aviso': c.horario.padStart(5, '0'),
    'Avisar a partir de (dias de atraso)': String(Math.round(c.diasAtraso)), 'Sugerir bloqueio a partir de (dias)': String(Math.round(c.diasBloqueio)),
    'Cópia para': t(c.copia),
  }, s.nome);
  return 'Aviso aos vendedores salvo.';
}

export async function salvarAutomacao(c: ConfigAutomacao): Promise<string> {
  const s = exigirSupervisor();
  const hh = (x: string, nome: string) => { if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(x)) throw new Error(`${nome}: use o formato HH:MM.`); return x.padStart(5, '0'); };
  if (c.resumo.ativo) {
    const emails = c.resumo.destinatarios.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    if (!emails.length || !emails.every((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new Error('Resumo diário: informe os e-mails dos destinatários, separados por vírgula.');
  }
  if (c.regua.ativo && !c.regua.etapas.some((e) => e.ativo)) throw new Error('Régua: deixe pelo menos uma etapa ativa.');
  if (c.regua.etapas.some((e) => !Number.isFinite(e.dias) || e.dias < -30 || e.dias > 365)) throw new Error('Régua: os dias das etapas vão de -30 a 365.');
  if (new Set(c.regua.etapas.map((e) => e.dias)).size !== c.regua.etapas.length) throw new Error('Régua: há duas etapas com o mesmo dia.');
  await salvarGrupo('AUTOMACAO', {
    'Backup automático': c.backup.ativo ? 'SIM' : 'NÃO', 'Horário do backup': hh(c.backup.horario, 'Horário do backup'),
    'Backup: manter (dias)': String(Math.max(1, Math.round(c.backup.manterDias))), 'Backup: pasta extra': t(c.backup.pastaExtra),
    'Régua automática': c.regua.ativo ? 'SIM' : 'NÃO', 'Horário da régua': hh(c.regua.horario, 'Horário da régua'),
    'Régua: não enviar depois das': hh(c.regua.ate, 'Régua: não enviar depois das'), 'Régua: etapas': etapasTexto(c.regua.etapas),
    'Régua: aos sábados': c.regua.sabado ? 'SIM' : 'NÃO', 'Régua: aos domingos': c.regua.domingo ? 'SIM' : 'NÃO',
    'Régua: pular acordo e promessa': c.regua.pularAcordoPromessa ? 'SIM' : 'NÃO',
    'Régua: valor mínimo (R$)': String(Math.max(0, c.regua.valorMinimo)), 'Régua: máximo de envios por dia': String(Math.max(1, Math.round(c.regua.maxEnvios))),
    'Régua: frase para descadastro': t(c.regua.fraseSaida),
    'Lembrete de parcela': c.lembrete.ativo ? 'SIM' : 'NÃO', 'Lembrete: dias antes': String(Math.max(0, Math.round(c.lembrete.diasAntes))), 'Lembrete: canal': c.lembrete.canal,
    'Resumo diário': c.resumo.ativo ? 'SIM' : 'NÃO', 'Horário do resumo': hh(c.resumo.horario, 'Horário do resumo'), 'Resumo: destinatários': t(c.resumo.destinatarios), 'Relatório semanal': c.resumo.semanal === false ? 'NÃO' : 'SIM',
  }, s.nome);
  return 'Automação salva.';
}

export async function estadoAutomacao(): Promise<EstadoAutomacao> {
  exigirSupervisor();
  const [config, ex, w] = await Promise.all([
    lerAutomacao(),
    consultar<{ Tarefa: string; Inicio: Date; Fim: Date | null; Ok: boolean | null; Resultado: string | null; Manual: boolean }>(
      'SELECT TOP 30 Tarefa, Inicio, Fim, Ok, Resultado, Manual FROM dbo.Cob_Execucoes ORDER BY Id DESC'),
    lerConfigWhats(),
  ]);
  const execucoes: ExecucaoTarefa[] = ex.map((e) => ({
    tarefa: e.Tarefa, inicio: new Date(e.Inicio).toISOString(), fim: e.Fim ? new Date(e.Fim).toISOString() : '',
    ok: e.Ok === null ? null : !!e.Ok, resultado: t(e.Resultado), manual: !!e.Manual,
  }));
  return { config, execucoes, pastaBackup: pastaBackup(), backups: listarBackups().slice(0, 10), whatsApi: w.modo === 'API' };
}

// ---------------------------------------------------------------- execução
const executores: Partial<Record<Tarefa, (manual: boolean) => Promise<string>>> = {};
const rodando = new Set<Tarefa>();

let aoFalhar: ((tarefa: Tarefa, erro: string) => void) | null = null;
/** Quem deve ser avisado quando uma tarefa automática falha (monitoramento). */
export function definirAoFalhar(fn: (tarefa: Tarefa, erro: string) => void): void { aoFalhar = fn; }

export function registrarExecutor(tarefa: Tarefa, fn: (manual: boolean) => Promise<string>): void { executores[tarefa] = fn; }

/** Roda a tarefa e grava o resultado em Cob_Execucoes. */
export async function rodarTarefa(tarefa: Tarefa, manual: boolean, fnPropria?: (manual: boolean) => Promise<string>): Promise<string> {
  const fn = fnPropria ?? executores[tarefa];
  if (!fn) throw new Error('Tarefa desconhecida.');
  if (rodando.has(tarefa)) throw new Error('Esta tarefa já está rodando. Aguarde terminar.');
  if (!(await tarefaLiberada(tarefa))) throw new Error('A licença do sistema venceu: as tarefas automáticas estão paradas (o sistema está só para consulta).');
  rodando.add(tarefa);
  const r = await consultar<{ Id: number }>(
    'INSERT INTO dbo.Cob_Execucoes (Tarefa, Dia, Manual) OUTPUT INSERTED.Id VALUES (@t, CAST(GETDATE() AS DATE), @m)', { t: tarefa, m: manual ? 1 : 0 });
  const id = r[0]?.Id;
  try {
    const res = await fn(manual);
    await executar('UPDATE dbo.Cob_Execucoes SET Fim = GETDATE(), Ok = 1, Resultado = @r WHERE Id = @id', { r: res, id });
    return res;
  } catch (e) {
    await executar('UPDATE dbo.Cob_Execucoes SET Fim = GETDATE(), Ok = 0, Resultado = @r WHERE Id = @id', { r: (e as Error).message, id }).catch(() => undefined);
    if (!manual) aoFalhar?.(tarefa, (e as Error).message);
    throw e;
  } finally {
    rodando.delete(tarefa);
  }
}

async function jaRodouHoje(tarefa: Tarefa): Promise<boolean> {
  const r = await consultar<{ N: number }>(
    'SELECT COUNT(*) AS N FROM dbo.Cob_Execucoes WHERE Tarefa = @t AND Dia = CAST(GETDATE() AS DATE) AND Manual = 0', { t: tarefa });
  return (r[0]?.N ?? 0) > 0;
}

const minutos = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Uma volta do agendador (chamada a cada minuto). */
export async function verificarAgenda(aviso: (msg: string) => void): Promise<void> {
  const c = await lerAutomacao();
  const v = await lerConfigVendedores();
  const agora = new Date();
  const min = agora.getHours() * 60 + agora.getMinutes();
  const dia = agora.getDay();
  const candidatas: { tarefa: Tarefa; ativo: boolean; horario: string; janelaFim?: string; hoje?: boolean }[] = [
    { tarefa: 'BACKUP', ativo: c.backup.ativo, horario: c.backup.horario },
    { tarefa: 'RESUMO', ativo: c.resumo.ativo, horario: c.resumo.horario, janelaFim: '12:00' },
    // toda segunda, no mesmo horário do resumo diário e para os mesmos destinatários
    { tarefa: 'SEMANAL', ativo: c.resumo.ativo && c.resumo.semanal !== false && dia === 1, horario: c.resumo.horario, janelaFim: '14:00' },
    // todo dia 1º: resultado do mês que acabou para o dono (e-mail do dono ou os do resumo)
    { tarefa: 'RESULTADO', ativo: c.resumo.ativo && agora.getDate() === 1, horario: c.resumo.horario, janelaFim: '18:00' },
    {
      tarefa: 'REGUA', ativo: (c.regua.ativo || c.lembrete.ativo) && !(dia === 6 && !c.regua.sabado) && !(dia === 0 && !c.regua.domingo),
      horario: c.regua.horario, janelaFim: c.regua.ate,
    },
    { tarefa: 'PERFIL', ativo: true, horario: '05:00' },
    { tarefa: 'SNAPSHOT', ativo: true, horario: '06:00' },
    { tarefa: 'LIMPEZA', ativo: true, horario: '03:00', janelaFim: '05:30' },
    { tarefa: 'VENDEDORES', ativo: v.ativo && dia !== 0 && dia !== 6, horario: v.horario, janelaFim: '18:00' },
  ];
  for (const k of candidatas) {
    if (!k.ativo || min < minutos(k.horario)) continue;
    if (k.janelaFim && min > minutos(k.janelaFim)) continue;   // fora da janela (ex.: não mandar mensagem à noite)
    if (rodando.has(k.tarefa) || !executores[k.tarefa]) continue;
    if (await jaRodouHoje(k.tarefa)) continue;
    try {
      const res = await rodarTarefa(k.tarefa, false);
      console.log(`[automação] ${k.tarefa}: ${res}`);
      const nomes: Record<string, string> = { REGUA: 'régua de cobrança', RESUMO: 'resumo diário', SEMANAL: 'relatório da semana', RESULTADO: 'resultado do mês para o dono', VENDEDORES: 'aviso aos vendedores' };
      if (nomes[k.tarefa]) aviso(`Automação (${nomes[k.tarefa]}): ${res}`);
    } catch (e) {
      console.error(`[automação] ${k.tarefa} falhou: ${(e as Error).message}`);
    }
  }
}

// backup: executor registrado aqui mesmo
registrarExecutor('BACKUP', async () => {
  const c = await lerAutomacao();
  return fazerBackup(c.backup.pastaExtra, c.backup.manterDias);
});
