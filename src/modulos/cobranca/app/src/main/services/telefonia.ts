// ============================================================
// LIGAÇÃO PELO SISTEMA ("clique para ligar")
// Modos:
//   TEL  - abre o softphone instalado no computador (MicroSIP, Zoiper, 3CX, Teams...) com tel:
//   SIP  - mesmo, com sip:
//   URL  - o servidor chama a API do PABX (Asterisk/Issabel, 3CX, Vono, GoTo...) com o ramal do operador
// Cada clique fica registrado (quem, quando, para qual número).
// ============================================================
import * as http from 'http';
import * as https from 'https';
import { consultar, executar } from '../db';
import type { ConfigTelefonia } from '../../shared/types';
import { codPadrao, fmtDataHora } from '../core/regras';
import { cifrarSegredo, decifrarSegredo } from '../config';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { exigirSessao, exigirSupervisor } from './usuarios';

const t = (v: unknown) => String(v ?? '').trim();

export async function lerConfigTelefonia(): Promise<ConfigTelefonia & { senha: string }> {
  const c = await lerConfiguracao('TELEFONIA');
  const modo = t(c['Modo']).toUpperCase();
  return {
    modo: (['TEL', 'SIP', 'URL'].includes(modo) ? modo : 'DESLIGADO') as ConfigTelefonia['modo'],
    prefixo: t(c['Prefixo para ligar']), tirarDDI: t(c['Tirar o 55']).toUpperCase() !== 'NÃO', dddLocal: t(c['DDD local']),
    operadora: t(c['Operadora (interurbano)']), prefixoCelular: t(c['Prefixo para celular']),
    url: t(c['URL do PABX']), metodo: t(c['Método']).toUpperCase() === 'POST' ? 'POST' : 'GET', corpo: t(c['Corpo (POST)']),
    usuario: t(c['Usuário do PABX']), temSenha: !!t(c['Senha do PABX']), senha: decifrarSegredo(t(c['Senha do PABX'])),
    ramais: t(c['Ramais']),
  };
}

export async function configTelefoniaParaTela(): Promise<ConfigTelefonia> {
  exigirSessao();
  const { senha: _s, ...c } = await lerConfigTelefonia();
  return c;
}

export async function salvarConfigTelefonia(c: ConfigTelefonia, senha: string): Promise<string> {
  const s = exigirSupervisor();
  if (c.modo === 'URL' && !/^https?:\/\//i.test(c.url)) throw new Error('Informe a URL do PABX (começando com http:// ou https://), com {ramal} e {numero} onde eles entram.');
  for (const l of c.ramais.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) if (!/^.+=\s*\S+$/.test(l)) throw new Error(`Linha de ramal inválida: "${l}". Use NOME = ramal.`);
  const v: Record<string, string> = {
    'Modo': c.modo, 'Prefixo para ligar': t(c.prefixo), 'Tirar o 55': c.tirarDDI ? 'SIM' : 'NÃO', 'DDD local': t(c.dddLocal).replace(/\D/g, ''),
    'Operadora (interurbano)': t(c.operadora).replace(/\D/g, ''), 'Prefixo para celular': t(c.prefixoCelular).replace(/[^\d*#]/g, ''),
    'URL do PABX': t(c.url), 'Método': c.metodo, 'Corpo (POST)': t(c.corpo), 'Usuário do PABX': t(c.usuario), 'Ramais': c.ramais.trim(),
  };
  if (senha) v['Senha do PABX'] = cifrarSegredo(senha);
  await salvarGrupo('TELEFONIA', v, s.nome);
  return c.modo === 'DESLIGADO' ? 'Ligação pelo sistema desligada.' : 'Telefonia salva. Clique num telefone do cliente para testar.';
}

/** Número no formato que o PABX/softphone espera. */
export function numeroParaDiscar(tel: string, c: { prefixo: string; tirarDDI: boolean; dddLocal: string; operadora?: string; prefixoCelular?: string }): string {
  let d = String(tel ?? '').replace(/\D/g, '');
  if (c.tirarDDI && d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.startsWith('0') && d.length >= 11) d = d.replace(/^0(\d{2})?(?=\d{10,11}$)/, '');   // já veio com 0 + operadora: limpa
  const ddd = String(c.dddLocal ?? '').replace(/\D/g, '');
  const op = String(c.operadora ?? '').replace(/\D/g, '');
  const celular = (d.length === 11 && d[2] === '9') || (d.length === 9 && d[0] === '9');
  if (ddd && d.length >= 10 && d.startsWith(ddd)) d = d.slice(ddd.length);                 // mesmo DDD: só o número
  else if (d.length >= 10) d = `0${op}${d}`;                                               // outro DDD: 0 + operadora + DDD + número
  return `${c.prefixo}${celular ? c.prefixoCelular ?? '' : ''}${d}`;
}

export function ramalDe(ramais: string, usuario: string): string {
  for (const l of ramais.split(/\r?\n/)) {
    const [n, r] = l.split('=').map((x) => (x ?? '').trim());
    if (n && r && n.toUpperCase() === usuario.trim().toUpperCase()) return r;
  }
  return '';
}

function chamarPabx(url: string, metodo: string, corpo: string, usuario: string, senha: string): Promise<string> {
  return new Promise((ok, erro) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: metodo, timeout: 10000, rejectUnauthorized: false,
      headers: { ...(usuario ? { Authorization: `Basic ${Buffer.from(`${usuario}:${senha}`).toString('base64')}` } : {}), ...(metodo === 'POST' ? { 'Content-Type': corpo.trim().startsWith('{') ? 'application/json' : 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(corpo) } : {}) },
    }, (res) => {
      const partes: Buffer[] = [];
      res.on('data', (d) => partes.push(d));
      res.on('end', () => {
        const txt = Buffer.concat(partes).toString('utf8').slice(0, 300);
        if ((res.statusCode ?? 0) >= 400) erro(new Error(`O PABX respondeu ${res.statusCode}: ${txt}`)); else ok(txt || `HTTP ${res.statusCode}`);
      });
    });
    req.on('timeout', () => req.destroy(new Error('O PABX não respondeu em 10 segundos.')));
    req.on('error', erro);
    if (metodo === 'POST') req.write(corpo);
    req.end();
  });
}

/** Chamado quando o operador clica no telefone. Devolve o link para o navegador abrir (TEL/SIP) ou o resultado do PABX (URL). */
export async function ligar(codigo: string, telefone: string): Promise<{ modo: string; link?: string; mensagem: string }> {
  const s = exigirSessao();
  const c = await lerConfigTelefonia();
  if (c.modo === 'DESLIGADO') throw new Error('A ligação pelo sistema está desligada (Supervisão → Telefonia).');
  const numero = numeroParaDiscar(telefone, c);
  if (numero.replace(/\D/g, '').length < 8) throw new Error('Telefone inválido.');
  const ramal = ramalDe(c.ramais, s.nome);
  let ok = true, resposta = '', link: string | undefined;
  if (c.modo === 'URL') {
    if (!ramal) throw new Error(`Seu usuário (${s.nome}) não tem ramal cadastrado em Supervisão → Telefonia.`);
    const troca = (x: string, cod: (v: string) => string) => x.replace(/\{ramal\}/gi, cod(ramal)).replace(/\{numero\}/gi, cod(numero)).replace(/\{usuario\}/gi, cod(s.nome));
    try { resposta = await chamarPabx(troca(c.url, encodeURIComponent), c.metodo, troca(c.corpo, (v) => v), c.usuario, c.senha); }
    catch (e) { ok = false; resposta = (e as Error).message; }
  } else {
    link = `${c.modo === 'SIP' ? 'sip' : 'tel'}:${numero}`;
  }
  await executar('INSERT INTO dbo.Cob_Ligacoes (Usuario, Ramal, CodCliente, Telefone, Modo, Ok, Resposta) VALUES (@u, @r, @c, @t, @m, @ok, @resp)', {
    u: s.nome, r: ramal || null, c: codPadrao(codigo) || null, t: numero.slice(0, 30), m: c.modo, ok, resp: resposta.slice(0, 500) || null,
  }).catch(() => undefined);
  if (!ok) throw new Error(`Não foi possível ligar: ${resposta}`);
  return { modo: c.modo, link, mensagem: c.modo === 'URL' ? `Ligando para ${numero} pelo ramal ${ramal}. Atenda o seu telefone.` : `Abrindo o telefone para ${numero}...` };
}

export async function ligacoesRecentes(dias: number): Promise<{ dataHora: string; usuario: string; ramal: string; codigo: string; telefone: string; ok: boolean; resposta: string }[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>('SELECT TOP 2000 * FROM dbo.Cob_Ligacoes WHERE DataHora >= DATEADD(day, -@d, GETDATE()) ORDER BY Id DESC', { d: Math.max(1, dias || 7) });
  return r.map((x) => ({ dataHora: fmtDataHora(new Date(x.DataHora)), usuario: t(x.Usuario), ramal: t(x.Ramal), codigo: t(x.CodCliente), telefone: t(x.Telefone), ok: !!x.Ok, resposta: t(x.Resposta) }));
}
