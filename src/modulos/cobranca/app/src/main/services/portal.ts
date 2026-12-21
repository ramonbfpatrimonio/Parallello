// ============================================================
// LINK DE AUTOATENDIMENTO DO CLIENTE: /pagar/<token>
// O cliente vê os títulos em aberto, paga por PIX, propõe/aceita um acordo dentro dos
// limites definidos pela supervisão ou manda uma mensagem. Tudo cai no sistema.
// ============================================================
import * as crypto from 'crypto';
import { consultar, executar } from '../db';
import type { ClientePainel, ConfigPortal } from '../../shared/types';
import { calcularAcordo, datasParcelas } from '../core/acordo';
import { montarPainel } from '../core/painel';
import { codPadrao, fmtData, moeda, round2 } from '../core/regras';
import { registrarAcordo } from './acordos';
import { gruposSituacao, resultadosAtivos, situacoesAtivas } from './cadastros';
import { grupoDaSituacao } from '../core/painel';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { empresa, lerEntrada } from './painel';
import { criarCobranca, docsComPixPago, situacaoCobranca } from './pix';
import { definirGeradorDeLink } from './portalLink';
import { contexto, exigirSupervisor } from './usuarios';
import { registrarRecebidas } from './whatsEntrada';

const t = (v: unknown) => String(v ?? '').trim();
const num = (v: unknown, p: number) => { const x = Number(t(v).replace(',', '.')); return t(v) !== '' && Number.isFinite(x) ? x : p; };

export async function lerConfigPortal(): Promise<ConfigPortal> {
  const c = await lerConfiguracao('PORTAL');
  return {
    ativo: t(c['Ativo']).toUpperCase() === 'SIM', enderecoPublico: t(c['Endereço público']).replace(/\/+$/, ''),
    validadeDias: Math.max(1, Math.round(num(c['Validade do link (dias)'], 30))),
    permitirAcordo: t(c['Permitir acordo']).toUpperCase() !== 'NÃO', maxParcelas: Math.max(1, Math.round(num(c['Máximo de parcelas'], 3))),
    descJuros: Math.min(100, Math.max(0, num(c['Desconto nos juros (%)'], 0))), descMulta: Math.min(100, Math.max(0, num(c['Desconto na multa (%)'], 0))),
    entradaMinimaPerc: Math.min(100, Math.max(0, num(c['Entrada mínima (%)'], 20))),
    mensagem: c['Mensagem de boas-vindas'] === undefined ? 'Aqui você confere seus títulos em aberto e pode pagar na hora pelo PIX ou propor um parcelamento.' : t(c['Mensagem de boas-vindas']),
  };
}

export async function configPortalParaTela(): Promise<ConfigPortal> { exigirSupervisor(); return lerConfigPortal(); }

export async function salvarConfigPortal(c: ConfigPortal): Promise<string> {
  const s = exigirSupervisor();
  if (c.ativo && !/^https?:\/\/[^/]+/i.test(t(c.enderecoPublico))) throw new Error('Informe o endereço público (ex.: https://cobranca.suaempresa.com.br). É por ele que o cliente abre o link.');
  await salvarGrupo('PORTAL', {
    'Ativo': c.ativo ? 'SIM' : 'NÃO', 'Endereço público': t(c.enderecoPublico).replace(/\/+$/, ''), 'Validade do link (dias)': String(Math.max(1, Math.round(c.validadeDias))),
    'Permitir acordo': c.permitirAcordo ? 'SIM' : 'NÃO', 'Máximo de parcelas': String(Math.max(1, Math.round(c.maxParcelas))),
    'Desconto nos juros (%)': String(c.descJuros), 'Desconto na multa (%)': String(c.descMulta), 'Entrada mínima (%)': String(c.entradaMinimaPerc),
    'Mensagem de boas-vindas': t(c.mensagem),
  }, s.nome);
  return c.ativo ? 'Autoatendimento ligado: o {link} passa a ir nas mensagens.' : 'Autoatendimento desligado.';
}

/** Link do cliente (reaproveita o válido; cria um novo quando faltam menos de 7 dias). */
export async function gerarLink(codigo: string): Promise<string> {
  const c = await lerConfigPortal();
  if (!c.ativo || !c.enderecoPublico) return '';
  const cod = codPadrao(codigo);
  const r = await consultar<{ Token: string }>('SELECT TOP 1 Token FROM dbo.Cob_Links WHERE CodCliente = @c AND ExpiraEm > DATEADD(day, 7, GETDATE()) ORDER BY ExpiraEm DESC', { c: cod });
  let token = r[0]?.Token;
  if (!token) {
    token = crypto.randomBytes(18).toString('base64url');
    await executar('INSERT INTO dbo.Cob_Links (Token, CodCliente, ExpiraEm) VALUES (@t, @c, DATEADD(day, @d, GETDATE()))', { t: token, c: cod, d: c.validadeDias });
  }
  return `${c.enderecoPublico}/pagar/${token}`;
}
definirGeradorDeLink(gerarLink);

async function clienteDoToken(token: string): Promise<{ codigo: string } | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const r = await consultar<{ CodCliente: string }>('SELECT CodCliente FROM dbo.Cob_Links WHERE Token = @t AND ExpiraEm > GETDATE()', { t: token });
  return r[0] ? { codigo: r[0].CodCliente } : null;
}

async function carregarCliente(codigo: string): Promise<ClientePainel | null> {
  const entrada = await lerEntrada('WHERE V.[Codigo] = @c', { c: codigo });
  const p = montarPainel(entrada, 'TODOS', new Date(), false);
  return p.clientes.find((x) => x.codigo === codigo) ?? p.clientes[0] ?? null;
}

const SISTEMA_PORTAL = { nome: 'PORTAL DO CLIENTE', perfil: 'OPERADOR' as const, ehSupervisor: false, ehOperador: true };
const comoPortal = <T>(fn: () => Promise<T>) => contexto.run({ id: 'portal', sessao: { ...SISTEMA_PORTAL } as never, maquina: 'PORTAL', local: false }, fn);

// ---------------------------------------------------------------- respostas da página
export interface DadosPortal {
  empresa: string; cliente: string; mensagem: string; titulos: { doc: string; venc: string; dias: number; valor: number; juros: number; multa: number; atual: number; pix: string }[];
  acordo: { permitido: boolean; maxParcelas: number; descJuros: number; descMulta: number; entradaMinimaPerc: number };
}

export async function dadosPortal(token: string): Promise<DadosPortal | null> {
  const k = await clienteDoToken(token);
  if (!k) return null;
  await executar('UPDATE dbo.Cob_Links SET Acessos = Acessos + 1, UltimoAcesso = GETDATE() WHERE Token = @t', { t: token }).catch(() => undefined);
  const [cli, cfg, emp, pagos] = await Promise.all([carregarCliente(k.codigo), lerConfigPortal(), empresa(), docsComPixPago()]);
  if (!cli) return { empresa: emp.nome, cliente: '', mensagem: 'Não há títulos em aberto. Obrigado!', titulos: [], acordo: { permitido: false, maxParcelas: 0, descJuros: 0, descMulta: 0, entradaMinimaPerc: 0 } };
  return {
    empresa: emp.nome, cliente: cli.nome, mensagem: cfg.mensagem,
    titulos: cli.titulos.map((x) => ({
      doc: x.documento.replace(/^[A-Z0-9]{1,6}:/, ''), venc: fmtData(new Date(x.vencimento + 'T00:00:00')), dias: x.dias,
      valor: x.valor, juros: x.juros, multa: x.multa, atual: x.valorAtual, pix: pagos.get(x.documento.toUpperCase()) ?? '',
    })),
    acordo: { permitido: cfg.permitirAcordo, maxParcelas: cfg.maxParcelas, descJuros: cfg.descJuros, descMulta: cfg.descMulta, entradaMinimaPerc: cfg.entradaMinimaPerc },
  };
}

/** Converte os documentos mostrados (sem a sigla da base) de volta para as chaves. */
function escolher(cli: ClientePainel, docs: string[]) {
  const quer = new Set(docs.map((d) => t(d).toUpperCase()));
  return cli.titulos.filter((x) => quer.has(x.documento.replace(/^[A-Z0-9]{1,6}:/, '').toUpperCase()));
}

export async function pixPortal(token: string, docs: string[]) {
  const k = await clienteDoToken(token);
  if (!k) throw new Error('Link expirado. Peça um novo link ao nosso financeiro.');
  const cli = await carregarCliente(k.codigo);
  const tits = cli ? escolher(cli, docs) : [];
  if (!cli || !tits.length) throw new Error('Escolha pelo menos um título.');
  return comoPortal(() => criarCobranca({ codigo: cli.codigo, nome: cli.nome, cnpj: cli.cnpj, documentos: tits.map((x) => x.documento), valor: tits.reduce((a, x) => a + x.valorAtual, 0), origem: 'PORTAL', usuario: 'PORTAL DO CLIENTE' }));
}

export async function statusPixPortal(token: string, txid: string): Promise<string> {
  if (!(await clienteDoToken(token))) return 'EXPIRADO';
  return situacaoCobranca(txid);
}

/** Simulação para a página (mesma conta do simulador do operador). */
export function simularPortal(tits: { valor: number; juros: number; multa: number }[], cfg: ConfigPortal, entradaPerc: number, parcelas: number) {
  const base = { original: round2(tits.reduce((a, x) => a + x.valor, 0)), juros: round2(tits.reduce((a, x) => a + x.juros, 0)), multa: round2(tits.reduce((a, x) => a + x.multa, 0)) };
  const sem = calcularAcordo({ ...base, descPrincipal: 0, descJuros: cfg.descJuros, descMulta: cfg.descMulta, entrada: 0, parcelas: 0, taxaMes: 0 });
  const entrada = round2(sem.valorAcordo * Math.max(cfg.entradaMinimaPerc, entradaPerc) / 100);
  return { base, ...calcularAcordo({ ...base, descPrincipal: 0, descJuros: cfg.descJuros, descMulta: cfg.descMulta, entrada, parcelas, taxaMes: 0 }), entrada };
}

export async function acordoPortal(token: string, docs: string[], parcelas: number, ip: string): Promise<string> {
  const k = await clienteDoToken(token);
  if (!k) throw new Error('Link expirado. Peça um novo link ao nosso financeiro.');
  const cfg = await lerConfigPortal();
  if (!cfg.permitirAcordo) throw new Error('A negociação pelo link não está disponível. Fale com nosso financeiro.');
  const n = Math.round(Number(parcelas));
  if (!(n >= 1 && n <= cfg.maxParcelas)) throw new Error(`Escolha de 1 a ${cfg.maxParcelas} parcelas.`);
  const cli = await carregarCliente(k.codigo);
  const tits = cli ? escolher(cli, docs) : [];
  if (!cli || !tits.length) throw new Error('Escolha pelo menos um título.');
  const sim = simularPortal(tits, cfg, cfg.entradaMinimaPerc, n);
  const hoje = new Date();
  const datas = datasParcelas(new Date(hoje.getFullYear(), hoje.getMonth() + 1, hoje.getDate()), n, 0);
  const [resultados, situacoes, cad] = await Promise.all([resultadosAtivos(), situacoesAtivas(), lerConfiguracao('METAS')]);
  const cod = (String(cad['Códigos de promessa de pagamento'] ?? '15').split(',')[0] || '15').trim().padStart(2, '0');
  const resultado = resultados.find((r) => r.startsWith(cod)) ?? resultados[0] ?? '';
  const grupos = await gruposSituacao();
  const situacao = situacoes.find((s) => grupoDaSituacao(s, grupos) === 'ACORDO') ?? situacoes[0] ?? '';
  const msg = await comoPortal(() => registrarAcordo({
    codigo: cli.codigo, nome: cli.nome,
    titulos: tits.map((x) => ({ documento: x.documento, valorTexto: moeda(x.valorAtual), vendedor: x.vendedor, parcela: String(x.parcela), original: x.valor, juros: x.juros, multa: x.multa })),
    descPrincipal: 0, descJuros: cfg.descJuros, descMulta: cfg.descMulta,
    entrada: sim.entrada, dataEntrada: sim.entrada > 0 ? fmtData(hoje) : '',
    parcelas: sim.parcelas.map((v, i) => ({ vencimento: fmtData(datas[i]), valor: v })), taxaMes: 0,
    resultadoContato: resultado, situacao,
    observacao: `ACORDO FEITO PELO CLIENTE NO LINK DE AUTOATENDIMENTO (IP ${ip}): ENTRADA ${moeda(sim.entrada)} + ${n}X DE ${moeda(sim.parcelas[0] ?? 0)}. TOTAL ${moeda(sim.totalPagar)}.`,
  }));
  await registrarRecebidas([{ telefone: '0', texto: `[Link de autoatendimento] ${cli.nome} fechou um acordo: entrada de ${moeda(sim.entrada)} + ${n}x de ${moeda(sim.parcelas[0] ?? 0)}.`, id: '', provedor: 'PORTAL' }], cli)
    .catch(() => undefined);
  return `Acordo registrado! Entrada de ${moeda(sim.entrada)} hoje e ${n}x de ${moeda(sim.parcelas[0] ?? 0)} a partir de ${fmtData(datas[0])}. ${msg.includes('Primeiro') ? '' : ''}`;
}

export async function mensagemPortal(token: string, texto: string) {
  const k = await clienteDoToken(token);
  if (!k) throw new Error('Link expirado.');
  const cli = await carregarCliente(k.codigo);
  const tx = t(texto).slice(0, 1000);
  if (tx.length < 3) throw new Error('Escreva sua mensagem.');
  return registrarRecebidas([{ telefone: '0', texto: `[Link de autoatendimento] ${tx}`, id: '', provedor: 'PORTAL' }], cli ? { codigo: cli.codigo, nome: cli.nome } : undefined);
}

export async function simularPortalToken(token: string, docs: string[], parcelas: number) {
  const k = await clienteDoToken(token);
  if (!k) throw new Error('Link expirado.');
  const cfg = await lerConfigPortal();
  if (!cfg.permitirAcordo) throw new Error('Negociação indisponível.');
  const cli = await carregarCliente(k.codigo);
  const tits = cli ? escolher(cli, docs) : [];
  if (!tits.length) throw new Error('Escolha pelo menos um título.');
  const n = Math.min(cfg.maxParcelas, Math.max(1, Math.round(Number(parcelas) || 1)));
  const s = simularPortal(tits, cfg, cfg.entradaMinimaPerc, n);
  const hoje = new Date();
  const datas = datasParcelas(new Date(hoje.getFullYear(), hoje.getMonth() + 1, hoje.getDate()), n, 0);
  return { atualizado: s.atualizado, desconto: s.desconto, valorAcordo: s.valorAcordo, entrada: s.entrada, parcelas: s.parcelas.map((v, i) => ({ valor: v, vencimento: fmtData(datas[i]) })), total: s.totalPagar };
}
