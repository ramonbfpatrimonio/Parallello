// ============================================================
// PIX DINÂMICO pela API Pix padrão do Banco Central (todos os bancos seguem o mesmo contrato):
//   token: POST <urlToken> (client_credentials, certificado do banco no TLS)
//   cobrança: PUT <urlApi>/cob/<txid>       consulta: GET <urlApi>/cob/<txid>
// O pagamento é confirmado consultando o banco de tempos em tempos (não precisa abrir o servidor para a internet).
// ============================================================
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as https from 'https';
import * as path from 'path';
import * as QRCode from 'qrcode';
import { docsPagosNoBanco } from './cnab';
import { docsComComprovante } from './comprovantes';
import { consultar, executar } from '../db';
import type { ClientePainel, CobrancaPix, ConfigPix, LinhaPix } from '../../shared/types';
import { cifrarSegredo, decifrarSegredo, pastaDados } from '../config';
import { codPadrao, fmtData, fmtDataHora, gerarPixCopiaCola, moeda, round2 } from '../core/regras';
import { sqlDocsAbertos } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { exigirSessao, exigirSupervisor } from './usuarios';

const t = (v: unknown) => String(v ?? '').trim();

/** Endereços sugeridos por banco (confira no portal do desenvolvedor do seu banco). */
export const BANCOS_PIX: Record<string, { nome: string; urlApi: string; urlToken: string; escopo: string; cabecalho?: string; parametro?: string }> = {
  EFI: { nome: 'Efí (Gerencianet)', urlApi: 'https://pix.api.efipay.com.br/v2', urlToken: 'https://pix.api.efipay.com.br/oauth/token', escopo: '' },
  INTER: { nome: 'Banco Inter', urlApi: 'https://cdpj.partners.bancointer.com.br/pix/v2', urlToken: 'https://cdpj.partners.bancointer.com.br/oauth/v2/token', escopo: 'cob.write cob.read pix.read', cabecalho: 'x-conta-corrente' },
  SICOOB: { nome: 'Sicoob', urlApi: 'https://api.sicoob.com.br/pix/api/v2', urlToken: 'https://auth.sicoob.com.br/auth/realms/cooperado/protocol/openid-connect/token', escopo: 'cob.write cob.read pix.read' },
  SICREDI: { nome: 'Sicredi', urlApi: 'https://api-pix.sicredi.com.br/api/v2', urlToken: 'https://api-pix.sicredi.com.br/oauth/token', escopo: 'cob.write cob.read pix.read' },
  BB: { nome: 'Banco do Brasil', urlApi: 'https://api.bb.com.br/pix/v2', urlToken: 'https://oauth.bb.com.br/oauth/token', escopo: 'cob.write cob.read pix.read', parametro: 'gw-dev-app-key' },
  ITAU: { nome: 'Itaú', urlApi: 'https://secure.api.itau/pix_recebimentos/v2', urlToken: 'https://sts.itau.com.br/api/oauth/token', escopo: '' },
  BRADESCO: { nome: 'Bradesco', urlApi: 'https://qrpix.bradesco.com.br/v2', urlToken: 'https://qrpix.bradesco.com.br/oauth/token', escopo: '' },
  SANTANDER: { nome: 'Santander', urlApi: 'https://trust-pix.santander.com.br/api/v1', urlToken: 'https://trust-pix.santander.com.br/oauth/token', escopo: '' },
  OUTRO: { nome: 'Outro banco', urlApi: '', urlToken: '', escopo: '' },
};

const pastaPix = () => path.join(pastaDados(), 'pix');
const arqCert = () => path.join(pastaPix(), 'certificado.p12');

export async function lerConfigPix(): Promise<ConfigPix & { secret: string; senhaCert: string }> {
  const c = await lerConfiguracao('PIX');
  const banco = t(c['Banco']) || 'EFI';
  const p = BANCOS_PIX[banco] ?? BANCOS_PIX.OUTRO;
  let certificadoInfo = '';
  try { const st = fs.statSync(arqCert()); certificadoInfo = `certificado.p12 (${Math.round(st.size / 1024)} KB, enviado em ${fmtData(st.mtime)})`; } catch { /* sem certificado */ }
  return {
    ativo: t(c['Ativo']).toUpperCase() === 'SIM', banco,
    urlApi: (t(c['URL da API']) || p.urlApi).replace(/\/+$/, ''), urlToken: t(c['URL do token']) || p.urlToken, escopo: c['Escopo'] === undefined ? p.escopo : t(c['Escopo']),
    clientId: t(c['Client ID']), secret: decifrarSegredo(t(c['Client Secret'])), temSecret: !!t(c['Client Secret']),
    temCertificado: !!certificadoInfo, certificadoInfo, senhaCert: decifrarSegredo(t(c['Senha do certificado'])), temSenhaCertificado: !!t(c['Senha do certificado']),
    chave: t(c['Chave PIX']), expiracaoHoras: Math.max(1, parseInt(t(c['Validade (horas)']), 10) || 72),
    cabecalhoNome: c['Cabeçalho extra'] === undefined ? p.cabecalho ?? '' : t(c['Cabeçalho extra']), cabecalhoValor: t(c['Valor do cabeçalho']),
    parametroNome: c['Parâmetro extra'] === undefined ? p.parametro ?? '' : t(c['Parâmetro extra']), parametroValor: t(c['Valor do parâmetro']),
    consultaMinutos: Math.max(1, parseInt(t(c['Consultar pagamentos a cada (min)']), 10) || 3),
  };
}

export async function configPixParaTela(): Promise<ConfigPix> {
  exigirSupervisor();
  const { secret: _a, senhaCert: _b, ...c } = await lerConfigPix();
  return c;
}

export async function salvarConfigPix(c: ConfigPix, segredos: { secret?: string; senhaCert?: string }): Promise<string> {
  const s = exigirSupervisor();
  if (c.ativo) {
    if (!/^https:\/\//i.test(c.urlApi) || !/^https:\/\//i.test(c.urlToken)) throw new Error('Informe a URL da API e a URL do token (começando com https://).');
    if (!t(c.clientId)) throw new Error('Informe o Client ID do aplicativo cadastrado no banco.');
    if (!t(c.chave)) throw new Error('Informe a chave PIX que vai receber os pagamentos.');
  }
  const v: Record<string, string> = {
    'Ativo': c.ativo ? 'SIM' : 'NÃO', 'Banco': c.banco, 'URL da API': t(c.urlApi), 'URL do token': t(c.urlToken), 'Escopo': t(c.escopo),
    'Client ID': t(c.clientId), 'Chave PIX': t(c.chave), 'Validade (horas)': String(Math.max(1, Math.round(c.expiracaoHoras || 72))),
    'Cabeçalho extra': t(c.cabecalhoNome), 'Valor do cabeçalho': t(c.cabecalhoValor), 'Parâmetro extra': t(c.parametroNome), 'Valor do parâmetro': t(c.parametroValor),
    'Consultar pagamentos a cada (min)': String(Math.max(1, Math.round(c.consultaMinutos || 3))),
  };
  if (segredos.secret) v['Client Secret'] = cifrarSegredo(segredos.secret);
  if (segredos.senhaCert !== undefined && segredos.senhaCert !== '') v['Senha do certificado'] = cifrarSegredo(segredos.senhaCert);
  await salvarGrupo('PIX', v, s.nome);
  tokenCache = null;
  return c.ativo ? 'Configuração do PIX salva. Use "Testar" para conferir.' : 'PIX dinâmico desligado: o sistema continua usando o PIX da chave (sem confirmação automática).';
}

/** Recebe o arquivo .p12/.pfx do banco (upload pela tela). */
export async function salvarCertificado(conteudo: Buffer): Promise<string> {
  exigirSupervisor();
  if (conteudo.length < 200 || conteudo.length > 200 * 1024) throw new Error('Arquivo de certificado inválido. Envie o .p12 ou .pfx fornecido pelo banco.');
  fs.mkdirSync(pastaPix(), { recursive: true });
  fs.writeFileSync(arqCert(), conteudo);
  tokenCache = null;
  return 'Certificado recebido e guardado no servidor.';
}

// ---------------------------------------------------------------- chamadas HTTPS com certificado
interface Resp { status: number; corpo: any }
function requisitar(c: Awaited<ReturnType<typeof lerConfigPix>>, metodo: string, url: string, cab: Record<string, string>, corpo?: string): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (c.parametroNome && c.parametroValor) u.searchParams.set(c.parametroNome, c.parametroValor);
    let pfx: Buffer | undefined;
    try { pfx = fs.readFileSync(arqCert()); } catch { /* alguns bancos não exigem */ }
    const req = https.request(u, {
      method: metodo, pfx, passphrase: c.senhaCert || undefined, timeout: 30000,
      headers: { Accept: 'application/json', ...(c.cabecalhoNome && c.cabecalhoValor ? { [c.cabecalhoNome]: c.cabecalhoValor } : {}), ...cab, ...(corpo ? { 'Content-Length': Buffer.byteLength(corpo) } : {}) },
    }, (res) => {
      const partes: Buffer[] = [];
      res.on('data', (d) => partes.push(d));
      res.on('end', () => {
        const txt = Buffer.concat(partes).toString('utf8');
        let j: any = txt;
        try { j = JSON.parse(txt); } catch { /* texto */ }
        resolve({ status: res.statusCode ?? 0, corpo: j });
      });
    });
    req.on('timeout', () => req.destroy(new Error('o banco não respondeu em 30 segundos')));
    req.on('error', (e) => reject(new Error(/mac verify|pkcs12|unsupported/i.test(e.message)
      ? 'Não foi possível abrir o certificado. Confira a senha do certificado.' : `Falha ao falar com o banco: ${e.message}`)));
    if (corpo) req.write(corpo);
    req.end();
  });
}

let tokenCache: { token: string; expira: number } | null = null;

async function token(c: Awaited<ReturnType<typeof lerConfigPix>>): Promise<string> {
  if (tokenCache && tokenCache.expira > Date.now() + 30000) return tokenCache.token;
  const form = new URLSearchParams({ grant_type: 'client_credentials', ...(c.escopo ? { scope: c.escopo } : {}), ...(c.secret ? {} : { client_id: c.clientId }) }).toString();
  const basic: Record<string, string> = c.secret ? { Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.secret}`).toString('base64')}` } : {};
  // a maioria aceita formulário; a Efí aceita JSON e formulário
  const r = await requisitar(c, 'POST', c.urlToken, { 'Content-Type': 'application/x-www-form-urlencoded', ...basic }, form);
  if (r.status >= 300 || !r.corpo?.access_token) {
    throw new Error(`O banco recusou a autenticação (HTTP ${r.status}). Confira Client ID, Client Secret, certificado e escopo. ${typeof r.corpo === 'object' ? JSON.stringify(r.corpo).slice(0, 300) : String(r.corpo).slice(0, 300)}`);
  }
  tokenCache = { token: r.corpo.access_token, expira: Date.now() + (Number(r.corpo.expires_in) || 300) * 1000 };
  return tokenCache.token;
}

function erroBanco(r: Resp, oque: string): Error {
  const d = typeof r.corpo === 'object' ? (r.corpo.detail || r.corpo.title || r.corpo.mensagem || JSON.stringify(r.corpo)) : String(r.corpo);
  return new Error(`O banco recusou ${oque} (HTTP ${r.status}): ${String(d).slice(0, 300)}`);
}

// ---------------------------------------------------------------- cobrança
const txidNovo = () => `COB${Date.now().toString(36)}${crypto.randomBytes(9).toString('hex')}`.toUpperCase().slice(0, 35);

export interface DadosCobranca { codigo: string; nome: string; cnpj: string; documentos: string[]; valor: number; origem: 'OPERADOR' | 'PORTAL'; usuario: string }

/** Cria a cobrança no banco (ou, sem API, devolve o PIX da chave com valor). */
export async function criarCobranca(d: DadosCobranca): Promise<CobrancaPix> {
  const valor = round2(d.valor);
  if (!(valor > 0)) throw new Error('Valor do PIX inválido.');
  const c = await lerConfigPix();
  if (!c.ativo) {
    const fin = await lerConfiguracao('FINANCEIRO');
    const payload = gerarPixCopiaCola(fin, valor);
    if (!payload) throw new Error('Nem o PIX dinâmico nem a chave PIX estão configurados (Configurações → Financeiro → Chave PIX).');
    return {
      txid: '', valor, copiaECola: payload, qrCode: await QRCode.toDataURL(payload, { width: 300, margin: 1 }), expiraEm: '', dinamico: false,
      aviso: 'PIX da chave da empresa: o pagamento não é confirmado automaticamente. Ligue o PIX dinâmico em Supervisão → PIX para confirmar sozinho.',
    };
  }
  const txid = txidNovo();
  const doc = d.cnpj.replace(/\D/g, '');
  const corpo = {
    calendario: { expiracao: c.expiracaoHoras * 3600 },
    ...(doc.length === 14 ? { devedor: { cnpj: doc, nome: d.nome.slice(0, 200) } } : doc.length === 11 ? { devedor: { cpf: doc, nome: d.nome.slice(0, 200) } } : {}),
    valor: { original: valor.toFixed(2) },
    chave: c.chave,
    solicitacaoPagador: `Pagamento de ${d.documentos.length} título(s)`.slice(0, 140),
    infoAdicionais: [{ nome: 'Titulos', valor: d.documentos.join(', ').slice(0, 200) }],
  };
  const tk = await token(c);
  const r = await requisitar(c, 'PUT', `${c.urlApi}/cob/${txid}`, { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, JSON.stringify(corpo));
  if (r.status >= 300) throw erroBanco(r, 'a cobrança PIX');
  const copia = t(r.corpo?.pixCopiaECola || r.corpo?.brcode || r.corpo?.qrcode || r.corpo?.textoImagemQRcode);
  if (!copia) throw new Error('O banco criou a cobrança mas não devolveu o "copia e cola". Confira se a API é a v2 do Pix.');
  const expira = new Date(Date.now() + c.expiracaoHoras * 3600 * 1000);
  await executar(`INSERT INTO dbo.Cob_Pix (Txid, ExpiraEm, CodCliente, Cliente, Documentos, Valor, CopiaECola, Origem, Usuario)
    VALUES (@txid, @exp, @cod, @nome, @docs, @valor, @copia, @origem, @u)`,
  { txid, exp: expira, cod: codPadrao(d.codigo), nome: d.nome, docs: d.documentos.join(', '), valor, copia, origem: d.origem, u: d.usuario });
  return { txid, valor, copiaECola: copia, qrCode: await QRCode.toDataURL(copia, { width: 300, margin: 1 }), expiraEm: fmtDataHora(expira), dinamico: true };
}

/** Botão "Gerar PIX" do painel do operador. */
export async function gerarPixOperador(cli: ClientePainel, documentos: string[]): Promise<CobrancaPix> {
  const s = exigirSessao();
  const titulos = documentos.length ? cli.titulos.filter((x) => documentos.includes(x.documento)) : cli.titulos;
  if (!titulos.length) throw new Error('Nenhum título selecionado.');
  return criarCobranca({
    codigo: cli.codigo, nome: cli.nome, cnpj: cli.cnpj, documentos: titulos.map((x) => x.documento),
    valor: titulos.reduce((a, x) => a + x.valorAtual, 0), origem: 'OPERADOR', usuario: s.nome,
  });
}

export async function situacaoCobranca(txid: string): Promise<string> {
  const r = await consultar<{ Status: string }>('SELECT Status FROM dbo.Cob_Pix WHERE Txid = @t', { t: txid });
  return r[0]?.Status ?? 'DESCONHECIDA';
}

/** Consulta no banco as cobranças em aberto e marca as pagas. Devolve os avisos. */
export async function conferirPagamentos(): Promise<string[]> {
  const c = await lerConfigPix();
  if (!c.ativo) return [];
  const pend = await consultar<{ Txid: string; CodCliente: string; Cliente: string; Documentos: string; Valor: number; ExpiraEm: Date | null }>(
    `SELECT TOP 200 Txid, CodCliente, Cliente, Documentos, Valor, ExpiraEm FROM dbo.Cob_Pix
     WHERE Status = 'ATIVA' AND CriadoEm >= DATEADD(day, -10, GETDATE()) ORDER BY ISNULL(UltimaConsulta, '2000-01-01')`);
  if (!pend.length) return [];
  const tk = await token(c);
  const avisos: string[] = [];
  for (const p of pend) {
    const r = await requisitar(c, 'GET', `${c.urlApi}/cob/${p.Txid}`, { Authorization: `Bearer ${tk}` }).catch(() => null);
    if (!r || r.status >= 300) continue;
    const st = t(r.corpo?.status).toUpperCase();
    const px = Array.isArray(r.corpo?.pix) ? r.corpo.pix[0] : null;
    if (st === 'CONCLUIDA' || px) {
      const valor = Number(px?.valor ?? p.Valor) || Number(p.Valor);
      const quando = px?.horario ? new Date(px.horario) : new Date();
      const pagador = t(px?.pagador?.nome || px?.infoPagador || '');
      await executar(`UPDATE dbo.Cob_Pix SET Status = 'PAGA', PagoEm = @q, ValorPago = @v, E2EId = @e, Pagador = @pg, UltimaConsulta = GETDATE() WHERE Txid = @t`,
        { q: quando, v: valor, e: t(px?.endToEndId) || null, pg: pagador || null, t: p.Txid });
      for (const doc of String(p.Documentos ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
        await executar(`INSERT INTO dbo.Cob_Historico (DataHora, CodCliente, Cliente, Documento, Valor, Observacao, Situacao, Usuario, Tipo)
          VALUES (GETDATE(), @c, @n, @d, @v, @o, 'PIX RECEBIDO', 'SISTEMA', 'PIX')`,
        { c: p.CodCliente, n: p.Cliente, d: doc, v: moeda(valor), o: `PIX RECEBIDO ${moeda(valor)} EM ${fmtDataHora(quando)} (TXID ${p.Txid}). AGUARDANDO BAIXA NO ERP.` });
      }
      avisos.push(`PIX recebido: ${p.Cliente} pagou ${moeda(valor)}.`);
    } else if (st.startsWith('REMOVIDA') || (p.ExpiraEm && new Date(p.ExpiraEm) < new Date())) {
      await executar("UPDATE dbo.Cob_Pix SET Status = 'EXPIRADA', UltimaConsulta = GETDATE() WHERE Txid = @t", { t: p.Txid });
    } else {
      await executar('UPDATE dbo.Cob_Pix SET UltimaConsulta = GETDATE() WHERE Txid = @t', { t: p.Txid });
    }
  }
  return avisos;
}

export async function testarPix(): Promise<string> {
  exigirSupervisor();
  const c = await lerConfigPix();
  if (!c.ativo) throw new Error('Ligue o PIX dinâmico e salve antes de testar.');
  tokenCache = null;
  await token(c);
  return 'Conexão com o banco ok: certificado e credenciais aceitos.';
}

/** Documentos com PIX pago nos últimos 15 dias (para a fila e a régua). */
export async function docsComPixPago(): Promise<Map<string, string>> {
  const r = await consultar<{ Documentos: string; PagoEm: Date; ValorPago: number }>(
    "SELECT Documentos, PagoEm, ValorPago FROM dbo.Cob_Pix WHERE Status = 'PAGA' AND PagoEm >= DATEADD(day, -15, GETDATE())").catch(() => []);
  const m = new Map<string, string>();
  for (const x of r) for (const d of String(x.Documentos ?? '').split(',').map((y) => y.trim().toUpperCase()).filter(Boolean)) {
    m.set(d, `PIX de ${moeda(Number(x.ValorPago))} pago em ${fmtData(new Date(x.PagoEm))}`);
  }
  // boletos pagos que vieram no arquivo de retorno do banco também param a cobrança
  for (const [d, t] of await docsPagosNoBanco()) if (!m.has(d)) m.set(d, t);
  // comprovante anexado pelo operador (aguardando baixa) também para a régua e o link do cliente
  for (const [d, c] of await docsComComprovante().catch(() => new Map())) if (!m.has(d)) m.set(d, c.texto);
  return m;
}

/** Supervisão → PIX recebidos (e quais ainda precisam de baixa no ERP). */
export async function listarPix(dias: number): Promise<LinhaPix[]> {
  exigirSessao();
  const r = await consultar<Record<string, any>>(`SELECT TOP 1000 * FROM dbo.Cob_Pix WHERE CriadoEm >= DATEADD(day, -@d, GETDATE()) ORDER BY CriadoEm DESC`, { d: Math.max(1, dias || 30) });
  const docs = [...new Set(r.flatMap((x) => String(x.Documentos ?? '').split(',').map((y) => y.trim().toUpperCase()).filter(Boolean)))];
  const abertos = new Set<string>();
  if (docs.length) {
    const sub = await sqlDocsAbertos();
    for (let i = 0; i < docs.length; i += 900) {
      const p: Record<string, unknown> = {};
      const nomes = docs.slice(i, i + 900).map((d, j) => { p[`d${j}`] = d; return `@d${j}`; });
      (await consultar<{ Doc: string }>(`SELECT DISTINCT C.[Doc] FROM ${sub} AS C WHERE C.[Doc] IN (${nomes.join(',')})`, p)).forEach((x) => abertos.add(String(x.Doc).toUpperCase()));
    }
  }
  return r.map((x) => {
    const ds = String(x.Documentos ?? '').split(',').map((y) => y.trim()).filter(Boolean);
    return {
      txid: t(x.Txid), criadoEm: fmtDataHora(new Date(x.CriadoEm)), codigo: t(x.CodCliente), cliente: t(x.Cliente), documentos: ds,
      valor: Number(x.Valor) || 0, status: t(x.Status), origem: t(x.Origem), usuario: t(x.Usuario),
      pagoEm: x.PagoEm ? fmtDataHora(new Date(x.PagoEm)) : '', valorPago: Number(x.ValorPago) || 0, pagador: t(x.Pagador),
      docsAbertos: ds.filter((d) => abertos.has(d.toUpperCase())).length,
    };
  });
}
