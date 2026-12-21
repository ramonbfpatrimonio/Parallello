// ============================================================
// BIRÔ (Serasa / SPC / Boa Vista): inclusão e exclusão por ARQUIVO, pronto para WEBSERVICE.
//  - Prazo vencido → "Gerar arquivo de inclusão": monta o arquivo no layout do birô, guarda o lote
//    e passa os títulos para Enviados.
//  - Pagou: tirar o nome → "Gerar arquivo de exclusão": idem, para retirar o nome.
//  - Retorno do birô: lê o arquivo de resposta e marca Negativado / Baixado, ou devolve com o erro.
//  - Webservice: o mesmo caminho, trocando o arquivo pela chamada do provedor (biroWebservice.ts).
// O layout (posições de cada campo) é cadastrado na tela, a partir do manual que o birô entrega.
// ============================================================
import { consultar, executar } from '../db';
import type { ConfigBiro, EnderecoDevedor, LayoutBiro, LinhaNegativacao, LoteBiro, PendenciaBiro, RetornoBiroLayout } from '../../shared/types';
import { conferirLayout, layoutInicial, lerRetorno, montarArquivo, retornoInicial, semAcento, type LinhaRetornoBiro } from '../core/layoutBiro';
import { fmtData, round2 } from '../core/regras';
import { cifrarSegredo, decifrarSegredo } from '../config';
import { basesErp, fonteErp, usandoTabelasPadrao } from '../erp';
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import { lerCredores } from './documentos';
import { funilNegativacao } from './negativacao';
import { auditar } from './auditoria';
import { exigirSupervisor } from './usuarios';
import { NOME_BIRO, provedorWs, testarEndereco, type ItemBiro, type RespostaBiro } from './biroWebservice';

const so = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const t = (s: unknown) => String(s ?? '').trim();

// ---------------- configuração ----------------
function padrao(): ConfigBiro {
  return {
    biro: 'SERASA', modo: 'ARQUIVO', codigoAssociado: '', natureza: 'DP', codInclusao: 'I', codExclusao: 'E', motivoBaixa: '01',
    codPessoaJ: 'J', codPessoaF: 'F', codDocCnpj: '1', codDocCpf: '2', nomeArquivo: '{biro}_{tipo}_{data}_{seq}', extensao: 'txt', sequencial: 0,
    layoutInclusao: layoutInicial(), usarMesmoLayoutExclusao: true, layoutExclusao: layoutInicial(), retorno: retornoInicial(),
    ws: { url: '', usuario: '', temSenha: false, ambiente: 'HOMOLOGACAO', observacao: '' },
  };
}

async function lerTudo(): Promise<{ cfg: ConfigBiro; senha: string }> {
  const m = await lerConfiguracao('BIRO');
  const p = padrao();
  let salvo: Partial<ConfigBiro> = {};
  try { salvo = JSON.parse(m['Config'] || '{}'); } catch { /* config corrompida: usa o padrão */ }
  const cfg: ConfigBiro = { ...p, ...salvo, ws: { ...p.ws, ...(salvo.ws ?? {}) }, retorno: { ...p.retorno, ...(salvo.retorno ?? {}) } };
  cfg.sequencial = Math.max(0, Math.round(Number(m['Sequencial']) || 0));
  const senha = decifrarSegredo(m['Senha WS'] ?? '');
  cfg.ws.temSenha = !!senha;
  delete cfg.ws.senha;
  return { cfg, senha };
}

export async function lerConfigBiro(): Promise<ConfigBiro> {
  exigirSupervisor();
  return (await lerTudo()).cfg;
}

export async function salvarConfigBiro(c: ConfigBiro): Promise<string> {
  const s = exigirSupervisor();
  const atual = await lerTudo();
  const limpo: ConfigBiro = { ...padrao(), ...c, ws: { ...c.ws, temSenha: false } };
  delete limpo.ws.senha;
  if (!['SERASA', 'SPC', 'BOAVISTA'].includes(limpo.biro)) throw new Error('Escolha o birô.');
  if (limpo.ws.url && !/^https:\/\//i.test(limpo.ws.url)) throw new Error('O endereço do webservice precisa começar com https://');
  const valores: Record<string, string> = { Config: JSON.stringify({ ...limpo, sequencial: undefined }) };
  if (c.ws.senha !== undefined && c.ws.senha !== '') valores['Senha WS'] = cifrarSegredo(c.ws.senha);
  if (Number.isFinite(c.sequencial) && c.sequencial !== atual.cfg.sequencial) valores['Sequencial'] = String(Math.max(0, Math.round(c.sequencial)));
  await salvarGrupo('BIRO', valores, s.nome);
  await auditar('BIRO_CONFIG', `${limpo.biro} · ${limpo.modo}`, true);
  return 'Configuração do birô salva.';
}

const layoutDe = (cfg: ConfigBiro, tipo: 'I' | 'E'): LayoutBiro => (tipo === 'E' && !cfg.usarMesmoLayoutExclusao ? cfg.layoutExclusao : cfg.layoutInclusao);

// ---------------- endereço do devedor ----------------
const PISTAS: Record<keyof Omit<EnderecoDevedor, 'cnpj' | 'origem'>, RegExp> = {
  nome: /^(raz(ao)?_?soc(ial)?|razao|nome_?razao|nomerazao)$/i,
  endereco: /^(endereco|ender|end|logradouro|rua)$/i,
  numero: /^(numero|num|nro|nr|nro_?end)$/i,
  complemento: /^(complemento|compl|complem)$/i,
  bairro: /^(bairro|bair)$/i,
  cidade: /^(cidade|municipio|munic|nome_?cidade)$/i,
  uf: /^(uf|estado|sigla_?uf)$/i,
  cep: /^(cep|cod_?cep)$/i,
};
function pelaPista(linha: Record<string, unknown>): Partial<EnderecoDevedor> {
  const out: Record<string, string> = {};
  for (const [k, re] of Object.entries(PISTAS)) {
    const col = Object.keys(linha).find((c) => re.test(semAcento(c).replace(/\s+/g, '_')));
    if (col && t(linha[col])) out[k] = t(linha[col]);
  }
  return out;
}

/** Endereço: o digitado na tela vale primeiro; senão, o do cadastro do ERP (qualquer empresa com o mesmo CNPJ/CPF). */
export async function enderecoDevedor(cnpj: string): Promise<EnderecoDevedor> {
  const d = so(cnpj);
  const vazio: EnderecoDevedor = { cnpj: d, nome: '', endereco: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', cep: '', origem: '' };
  if (!d) return vazio;
  const man = (await consultar<Record<string, string>>('SELECT * FROM dbo.Cob_BiroEndereco WHERE Cnpj = @c', { c: d }))[0];
  if (man && t(man.Endereco)) {
    return { cnpj: d, nome: t(man.Nome), endereco: t(man.Endereco), numero: t(man.Numero), complemento: t(man.Complemento), bairro: t(man.Bairro),
      cidade: t(man.Cidade), uf: t(man.UF).toUpperCase(), cep: so(man.CEP), origem: 'digitado' };
  }
  const limpaDoc = (col: string) => `REPLACE(REPLACE(REPLACE(REPLACE(CAST(${col} AS NVARCHAR(40)), '.', ''), '/', ''), '-', ''), ' ', '')`;
  for (const b of await basesErp().catch(() => [])) {
    try {
      let linha: Record<string, unknown> | undefined;
      if (usandoTabelasPadrao()) {
        linha = (await consultar<Record<string, unknown>>(`SELECT TOP 1 RazaoSocial, Endereco, Numero, Complemento, Bairro, Cidade, UF, CEP FROM dbo.Cob_ErpClientes
          WHERE Base = @b AND ${limpaDoc('Documento')} = @d ORDER BY CASE WHEN Endereco IS NULL THEN 1 ELSE 0 END`, { b: b.banco, d }))[0];
      } else {
        linha = (await consultar<Record<string, unknown>>(`SELECT TOP 1 * FROM ${fonteErp(b.banco, 'Clientes')} AS CL WHERE ${limpaDoc('CL.[NroInsc]')} = @d`, { d }))[0];
      }
      if (!linha) continue;
      const e = pelaPista(linha);
      if (e.endereco) return { ...vazio, ...e, uf: t(e.uf).toUpperCase().slice(0, 2), cep: so(e.cep), origem: `cadastro do ERP (${b.nome})` };
      if (e.nome && !vazio.nome) vazio.nome = e.nome;
    } catch { /* base fora do ar ou sem a tabela: tenta a próxima */ }
  }
  return vazio;
}

export async function salvarEnderecoDevedor(e: EnderecoDevedor): Promise<string> {
  const s = exigirSupervisor();
  const d = so(e.cnpj);
  if (d.length !== 11 && d.length !== 14) throw new Error('CNPJ/CPF inválido.');
  if (!t(e.endereco) || !t(e.cidade) || t(e.uf).length !== 2 || so(e.cep).length !== 8) throw new Error('Preencha endereço, cidade, UF (2 letras) e CEP (8 números).');
  const p = { c: d, n: t(e.nome).slice(0, 200), e: t(e.endereco).slice(0, 200), nu: t(e.numero).slice(0, 20), co: t(e.complemento).slice(0, 100), b: t(e.bairro).slice(0, 100),
    ci: t(e.cidade).slice(0, 100), uf: t(e.uf).toUpperCase().slice(0, 2), cep: so(e.cep), u: s.nome };
  const n = await executar(`UPDATE dbo.Cob_BiroEndereco SET Nome=@n, Endereco=@e, Numero=@nu, Complemento=@co, Bairro=@b, Cidade=@ci, UF=@uf, CEP=@cep, AlteradoEm=GETDATE(), AlteradoPor=@u WHERE Cnpj=@c`, p);
  if (!n) await executar(`INSERT INTO dbo.Cob_BiroEndereco (Cnpj, Nome, Endereco, Numero, Complemento, Bairro, Cidade, UF, CEP, AlteradoPor) VALUES (@c,@n,@e,@nu,@co,@b,@ci,@uf,@cep,@u)`, p);
  return 'Endereço salvo.';
}

// ---------------- CNPJ/CPF ----------------
export function documentoValido(doc: string): boolean {
  const d = so(doc);
  if (d.length === 11) {
    if (/^(\d)\1+$/.test(d)) return false;
    const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
  }
  if (d.length === 14) {
    if (/^(\d)\1+$/.test(d)) return false;
    const dv = (n: number) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
    return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
  }
  return false;
}

// ---------------- montagem dos itens ----------------
const PRECISA: Record<string, (i: ItemBiro) => boolean> = {
  endereco: (i) => !!i.endereco, enderecoCompleto: (i) => !!i.endereco, cidade: (i) => !!i.cidade, uf: (i) => i.uf.length === 2, cep: (i) => i.cep.length === 8, bairro: (i) => !!i.bairro,
};
const ROTULO_FALTA: Record<string, string> = { endereco: 'endereço', enderecoCompleto: 'endereço', cidade: 'cidade', uf: 'UF', cep: 'CEP', bairro: 'bairro' };
const chaveDoc = (s: string) => semAcento(s).toUpperCase().replace(/[^A-Z0-9]/g, '');

async function prepararItens(tipo: 'I' | 'E', ids: number[]): Promise<{ cfg: ConfigBiro; senha: string; itens: ItemBiro[]; pendencias: PendenciaBiro[]; geral: Record<string, unknown> }> {
  const { cfg, senha } = await lerTudo();
  const layout = layoutDe(cfg, tipo);
  const erros = conferirLayout(layout);
  if (erros.length && cfg.modo === 'ARQUIVO') throw new Error(`O layout do arquivo tem problemas. Corrija em Birô → Layout:\n\n${erros.slice(0, 8).join('\n')}`);
  const credor = (await lerCredores())[0];
  if (so(credor?.cnpj).length !== 14) throw new Error('Cadastre o CNPJ da empresa em Supervisão → Cadastros → Dados da empresa. Ele vai no arquivo como credor.');
  const { linhas } = await funilNegativacao();
  const aceitos: LinhaNegativacao['status'][] = tipo === 'I' ? ['PRONTO'] : ['BAIXAR', 'NEGATIVADO'];
  const sel = linhas.filter((l) => l.id && ids.includes(l.id) && aceitos.includes(l.status));
  const pendencias: PendenciaBiro[] = [];
  const usados = new Set([...layout.detalhe].map((c) => c.fonte));
  const enderecos = new Map<string, EnderecoDevedor>();
  const itens: ItemBiro[] = [];
  for (const l of sel) {
    const pend = (problema: string) => pendencias.push({ documento: l.documento, codigo: l.codigo, cliente: l.cliente, cnpj: so(l.cnpj), problema });
    if (tipo === 'E' && l.tipo === 'PROTESTO') { pend('é protesto: a baixa é no cartório, com a carta de anuência'); continue; }
    if (tipo === 'E' && l.exclusaoEnviadaEm) { pend(`exclusão já enviada em ${l.exclusaoEnviadaEm}: aguardando o retorno do birô`); continue; }
    const doc = so(l.cnpj);
    if (!documentoValido(doc)) { pend(doc ? 'CNPJ/CPF inválido no cadastro' : 'cliente sem CNPJ/CPF no cadastro'); continue; }
    if (!enderecos.has(doc)) enderecos.set(doc, await enderecoDevedor(doc));
    const e = enderecos.get(doc)!;
    const pj = doc.length === 14;
    const contrato = l.documento.replace(/^[A-Z0-9]{1,6}:/i, '');
    const it: ItemBiro = {
      idNegativacao: l.id, documento: l.documento, contrato, valor: round2(l.valor), vencimento: l.vencimento,
      devedorDocumento: doc, tipoPessoa: pj ? 'J' : 'F', devedorNome: e.nome || l.cliente,
      endereco: e.endereco, numero: e.numero, complemento: e.complemento, bairro: e.bairro, cidade: e.cidade, uf: e.uf, cep: e.cep,
      codigoCliente: l.codigo, empresa: l.empresa, dados: {},
    };
    if (tipo === 'I') {
      const faltas = Object.keys(PRECISA).filter((k) => usados.has(k) && !PRECISA[k](it)).map((k) => ROTULO_FALTA[k]);
      if (faltas.length) { pend(`falta ${[...new Set(faltas)].join(', ')} do devedor`); continue; }
      if (!(it.valor > 0)) { pend('valor zerado'); continue; }
    }
    it.dados = {
      operacao: tipo === 'I' ? cfg.codInclusao : cfg.codExclusao, tipoPessoa: pj ? cfg.codPessoaJ : cfg.codPessoaF, tipoDocumento: pj ? cfg.codDocCnpj : cfg.codDocCpf,
      devedorDocumento: doc, devedorRaiz: pj ? doc.slice(0, 8) : doc.slice(0, 9), devedorFilial: pj ? doc.slice(8, 12) : '', devedorDv: doc.slice(-2),
      devedorNome: it.devedorNome, endereco: it.endereco, numero: it.numero, complemento: it.complemento, bairro: it.bairro, cidade: it.cidade, uf: it.uf, cep: it.cep,
      enderecoCompleto: [it.endereco, it.numero, it.complemento].filter(Boolean).join(', '),
      contrato, vencimento: l.vencimento, valor: it.valor, natureza: cfg.natureza, motivoBaixa: tipo === 'E' ? cfg.motivoBaixa : '',
      codigoCliente: l.codigo, empresa: l.empresa,
    };
    itens.push(it);
  }
  const agora = new Date();
  const geral: Record<string, unknown> = {
    credorCnpj: so(credor.cnpj), credorRaiz: so(credor.cnpj).slice(0, 8), credorRazao: credor.razaoSocial || credor.empresa, codigoAssociado: cfg.codigoAssociado,
    dataArquivo: agora, horaArquivo: [agora.getHours(), agora.getMinutes(), agora.getSeconds()].map((x) => String(x).padStart(2, '0')).join(''),
    operacao: tipo === 'I' ? cfg.codInclusao : cfg.codExclusao, sequencialArquivo: cfg.sequencial + 1,
  };
  return { cfg, senha, itens, pendencias, geral };
}

function nomeArquivo(cfg: ConfigBiro, tipo: 'I' | 'E', seq: number): string {
  const d = new Date();
  const data = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const base = (cfg.nomeArquivo || '{biro}_{tipo}_{data}_{seq}')
    .replaceAll('{biro}', cfg.biro).replaceAll('{tipo}', tipo === 'I' ? 'INCLUSAO' : 'EXCLUSAO').replaceAll('{data}', data).replaceAll('{seq}', String(seq).padStart(6, '0'));
  const ext = t(cfg.extensao).replace(/^\./, '') || 'txt';
  return `${base.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`;
}

async function registrarLote(cfg: ConfigBiro, tipo: 'I' | 'E', via: 'ARQUIVO' | 'WEBSERVICE', itens: ItemBiro[], arquivo: string, conteudo: string, usuario: string): Promise<{ id: number; seq: number }> {
  const seq = cfg.sequencial + 1;
  await salvarGrupo('BIRO', { Sequencial: String(seq) }, usuario);
  const r = await consultar<{ Id: number }>(`INSERT INTO dbo.Cob_BiroLote (Tipo, Biro, Sequencial, Arquivo, Via, Qtd, Valor, Conteudo, Usuario)
    OUTPUT INSERTED.Id VALUES (@t, @b, @s, @a, @v, @q, @val, @c, @u)`, {
    t: tipo, b: cfg.biro, s: seq, a: arquivo, v: via, q: itens.length, val: round2(itens.reduce((s, i) => s + i.valor, 0)), c: conteudo, u: usuario,
  });
  const id = Number(r[0]?.Id);
  for (const i of itens) {
    if (tipo === 'I') {
      await executar(`UPDATE dbo.Cob_Negativacao SET Status = 'ENVIADO', Tipo = 'NEGATIVACAO', EnviadoEm = GETDATE(), LoteInclusao = @l, RetornoBiro = NULL,
        Usuario = @u, AtualizadoEm = GETDATE() WHERE Id = @id`, { l: id, u: usuario, id: i.idNegativacao });
    } else {
      await executar(`UPDATE dbo.Cob_Negativacao SET LoteExclusao = @l, ExclusaoEnviadaEm = GETDATE(), RetornoBiro = NULL, Usuario = @u, AtualizadoEm = GETDATE() WHERE Id = @id`,
        { l: id, u: usuario, id: i.idNegativacao });
    }
  }
  return { id, seq };
}

/** Gera o arquivo de inclusão (I) ou exclusão (E) dos títulos marcados. Os que têm pendência ficam de fora e voltam listados. */
export async function gerarArquivoBiro(tipo: 'I' | 'E', ids: number[]): Promise<{ arquivo: string; conteudo: string; qtd: number; valor: number; loteId: number; pendencias: PendenciaBiro[] }> {
  const s = exigirSupervisor();
  if (tipo !== 'I' && tipo !== 'E') throw new Error('Tipo inválido.');
  const { cfg, itens, pendencias, geral } = await prepararItens(tipo, ids);
  if (!itens.length) return { arquivo: '', conteudo: '', qtd: 0, valor: 0, loteId: 0, pendencias };
  const conteudo = montarArquivo(layoutDe(cfg, tipo), { geral, itens: itens.map((i) => i.dados) });
  const arquivo = nomeArquivo(cfg, tipo, cfg.sequencial + 1);
  const { id } = await registrarLote(cfg, tipo, 'ARQUIVO', itens, arquivo, conteudo, s.nome);
  const valor = round2(itens.reduce((a, i) => a + i.valor, 0));
  await auditar(tipo === 'I' ? 'BIRO_INCLUSAO' : 'BIRO_EXCLUSAO', `${cfg.biro} · lote ${id} · ${itens.length} título(s) · ${valor.toFixed(2)} · ${arquivo}`, true);
  return { arquivo, conteudo, qtd: itens.length, valor, loteId: id, pendencias };
}

/** Pré-visualização do layout com os títulos de verdade (até 5) ou com um exemplo, sem gravar nada. */
export async function previaBiro(layout: LayoutBiro, tipo: 'I' | 'E'): Promise<{ texto: string; erros: string[] }> {
  exigirSupervisor();
  const erros = conferirLayout(layout);
  const credor = (await lerCredores())[0];
  const { cfg } = await lerTudo();
  const geral = { credorCnpj: so(credor?.cnpj) || '12345678000195', credorRaiz: (so(credor?.cnpj) || '12345678000195').slice(0, 8), credorRazao: credor?.razaoSocial || 'EMPRESA CREDORA',
    codigoAssociado: cfg.codigoAssociado || 'ASSOC01', dataArquivo: new Date(), horaArquivo: '101500', operacao: tipo === 'I' ? cfg.codInclusao : cfg.codExclusao, sequencialArquivo: cfg.sequencial + 1 };
  const ex = (n: number) => ({
    operacao: geral.operacao, tipoPessoa: cfg.codPessoaJ, tipoDocumento: cfg.codDocCnpj, devedorDocumento: '11222333000181', devedorRaiz: '11222333', devedorFilial: '0001', devedorDv: '81',
    devedorNome: `CLIENTE EXEMPLO ${n} LTDA`, endereco: 'RUA DAS FLORES', numero: '100', complemento: 'SALA 2', bairro: 'CENTRO', cidade: 'MANAUS', uf: 'AM', cep: '69005000',
    enderecoCompleto: 'RUA DAS FLORES, 100, SALA 2', contrato: `01000${n}-A/A`, vencimento: '10/10/2026', valor: 1234.56 * n, natureza: cfg.natureza,
    motivoBaixa: tipo === 'E' ? cfg.motivoBaixa : '', codigoCliente: `0000${n}`, empresa: 'COMERCIO',
  });
  return { texto: montarArquivo(layout, { geral, itens: [ex(1), ex(2)] }), erros };
}

// ---------------- retorno ----------------
async function aplicarResultados(res: { documento: string; cnpj: string; ok: boolean; codigo: string; mensagem: string }[], usuario: string): Promise<{ negativados: number; baixados: number; recusados: string[]; naoAchados: number; lotes: Set<number> }> {
  const abertos = await consultar<{ Id: number; Documento: string; CnpjCpf: string; Status: string; LoteInclusao: number | null; LoteExclusao: number | null; ExclusaoEnviadaEm: Date | null }>(
    `SELECT Id, Documento, CnpjCpf, Status, LoteInclusao, LoteExclusao, ExclusaoEnviadaEm FROM dbo.Cob_Negativacao
     WHERE (Status = 'ENVIADO' AND LoteInclusao IS NOT NULL) OR (ExclusaoEnviadaEm IS NOT NULL AND Status IN ('ENVIADO', 'NEGATIVADO'))`);
  const out = { negativados: 0, baixados: 0, recusados: [] as string[], naoAchados: 0, lotes: new Set<number>() };
  for (const r of res) {
    const k = chaveDoc(r.documento);
    const cands = abertos.filter((a) => { const d = chaveDoc(a.Documento.replace(/^[A-Z0-9]{1,6}:/i, '')); return d === k || (k.length >= 6 && d.startsWith(k)); });
    const a = cands.find((x) => !r.cnpj || so(x.CnpjCpf) === r.cnpj) ?? (cands.length === 1 ? cands[0] : undefined);
    if (!a) { out.naoAchados++; continue; }
    const msg = `${r.codigo}${r.mensagem ? ` - ${r.mensagem}` : ''}`.slice(0, 300);
    const exclusao = !!a.ExclusaoEnviadaEm;
    if (exclusao) {
      if (a.LoteExclusao) out.lotes.add(a.LoteExclusao);
      if (r.ok) {
        await executar(`UPDATE dbo.Cob_Negativacao SET Status = 'BAIXADO', BaixadoEm = GETDATE(), RetornoBiro = @m, Usuario = @u, AtualizadoEm = GETDATE() WHERE Id = @id`, { m: `exclusão aceita ${msg}`.trim(), u: usuario, id: a.Id });
        out.baixados++;
      } else {
        await executar(`UPDATE dbo.Cob_Negativacao SET ExclusaoEnviadaEm = NULL, RetornoBiro = @m, AtualizadoEm = GETDATE(),
          Observacao = CONCAT(ISNULL(Observacao + CHAR(10), ''), @o) WHERE Id = @id`, { m: `exclusão recusada: ${msg}`, o: `Birô recusou a exclusão: ${msg}`, id: a.Id });
        out.recusados.push(`${a.Documento} (exclusão): ${msg}`);
      }
    } else {
      if (a.LoteInclusao) out.lotes.add(a.LoteInclusao);
      if (r.ok) {
        await executar(`UPDATE dbo.Cob_Negativacao SET Status = 'NEGATIVADO', EfetivadoEm = GETDATE(), RetornoBiro = @m, Usuario = @u, AtualizadoEm = GETDATE() WHERE Id = @id`, { m: `aceito ${msg}`.trim(), u: usuario, id: a.Id });
        out.negativados++;
      } else {
        // volta para "Prazo vencido" com o motivo, para corrigir e mandar de novo
        await executar(`UPDATE dbo.Cob_Negativacao SET Status = 'NOTIFICADO', LoteInclusao = NULL, EnviadoEm = NULL, RetornoBiro = @m, AtualizadoEm = GETDATE(),
          Observacao = CONCAT(ISNULL(Observacao + CHAR(10), ''), @o) WHERE Id = @id`, { m: `recusado: ${msg}`, o: `Birô recusou a inclusão: ${msg}`, id: a.Id });
        out.recusados.push(`${a.Documento}: ${msg}`);
      }
    }
  }
  return out;
}

function resumo(r: Awaited<ReturnType<typeof aplicarResultados>>, lidas: number): string {
  const p = [`${lidas} linha(s) de resultado lidas.`];
  if (r.negativados) p.push(`${r.negativados} negativado(s).`);
  if (r.baixados) p.push(`${r.baixados} nome(s) retirado(s).`);
  if (r.recusados.length) p.push(`${r.recusados.length} recusado(s): voltaram para corrigir.`);
  if (r.naoAchados) p.push(`${r.naoAchados} não encontrado(s) entre os enviados (já tratados ou de outro sistema).`);
  return p.join(' ');
}

/** Lê o arquivo de retorno do birô e atualiza o funil. */
export async function importarRetornoBiro(texto: string): Promise<string> {
  const s = exigirSupervisor();
  const { cfg } = await lerTudo();
  let linhas: LinhaRetornoBiro[];
  try { linhas = lerRetorno(String(texto ?? ''), cfg.retorno); } catch (e) { throw new Error(`Não consegui ler o arquivo: ${(e as Error).message}`); }
  if (!linhas.length) throw new Error('Nenhuma linha de resultado no arquivo. Confira em Birô → Retorno as posições do documento e como reconhecer a linha de detalhe.');
  const r = await aplicarResultados(linhas, s.nome);
  const txt = resumo(r, linhas.length);
  for (const l of r.lotes) await executar('UPDATE dbo.Cob_BiroLote SET RetornoEm = GETDATE(), RetornoResumo = @r WHERE Id = @id', { r: txt.slice(0, 400), id: l });
  await auditar('BIRO_RETORNO', txt, true);
  return txt + (r.recusados.length ? `\n\nRecusados:\n${r.recusados.slice(0, 30).join('\n')}` : '');
}

// ---------------- webservice ----------------
/** Mesmo caminho do arquivo, mas enviado pelo webservice do birô (quando o provedor estiver configurado). */
export async function enviarPeloWebservice(tipo: 'I' | 'E', ids: number[]): Promise<{ texto: string; pendencias: PendenciaBiro[] }> {
  const s = exigirSupervisor();
  const { cfg, senha, itens, pendencias } = await prepararItens(tipo, ids);
  if (cfg.modo !== 'WEBSERVICE') throw new Error('O envio pelo birô está configurado como arquivo.');
  const prov = provedorWs(cfg.biro);
  if (!prov) throw new Error(`O webservice do ${NOME_BIRO[cfg.biro]} ainda não está ligado: falta o manual técnico do birô para programar a chamada. Até lá, use "Gerar arquivo" (Birô → Modo: Arquivo).`);
  if (!cfg.ws.url || !cfg.ws.usuario || !senha) throw new Error('Preencha endereço, usuário e senha do webservice em Birô → Webservice.');
  if (!itens.length) return { texto: 'Nenhum título pronto para enviar.', pendencias };
  const acesso = { url: cfg.ws.url, usuario: cfg.ws.usuario, senha, ambiente: cfg.ws.ambiente, codigoAssociado: cfg.codigoAssociado };
  let resp: RespostaBiro[];
  try { resp = tipo === 'I' ? await prov.incluir(itens, acesso, cfg) : await prov.excluir(itens, acesso, cfg); } catch (e) {
    await auditar('BIRO_WS', `${cfg.biro} · ${tipo} · ${itens.length} título(s)`, false, (e as Error).message);
    throw new Error(`O birô não aceitou o envio: ${(e as Error).message}`);
  }
  const conteudo = JSON.stringify(resp, null, 1);
  await registrarLote(cfg, tipo, 'WEBSERVICE', itens, `${cfg.biro}_${tipo === 'I' ? 'INCLUSAO' : 'EXCLUSAO'}_WS`, conteudo, s.nome);
  const r = await aplicarResultados(resp.map((x) => ({ documento: x.documento.replace(/^[A-Z0-9]{1,6}:/i, ''), cnpj: '', ok: x.ok, codigo: x.codigo, mensagem: x.mensagem })), s.nome);
  const txt = resumo(r, resp.length);
  await auditar('BIRO_WS', `${cfg.biro} · ${tipo} · ${txt}`, true);
  return { texto: txt, pendencias };
}

export async function testarWebserviceBiro(url: string): Promise<string> {
  exigirSupervisor();
  return testarEndereco(url);
}

// ---------------- lotes ----------------
export async function listarLotesBiro(): Promise<LoteBiro[]> {
  exigirSupervisor();
  const r = await consultar<Record<string, any>>('SELECT TOP 200 Id, Tipo, Biro, Sequencial, Arquivo, Via, Qtd, Valor, GeradoEm, Usuario, RetornoEm, RetornoResumo FROM dbo.Cob_BiroLote ORDER BY Id DESC');
  return r.map((x) => ({ id: x.Id, tipo: x.Tipo, biro: x.Biro, sequencial: x.Sequencial, arquivo: x.Arquivo, via: x.Via, qtd: x.Qtd, valor: Number(x.Valor),
    geradoEm: x.GeradoEm ? `${fmtData(new Date(x.GeradoEm))} ${new Date(x.GeradoEm).toTimeString().slice(0, 5)}` : '', usuario: x.Usuario ?? '',
    retornoEm: x.RetornoEm ? fmtData(new Date(x.RetornoEm)) : '', retornoResumo: x.RetornoResumo ?? '' }));
}

export async function arquivoDoLote(id: number): Promise<{ arquivo: string; conteudo: string }> {
  exigirSupervisor();
  const r = (await consultar<{ Arquivo: string; Conteudo: string }>('SELECT Arquivo, Conteudo FROM dbo.Cob_BiroLote WHERE Id = @id', { id }))[0];
  if (!r) throw new Error('Lote não encontrado.');
  return { arquivo: r.Arquivo, conteudo: r.Conteudo ?? '' };
}

/** Desfaz um lote que não chegou a ser enviado ao birô (arquivo perdido, gerado errado). */
export async function desfazerLoteBiro(id: number): Promise<string> {
  const s = exigirSupervisor();
  const l = (await consultar<{ Tipo: string; RetornoEm: Date | null }>('SELECT Tipo, RetornoEm FROM dbo.Cob_BiroLote WHERE Id = @id', { id }))[0];
  if (!l) throw new Error('Lote não encontrado.');
  if (l.RetornoEm) throw new Error('Este lote já teve retorno do birô: não dá para desfazer.');
  const n = l.Tipo === 'I'
    ? await executar(`UPDATE dbo.Cob_Negativacao SET Status = 'NOTIFICADO', LoteInclusao = NULL, EnviadoEm = NULL, AtualizadoEm = GETDATE() WHERE LoteInclusao = @id AND Status = 'ENVIADO'`, { id })
    : await executar(`UPDATE dbo.Cob_Negativacao SET LoteExclusao = NULL, ExclusaoEnviadaEm = NULL, AtualizadoEm = GETDATE() WHERE LoteExclusao = @id AND Status <> 'BAIXADO'`, { id });
  await executar(`UPDATE dbo.Cob_BiroLote SET RetornoEm = GETDATE(), RetornoResumo = @r WHERE Id = @id`, { r: `Desfeito por ${s.nome} (não enviado ao birô).`, id });
  await auditar('BIRO_DESFAZER', `lote ${id} · ${n} título(s)`, true);
  return `Lote desfeito: ${n} título(s) voltaram para a etapa anterior.`;
}
