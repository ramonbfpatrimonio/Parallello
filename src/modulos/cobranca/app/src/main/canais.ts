// ============================================================
// CANAIS DA API (o navegador chama POST /api/<canal>)
// Toda chamada devolve { ok: true, dados } ou { ok: false, erro }.
// ============================================================
import { CHAVE_REGRA, REGRA_EQUIPE, usaRegraEquipe } from './core/padraoTarefas';
import * as resDono from './services/resultadoDono';
import * as fs from 'fs';
import * as path from 'path';
import type { ConfigBanco, ConfigEmail, ConfigWhatsApp, EstadoInicial, Filtro, NovoAcordo, SegredosIntegracao, TipoDetalhe, ConfigAutomacao, ChaveModelo, CanalOptOut, ConfigPix, ConfigPortal, ClientePainel, ConfigBiro, LayoutBiro, EnderecoDevedor, ConfigNegativacao, ConfigVendedores, ConfigTelefonia, ConfigAlertas, ConfigLgpd, RegistroOcorrencia, DadosEmpresa, TextoPronto } from '../shared/types';
import { noParallello, conexoesParallello, conexaoParallelloEscolhida, escolherConexaoParallello, MSG_CONEXAO_PARALLELLO, lerConfigBanco, salvarConfigBanco, dadosBancoSemSenha, incluirBaseExtra, removerBaseExtra, renomearBase, definirPrincipalNaCarteira, lerBasesExtras, ehInstanciaLocal, instanciaDeRede } from './config';
import { basesErp, limparCacheBases, siglasDocumentos, testarBase, tiposDocumento } from './erp';
import { conectado, conectar, consultar, criarTabelas, executar, testarConexao } from './db';
import { avisarUsuario, emitir } from './eventos';
import * as usu from './services/usuarios';
import * as cfg from './services/configuracoes';
import * as painel from './services/painel';
import * as hist from './services/historico';
import * as tar from './services/tarefas';
import * as email from './services/email';
import * as whats from './services/whatsapp';
import * as res from './services/resumos';
import { historicoGeral } from './services/historicoGeral';
import { conferenciaRegra, desempenhoMes, recuperadosMes, resumoOperador } from './services/desempenho';
import { dadosBI } from './services/bi';
import * as evol from './services/evolucao';
import * as acordos from './services/acordos';
import * as integ from './services/integracoes';
import { detalheCarteira } from './services/detalhes';
import * as auto from './services/automacao';
import { executarRegua } from './services/regua';
import * as whatsIn from './services/whatsEntrada';
import * as modelos from './services/modelos';
import * as optout from './services/optout';
import * as pix from './services/pix';
import * as portal from './services/portal';
import { enviarResumoDiario, enviarResumoSemanal, montarResumoDiario, montarResumoSemanal } from './services/resumoDiario';
import * as neg from './services/negativacao';
import * as biro from './services/biro';
import * as metas from './services/metas';
import * as metasAuto from './services/metasAuto';
import * as carga from './services/cargaErp';
import * as cadIni from './services/cadastrosIniciais';
import { lerIntegracaoErp } from './config';
import { pastaDados } from './config';

/** Chamada que passou de 2 s: vai para a janela e para dados\\logs\\lento-AAAAMMDD.log (para achar o que está lento). */
function registrarLento(nome: string, ms: number): void {
  const linha = `${new Date().toLocaleString('pt-BR')} ${nome}: ${(ms / 1000).toFixed(1)} s (${usu.sessaoAtual()?.nome ?? '-'})`;
  console.log(`[lento] ${linha}`);
  try {
    const d = new Date(), dir = path.join(pastaDados(), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `lento-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.log`), linha + '\r\n');
  } catch { /* log não impede o sistema */ }
}
import * as aud from './services/auditoria';
import * as cadVend from './services/cadVendedores';
import * as cnab from './services/cnab';
import * as perm from './services/permissoes';
import * as docs from './services/documentos';
import * as terc from './services/terceirizacao';
import * as monitor from './services/monitor';
import * as tel from './services/telefonia';
import * as lgpd from './services/lgpd';
import * as limpeza from './services/limpeza';
import * as rel from './services/relatorios';
import * as baixaRec from './services/baixaReceber';
import { lerBackup, listarBackups, restaurarBackup } from './services/backup';
import * as vend from './services/vendedores';
import { recalcularPerfis } from './services/perfil';
import { lerTextosProntos, restaurarTextosPadrao, salvarTextosProntos } from './services/textosProntos';

auto.registrarExecutor('REGUA', async () => (await executarRegua(true)).resumo);
auto.registrarExecutor('RESUMO', () => enviarResumoDiario());
auto.registrarExecutor('SEMANAL', () => enviarResumoSemanal());
auto.registrarExecutor('RESULTADO', () => resDono.enviarResultado());
auto.registrarExecutor('PERFIL', () => recalcularPerfis());
auto.registrarExecutor('SNAPSHOT', () => rel.tirarFoto());
auto.registrarExecutor('LIMPEZA', () => lgpd.limparAntigos());
auto.definirAoFalhar((tarefa, erro) => void monitor.alertar(`tarefa-${tarefa}`, `Falhou: ${tarefa}`, `A tarefa automática ${tarefa} falhou:\n\n${erro}`).catch(() => undefined));
auto.registrarExecutor('VENDEDORES', () => vend.enviarAvisoVendedores());
import { importarPlanilha } from './services/importacao';
import * as agenda from './services/agendamentos';
import * as cad from './services/cadastros';
import { lerDadosEmpresa, marcaEmpresa, salvarDadosEmpresa } from './services/dadosEmpresa';
import { souResponsavel } from './services/lider';
import * as lic from './services/licenca';
import { canalGrava, canalGuardado, esquecerMemo, memo } from './memo';
import * as rot from './services/roteiros';
import * as transc from './services/transcricao';
import * as notas from './services/notas';
import * as contatos from './services/contatos';
import * as pausas from './services/pausas';
import * as ia from './services/ia';
import * as qual from './services/qualidade';
import * as recados from './services/recados';
import * as comp from './services/comprovantes';
import * as semCont from './services/semContato';
import { iniciarConfigCompartilhada } from './services/configCompartilhada';
import { meuDia, previsaoEntrada } from './services/desempenho';

type Handler = (...args: any[]) => unknown;
export interface Resposta { ok: boolean; dados?: unknown; erro?: string }

const canais = new Map<string, Handler>();

function canal(nome: string, fn: Handler): void {
  canais.set(nome, fn);
}

/** Executa um canal (já dentro do contexto da sessão). */
export async function executarCanal(nome: string, args: unknown[]): Promise<Resposta> {
  const fn = canais.get(nome);
  if (!fn) return { ok: false, erro: `Função desconhecida: ${nome}` };
  const auditarEsta = conectado() && aud.deveAuditar(nome);
  const quem = usu.sessaoAtual()?.nome ?? (nome.startsWith('auth:') ? String(args[0] ?? '') : undefined);
  try {
    if (conectado()) {
      const ss = usu.sessaoAtual();
      // SUPERVISOR ainda com a senha padrão ("pa"): só deixa trocar a senha, sair e ler o básico da tela
      if (ss?.senhaPadrao && !/^(auth:|app:|empresa:dados|lic:estado|cfg:)/.test(nome)) throw new Error('Troque a senha padrão do SUPERVISOR antes de usar o sistema (nome no topo → Trocar senha).');
      await perm.conferirCanal(nome, ss?.nome, ss?.perfil); if (ss) await lic.conferirCanalLicenca(nome);
    }
    const t0 = Date.now();
    // telas de consulta: a mesma resposta por 30 s para o mesmo usuário (ver memo.ts)
    const ss0 = usu.sessaoAtual();
    const dados = canalGuardado(nome) && ss0
      ? await memo(`canal|${nome}|${ss0.nome}|${JSON.stringify(args)}`, 30_000, () => Promise.resolve(fn(...args)))
      : await fn(...args);
    const ms = Date.now() - t0;
    if (ms > 2000) registrarLento(nome, ms);
    if (canalGrava(nome)) esquecerMemo();   // gravou: a próxima leitura vem fresca do banco
    if (auditarEsta) {
      // login que não entrou também é registrado como falha
      const falhou = nome.startsWith('auth:') && dados && typeof dados === 'object' && (dados as { ok?: boolean }).ok === false;
      void aud.auditar(nome, aud.resumirArgs(nome, args), !falhou, falhou ? String((dados as { mensagem?: string }).mensagem ?? '') : '', quem ?? usu.sessaoAtual()?.nome);
    }
    return { ok: true, dados };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[${nome}]`, msg);
    if (auditarEsta) void aud.auditar(nome, aud.resumirArgs(nome, args), false, msg, quem);
    return { ok: false, erro: amigavel(msg) };
  }
}

function amigavel(msg: string): string {
  if (/Login failed/i.test(msg)) return 'O banco recusou o usuário ou a senha. Confira o servidor do banco.';
  if (/ESOCKET|ETIMEOUT|Failed to connect|getaddrinfo/i.test(msg)) return 'Não foi possível conectar ao SQL Server. Confira o endereço da instância e a rede.';
  if (/Invalid object name/i.test(msg)) return `Tabela não encontrada no banco: ${msg.replace(/.*Invalid object name\s*/i, '')}`;
  return msg;
}

function versao(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version ?? '';
  } catch {
    return '';
  }
}
const VERSAO = versao();
export const versaoSistema = () => VERSAO;

let erroConexao = '';

export async function tentarConectar(): Promise<boolean> {
  const c = lerConfigBanco();
  if (!c) { erroConexao = ''; return false; }
  try {
    limparCacheBases();
    await conectar(c);
    await criarTabelas();
    erroConexao = '';
    carga.iniciarAgendadorCarga();
    carga.iniciarVigiaErp();
    lic.iniciarRenovacao(VERSAO);
    // empresas (bases do ERP) e integração iguais em todos os computadores
    iniciarConfigCompartilhada();
    // banco novo (instalação em cliente): cadastros fixos que vieram no Setup, uma vez só
    try { const r = await cadIni.aplicarCadastrosIniciais(); if (r) console.log(r); } catch (e) { console.error('[cadastros iniciais]', (e as Error).message); }
    // conexão gravada como localhost / . : passa para o nome deste computador (se conectar assim)
    try {
      const atual = noParallello() ? null : lerConfigBanco(); // no Parallello a conexão é a dele
      if (atual && ehInstanciaLocal(atual.instancia)) {
        const rede = instanciaDeRede(atual.instancia);
        await testarConexao({ ...atual, instancia: rede });
        salvarConfigBanco({ ...atual, instancia: rede });
        console.log(`Instância do banco gravada como ${rede} (antes: ${atual.instancia}).`);
      }
    } catch { /* só funciona como localhost: fica como está */ }
    // usuário SUPERVISOR padrão (senha pa): sempre existe
    try {
      await usu.garantirSupervisorPadrao();
      // uma única vez: o SUPERVISOR que já existia passa a usar a senha padrão (pa)
      if (!(await cfg.lerValorSistema('Senha padrão do SUPERVISOR aplicada'))) {
        await usu.aplicarSenhaPadraoSupervisor();
        await cfg.gravarValorSistema('Senha padrão do SUPERVISOR aplicada', new Date().toISOString());
      }
    } catch (e) { console.error('[supervisor padrão]', (e as Error).message); }
    // uma única vez: situações mais usadas, já na ordem
    try {
      if (!(await cfg.lerValorSistema('Situações padrão aplicadas'))) {
        await cad.aplicarSituacoesPadrao('Sistema');
        await cfg.gravarValorSistema('Situações padrão aplicadas', new Date().toISOString());
      }
      if (!(await cfg.lerValorSistema('Situações de promessa marcadas'))) {
        await cad.marcarPromessasPorNome();
        await cfg.gravarValorSistema('Situações de promessa marcadas', new Date().toISOString());
      }
      if (!(await cfg.lerValorSistema('Ligações repetidas juntadas'))) {
        const n = await hist.juntarLigacoesRepetidas();
        await cfg.gravarValorSistema('Ligações repetidas juntadas', `${new Date().toISOString()} (${n})`);
      }
      if (!(await cfg.lerValorSistema('Agendas de acordo removidas'))) {
        const n = await acordos.removerAgendasDeAcordo();
        await cfg.gravarValorSistema('Agendas de acordo removidas', `${new Date().toISOString()} (${n})`);
      }
    } catch (e) { console.error('[situações padrão]', (e as Error).message); }
    return true;
  } catch (e) {
    erroConexao = amigavel((e as Error).message);
    return false;
  }
}

// ---------- distribuição automática (roda no servidor, para a equipe toda) ----------
const SISTEMA = { nome: 'SISTEMA', perfil: 'SUPERVISOR' as const, ehSupervisor: true, ehOperador: false };

export function agendarDistribuicao(): void {
  if (!conectado()) return;
  usu.contexto.run({ id: 'sistema', sessao: { ...SISTEMA }, maquina: 'SERVIDOR', local: true }, () => {
    void tar.agendarDistribuicaoAutomatica((msg) => emitir(null, 'aviso', msg)).catch(() => undefined);
  });
  iniciarAutomacao();
}

// ---------- automação: backup, régua, resumo (verifica a cada minuto) ----------
let timerAuto: NodeJS.Timeout | null = null;
let ultimaConsultaPix = 0;
function iniciarAutomacao(): void {
  if (timerAuto) return;
  const volta = async () => {
    // modo programa (cada PC com o sistema): só um computador roda as automações
    if (conectado() && !(await souResponsavel())) return;
    void usu.contexto.run({ id: 'sistema', sessao: { ...SISTEMA }, maquina: 'SERVIDOR', local: true }, () => monitor.verificar(conectado())).catch(() => undefined);
    if (!conectado()) return;
    usu.contexto.run({ id: 'sistema', sessao: { ...SISTEMA }, maquina: 'SERVIDOR', local: true }, () => {
      void auto.verificarAgenda((msg) => emitir(null, 'aviso', msg)).catch((e) => console.error('[automação]', (e as Error).message));
      // PIX dinâmico: pergunta ao banco se as cobranças em aberto foram pagas
      void pix.lerConfigPix().then(async (c) => {
        if (!c.ativo || Date.now() - ultimaConsultaPix < c.consultaMinutos * 60000) return;
        ultimaConsultaPix = Date.now();
        for (const msg of await pix.conferirPagamentos()) emitir(null, 'aviso', msg);
      }).catch((e) => console.error('[pix]', (e as Error).message));
    });
  };
  setTimeout(() => void volta(), 20000);
  timerAuto = setInterval(() => void volta(), 60000);
}

function idSessao(): string {
  return usu.contexto.getStore()?.id ?? '';
}

// ---------- importação (o arquivo chega pelo upload) ----------
export async function importarArquivo(conteudo: Buffer): Promise<Resposta> {
  try {
    return { ok: true, dados: await importarPlanilha(conteudo) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[importar]', msg);
    return { ok: false, erro: amigavel(msg) };
  }
}

// ---------- presença ----------
const ultimaPresenca = new Map<string, number>();
export async function marcarPresenca(forcar = false): Promise<void> {
  const s = usu.sessaoAtual();
  if (!s) return;
  const id = idSessao();
  const agora = Date.now();
  if (!forcar && agora - (ultimaPresenca.get(id) ?? 0) < 55000) return;
  ultimaPresenca.set(id, agora);
  await res.marcarPresenca().catch(() => undefined);
}

// ============================================================
// início / banco
// ============================================================
canal('inicio:estado', async (): Promise<EstadoInicial> => {
  const configurado = !!lerConfigBanco();
  let conectadoAgora = conectado();
  if (configurado && !conectadoAgora) {
    conectadoAgora = await tentarConectar();
    if (conectadoAgora) agendarDistribuicao();
  }
  let existe = false;
  if (conectadoAgora) existe = await usu.existeUsuario();
  return {
    bancoConfigurado: configurado, bancoConectado: conectadoAgora, erroBanco: erroConexao || undefined,
    existeUsuario: existe, usuarioSugerido: '',
    sessao: usu.sessaoAtual(), versao: VERSAO,
    empresa: conectadoAgora ? await marcaEmpresa() : undefined,
  };
});

/** Quem pode configurar o servidor do banco nesta situação. */
async function exigirPermissaoBanco(): Promise<void> {
  if (conectado()) {
    // Depois do primeiro uso, só supervisor troca o servidor do banco.
    if (await usu.existeUsuario()) usu.exigirSupervisor();
    return;
  }
  // Já configurado mas sem conexão (servidor do banco fora do ar, senha trocada):
  // não dá para conferir quem é supervisor, então só no próprio servidor.
  if (lerConfigBanco() && !usu.chamadaLocal()) {
    throw new Error('Sem conexão com o banco. Por segurança, a troca do servidor do banco só pode ser feita no próprio computador onde o sistema está instalado (http://localhost).');
  }
}

canal('banco:dados', () => dadosBancoSemSenha());
/** Botão Atualizar das telas: esquece o que estava guardado e lê de novo do banco. */
canal('app:esquecer', () => { esquecerMemo(); return true; });
/** Dentro do Parallello: as conexões dele e qual é a base principal (null = Cobrança avulsa). */
canal('banco:parallello', () => {
  if (!noParallello()) return null;
  const escolhida = conexaoParallelloEscolhida();
  return { conexoes: conexoesParallello(), escolhida: escolhida?.id ?? '', erro: erroConexao || '', mensagem: MSG_CONEXAO_PARALLELLO };
});
canal('banco:usarParallello', async (id: string) => {
  await exigirPermissaoBanco();
  escolherConexaoParallello(String(id ?? ''));
  const c = lerConfigBanco();
  if (!c) throw new Error(conexaoParallelloEscolhida()?.windows
    ? 'Esta conexão usa a autenticação do Windows. A Cobrança precisa de usuário e senha do SQL Server: ajuste a conexão no Parallello.'
    : `A conexão está sem usuário ou senha. ${MSG_CONEXAO_PARALLELLO}`);
  if (!(await tentarConectar())) throw new Error(erroConexao || 'Não conectou.');
  agendarDistribuicao();
  return `Conectado na base ${c.banco}.`;
});

// ---------- várias bases do ERP (empresas no mesmo servidor) ----------
canal('bases:listar', async () => {
  usu.exigirSupervisor();
  limparCacheBases();
  return (await basesErp()).map((b) => ({ banco: b.banco, prefixo: b.prefixo, nome: b.nome, principal: b.ordem === 1, ativa: b.ativa }));
});
function validarNomeReduzido(nome: unknown): string {
  const n = String(nome ?? '').trim().replace(/\s+/g, ' ');
  if (n.length < 2) throw new Error('Informe o nome reduzido da empresa (ex.: MATRIZ, FILIAL MANACAPURU).');
  if (n.length > 30) throw new Error('O nome reduzido pode ter no máximo 30 caracteres.');
  return n.toUpperCase();
}
canal('bases:incluir', async (banco: string, nomeReduzido: string) => {
  usu.exigirSupervisor();
  const nome = String(banco ?? '').trim();
  const principal = lerConfigBanco();
  if (principal && principal.banco.toUpperCase() === nome.toUpperCase()) {
    // volta a principal para a carteira
    definirPrincipalNaCarteira(true);
    if (String(nomeReduzido ?? '').trim()) renomearBase(nome, validarNomeReduzido(nomeReduzido), true);
    limparCacheBases();
    return 'Os títulos da base principal voltaram para a carteira.';
  }
  const anterior = lerBasesExtras(true).find((b) => b.banco.toUpperCase() === nome.toUpperCase());
  const empresa = validarNomeReduzido(String(nomeReduzido ?? '').trim() || anterior?.nome || '');
  await testarBase(nome);
  const b = incluirBaseExtra(nome, empresa);
  limparCacheBases();
  return `Base ${nome} (${empresa}) incluída com a sigla ${b.prefixo}. Os títulos dela já aparecem no painel ao clicar em Atualizar.`;
});
canal('textos:lista', () => { usu.exigirSessao(); return lerTextosProntos(); });
canal('textos:salvar', (lista: TextoPronto[]) => { const s = usu.exigirSupervisor(); return salvarTextosProntos(lista, s.nome); });
canal('textos:restaurar', () => { const s = usu.exigirSupervisor(); return restaurarTextosPadrao(s.nome); });
canal('roteiros:ler', () => { usu.exigirSessao(); return rot.lerRoteiros(); });
canal('roteiros:salvar', (d: rot.Roteiros) => { const s = usu.exigirSupervisor(); return rot.salvarRoteiros(d, s.nome); });
canal('roteiros:restaurar', () => { const s = usu.exigirSupervisor(); return rot.restaurarRoteiros(s.nome); });
// ---------- transcrição de ligações ----------
canal('nota:salvar', (codigo: string, texto: string) => { const s = usu.exigirSessao(); return notas.salvarNota(codigo, texto, s.nome); });
canal('contato:salvar', (codigo: string, c: Partial<import('../shared/types').ContatoCliente>) => { const s = usu.exigirSessao(); return contatos.salvarContato(codigo, c, s.nome); });
canal('contato:excluir', (codigo: string, id: number) => { usu.exigirSessao(); return contatos.excluirContato(codigo, id); });
canal('contato:errado', (codigo: string, telefone: string, errado: boolean) => { const s = usu.exigirSessao(); return contatos.numeroErrado(codigo, telefone, !!errado, s.nome); });
canal('pausa:minha', () => { const s = usu.exigirSessao(); return pausas.pausaDe(s.nome); });
canal('pausa:iniciar', (motivo: string) => { const s = usu.exigirSessao(); return pausas.iniciarPausa(s.nome, String(motivo ?? '')); });
canal('pausa:encerrar', () => { const s = usu.exigirSessao(); return pausas.encerrarPausa(s.nome); });
// IA das ligações: resumo para a observação e qualidade
canal('ia:resumir', (texto: string, cliente: string) => { const s = usu.exigirSessao(); return ia.resumirLigacao(String(texto ?? ''), s.nome, String(cliente ?? '')); });
canal('qual:guardar', (l: qual.NovaLigacao) => qual.guardarLigacao(l));
canal('qual:painel', (dias: number, operador: string) => qual.painelQualidade(Number(dias), String(operador ?? '')));
canal('qual:detalhe', (id: number) => qual.detalheLigacao(Number(id)));
canal('qual:reavaliar', (id: number) => qual.reavaliar(Number(id)));
canal('qual:pendentes', () => qual.avaliarPendentes());
// recados do supervisor
canal('recado:enviar', (para: string[], texto: string, urgente: boolean) => recados.enviarRecado(Array.isArray(para) ? para : [], String(texto ?? ''), !!urgente));
canal('recado:meus', () => recados.meusRecados());
canal('recado:lido', (id: number) => recados.marcarLido(Number(id)));
canal('recado:responder', (id: number, texto: string) => recados.responderRecado(Number(id), String(texto ?? '')));
canal('recado:enviados', (dias: number) => recados.recadosEnviados(Number(dias) || 7));
canal('recado:apagar', (grupo: number) => recados.apagarRecado(Number(grupo)));
// comprovantes de pagamento
canal('comp:anexar', (n: Parameters<typeof comp.anexarComprovante>[0]) => comp.anexarComprovante(n));
canal('comp:doCliente', (codigo: string) => comp.comprovantesDoCliente(String(codigo ?? '')));
canal('semcont:listar', () => semCont.listarSemContato());
canal('semcont:pedir', (cods: string[], outro?: string) => { const s = usu.exigirSupervisor(); return semCont.pedirAoVendedor(Array.isArray(cods) ? cods.map(String) : [], s.nome, String(outro ?? '')); });
canal('comp:listar', (f: { status?: string; de?: string; ate?: string; operador?: string }) => comp.listarComprovantes(f ?? {}));
canal('comp:arquivo', (id: number) => comp.arquivoComprovante(Number(id)));
canal('comp:acao', (id: number, acao: string, motivo: string, dias: number) => comp.acaoComprovante(Number(id), String(acao ?? ''), String(motivo ?? ''), Number(dias) || undefined));
canal('comp:semBaixa', () => comp.contarSemBaixa());
canal('comp:paraConfirmar', () => comp.contarParaConfirmar());
canal('comp:pendencias', () => comp.pendenciasPagamento());
canal('comp:paraAprovar', () => comp.contarParaAprovar());
canal('comp:creditos', (dias?: number) => comp.creditosSemPar(Number(dias) || 60));
canal('comp:ligarCredito', (c: number, l: number) => comp.ligarCredito(Number(c), Number(l)));
canal('comp:opsSemBaixa', () => comp.operadoresSemBaixa());
canal('comp:limites', () => comp.limitesJaPagou());
// Supervisão → Baixar contas a receber (pagamentos confirmados)
canal('baixa:lista', () => baixaRec.listaParaBaixa());
canal('baixa:executar', (itens: Parameters<typeof baixaRec.baixarNoErp>[0]) => baixaRec.baixarNoErp(itens));
canal('comp:extrato', (nome: string, conteudo: string) => comp.importarExtrato(String(nome ?? ''), String(conteudo ?? '')));
// meu dia (operador) e previsão de entrada (supervisão)
canal('op:meuDia', () => meuDia());
canal('sup:previsao', (dias: number) => previsaoEntrada(Number(dias) || 30));
canal('transc:ligada', () => { usu.exigirSessao(); return transc.transcricaoLigada(); });
canal('transc:ler', () => { usu.exigirSupervisor(); return transc.configTranscricaoParaTela(); });
canal('transc:salvar', (c: { ligado: boolean; modelo: string; avaliar?: boolean; itens?: string }, chave: string) => { const s = usu.exigirSupervisor(); return transc.salvarConfigTranscricao(c, String(chave ?? ''), s.nome); });
canal('transc:trecho', (audio: string, mime: string, segundos: number) => { usu.exigirSessao(); return transc.transcreverTrecho(audio, mime, segundos); });
canal('empresa:dados', async () => { usu.exigirSupervisor(); return lerDadosEmpresa(); });
canal('empresa:salvar', async (d: DadosEmpresa) => {
  const s = usu.exigirSupervisor();
  await lic.conferirCnpjEmpresa(String(d?.cnpj ?? ''));
  return salvarDadosEmpresa(d ?? ({} as DadosEmpresa), s.nome);
});
canal('bases:renomear', async (banco: string, nomeReduzido: string, principal: boolean) => {
  usu.exigirSupervisor();
  const empresa = validarNomeReduzido(nomeReduzido);
  renomearBase(String(banco ?? ''), empresa, !!principal);
  limparCacheBases();
  return `Nome da empresa alterado para ${empresa}. Clique em Atualizar no painel para ver.`;
});
canal('bases:remover', async (banco: string) => {
  usu.exigirSupervisor();
  const nome = String(banco ?? '').trim();
  const bases = await basesErp();
  const alvo = bases.find((b) => b.banco.toUpperCase() === nome.toUpperCase());
  if (!alvo) throw new Error(`A base ${nome} não está cadastrada.`);
  if (alvo.ativa && bases.filter((b) => b.ativa).length <= 1) {
    throw new Error('Essa é a única empresa na carteira. Inclua outra antes de remover esta.');
  }
  if (alvo.ordem === 1) {
    definirPrincipalNaCarteira(false);
    limparCacheBases();
    return `Os títulos de ${alvo.nome} saíram da carteira. A conexão e os dados do sistema de cobrança continuam nesse banco.`;
  }
  removerBaseExtra(nome);
  limparCacheBases();
  return `Base ${banco} retirada da carteira. O histórico dela continua guardado e, se incluir de novo, ela volta com a mesma sigla.`;
});
/** Testa com o nome do computador no lugar de localhost; se só funcionar como "localhost", fica como estava. */
async function instanciaQueConecta(c: ConfigBanco & { senha: string }): Promise<{ instancia: string; msg: string }> {
  const rede = instanciaDeRede(c.instancia);
  if (rede === c.instancia.trim()) return { instancia: rede, msg: await testarConexao(c) };
  try {
    return { instancia: rede, msg: `${await testarConexao({ ...c, instancia: rede })} Instância gravada como ${rede}, para os outros computadores também acharem o banco.` };
  } catch {
    const msg = await testarConexao(c);
    return { instancia: c.instancia.trim(), msg: `${msg} Atenção: só conectou como "${c.instancia.trim()}", então os outros computadores não vão achar este banco. Libere o SQL Server para a rede (TCP/IP) e salve de novo.` };
  }
}

canal('banco:testar', async (c: ConfigBanco) => {
  await exigirPermissaoBanco();
  const atual = lerConfigBanco();
  const senha = c.senha || (atual && instanciaDeRede(atual.instancia) === instanciaDeRede(c.instancia) && atual.banco === c.banco ? atual.senha : '');
  if (!c.instancia || !c.banco || !c.usuario || !senha) throw new Error('Informe instância, banco, usuário e senha.');
  return (await instanciaQueConecta({ ...c, senha })).msg;
});
canal('banco:salvar', async (c: ConfigBanco) => {
  await exigirPermissaoBanco();
  const atual = lerConfigBanco();
  const senha = c.senha || (atual && instanciaDeRede(atual.instancia) === instanciaDeRede(c.instancia) && atual.banco === c.banco ? atual.senha : '');
  if (!c.instancia || !c.banco || !c.usuario || !senha) throw new Error('Informe instância, banco, usuário e senha.');
  const r = await instanciaQueConecta({ ...c, senha });
  salvarConfigBanco({ ...c, instancia: r.instancia, senha });
  if (!(await tentarConectar())) throw new Error(erroConexao || 'Não conectou.');
  agendarDistribuicao();
  return r.instancia !== c.instancia.trim() ? `Servidor do banco salvo e conectado. A instância ficou ${r.instancia} (nome deste computador), assim os outros computadores também acham o banco.` : 'Servidor do banco salvo e conectado.';
});

// ============================================================
// login
// ============================================================
canal('auth:login', async (nome: string, senha: string) => {
  const r = await usu.login(nome, senha);
  // já começa a ler o histórico e os títulos enquanto a tela abre (a primeira carga fica pronta antes)
  if (r.ok) { painel.preaquecerPainel(); await marcarPresenca(true); }
  return r;
});
canal('auth:criarSenha', async (nome: string, nova: string) => {
  const r = await usu.criarSenhaPrimeiroAcesso(nome, nova);
  if (r.ok) await marcarPresenca(true);
  return r;
});
canal('auth:primeiroSupervisor', async (nome: string, senha: string) => {
  const s = await usu.criarPrimeiroSupervisor(nome, senha);
  await marcarPresenca(true);
  return s;
});
canal('auth:sair', async () => {
  ultimaPresenca.delete(idSessao());
  { const s = usu.sessaoAtual(); if (s) await pausas.encerrarPausa(s.nome); }
  usu.sair();
});
canal('auth:trocarSenha', (atual: string, nova: string) => usu.trocarMinhaSenha(atual, nova));
canal('app:ping', () => marcarPresenca());
canal('app:inatividade', () => cfg.minutosInatividade());

// ============================================================
// painel do operador
// ============================================================
// Distribuição "AO ATUALIZAR": roda quando qualquer pessoa atualiza a fila ou a supervisão
// (no máximo uma vez por minuto, para várias telas abertas não distribuírem ao mesmo tempo).
let ultimaDistAoAtualizar = 0;
let distribuindo: Promise<unknown> | null = null;
async function distribuirAoAtualizar(): Promise<void> {
  if (distribuindo) { await distribuindo.catch(() => undefined); return; }
  if (Date.now() - ultimaDistAoAtualizar < 60000) return;
  const c = await cfg.lerConfiguracao('DISTRIBUICAO');
  if (String(c['Distribuição automática'] ?? '').toUpperCase() !== 'AO ATUALIZAR') return;
  // regra pela quantidade de operadores ligada: a da empresa está desligada (distribui só no horário dela)
  if (usaRegraEquipe(c[CHAVE_REGRA])) return;
  ultimaDistAoAtualizar = Date.now();
  const atual = usu.contexto.getStore();
  distribuindo = usu.contexto.run({ id: atual?.id ?? 'sistema', sessao: { ...SISTEMA }, maquina: atual?.maquina ?? 'SERVIDOR', local: atual?.local ?? true },
    () => tar.executarDistribuicao('AUTO'))
    .catch((e) => console.error('[distribuição ao atualizar]', (e as Error).message))
    .finally(() => { distribuindo = null; });
  await distribuindo;
}

canal('painel:carregar', async (filtro: Filtro) => {
  usu.exigirSessao();
  await distribuirAoAtualizar();
  return painel.carregarPainel(filtro);
});
canal('op:resumo', () => resumoOperador());
canal('integ:email:ler', () => integ.configEmailParaTela());
canal('integ:email:salvar', (c: ConfigEmail, seg: SegredosIntegracao) => integ.salvarConfigEmail(c, seg ?? {}));
canal('integ:email:testar', (destino: string) => integ.testarEmail(destino));
canal('integ:whats:ler', () => integ.configWhatsParaTela());
canal('integ:whats:salvar', (c: ConfigWhatsApp, seg: SegredosIntegracao) => integ.salvarConfigWhats(c, seg ?? {}));
canal('integ:whats:testar', (telefone: string) => integ.testarWhats(telefone));
canal('acordo:parametros', () => acordos.parametrosAcordo());
canal('acordo:registrar', async (a: NovoAcordo) => {
  const s = usu.exigirSessao();
  if (!a?.viaTarefa && await tar.clienteNaTarefaDe(String(a?.codigo ?? ''), s.nome)) throw new Error(tar.MSG_FORA_DA_TAREFA.replace('registrar a cobrança', 'fazer acordo'));
  const r = await acordos.registrarAcordo(a);
  if (r.startsWith('PENDENTE:')) avisarUsuario({ supervisores: true }, `${usu.sessaoAtual()?.nome ?? 'Um operador'} enviou um acordo de ${a.nome} para sua aprovação (Supervisão → Acordos para aprovar).`);
  return r.replace(/^PENDENTE:/, '');
});
canal('acordo:pendentes', () => acordos.acordosPendentes());
canal('acordo:aprovar', async (id: number, comentario: string) => {
  const r = await acordos.aprovarAcordo(Number(id), String(comentario ?? ''));
  avisarUsuario(r.operador, `Seu acordo nº ${id} foi APROVADO por ${usu.sessaoAtual()?.nome ?? 'o supervisor'}. Os títulos já foram registrados.`);
  return r.msg;
});
canal('acordo:recusar', async (id: number, motivo: string) => {
  const r = await acordos.recusarAcordo(Number(id), String(motivo ?? ''));
  avisarUsuario(r.operador, `Seu acordo nº ${id} (${r.cliente}) foi RECUSADO por ${usu.sessaoAtual()?.nome ?? 'o supervisor'}: ${String(motivo ?? '').trim()}`);
  return r.msg;
});
canal('acordo:minhasPropostas', () => acordos.minhasPropostas());
canal('acordo:contarPendentes', () => { usu.exigirSupervisor(); return acordos.contarPendentes(); });
canal('acordo:doCliente', (codigo: string) => acordos.acordosDoCliente(codigo));
canal('acordo:ativosCliente', (codigo: string) => { usu.exigirSessao(); return acordos.acompanharAcordos({ codigo: String(codigo ?? '') }); });
canal('painel:carteira', () => painel.listarCarteira());
canal('painel:resultados', () => cad.resultadosAtivos());
canal('painel:marcasRegistro', () => cad.marcasRegistro());

// ---------- cadastros (resultados de contato e situações) ----------
canal('cad:resultados', () => cad.listarResultados());
canal('cad:salvarResultado', (r) => cad.salvarResultado(r));
canal('cad:excluirResultado', (id: number) => cad.excluirResultado(id));
canal('cad:situacoes', () => cad.listarSituacoes());
canal('cad:salvarSituacao', (r) => cad.salvarSituacao(r));
canal('cad:situacoesPadrao', () => cad.situacoesPadraoTela());
canal('cad:moverSituacao', (id: number, dir: number) => cad.moverSituacao(Number(id), dir < 0 ? -1 : 1));
canal('cad:classesAtraso', () => cad.listarClassesAtraso());
canal('cad:niveis', () => cad.listarNiveis());
canal('cad:salvarNiveis', (l: unknown) => cad.salvarNiveis(l as never));
canal('cad:salvarClassesAtraso', (l: unknown) => cad.salvarClassesAtraso(l as never));
canal('cad:excluirSituacao', (id: number) => cad.excluirSituacao(id));
canal('painel:minhasTarefas', () => tar.minhasTarefas(usu.exigirSessao().nome));

// ---------- registro / histórico ----------
// pela tela, registro comum: as marcas internas do acordo não podem vir do navegador
const regDaTela = (r: RegistroOcorrencia): RegistroOcorrencia => ({ ...r, viaAcordo: false, ignorarAgenda: false, ligacaoAcordo: undefined, semLigacao: false });
/** Cliente da tarefa do próprio operador só registra com "Minhas tarefas" ligado. */
async function exigirListaDeTarefa(r: RegistroOcorrencia, titulos?: { documento: string }[]): Promise<void> {
  const s = usu.exigirSessao();
  if (r?.viaTarefa) return;
  if (!(await tar.clienteNaTarefaDe(String(r?.codigo ?? ''), s.nome))) return;
  // exceção: registro pelo "Agendados para hoje" de título que tem mesmo agendamento para hoje (ou atrasado)
  if (r?.viaAgendados) {
    const docs = titulos?.length ? titulos.map((t) => t.documento) : [r.documento];
    let todos = true;
    for (const d of docs) if (!(await hist.tituloComAgendaAteHoje(r.codigo, d))) { todos = false; break; }
    if (todos) return;
  }
  throw new Error(tar.MSG_FORA_DA_TAREFA);
}
// registrar cobrança = voltou ao trabalho: encerra a pausa declarada, se houver
const sairDaPausa = () => { const s = usu.sessaoAtual(); if (s) void pausas.encerrarPausa(s.nome); };
canal('reg:registrar', async (r: RegistroOcorrencia) => { await exigirListaDeTarefa(r); const x = await hist.registrarOcorrencia(regDaTela(r)); sairDaPausa(); return x; });
canal('reg:registrarVarios', async (r: RegistroOcorrencia, titulos) => { await exigirListaDeTarefa(r, Array.isArray(titulos) ? titulos : []); const x = await hist.registrarVarios(regDaTela(r), Array.isArray(titulos) ? titulos : []); sairDaPausa(); return x; });
canal('hist:cliente', (cod: string) => hist.historicoCliente(cod));
canal('hist:doTitulo', (cod: string, doc: string, venc: string) => hist.registroDoTitulo(cod, doc, venc));
canal('hist:editar',(id: number, e: Parameters<typeof hist.editarRegistro>[1]) => hist.editarRegistro(Number(id), e));
canal('painel:situacoes', () => cad.situacoesAtivas());
canal('titulo:protestar', (doc: string) => hist.protestarTitulo(doc));

// ---------- e-mail ----------
canal('email:prepararTitulo', (cli, doc: string) => email.prepararEmailTitulo(cli, doc));
canal('email:prepararTodos', (cli) => email.prepararEmailTodos(cli));
canal('email:modelo', (cli, doc: string, modelo: 'AVENCER' | 'VENCEHOJE', valorPix: number) => email.modeloEmail(cli, doc, modelo, valorPix));
canal('email:enviar', (e) => email.enviarEmailPreparado(e));
canal('email:disparoHoje', () => {
  const id = idSessao();
  return email.dispararEmailVenceHoje((a, t) => emitir(id, 'progresso', { atual: a, total: t }));
});
canal('email:disparo7', () => {
  const id = idSessao();
  return email.dispararEmail7Dias((a, t) => emitir(id, 'progresso', { atual: a, total: t }));
});

// ---------- WhatsApp ----------
canal('whats:preparar', (cli, docs: string[]) => whats.prepararWhatsApp(cli, docs));
canal('whats:enviar', (cli, docs: string[], msg: string) => whats.enviarWhatsApp(cli, docs, msg));
canal('whats:conversa', (cli) => whats.abrirConversa(cli));

// ---------- resumos ----------
canal('resumo:ligacoes', (de: string, ate: string) => res.resumoLigacoes(de, ate));
canal('hist:geral', (de: string, ate: string, usuario: string, tipo: string) => historicoGeral(de, ate, usuario, tipo));
canal('resumo:agendamentos', (de: string, ate: string) => res.resumoAgendamentos(de, ate));

// ============================================================
// supervisão / tarefas
// ============================================================
canal('resumo:ligacoesOperador', (de: string, ate: string, op: string) => res.ligacoesDoOperador(String(de ?? ''), String(ate ?? ''), String(op ?? '')));
canal('sup:painel', async () => {
  usu.exigirSupervisor();
  // a distribuição "ao atualizar" pode demorar: espera no máximo 3 segundos e mostra a supervisão;
  // se não terminou, ela continua sozinha e aparece na próxima atualização
  await Promise.race([distribuirAoAtualizar(), new Promise((ok) => setTimeout(ok, 3000))]);
  return res.painelSupervisao();
});
canal('sup:desempenho', async () => {
  await metasAuto.aplicarAutomaticoSePreciso().catch((e) => console.error('[meta automática]', (e as Error).message));
  void metas.fotografarMesAtual('sistema', true).catch(() => undefined);
  return desempenhoMes();
});
canal('sup:recuperados', () => recuperadosMes());
canal('sup:conferenciaRegra', () => conferenciaRegra());
canal('sup:bi', (empresa: string) => dadosBI(String(empresa ?? '')));
canal('dono:resultado', (ano: number, mes: number) => resDono.resultadoDono(Number(ano), Number(mes)));
canal('dono:config', (custo: string, emails: string) => resDono.salvarConfigResultado(String(custo ?? ''), String(emails ?? '')));
canal('dono:enviar', (ano: number, mes: number) => resDono.enviarResultadoAgora(Number(ano), Number(mes)));
canal('evol:dados', (empresa: string) => evol.evolucaoUso(String(empresa ?? '')));
canal('evol:inicio', (data: string) => evol.salvarInicio(String(data ?? '')));
canal('sup:ritmo', () => res.ritmoDoDia());
canal('metas:ler', () => metas.lerMetas());
canal('metas:salvar', (m: metas.ConfigMetas) => metas.salvarMetas(m));
canal('erp:integracao', () => carga.statusIntegracao());
canal('erp:salvarIntegracao', (d: Parameters<typeof carga.salvarIntegracao>[0]) => carga.salvarIntegracao(d));
canal('erp:testarOrigem', (o: carga.OrigemSalvar) => carga.testarOrigem(o));
canal('erp:previsualizar', (o: carga.OrigemSalvar, e: Parameters<typeof carga.previsualizar>[1]) => carga.previsualizar(o, e));
canal('erp:carga', (completa?: boolean) => carga.cargaManual(!!completa));
canal('erp:atualizarCliente', (chave: string) => { usu.exigirSessao(); return carga.atualizarCliente(chave); });
canal('erp:ultimaCarga', async () => { usu.exigirSessao(); const c = lerIntegracaoErp(); return { modo: c.modo, intervaloMin: c.intervaloMin, ultima: await carga.ultimaCargaOk() }; });
canal('metas:sugerir', (p?: Partial<metasAuto.ParamsMeta>) => metasAuto.sugerirMetas(p));
canal('metas:autoLer', () => { usu.exigirSupervisor(); return metasAuto.lerConfigAuto(); });
canal('metas:autoSalvar', (c: metasAuto.ConfigMetaAuto) => metasAuto.salvarConfigAuto(c));
canal('metas:historico', (n?: number) => metas.historicoMetas(Number(n) || 12));
canal('metas:salvarMes', (mes: string, tipo: 'CARTEIRA' | 'EMPRESA' | 'OPERADOR', nome: string, valor: number) => metas.salvarMetaMes(mes, tipo, nome, Number(valor) || 0));
canal('auto:estado', () => auto.estadoAutomacao());
canal('auto:salvar', (c: ConfigAutomacao) => auto.salvarAutomacao(c));
canal('auto:previaRegua', () => { usu.exigirSupervisor(); return executarRegua(false); });
canal('auto:executarRegua', async () => {
  usu.exigirSupervisor();
  let res: Awaited<ReturnType<typeof executarRegua>> | null = null;
  await auto.rodarTarefa('REGUA', true, async () => { res = await executarRegua(true); return res.resumo; });
  return res;
});
canal('auto:previaResumo', async () => { usu.exigirSupervisor(); return (await montarResumoDiario()).html; });
canal('auto:previaSemanal', async () => { usu.exigirSupervisor(); return (await montarResumoSemanal()).html; });
canal('whats:recebidas', (naoLidas: boolean, codigo?: string) => whatsIn.mensagensRecebidas(!!naoLidas, codigo));
canal('whats:marcarLidas', (ids: number[]) => whatsIn.marcarLidas(Array.isArray(ids) ? ids : []));
canal('modelos:listar', () => modelos.listarModelos());
canal('modelos:salvar', (k: ChaveModelo, a: string, c: string, ativo: boolean) => modelos.salvarModelo(k, a, c, !!ativo));
canal('optout:listar', (codigo?: string) => optout.listarOptOuts(codigo));
canal('optout:marcar', (codigo: string, nome: string, canalOpt: CanalOptOut, motivo: string) => optout.marcarOptOut(codigo, nome, canalOpt, motivo));
canal('optout:remover', (id: number) => optout.removerOptOut(Number(id)));
canal('pix:config', () => pix.configPixParaTela());
canal('pix:bancos', () => { usu.exigirSupervisor(); return pix.BANCOS_PIX; });
canal('pix:salvar', (c: ConfigPix, seg: { secret?: string; senhaCert?: string }) => pix.salvarConfigPix(c, seg ?? {}));
canal('pix:testar', () => pix.testarPix());
canal('pix:gerar', (cli: ClientePainel, docs: string[]) => pix.gerarPixOperador(cli, Array.isArray(docs) ? docs : []));
canal('pix:listar', (dias: number) => pix.listarPix(Number(dias) || 30));
canal('pix:conferirAgora', async () => { usu.exigirSupervisor(); const a = await pix.conferirPagamentos(); for (const m of a) emitir(null, 'aviso', m); return a.length ? a.join('\n') : 'Nenhum pagamento novo.'; });
canal('neg:funil', () => neg.funilNegativacao());
canal('neg:salvarConfig', (c: ConfigNegativacao) => neg.salvarConfigNegativacao(c));
canal('neg:notificar', (docs: string[]) => neg.notificarNegativacao(Array.isArray(docs) ? docs.map(String) : []));
canal('neg:avisoManual', (docs: string[], meio: string) => neg.registrarAvisoManual(Array.isArray(docs) ? docs.map(String) : [], String(meio ?? '')));
canal('neg:mover', (ids: number[], para: 'ENVIADO' | 'NEGATIVADO' | 'PROTESTADO' | 'BAIXADO' | 'CANCELADO', tipo: 'NEGATIVACAO' | 'PROTESTO' | '', obs: string) => {
  if (!['ENVIADO', 'NEGATIVADO', 'PROTESTADO', 'BAIXADO', 'CANCELADO'].includes(para)) throw new Error('Situação inválida.');
  return neg.moverNegativacao((Array.isArray(ids) ? ids : []).map(Number).filter((x) => x > 0), para, tipo === 'PROTESTO' || tipo === 'NEGATIVACAO' ? tipo : '', String(obs ?? ''));
});
canal('neg:pendencias', () => { usu.exigirSupervisor(); return neg.pendenciasNegativacao(); });
// birô (Serasa/SPC/Boa Vista): arquivo de inclusão/exclusão, retorno e webservice
const idsNum = (x: unknown) => (Array.isArray(x) ? x : []).map(Number).filter((v) => v > 0);
const tipoBiro = (x: unknown): 'I' | 'E' => { if (x !== 'I' && x !== 'E') throw new Error('Tipo inválido.'); return x; };
canal('biro:config', () => biro.lerConfigBiro());
canal('biro:salvar', (c: ConfigBiro) => biro.salvarConfigBiro(c));
canal('biro:previa', (l: LayoutBiro, tipo: string) => biro.previaBiro(l, tipoBiro(tipo)));
canal('biro:gerar', (tipo: string, ids: number[]) => biro.gerarArquivoBiro(tipoBiro(tipo), idsNum(ids)));
canal('biro:ws', (tipo: string, ids: number[]) => biro.enviarPeloWebservice(tipoBiro(tipo), idsNum(ids)));
canal('biro:testarWs', (url: string) => biro.testarWebserviceBiro(String(url ?? '')));
canal('biro:retorno', (texto: string) => biro.importarRetornoBiro(String(texto ?? '').slice(0, 20_000_000)));
canal('biro:lotes', () => biro.listarLotesBiro());
canal('biro:arquivoLote', (id: number) => biro.arquivoDoLote(Number(id)));
canal('biro:desfazerLote', (id: number) => biro.desfazerLoteBiro(Number(id)));
canal('biro:endereco', (cnpj: string) => { usu.exigirSupervisor(); return biro.enderecoDevedor(String(cnpj ?? '')); });
canal('biro:salvarEndereco', (e: EnderecoDevedor) => biro.salvarEnderecoDevedor(e));
canal('vend:tela', () => vend.telaVendedores());
canal('vend:salvar', (c: ConfigVendedores) => vend.salvarConfigVendedores(c));
canal('vend:salvarVendedor', (v: unknown) => cadVend.salvarVendedor(v as never));
canal('vend:excluirVendedor', (id: number) => cadVend.excluirVendedor(Number(id)));
canal('vend:enviar', () => { usu.exigirSupervisor(); return auto.rodarTarefa('VENDEDORES', true); });
canal('perfil:recalcular', () => { usu.exigirSupervisor(); return auto.rodarTarefa('PERFIL', true); });
canal('retorno:importar', (nome: string, conteudo: string) => cnab.importarRetorno(String(nome ?? ''), String(conteudo ?? '')));
canal('retorno:listar', (dias: number) => cnab.listarRetorno(Number(dias) || 60));
canal('retorno:pendente', () => cnab.retornoPendente());
canal('retorno:excluir', (ids: number[], arquivo?: string) => cnab.excluirRetorno(Array.isArray(ids) ? ids : [], String(arquivo ?? '')));
canal('retorno:vincular', (id: number, doc: string) => cnab.vincularRetorno(Number(id), String(doc ?? '')));
canal('terc:enviar', (e: terc.EnvioTerc) => terc.enviarTerceirizacao(e));
canal('terc:escritorios', () => terc.listarEscritorios());
canal('doc:siglas', () => siglasDocumentos());
canal('doc:tipos', () => tiposDocumento());
canal('doc:bordero', (id: number, borderoId: number) => docs.dadosBordero(Number(id) || 0, Number(borderoId) || 0));
canal('terc:titulosEnvio', (cods: string[]) => terc.titulosParaEnvio(Array.isArray(cods) ? cods.map(String) : []));
canal('terc:enviarLote', (e: terc.EnvioLote) => terc.enviarLote(e));
canal('doc:anuencia', (ids: number[]) => docs.dadosAnuencia(Array.isArray(ids) ? ids.map(Number) : []));
canal('doc:registrarAnuencia', (ids: number[], cred: unknown) => docs.registrarAnuencia(Array.isArray(ids) ? ids.map(Number) : [], (Array.isArray(cred) ? cred : []) as never));
canal('doc:clientesPagos', (t: string) => docs.buscarClientesPagos(String(t ?? '')));
canal('doc:titulosPagos', (c: string) => docs.titulosPagosCliente(String(c ?? '')));
canal('doc:anuenciaAvulsa', (c: string, n: string, cnpj: string, t: unknown) => docs.anuenciaAvulsa(String(c ?? ''), String(n ?? ''), String(cnpj ?? ''), (Array.isArray(t) ? t : []) as never));
canal('doc:registrarAvulsa', (c: string, n: string, d: string[], p: boolean, cred: unknown) => docs.registrarAnuenciaAvulsa(String(c ?? ''), String(n ?? ''), Array.isArray(d) ? d.map(String) : [], !!p, (Array.isArray(cred) ? cred : []) as never));
canal('doc:emailBordero', (e: unknown) => docs.enviarBorderoEmail(e as never));
canal('doc:opcaoBordero', (chave: string, v: boolean) => docs.salvarOpcaoBordero(String(chave ?? ''), !!v));
canal('doc:assinatura', () => { usu.exigirSupervisor(); return docs.lerAssinatura(); });
canal('doc:salvarAssinatura', (a: unknown) => docs.salvarAssinatura(a as never));
canal('tema:ler', async () => {
  const s = usu.exigirSessao();
  const r = await consultar<{ Valor: string }>("SELECT Valor FROM dbo.Cob_Config WHERE Grupo = 'TEMA' AND Chave = @u", { u: s.nome });
  return r[0]?.Valor ?? '';
});
canal('tema:salvar', async (valor: string) => {
  const s = usu.exigirSessao();
  const v = String(valor ?? '').slice(0, 300);
  await executar(`MERGE dbo.Cob_Config AS T USING (SELECT 'TEMA' AS Grupo, @u AS Chave) AS O ON T.Grupo = O.Grupo AND T.Chave = O.Chave
    WHEN MATCHED THEN UPDATE SET Valor = @v, AlteradoEm = GETDATE(), AlteradoPor = @u
    WHEN NOT MATCHED THEN INSERT (Grupo, Chave, Valor, Ordem, AlteradoEm, AlteradoPor) VALUES ('TEMA', @u, @v, 0, GETDATE(), @u);`, { u: s.nome, v });
  return 'ok';
});
canal('perm:verificar', (f: string) => perm.verificar(String(f ?? '')));
canal('perm:autorizar', (f: string, senha: string, sempre: boolean) => perm.autorizar(String(f ?? ''), String(senha ?? ''), !!sempre));
canal('perm:listar', () => perm.listar());
canal('perm:salvar', (l: unknown, exigir: boolean, senha: string) => perm.salvar((Array.isArray(l) ? l : []) as never, exigir !== false, String(senha ?? '')));
canal('doc:salvarCredores', (cred: unknown) => docs.salvarCredoresCanal((Array.isArray(cred) ? cred : []) as never));
canal('terc:salvarEscritorio', (e: unknown) => terc.salvarEscritorio(e as never));
canal('terc:fase', (id: number, fase: string, processo: string) => terc.mudarFase(Number(id), fase === 'JUDICIAL' ? 'JUDICIAL' : 'EXTRAJUDICIAL', String(processo ?? '')));
canal('terc:repasses', (id: number) => terc.listarRepasses(Number(id)));
canal('terc:salvarRepasse', (r: unknown) => terc.salvarRepasse(r as never));
canal('terc:excluirRepasse', (id: number) => terc.excluirRepasse(Number(id)));
canal('terc:listar', (todos: boolean) => terc.listarTerceirizacao(!!todos));
canal('terc:encerrar', (id: number, st: string, motivo: string) => terc.encerrarTerceirizacao(Number(id), st === 'ENCERRADO' ? 'ENCERRADO' : 'DEVOLVIDO', String(motivo ?? '')));
canal('terc:dossie', (codigo: string) => terc.dossieCliente(String(codigo ?? '')));
canal('tel:config', () => tel.configTelefoniaParaTela());
canal('tel:salvar', (c: ConfigTelefonia, senha: string) => tel.salvarConfigTelefonia(c, String(senha ?? '')));
canal('tel:ligar', (codigo: string, telefone: string) => tel.ligar(String(codigo ?? ''), String(telefone ?? '')));
canal('tel:recentes', (dias: number) => tel.ligacoesRecentes(Number(dias) || 7));
canal('alertas:config', () => { usu.exigirSupervisor(); return monitor.lerConfigAlertas(); });
canal('alertas:salvar', (c: ConfigAlertas) => monitor.salvarConfigAlertas(c));
canal('alertas:testar', async () => { usu.exigirSupervisor(); await monitor.atualizarGuardado(); return monitor.alertar('teste', 'Teste de alerta', 'Se você recebeu este e-mail, os alertas do sistema de cobrança estão funcionando.', true); });
canal('lgpd:config', () => { usu.exigirSupervisor(); return lgpd.lerConfigLgpd(); });
canal('lgpd:salvar', (c: ConfigLgpd) => lgpd.salvarConfigLgpd(c));
canal('lgpd:exportarDados', (codigo: string) => lgpd.exportarDadosCliente(String(codigo ?? '')));
canal('lgpd:anonimizar', (codigo: string, conf: string) => lgpd.anonimizarCliente(String(codigo ?? ''), String(conf ?? '')));
canal('limpeza:previa', () => limpeza.previaLimpeza());
canal('limpeza:limpar', (ids: string[], conf: string) => limpeza.limparDados(Array.isArray(ids) ? ids.map(String) : [], String(conf ?? '')));
canal('rel:gerencial', (empresa: string) => rel.relatorioGerencial(String(empresa ?? '')));
canal('rel:foto', () => { usu.exigirSupervisor(); return auto.rodarTarefa('SNAPSHOT', true); });
canal('rel:comissao', (mes: string) => rel.relatorioComissao(String(mes ?? '')));
canal('rel:comissaoConfig', () => { usu.exigirSupervisor(); return rel.configComissao(); });
canal('rel:comissaoSalvar', (faixas: string) => rel.salvarComissao(String(faixas ?? '')));
canal('aud:usuarios', () => aud.usuariosAuditoria());
canal('aud:listar', (de: string, ate: string, usuario: string, texto: string) => aud.listarAuditoria(de, ate, usuario, texto));
canal('backup:listar', () => { usu.exigirSupervisor(); return listarBackups(); });
canal('backup:conferir', (arquivo: string) => { usu.exigirSupervisor(); const b = lerBackup(String(arquivo ?? '')); return { geradoEm: b.geradoEm, banco: b.banco, tabelas: b.tabelas }; });
canal('backup:restaurar', async (arquivo: string, confirmacao: string) => {
  usu.exigirSupervisor();
  if (String(confirmacao ?? '').trim().toUpperCase() !== 'RESTAURAR') throw new Error('Digite RESTAURAR para confirmar.');
  return restaurarBackup(String(arquivo ?? ''));
});
canal('portal:config', () => portal.configPortalParaTela());
canal('portal:salvar', (c: ConfigPortal) => portal.salvarConfigPortal(c));
canal('portal:link', async (codigo: string) => { usu.exigirSessao(); const l = await portal.gerarLink(codigo); if (!l) throw new Error('O link de autoatendimento está desligado (Supervisão → PIX e autoatendimento).'); return l; });
canal('acordo:lista', (incluirEncerrados: boolean) => acordos.listaAcordos(!!incluirEncerrados));
canal('acordo:cancelar', (id: number, motivo: string) => acordos.cancelarAcordo(id, motivo));
canal('auto:rodar', (tarefa: auto.Tarefa) => { usu.exigirSupervisor(); return auto.rodarTarefa(tarefa, true); });
canal('sup:detalhe', (tipo: TipoDetalhe, empresa: string) => detalheCarteira(tipo, empresa));
canal('sup:naoAtendidos', (min: number, dias: number) => res.naoAtendidos(min, dias));
canal('sup:direcionar', (itens, op: string) => res.direcionarNaoAtendidos(itens, op));
canal('agenda:painel', (de: string, ate: string) => agenda.painelAgendamentos(de, ate));
canal('agenda:lembretes', () => agenda.lembretesAgenda());
canal('agenda:lembreteDia', () => painel.lembreteDia());
canal('agenda:historicoDocs', (docs: string[]) => agenda.historicoAgendamento(Array.isArray(docs) ? docs : []));
canal('agenda:alteracoesOperador', () => agenda.alteracoesDoOperador());
canal('agenda:conferirAlteracoes', (ateId: number) => agenda.conferirAlteracoes(Number(ateId)));
canal('agenda:clientesOperador', (de: string, ate: string, operador: string) => agenda.clientesAgendados(de, ate, operador));
canal('agenda:acordos', (de: string, ate: string) => acordos.agendaAcordos(de, ate));
canal('agenda:naoExecutados', (incluirHoje: boolean) => agenda.agendaNaoExecutada(!!incluirHoje));
canal('agenda:editar', (id: number, data: string, hora: string, obs: string, resultado?: string, situacao?: string) => agenda.editarAgendamento(Number(id), String(data ?? ''), String(hora ?? ''), String(obs ?? ''), String(resultado ?? ''), String(situacao ?? '')));
canal('agenda:reagendar', (ids: number[], data: string, hora: string, obs: string) => agenda.reagendarAgendamentos(ids, data, hora, obs));
canal('agenda:direcionar', (ids: number[], op: string, data: string, hora: string, obs: string) => agenda.direcionarAgendamentos(ids, op, data, hora, obs));
canal('tarefas:listar', () => tar.listarTarefas());
canal('tarefas:painel', (data: string) => tar.painelTarefas(String(data ?? '')));
canal('tarefas:operadores', () => usu.operadoresAtivos());
canal('dist:cobertura', (forcar?: boolean) => { usu.exigirSupervisor(); return tar.coberturaCarteira(!!forcar); });
// Cobertura da carteira: escolher ali mesmo como a lista do dia é montada (liga a regra pela quantidade de operadores)
canal('dist:modoQuantidade', async (modo: string) => {
  const s = usu.exigirSupervisor();
  const valor = modo === 'CARTEIRA' ? 'PELA CARTEIRA' : modo === 'FIXA' ? 'FIXA' : 'META MENOS AGENDADOS';
  await cfg.salvarGrupo('DISTRIBUICAO', { [CHAVE_REGRA]: REGRA_EQUIPE, 'Equipe: quantidade por operador': valor }, s.nome);
  agendarDistribuicao();
  return `Lista do dia: ${valor === 'PELA CARTEIRA' ? 'pela carteira' : valor === 'FIXA' ? 'quantidade fixa' : 'meta de ligações menos agendados'}. Vale a partir da próxima distribuição.`;
});
canal('dist:padrao', () => { usu.exigirSupervisor(); return tar.descreverPadrao(); });
canal('tarefas:distribuir', async () => res.textoResumoDistribuicao(await tar.distribuirAgora()));
canal('tarefas:redistribuir', async () => res.textoResumoDistribuicao(await tar.redistribuirPendentes()));
canal('tarefas:criarManuais', (cods: string[], op: string, prazo: number, obs: string, substituir: boolean) =>
  tar.criarTarefasManuais(cods, op, prazo, obs, substituir));
canal('tarefas:acao', (ids: number[], acao: 'CONCLUIR' | 'CANCELAR' | 'REATRIBUIR', op: string, obs: string) =>
  tar.aplicarAcaoTarefas(ids, acao, op, obs));
canal('tarefas:prazoPadrao', async () => parseInt((await cfg.lerConfiguracao('DISTRIBUICAO'))['Prazo da tarefa (dias)'] ?? '2', 10) || 2);

// ---------- configurações / usuários ----------
canal('cfg:ler', () => { usu.exigirSupervisor(); return cfg.configuracoesParaTela(); });
canal('cfg:salvar', async (fin: Record<string, string>, dist: Record<string, string>, metas?: Record<string, string>) => {
  const s = usu.exigirSupervisor();
  const erro = cfg.validarConfiguracoes(fin, dist, metas);
  if (erro) throw new Error(erro);
  await cfg.salvarGrupo('FINANCEIRO', fin, s.nome);
  await cfg.salvarGrupo('DISTRIBUICAO', dist, s.nome);
  if (metas) await cfg.salvarGrupo('METAS', metas, s.nome);
  agendarDistribuicao();
  return 'Configurações salvas.';
});
canal('usu:listar', () => { usu.exigirSupervisor(); return usu.listarUsuarios(); });
canal('usu:salvar', (u) => usu.salvarUsuario(u));
// ---------- licença ----------
canal('lic:estado', () => { usu.exigirSessao(); return lic.estadoLicenca(); });
canal('usu:excluir', (id: number) => usu.excluirUsuario(id));
canal('usu:limparSenha', (id: number) => usu.limparSenha(id));
