// Tipos compartilhados entre o processo principal (main) e as telas (renderer).
// Arquivo só de tipos: não gera JavaScript.

export type Perfil = 'OPERADOR' | 'SUPERVISOR' | 'AMBOS';

export interface UsuarioSessao {
  nome: string;
  perfil: Perfil;
  ehSupervisor: boolean; // SUPERVISOR ou AMBOS
  ehOperador: boolean;   // OPERADOR ou AMBOS
  senhaPadrao?: boolean; // SUPERVISOR padrão ainda com a senha padrão
}

export interface Usuario {
  id: number;
  nome: string;
  perfil: Perfil;
  ativo: boolean;
  capacidade: number;
  faixas: string;
  nivel?: string;              // perfil de cobrador (júnior, pleno, sênior...)
  temSenha: boolean;
  empresas: string;      // empresas que pode ver, separadas por vírgula ('' = todas)
  padrao?: boolean;      // SUPERVISOR padrão do sistema (não pode ser excluído)
}

export interface ConfigBanco {
  instancia: string;
  banco: string;
  usuario: string;
  senha?: string; // só na ida (gravar/testar); nunca volta para a tela
}

export interface EstadoInicial {
  bancoConfigurado: boolean;
  bancoConectado: boolean;
  erroBanco?: string;
  existeUsuario: boolean;
  usuarioSugerido: string;
  sessao: UsuarioSessao | null;
  versao: string;
  empresa?: { nome: string; logo: string };   // nome e logo para o topo e o login
}

export type Filtro =
  | 'TODOS' | 'VENCE HOJE' | 'A VENCER' | 'PROX7' | '1-30' | '31-60' | '61-90' | '+90'
  | 'ACORDO' | 'NEGOCIACAO' | 'TOP10' | 'AGENDADOS' | 'PROMESSAS HOJE' | 'PROMESSAS QUEBRADAS' | 'ACORDOS ATRASADOS' | 'ACORDOS AGENDADOS';

export type Faixa = 'A VENCER' | 'PRÓXIMOS 7' | 'VENCE HOJE' | 'VENCIDO 1-30' | 'VENCIDO 31-60' | 'VENCIDO 61-90' | 'VENCIDO +90';

export type ClasseSemCobranca = 'URGENTE' | 'CRITICO' | 'PRIORIDADE' | 'ATENCAO' | 'NORMAL' | 'NUNCA';

export interface DiasSemCobranca {
  dias: number | null;      // null = nunca cobrado
  classe: ClasseSemCobranca;
  texto: string;            // "5 dias - Atenção" / "Nunca cobrado"
}

export interface Titulo {
  base: string;                // empresa (NomeReduzido) de onde vem o título
  documento: string;
  tipoDoc: string;
  nf: string;
  parcela: number;
  vendedor: string;
  codVendedor?: string;        // código do vendedor no Contas a Receber (empresa do título)
  emissao: string | null;      // ISO yyyy-mm-dd
  vencimento: string;          // ISO yyyy-mm-dd
  valor: number;
  juros: number;
  multa: number;
  taxaJuros?: number;          // juros ao dia (%) do título no ERP (Juros_Dia), para simular outra data de pagamento
  valorAtual: number;
  dias: number;                // dias de atraso (0 se não venceu)
  faixa: Faixa;
  acao: string;
  ultCobranca: string | null;  // dd/mm/aaaa (banco do ERP)
  semCobranca: DiasSemCobranca;
  proxContato: string | null;  // dd/mm/aaaa
  proxHora?: string;           // hh:mm do agendamento ('' sem hora)
  reagendado?: string;         // reagendado pela supervisão e ainda sem registro: 'dd/mm/aaaa hh:mm'
  ultUsuario: string;
  situacao: string;
  protesto: 'PROTESTADO' | 'PROTESTAR' | '-';
  ultEmail: string;
  horaAgendada?: string;
  obsAgendada?: string;
  promessa?: string;           // dd/mm/aaaa: data que o cliente prometeu pagar (filtros de promessas)
  acordoInfo?: string;         // texto do acordo (filtros de acordos atrasados / agendados)
  viaAcordos?: boolean;        // título veio do botão "Acordos agendados"
  pixPago?: string;            // "PIX de R$ x pago em dd/mm" (aguardando baixa no ERP)
  comprovante?: { id: number; texto: string };   // comprovante anexado, aguardando baixa no ERP (não cobrar)
  parcialInfo?: string;        // pagamento parcial lançado, ainda sem baixa: "recebeu R$ x em dd/mm" (continua cobrando o saldo)
}

export interface ClientePainel {
  codigo: string;
  nome: string;
  cnpj: string;
  telefone: string;
  email: string;
  enviosWhatsApp: number;
  totalOriginal: number;
  totalAtual: number;
  tarefaCom: string;           // operador com tarefa pendente ('' se nenhuma)
  tarefaOrdem?: number;        // posição na lista do dia (ordem em que a distribuição escolheu)
  tarefaMotivo?: 'URGENTE' | 'RODIZIO' | 'MANUAL' | 'DISTRIBUICAO';   // por que está na tarefa
  /** código do cliente em cada base do ERP (mesmo CNPJ pode ter código diferente por base) */
  codigosErp?: { base: string; codigo: string }[];
  titulos: Titulo[];
  perfil?: PerfilCliente;      // perfil de pagamento (últimos 12 meses)
  nota?: { texto: string; usuario: string; em: string };   // anotação fixa do cliente
  contatos?: ContatoCliente[];   // contatos cadastrados e telefones marcados como número errado
}

export interface ContadorFiltro { qtd: number; valor: number; }

export interface KpisPainel {
  totalReceber: number;
  totalVencido: number;
  aVencer: number;
  percVencida: number;
  qtdClientes: number;
  qtdDocumentos: number;
  mediaDiasAtraso: number;
  valorMedioTitulo: number;
  perdaEstimada: number;
  percMais90: number;
  prazoMedioReceb: number;
  recebidoGeral: number;
  recebidoMes: number;
  recebidoMesAnt?: number;     // mês anterior, do dia 1 até o mesmo dia de hoje
  cobradoGeral: number;
  cobradoMes: number;
  juros: number;
  multas: number;
  maiorDevedor: { nome: string; valor: number; perc: number };
  clientesVencidos: number;
  titulosVencidos: number;
  ligacoesHoje: number;
  atendidasHoje: number;
  naoAtendidasHoje: number;
  taxaAtendimento: number;
  recebidoHoje: number;
  recebidoHojeQtd: number;
  filtros: Record<string, ContadorFiltro>;
  agendamentosHoje: number;
}

export interface KpisOperador {
  pendentes: number;
  valorPendente: number;
  prazoVenceHoje: number;
  concluidasHoje: number;
  atendidas: number;
  naoAtendidas: number;
  taxa: number;
  metaLigacoes: number;        // meta diária de ligações (0 = sem meta)
}

export interface ResultadoPainel {
  filtro: Filtro;
  clientes: ClientePainel[];
  kpis: KpisPainel | null;     // null no modo AGENDADOS
  meus: KpisOperador;
  mostrarKpisGerais: boolean;
  situacoes: string[];          // "Descricao (Codigo)"
  empresa: { nome: string; email: string };
  mensagem?: string;            // ex.: resultado do Top 10
  carregadoEm: string;
  bases?: string[];             // empresas na carteira (nome reduzido), na ordem da configuração
  travaTarefa?: boolean;        // false = cliente da tarefa pode ser registrado por qualquer lista (padrão de um operador só)
}

export interface RegistroOcorrencia {
  codigo: string;
  nome: string;
  documento: string;
  valor: string;
  vendedor: string;
  parcela: string;
  observacao: string;
  resultadoContato: string;
  proxima: 'SIM' | 'NÃO' | '';
  dataPrevista: string;   // dd/mm/aaaa ou ''
  horaPrevista: string;   // hh:mm ou ''
  situacao: string;       // "Descricao (Codigo)"
  vencimento?: string;    // aaaa-mm-dd: separa títulos com o mesmo número de documento
  viaAgendados?: boolean; // registro feito pelo botão "Agendados para hoje"
  viaTarefa?: boolean;    // registro feito com o filtro "Minhas tarefas" ligado
  ignorarAgenda?: boolean; // acordo: pode registrar mesmo com agendamento
  semLigacao?: boolean;    // registro em vários títulos: só o primeiro conta como ligação
  viaAcordo?: boolean;     // gravado pelo Simular acordo (único caminho que aceita situação de acordo)
  ligacaoAcordo?: 'ATENDIDA' | 'NAO_ATENDIDA' | 'NENHUMA'; // Simular acordo: substitui o tipo do resultado no log de ligações
}

export interface LinhaHistorico {
  id: number;
  dataHora: string;
  codigo: string;
  cliente: string;
  documento: string;
  valor: string;
  vendedor: string;
  parcela: string;
  observacao: string;
  resultado: string;
  proxima: string;
  dataPrevista: string;
  horaPrevista: string;
  situacao: string;
  usuario: string;
  tipo: string;
  origem: string;              // ex.: "AGENDAMENTO 23/11/2026 14:00" ('' se não veio de agendamento)
  /** quem pode corrigir: o dono no mesmo dia, ou o supervisor; só o último registro de cada título */
  editavel?: boolean;
  editadoPor?: string; editadoEm?: string;
}
/** Correção de um registro de cobrança já gravado. */
export interface EdicaoRegistro {
  /** resultado do contato (ex.: "01 - Cliente atendeu"); '' = não muda */
  resultado?: string;
  situacao: string; proxima: 'SIM' | 'NÃO' | ''; dataPrevista: string; horaPrevista: string; observacao: string;
}

export interface EmailPreparado {
  aviso?: string;              // ex.: cliente pediu para não receber e-mails
  para: string;
  assunto: string;
  corpo: string;
  valorPix: number;
  codigo: string;
  nome: string;
  documento: string;   // documento do título ou "Diversos"
  tipo: 'Cobrança' | 'Notificação';
}

/** Lembrete de agendamento do operador (o que ele marcou para hoje e ainda não registrou). */
export interface LembreteAgenda { chave: string; codigo: string; cliente: string; documentos: string[]; hora: string; observacao: string }
export interface LembreteDia {
  ativo: boolean; repetirAs: string;
  promessas: { codigo: string; cliente: string; documentos: string[]; hora: string }[];
  acordosHoje: { id: number; codigo: string; cliente: string; texto: string; valor: number }[];
  acordosAtrasados: { id: number; codigo: string; cliente: string; diasAtraso: number; saldo: number }[];
}
export interface LembretesAgenda { ativo: boolean; minutosAntes: number; repetirMin: number; semHora: boolean; itens: LembreteAgenda[] }

/** Título pago no mês depois de cobrado (card "Recuperado pela cobrança"). */
export interface LinhaRecuperado {
  dataPag: string; codigo: string; cliente: string; empresa: string; documento: string; tipoRec: string;
  valor: number; operador: string; cobradoEm: string;
  vencimento?: string; diasAtraso?: number;   // "Régua automática" em operador = sem cobrança de operador, só envio da régua
}
export interface RecuperadosMes { mes: string; janelaDias: number; linhas: LinhaRecuperado[] }

/** BI da cobrança (supervisão). */
export interface DadosBI {
  empresa: string; empresas: string[]; janelaDias: number;
  kpis: { carteira: number; vencido: number; pctVencido: number; recebidoMes: number; recuperadoMes: number; pctRecuperado: number; prazoMedio: number | null; pagosMes: number; clientesVencidos: number };
  carteira: { faixa: string; valor: number; clientes: number; titulos: number }[];
  meses: { mes: string; recebido: number; recuperado: number; vencido: number }[];
  previsao: { semana: string; aVencer: number; promessas: number; acordos: number }[];
  porEmpresa: { empresa: string; vencido: number; total: number }[];
  topClientes: { codigo: string; cliente: string; vencido: number; maiorAtraso: number; titulos: number }[];
  topVendedores: { vendedor: string; vencido: number; clientes: number }[];
}

/** Como a tarefa terminou (painel de tarefas do supervisor). */
export type FormaEncerramento = 'REGISTRO' | 'QUITACAO' | 'MANUAL' | 'EXPIRADA' | 'DEVOLVIDA' | 'CANCELADA';
export interface LinhaPainelTarefa {
  id: number; operador: string; codigo: string; cliente: string; valor: number; maiorAtraso: number;
  criadaEm: string; encerradaEm: string; forma: FormaEncerramento; motivo: string;
}
export interface OperadorPainelTarefa {
  operador: string; pendentes: number; valorPendente: number;
  registro: number; quitacao: number; manual: number; expiradas: number; devolvidas: number; canceladas: number;
  valorConcluido: number;
}
export interface PainelTarefas { data: string; operadores: OperadorPainelTarefa[]; linhas: LinhaPainelTarefa[] }

export type StatusTarefa = 'PENDENTE' | 'CONCLUIDA' | 'CANCELADA' | 'EXPIRADA' | 'DEVOLVIDA';

export interface Tarefa {
  id: number;
  criadaEm: string;
  codigo: string;
  cliente: string;
  qtdTitulos: number;
  valorVencido: number;
  maiorAtraso: number;
  faixa: string;
  operador: string;
  origem: string;
  status: StatusTarefa;
  prazo: string | null;
  encerradaEm: string | null;
  atribuidoPor: string;
  observacao: string;
}

export interface ResumoDistribuicao {
  elegiveis: number;
  criadas: number;
  semVaga: number;
  porOperador: { nome: string; novas: number; abertas: number; capacidade: number; nivel?: string; atende?: string }[];
  semVagaPorFaixa?: { faixa: string; qtd: number; motivo: 'CHEIO' | 'NINGUEM' }[];
  semContato?: number;   // clientes vencidos sem telefone: não entram nas tarefas
}

export interface LinhaOperadorSup {
  operador: string;
  capacidade: number | null;
  pendentes: number;
  ocupacao: number | null;
  concluidasHoje: number;
  valorPendente: number;
  atendidas: number;
  naoAtendidas: number;
  totalLigacoes: number;
  taxa: number;
  metaLigacoes: number;        // meta diária de ligações (0 = sem meta)
}

export interface KpisBase { base: string; kpis: KpisPainel }

export interface PainelSupervisao {
  kpis: KpisPainel;
  kpisPorBase?: KpisBase[];   // vazio quando só há uma empresa na carteira
  tarefas: { pendentes: number; valorPendente: number; concluidasHoje: number; vencemHoje: number; devolvidasHoje: number };
  operadores: LinhaOperadorSup[];
  online: { usuario: string; minutos: number; perfil: string }[];
  carregadoEm: string;
}

export interface ClienteCarteira {
  codigo: string;
  nome: string;
  semCobranca: DiasSemCobranca;
  ultCobranca: string | null;
  qtdTitulos: number;
  valorAtual: number;
  vendedor: string;
  ultUsuario: string;
  tarefaCom: string;
  maiorAtraso?: number;        // dias do título mais atrasado (0 = nada vencido)
  faixa?: string;              // faixa do título mais atrasado
  valorVencido?: number;       // soma dos títulos vencidos
  chance?: number | null;      // chance de receber do perfil de pagamento (0-100)
}

export interface NaoAtendido {
  codigo: string;
  cliente: string;
  tentativas: number;
  ultimaTentativa: string;
  ultimoOperador: string;
  tarefaCom: string;
}

export interface ResumoLigacoes {
  porOperador: { operador: string; ligacoes: number; atendidas: number; naoAtendidas: number; agendou: number; taxa: number }[];
  total: { ligacoes: number; atendidas: number; naoAtendidas: number; agendou: number; taxa: number };
  porResultado: { resultado: string; qtd: number }[];
}

export interface AlteracaoAgendamento { quando: string; por: string; texto: string }
export interface LinhaAgendamento {
  id: number;                  // Id do registro em Cob_Historico
  podeEditar: boolean;         // ainda em aberto, data de hoje em diante, e é de quem está logado (ou supervisor)
  data: string; hora: string; codigo: string; cliente: string; documento: string;
  valor: string; resultado: string; usuario: string;
  situacaoReg: string;         // situação de cobrança gravada no agendamento (cadastro de situações)
  alteracoes: AlteracaoAgendamento[]; // edições feitas pelo botão Editar (mais antiga primeiro)
  situacao: string;            // Executado, Pendente hoje, Não executado, Reagendado, Pago, Agendado
}

export interface CampoConfig {
  chave: string;
  valor: string;
  opcoes?: string[];   // lista fixa
  sugestoes?: string[]; // lista editável
  senha?: boolean;
  ajuda?: string;
}

export interface Configuracoes {
  financeiro: CampoConfig[];
  distribuicao: CampoConfig[];
  metas?: CampoConfig[];
}

// ---------- desempenho do mês (supervisão) ----------
export type StatusPromessa = 'CUMPRIDA' | 'QUEBRADA' | 'ABERTA';
export interface LinhaPromessa {
  id: number; dataHora: string; usuario: string; codigo: string; cliente: string; empresa: string; documento: string;
  valor: number; dataPrometida: string; status: StatusPromessa; dataPagamento: string; valorPago: number; resultado: string;
}
export interface MetaMes { empresa: string; meta: number; realizado: number; perc: number; falta: number; porDiaUtil: number; projecao: number; percProjecao: number }
export interface DesempenhoOperador {
  operador: string; recuperado: number; titulosRecuperados: number;
  promessas: number; cumpridas: number; quebradas: number; abertas: number; taxaCumprimento: number | null;
  meta: number;              // meta de recuperação do mês (0 = sem meta)
  perc: number;              // % da meta já atingido
  falta: number; porDiaUtil: number;
  projecao: number;          // quanto deve fechar o mês no ritmo atual
  ritmo: 'BATIDA' | 'NO RITMO' | 'ABAIXO' | 'SEM META';
}
export interface DesempenhoMes {
  mes: string;                    // mm/aaaa
  diasUteisRestantes: number;     // contando hoje
  diasUteisMes: number;           // total de dias úteis do mês
  diasUteisPassados: number;      // já trabalhados, contando hoje
  metas: MetaMes[];               // primeira = carteira inteira (empresa ''), depois as empresas com meta
  recebidoPorEmpresa?: { empresa: string; valor: number }[];  // recebido no mês em cada empresa
  promessas: {
    feitas: number; valorFeitas: number; cumpridas: number; valorCumpridas: number;
    quebradas: number; valorQuebradas: number; abertas: number; valorAbertas: number; taxa: number | null;
  };
  recuperado: { valor: number; titulos: number };
  /** pago e confirmado (comprovante, extrato, PIX, retorno do banco), esperando a baixa no ERP */
  pagoAguardando?: { valor: number; qtd: number };
  /** pago em atraso sem cobrança de operador, mas com envio da régua automática antes: fica fora do recuperado dos operadores */
  recuperadoRegua?: { valor: number; titulos: number };
  porOperador: DesempenhoOperador[];
  linhas: LinhaPromessa[];
  carregadoEm: string;
}

export interface ResultadoImportacao {
  usuarios: number;
  financeiro: number;
  distribuicao: number;
  historico: number;
  ligacoes: number;
  tarefas: number;
  avisos: string[];
}

// ---------- acompanhamento de agendamentos (supervisão) ----------
export interface KpisAgenda {
  agendados: number; executados: number; naoExecutados: number; pendentes: number;
  futuros: number; reagendados: number; pagos: number; taxa: number;
}
export interface LinhaAgendaOperador extends KpisAgenda { operador: string }
export interface PainelAgendamentos {
  de: string; ate: string; kpis: KpisAgenda; porOperador: LinhaAgendaOperador[]; atrasadosTotal: number; carregadoEm: string;
}
export interface ClienteAgendado {
  codigo: string; cliente: string; documentos: string[]; valor: number;
  dataPrevista: string; horaPrevista: string;
  situacao: 'EXECUTADO' | 'NAO_EXECUTADO' | 'PENDENTE' | 'FUTURO' | 'REAGENDADO' | 'PAGO';
  observacao: string; agendadoEm: string; depoisEm: string; depoisPor: string; depoisResultado: string;
  reagendamentos: number;      // quantas vezes o agendamento desses títulos foi alterado (Editar, Reagendar, Direcionar)
}
/** Linha do histórico de agendamento de um título (clique na linha de "Agendados por"). */
export interface PassoAgendamento {
  quando: string; por: string; documento: string;
  tipo: 'AGENDOU' | 'REGISTRO' | 'REAGENDADO_OPERADOR' | 'REAGENDADO_SUPERVISAO';
  agendadoPara: string; resultado: string; observacao: string;
}
/** Plano de cobertura da carteira (regra de distribuição pela quantidade de operadores). */
export interface CoberturaCarteira {
  ativo: boolean;                 // regra pela quantidade de operadores ligada
  inadimplentes: number; cobertos: number; faltam: number; pctCoberto: number;
  capacidadeDia: number; operadores: number; diasParaCobrir: number;
  diasCiclo: number; diasRestantes: number;   // dias de cobrança no ciclo e os que ainda restam (com hoje)
  dentroDaMeta: boolean; operadoresNecessarios: number;
  necessarioDia: number; necessarioPorOperador: number; sobraDia: number;
  modoQuantidade: 'META' | 'CARTEIRA' | 'FIXA';
  desde: string;                  // início do ciclo (dd/mm/aaaa): contato depois disso conta como coberto
  fimCiclo: string;               // fim do ciclo (dd/mm/aaaa)
  diasTirados: number;            // dias do calendário do ciclo que não contam (domingos, sábados, feriados)
  nuncaContatados: number;
  esquecidos: { codigo: string; cliente: string; valor: number; diasAtraso: number; diasSemContato: number | null; tarefaCom: string }[];
}
/** Tela e e-mail "Resultado para o dono" (um mês). */
export interface ResultadoDono {
  rotulo: string; ano: number; mes: number; parcial: boolean;
  recebido: number; recuperado: number; recuperadoMesAnterior: number; recebidoMesAnterior: number;
  acordos: number; valorAcordos: number; registros: number; clientesContatados: number;
  promessas: number; promessasCumpridas: number; promessasQuebradas: number;
  custoMensal: number; retorno: number;
  operadores: { operador: string; recuperado: number; registros: number }[];
  inicioUso: string; diasDeUso: number;
  vencidoInicio: number; vencidoHoje: number; mais90Inicio: number; mais90Hoje: number;
  recebidoMesAntes: number; recebidoMesDepois: number; recuperadoTotal: number;
  emails: string;
}
/** Agendamento alterado pelo operador, para o alerta da supervisão. */
export interface AlteracaoOperador {
  id: number; quando: string; por: string; codigo: string; cliente: string; documento: string; texto: string;
}
export interface AgendaNaoExecutada {
  chave: string; ids: number[]; codigo: string; cliente: string; documentos: string[]; valor: number;
  dataPrevista: string; horaPrevista: string; diasAtraso: number; horaPassou: boolean;
  agendadoPor: string; observacao: string; tarefaCom: string;
}

// ---------- painel do operador: meu mês ----------
export interface PagamentoRecente { codigo: string; cliente: string; documento: string; empresa: string; dataPagamento: string; valor: number }
export interface ResumoOperador {
  mes: string;
  recuperado: number; titulosRecuperados: number;
  promessas: number; cumpridas: number; quebradas: number; abertas: number; taxaCumprimento: number | null;
  promessasHoje: number;        // clientes com promessa para hoje (título ainda em aberto)
  promessasQuebradas: number;   // clientes com promessa vencida sem pagamento e sem novo contato
  pagamentos: PagamentoRecente[]; // títulos pagos nos últimos 7 dias depois da cobrança deste operador
  avisarPagamentos?: boolean;   // Configurações: mostrar o aviso resumido dos pagamentos de hoje
  acordosAtrasados: number;     // clientes com acordo dele com parcela atrasada
  acordosHoje: number;          // clientes com entrada/parcela de acordo dele vencendo hoje
  respostasNaoLidas: number;    // mensagens de WhatsApp dos clientes ainda não lidas
  propostas?: { id: number; cliente: string; status: string; quem: string; quando: string; motivo: string }[];  // acordos enviados para aprovação
}

// ---------- simulador de acordo ----------
export interface ParametrosAcordo {
  maxDescJuros: number; maxDescMulta: number; maxDescPrincipal: number;   // %
  maxParcelas: number; parcelaMinima: number; taxaMes: number; prazoPrimeira: number;
  codigoResultado: string;     // código do resultado sugerido ao gravar (ex.: 15)
  podePassarLimite: boolean;   // supervisor
}
export interface TituloAcordo {
  vencimento?: string;   // aaaa-mm-dd
  documento: string; valorTexto: string; vendedor: string; parcela: string;
  original: number; juros: number; multa: number;
}
export type ContatoAcordo = 'ATENDIDA' | 'NAO_ATENDIDA' | 'WHATSAPP' | 'EMAIL' | 'PRESENCIAL';

export interface NovoAcordo {
  codigo: string; nome: string; titulos: TituloAcordo[];
  descPrincipal: number; descJuros: number; descMulta: number;     // %
  entrada: number; dataEntrada: string;                            // dd/mm/aaaa ou ''
  parcelas: { vencimento: string; valor: number }[];
  taxaMes: number;
  resultadoContato: string; situacao: string; observacao: string;
  ligacao?: ContatoAcordo | 'SIM' | 'NAO';   // Simular acordo: como foi o contato (SIM/NAO: propostas antigas)
  viaTarefa?: boolean;                       // feito com o filtro "Minhas tarefas" ligado
}

// ---------- integrações: e-mail (SMTP) e WhatsApp (API) ----------
export interface ConfigEmail {
  origem: 'ERP' | 'SISTEMA';          // ERP = usa o SMTP cadastrado no ERP (como antes)
  servidor: string; porta: number; seguranca: 'SSL' | 'STARTTLS' | 'NENHUMA';
  usuario: string; temSenha: boolean;  // a senha nunca volta para a tela
  remetenteNome: string; remetenteEmail: string; responderPara: string; copiaOculta: string;
  validarCertificado: boolean;
}
export type ProvedorWhats = 'META' | 'EVOLUTION' | 'ZAPI' | 'WEBHOOK';
export interface ConfigWhatsApp {
  modo: 'LINK' | 'API';                // LINK = abre o WhatsApp do computador (como antes)
  provedor: ProvedorWhats;
  url: string;                          // Evolution: endereço do servidor · Webhook: URL que recebe o POST
  instancia: string;                    // Evolution: nome da instância · Z-API: ID da instância
  temToken: boolean; temClientToken: boolean;
  tokensGravados: ProvedorWhats[];      // provedores que já têm token gravado
  phoneNumberId: string; versaoGraph: string;          // Meta
  metaTipo: 'TEXTO' | 'TEMPLATE'; template: string; idioma: string; parametros: string;
  webhook: string;                      // caminho do webhook de respostas: /webhook/whatsapp/<chave>
}
export interface SegredosIntegracao { senha?: string; token?: string; clientToken?: string }

// ---------- detalhe dos cards da carteira (supervisão) ----------
export type TipoDetalhe = 'TOTAL' | 'VENCIDO' | 'AVENCER' | 'MAIS90' | 'MAIOR' | 'ACORDO' | 'NEGOCIACAO' | 'VENCEHOJE' | 'PROX7'
  | 'REC_HOJE' | 'REC_MES' | 'REC_COBRANCA';
export interface LinhaDetalhe {
  codigo: string; cliente: string; empresa: string; documento: string;
  vencimento: string; dias: number;                         // dd/mm/aaaa
  valor: number; juros: number; multa: number; valorAtual: number;
  situacao: string; operador: string;                      // operador = último a cobrar
  dataPagamento: string; tipoRecebimento?: string;                                   // só nos recebidos
}
export interface DetalheCarteira { titulo: string; recebidos: boolean; empresa: string; linhas: LinhaDetalhe[]; aviso?: string }

// ---------- automação (backup, régua, resumo diário, lembrete de parcela) ----------
export type CanalRegua = 'EMAIL' | 'WHATSAPP' | 'AMBOS';
export interface EtapaRegua { dias: number; canal: CanalRegua; ativo: boolean }   // dias: -3 = 3 dias antes; 0 = no dia; 7 = 7 dias depois
export interface ConfigAutomacao {
  backup: { ativo: boolean; horario: string; manterDias: number; pastaExtra: string };
  regua: {
    ativo: boolean; horario: string; ate: string; etapas: EtapaRegua[];
    sabado: boolean; domingo: boolean; pularAcordoPromessa: boolean; valorMinimo: number; maxEnvios: number;
    fraseSaida: string;   // ex.: "Para não receber mais estes lembretes, responda SAIR."
  };
  lembrete: { ativo: boolean; diasAntes: number; canal: CanalRegua };
  resumo: { ativo: boolean; horario: string; destinatarios: string; semanal?: boolean };
}
export interface ExecucaoTarefa { tarefa: string; inicio: string; fim: string; ok: boolean | null; resultado: string; manual: boolean }
export interface EstadoAutomacao {
  config: ConfigAutomacao; execucoes: ExecucaoTarefa[];
  pastaBackup: string; backups: { arquivo: string; tamanho: number; data: string }[];
  whatsApi: boolean;      // WhatsApp configurado no modo API
}
export interface LinhaPreviaRegua {
  codigo: string; cliente: string; etapa: number; canal: 'EMAIL' | 'WHATSAPP';
  documentos: string[]; valor: number; destino: string; situacao: 'ENVIAR' | 'PULAR' | 'ENVIADO' | 'FALHA'; motivo: string;
}

// ---------- acompanhamento dos acordos ----------
export type StatusParcela = 'PAGA' | 'PARCIAL' | 'ATRASADA' | 'VENCE HOJE' | 'A VENCER';
export type StatusAcordo = 'EM DIA' | 'ATRASADO' | 'QUEBRADO' | 'QUITADO' | 'CANCELADO';
export interface ParcelaAcompanhada { numero: number; vencimento: string; valor: number; pago: number; status: StatusParcela; diasAtraso: number }
export interface LinhaAgendaAcordo {
  acordoId: number; operador: string; codigo: string; cliente: string; empresa: string;
  numero: number; parcela: string; vencimento: string; valor: number; pago: number;
  status: StatusParcela; diasAtraso: number; statusAcordo: StatusAcordo; cobrado: string;
}
export interface ResumoAgendaAcordo { operador: string; parcelas: number; pagas: number; venceHoje: number; atrasadas: number; aVencer: number; previsto: number; recebido: number; taxa: number }
export interface AgendaAcordos {
  kpis: ResumoAgendaAcordo & { semCobranca: number };
  porOperador: ResumoAgendaAcordo[];
  linhas: LinhaAgendaAcordo[];
}

export interface AcordoAcompanhado {
  id: number; dataHora: string; usuario: string; codigo: string; cliente: string; documentos: string[]; empresa: string;
  valorAcordo: number; totalPagar: number; pago: number; saldo: number; desconto: number;
  status: StatusAcordo; diasAtraso: number; docsAbertos: number; acimaDoLimite: boolean; observacao: string;
  parcelas: ParcelaAcompanhada[];
  proxima: { numero: number; vencimento: string; valor: number } | null;
}

// ---------- respostas do WhatsApp ----------
export interface MensagemRecebida {
  id: number; dataHora: string; telefone: string; codigo: string; cliente: string; texto: string; operador: string; lida: boolean; lidaPor: string;
}
export interface AvisoWhats { id: number; codigo: string; cliente: string; texto: string; operador: string; telefone: string }

// ---------- modelos de mensagem e "não quero receber" ----------
export type ChaveModelo = 'EMAIL_TITULO' | 'EMAIL_A_VENCER' | 'EMAIL_PROX7' | 'EMAIL_VENCE_HOJE' | 'EMAIL_VENC_1_30' | 'EMAIL_VENC_31_60' | 'EMAIL_VENC_61_90' | 'EMAIL_VENC_90' | 'EMAIL_VENCIDOS' | 'WHATSAPP_COBRANCA' | 'LEMBRETE_PARCELA' | 'AVISO_NEGATIVACAO';
export interface ModeloMensagem {
  chave: ChaveModelo; nome: string; descricao: string; temAssunto: boolean; variaveis: string[];
  assunto: string; corpo: string; personalizado: boolean;   // false = usando o texto padrão do sistema
  assuntoPadrao: string; corpoPadrao: string;
}
export type CanalOptOut = 'WHATSAPP' | 'EMAIL' | 'TODOS';
export interface OptOut { id: number; codigo: string; cliente: string; canal: CanalOptOut; origem: string; motivo: string; usuario: string; dataHora: string }

// ---------- PIX dinâmico (API Pix do Banco Central) ----------
export interface ConfigPix {
  ativo: boolean; banco: string;                 // EFI, INTER, SICOOB, SICREDI, BB, ITAU, BRADESCO, SANTANDER, OUTRO
  urlApi: string; urlToken: string; escopo: string;
  clientId: string; temSecret: boolean; temCertificado: boolean; certificadoInfo: string; temSenhaCertificado: boolean;
  chave: string; expiracaoHoras: number;
  cabecalhoNome: string; cabecalhoValor: string;  // ex.: x-conta-corrente (Inter)
  parametroNome: string; parametroValor: string;  // ex.: gw-dev-app-key (BB)
  consultaMinutos: number;
}
export interface CobrancaPix {
  txid: string; valor: number; copiaECola: string; qrCode: string;   // qrCode = data:image/png;base64,...
  expiraEm: string; dinamico: boolean; aviso?: string;
}
export interface LinhaPix {
  txid: string; criadoEm: string; codigo: string; cliente: string; documentos: string[]; valor: number; status: string; origem: string; usuario: string;
  pagoEm: string; valorPago: number; pagador: string; docsAbertos: number;
}
export interface ConfigPortal {
  ativo: boolean; enderecoPublico: string; validadeDias: number; permitirAcordo: boolean; maxParcelas: number;
  descJuros: number; descMulta: number; entradaMinimaPerc: number; mensagem: string;
}

// ---------- perfil de pagamento ----------
export type ClassePerfil = 'BOM' | 'ATRASA_POUCO' | 'PAGA_COM_COBRANCA' | 'REGULAR' | 'DIFICIL' | 'SEM_HISTORICO';
export interface ContatoCliente {
  id: number; nome: string; cargo: string; telefone: string; email?: string; horario: string; obs: string;
  errado: boolean; origem: 'MANUAL' | 'ERP'; usuario: string; em: string;
}
export interface PerfilCliente {
  classe: ClassePerfil; score: number; qtd: number; pctEmDia: number; atrasoMedio: number; maiorAtraso: number; pctAposCobranca: number; valorPago: number; atualizadoEm: string;
  ultimoPag?: string; valorUltimo?: number | null;   // último dia com pagamento (AAAA-MM-DD) e quanto foi pago nele
}

// ---------- negativação e protesto ----------
export type StatusNegativacao = 'CANDIDATO' | 'NOTIFICADO' | 'PRONTO' | 'ENVIADO' | 'NEGATIVADO' | 'PROTESTADO' | 'BAIXAR' | 'BAIXADO' | 'CANCELADO';
export interface LinhaNegativacao {
  id: number; tipo: 'NEGATIVACAO' | 'PROTESTO' | ''; codigo: string; cliente: string; cnpj: string; documento: string; valor: number; vencimento: string; dias: number;
  status: StatusNegativacao; notificadoEm: string; notificadoPor: string; prazoAte: string; efetivadoEm: string; usuario: string; observacao: string;
  email: string; telefone: string; emAberto: boolean;
  empresa: string;   // empresa credora do título (base do ERP)
  anuenciaEm: string;   // carta de anuência / declaração de quitação emitida em
  loteInclusao?: number; exclusaoEnviadaEm?: string; retornoBiro?: string;
}
/** Dados da empresa credora que vão nos documentos (uma por empresa/base do ERP). */
export interface CredorDoc { empresa: string; razaoSocial: string; cnpj: string; endereco: string; cidade: string; responsavel: string; cargo: string; telefone?: string; email?: string; site?: string; logo?: string; assinatura?: string }
export interface AssinaturaDoc { imagem: string; nome: string; cargo: string; usarNoBordero: boolean; usarNaCarta: boolean }
export interface TituloDoc { documento: string; empresa: string; nf: string; parcela: string; emissao: string; vencimento: string; valor: number }
export interface DadosBordero {
  numero: string; data: string; destino: 'ASSESSORIA' | 'JURIDICO'; fase: string; processo: string; enviadoPor: string; observacao: string;
  borderoId: number; emailEnviadoEm: string; emailPara: string;
  mostrarRemuneracao: boolean;   // configuração: exibir a linha Remuneração no borderô
  escritorio: { id: number; nome: string; documento: string; contato: string; telefone: string; email: string; nroContrato: string; vigencia: string; remuneracao: string; prazoRepasse: number };
  clientes: { codigo: string; nome: string; cnpj: string; telefone: string; email: string; titulos: TituloDoc[]; total: number }[];
  credores: CredorDoc[]; qtdTitulos: number; total: number;
}
export interface TituloAnuencia { id: number; documento: string; empresa: string; vencimento: string; valor: number; tipo: 'NEGATIVACAO' | 'PROTESTO' | ''; efetivadoEm: string; dataPagamento: string; valorPago: number }
export interface DadosAnuencia { codigo: string; cliente: string; cnpj: string; credores: CredorDoc[]; titulos: TituloAnuencia[] }
// ---------- birô (Serasa / SPC / Boa Vista): arquivo e webservice ----------
export type TipoCampoBiro = 'A' | 'N' | 'V' | 'D' | 'F';
export type FormatoDataBiro = 'AAAAMMDD' | 'DDMMAAAA' | 'DDMMAA' | 'AAMMDD';
export interface CampoBiro { nome: string; ini: number; tam: number; tipo: TipoCampoBiro; fonte: string; fixo?: string; formatoData?: FormatoDataBiro }
export interface LayoutBiro {
  formato: 'POSICIONAL' | 'SEPARADO'; separador: string; cabecalhoColunas: boolean; tamanhoLinha: number; quebra: 'CRLF' | 'LF'; maiusculas: boolean;
  header: CampoBiro[]; detalhe: CampoBiro[]; trailer: CampoBiro[];
}
export interface PosicaoBiro { ini: number; tam: number }
export interface RetornoBiroLayout {
  formato: 'POSICIONAL' | 'SEPARADO'; separador: string; identificador: PosicaoBiro & { valor: string };
  documento: PosicaoBiro; cnpj: PosicaoBiro; codigo: PosicaoBiro; mensagem: PosicaoBiro; codigosOk: string;
}
export interface ConfigBiro {
  biro: 'SERASA' | 'SPC' | 'BOAVISTA'; modo: 'ARQUIVO' | 'WEBSERVICE';
  codigoAssociado: string; natureza: string; codInclusao: string; codExclusao: string; motivoBaixa: string;
  codPessoaJ: string; codPessoaF: string; codDocCnpj: string; codDocCpf: string;
  nomeArquivo: string;      // modelo do nome: {biro} {tipo} {data} {seq}
  extensao: string; sequencial: number;
  layoutInclusao: LayoutBiro; usarMesmoLayoutExclusao: boolean; layoutExclusao: LayoutBiro; retorno: RetornoBiroLayout;
  ws: { url: string; usuario: string; temSenha: boolean; senha?: string; ambiente: 'HOMOLOGACAO' | 'PRODUCAO'; observacao: string };
}
export interface LoteBiro { id: number; tipo: 'I' | 'E'; biro: string; sequencial: number; arquivo: string; qtd: number; valor: number; geradoEm: string; usuario: string; retornoEm: string; retornoResumo: string; via: string }
export interface EnderecoDevedor { cnpj: string; nome: string; endereco: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; cep: string; origem: string }
export interface PendenciaBiro { documento: string; codigo: string; cliente: string; cnpj: string; problema: string }

export interface ConfigNegativacao { diasMinimos: number; valorMinimo: number; prazoDias: number; canal: 'EMAIL' | 'WHATSAPP' | 'AMBOS' }

// ---------- aviso aos vendedores ----------
export interface ConfigVendedores { ativo: boolean; horario: string; diasAtraso: number; diasBloqueio: number; emails: string; copia: string }
export interface Vendedor { id?: number; nome: string; email: string; ativo: boolean; codigos: Record<string, string> }   // empresa -> código(s) no Contas a Receber
export interface ValoresCodigo { clientes: number; titulos: number; original: number; juros: number; multa: number; maiorAtraso: number; atual: number }
export interface CodigoSemCadastro { codigo: string; porEmpresa: Record<string, ValoresCodigo>; atual: number }
export interface LinhaVendedor { situacao?: 'OK' | 'SEM_EMAIL' | 'INATIVO' | 'SEM_CADASTRO'; porEmpresa?: { empresa: string; codigo: string; aReceber: number; vencido: number; titulos: number }[]; vendedor: string; email: string; clientes: { empresa?: string; detalhe?: { documento: string; nf: string; vencimento: string; dias: number; original: number; juros: number; multa: number; atual: number }[]; codigo: string; cliente: string; titulos: number; valor: number; maiorAtraso: number; bloquear: boolean; perfil: string }[]; total: number }

// ---------- auditoria ----------
export interface LinhaAuditoria { dataHora: string; usuario: string; maquina: string; acao: string; detalhe: string; ok: boolean; erro: string }

// ---------- relatórios gerenciais ----------
export interface FaixaRelatorio { faixa: string; qtd: number; clientes: number; valor: number; antes: number | null }
export interface MesRelatorio { mes: string; venceu: number; pagoEmDia: number; recebidoVencido: number; recebidoTotal: number; prazoMedio: number; pctEmDia: number }
export interface RelatorioGerencial {
  geradoEm: string; empresas: string[]; empresa: string;
  aging: FaixaRelatorio[]; dataComparacao: string;         // foto da carteira usada para comparar ('' = ainda não há)
  evolucao: { dia: string; vencido: number; aVencer: number }[];
  meses: MesRelatorio[];
  concentracao: { codigo: string; cliente: string; valor: number; pct: number; acumulado: number; maiorAtraso: number }[];
  totalVencido: number; totalAVencer: number;
}
export interface FaixaComissao { de: number; ate: number | null; perc: number }
export interface LinhaComissao { operador: string; faixas: { rotulo: string; valor: number; qtd: number; comissao: number }[]; recuperado: number; comissao: number }
export interface RelatorioComissao { mes: string; faixas: FaixaComissao[]; janelaDias: number; linhas: LinhaComissao[]; total: number; totalComissao: number }

// ---------- retorno do banco ----------
export interface ResultadoRetorno { layout: string; banco: string; registros: number; pagos: number; novos: number; repetidos: number; encontrados: number; naoEncontrados: string[]; outrasOcorrencias: number }
export interface LinhaRetorno {
  id: number; importadoEm: string; arquivo: string; banco: string; seuNumero: string; nossoNumero: string; documento: string; codigo: string; cliente: string;
  vencimento: string; dataPagamento: string; dataCredito: string; valorTitulo: number; valorPago: number; juros: number;
  situacao: 'FALTA_BAIXAR' | 'BAIXADO' | 'NAO_ENCONTRADO';
}

// ---------- aprovação de acordo ----------
export interface AcordoPendente {
  id: number; dataHora: string; usuario: string; codigo: string; cliente: string; documentos: string[];
  valorOriginal: number; juros: number; multa: number; descPrincipal: number; descJuros: number; descMulta: number; desconto: number; totalPagar: number;
  entrada: number; qtdParcelas: number; problemas: string[]; observacao: string; parcelas: { numero: number; vencimento: string; valor: number }[];
}

// ---------- assessoria e jurídico ----------
export type ModeloEscritorio = 'COMISSAO' | 'HONORARIOS' | 'MISTO';
/** Escritório de assessoria/jurídico com as condições do contrato. */
export interface Escritorio {
  id: number; nome: string; tipo: 'ASSESSORIA' | 'JURIDICO' | 'AMBOS'; documento: string; contato: string; telefone: string; email: string;
  nroContrato: string; vigenciaInicio: string; vigenciaFim: string;   // ISO yyyy-mm-dd
  modelo: ModeloEscritorio; percComissao: number; percComissaoJud: number; percHonorarios: number;
  jurosMultaDe: 'CREDOR' | 'ESCRITORIO'; descontoMaxPerc: number; descontoSaiDe: 'HONORARIOS' | 'PRINCIPAL';
  prazoRepasseDias: number; prestacaoContasDias: number; prazoDevolucaoDias: number; custasPor: 'CREDOR' | 'ESCRITORIO';
  ativo: boolean; observacao: string;
  casosAtivos?: number; contratoVencido?: boolean;
}
/** Um repasse informado pelo escritório (prestação de contas). */
export interface RepasseTerc {
  id?: number; tercId: number; dataPagamento: string; dataRepasse: string;   // ISO
  pagoDevedor: number; principal: number; jurosMulta: number; honorarios: number; comissao: number; desconto: number; repassado: number;
  observacao: string; usuario?: string; atrasoDias?: number;
}
export interface TituloTerc { documento: string; empresa: string; emAberto: number; pago: number; dataPagamento: string }
export interface LinhaTerceirizacao {
  id: number; codigo: string; cliente: string; destino: 'ASSESSORIA' | 'JURIDICO'; escritorio: string; documentos: string[];
  empresas: string[];   // empresa(s) da dívida (pelo prefixo do documento)
  valorEnviado: number; emAberto: number; recuperado: number; comissaoPerc: number; comissao: number;
  enviadoEm: string; enviadoPor: string; dias: number; status: 'ATIVO' | 'DEVOLVIDO' | 'ENCERRADO'; encerradoEm: string; ultimoPagamento: string;
  /** observação digitada no envio */ observacao: string;
  /** motivo da devolução ou do encerramento */ motivoEncerramento: string;
  // contrato e prestação de contas
  escritorioId: number | null; modelo: ModeloEscritorio; comissaoPercJud: number; percHonorarios: number;
  fase: 'EXTRAJUDICIAL' | 'JUDICIAL'; processo: string; faseJudicialEm: string;
  prazoRepasseDias: number; prazoDevolucaoDias: number;
  repassado: number; honorariosDevedor: number; jurosMulta: number; descontos: number; qtdRepasses: number;
  /** recuperado no ERP − (repassado + comissão descontada). Só conta quando há prestação de contas. */
  diferenca: number;
  conferencia: 'SEM_RECEBIMENTO' | 'SEM_PRESTACAO' | 'CONFERE' | 'DIFERENCA';
  semResultadoVencido: boolean;   // passou do prazo de devolução sem recuperar nada
  borderoId: number | null;
  titulos: TituloTerc[];
}
export interface DossieCliente {
  codigo: string; cliente: string; cnpj: string; telefone: string; email: string; geradoEm: string;
  titulos: { documento: string; empresa: string; nf: string; parcela: string; emissao: string; vencimento: string; dias: number; valor: number; vendedor: string }[];
  historico: { dataHora: string; usuario: string; documento: string; resultado: string; situacao: string; observacao: string }[];
  acordos: { id: number; data: string; usuario: string; valor: number; parcelas: number; status: string }[];
}

// ---------- telefonia ----------
export interface ConfigTelefonia {
  modo: 'DESLIGADO' | 'TEL' | 'SIP' | 'URL'; prefixo: string; tirarDDI: boolean; dddLocal: string;
  operadora?: string;          // código da operadora para interurbano (ex.: 21, 15, 41): 0 + operadora + DDD + número
  prefixoCelular?: string;     // rota do PABX para celular (ex.: 8): vai antes do número quando é celular
  url: string; metodo: 'GET' | 'POST'; corpo: string; usuario: string; temSenha: boolean; ramais: string;
}

// ---------- alertas ----------
export interface ConfigAlertas { ativo: boolean; emails: string; diasBackup: number; discoMinimoGb: number }

// ---------- LGPD ----------
export interface ConfigLgpd { anosHistorico: number; anosMensagens: number; anosAuditoria: number; diasComprovante?: number; diasConversa?: number }

// ---------- limpeza ----------
export interface GrupoLimpeza { id: string; nome: string; descricao: string; linhas: number }

// ---------- ritmo de trabalho do dia (supervisão) ----------
export interface RitmoOperador {
  operador: string; inicio: string; ultimo: string; minutosSemRegistro: number | null; registros: number;
  porHora: number[];            // registros em cada hora, das 7h às 19h (13 posições)
  mediaPorHora: number; maiorPausa: number; maiorPausaDe: string; online: boolean;
  pausaAtual?: { motivo: string; desde: string } | null;   // pausa declarada agora
  pausas?: { motivo: string; de: string; ate: string; minutos: number }[];   // pausas declaradas hoje
  maiorPausaMotivo?: string;   // motivo declarado que cobre a maior pausa
}
export interface RitmoDia {
  horas: number[]; operadores: RitmoOperador[]; picoHora: number | null; carregadoEm: string;
  minParado?: number;   // minutos sem registrar para avisar "parado" (0 = não avisa)
  minPausa?: number;    // intervalo mínimo que conta como pausa
  inicio?: number; fim?: number;   // horário de trabalho em minutos do dia (avisa parado só dentro dele)
}

// ---------- classificação das tarefas por dias de atraso ----------
export type CorClasse = 'VERDE' | 'AZUL' | 'AMARELO' | 'LARANJA' | 'VERMELHO' | 'ROXO' | 'CINZA';
export interface ClasseAtraso { id?: number; nome: string; diasDe: number; diasAte: number | null; cor: CorClasse }
export interface NivelCobrador { id?: number; nome: string; classes: string[]; descricao: string }   // classes vazias = TODAS

// ---------- dados da empresa (topo, login, e-mails) ----------
/** Frase padrão para a Observação do registro (grupo = categoria na lista). */
export interface TextoPronto { grupo: string; texto: string }

export interface DadosEmpresa { nome: string; razaoSocial: string; cnpj: string; telefone: string; whatsapp: string; email: string; site: string; endereco: string; logo: string }

// ---------- qualidade das ligações ----------
export interface ItemAvaliadoLig { item: string; ok: boolean | null; trecho: string }
export interface LigacaoAvaliada {
  id: number; dataHora: string; operador: string; codigo: string; cliente: string; documento: string; faixa: string; segundos: number;
  nota: number | null; itens: ItemAvaliadoLig[]; pontoForte: string; melhorar: string; resumo: string; erro: string; avaliada: boolean; texto: string;
}
export interface PainelQualidade {
  dias: number; ligadaAvaliacao: boolean;
  operadores: { operador: string; ligacoes: number; avaliadas: number; nota: number | null; maisEsquecido: string }[];
  itens: { item: string; falhou: number; aplicavel: number; perc: number }[];   // perc = % das ligações em que fez
  ligacoes: LigacaoAvaliada[];
}

// ---------- recados do supervisor ----------
export interface Recado { id: number; grupo: number | null; de: string; para: string; texto: string; urgente: boolean; criadoEm: string; lidoEm: string; respostaA?: number | null; textoOriginal?: string }
export interface RecadoEnviado { grupo: number; de: string; texto: string; urgente: boolean; criadoEm: string; para: { operador: string; lidoEm: string; resposta?: string; respondidoEm?: string }[] }

// ---------- meu dia (operador) ----------
export interface ItemMeuDia { codigo: string; cliente: string; documento: string; valor: number; quando: string; tipo: 'PROMESSA' | 'RETORNO' | 'ACORDO' }
export interface MeuDia {
  data: string; amanha: string;
  registros: number; clientes: number; ligacoes: number; atendidas: number; metaLigacoes: number;
  tarefasConcluidas: number; tarefasPendentes: number;
  recebidoHoje: number; titulosHoje: number;
  promessasHoje: { feitas: number; valor: number };
  amanhaItens: ItemMeuDia[];
}

// ---------- previsão de entrada (promessas e parcelas de acordo) ----------
export interface ItemPrevisao { tipo: 'PROMESSA' | 'ACORDO'; codigo: string; cliente: string; operador: string; documento: string; valor: number; obs: string }
export interface DiaPrevisao { data: string; diaSemana: string; promessas: number; acordos: number; esperado: number; itens: ItemPrevisao[] }
export interface PrevisaoEntrada {
  dias: DiaPrevisao[];
  taxaPromessa: number; taxaAcordo: number;   // % que costuma ser cumprido (últimos 90 dias)
  amostraPromessa: number; amostraAcordo: number;
  totalPromessas: number; totalAcordos: number; totalEsperado: number;
  atrasadas: { promessas: number; acordos: number };   // vencidas e ainda sem pagamento (fora do calendário)
}

// ---------- comprovantes de pagamento ----------
export type StatusComprovante = 'AGUARDANDO' | 'BAIXADO' | 'SEM_BAIXA' | 'COBRAR';
export interface Comprovante {
  id: number; codigo: string; cliente: string; valor: number | null; dataPagamento: string; obs: string;
  nomeArquivo: string; tipo: string; tamanho: number; usuario: string; criadoEm: string; limite: string;
  status: StatusComprovante; conferidoPor: string; conferidoEm: string; motivo: string;
  /** valor = total pago do título = original + juros + multa (juros e multa podem ter sido isentados) */
  documentos: { documento: string; valor: number | null; aberto: boolean; empresa?: string; original?: number | null; juros?: number | null; multa?: number | null; jurosCalc?: number | null; multaCalc?: number | null; erpPago?: number | null;
    pagoJuros?: number | null; pagoMulta?: number | null; pagoPrincipal?: number | null; saldo?: number | null }[];
  regraParcial?: string;       // ENCARGOS (juros e multa primeiro) ou PROPORCIONAL
  /** COMPROVANTE = arquivo do cliente · EXTRATO = conferido no extrato, sem arquivo ·
   *  PIX = PIX gerado pelo sistema e pago · RETORNO = boleto pago no arquivo de retorno do banco (estes dois entram sozinhos) */
  origem: 'COMPROVANTE' | 'EXTRATO' | 'PIX' | 'RETORNO';
  origemId?: number;
  aprovar?: boolean;           // isenção/desconto acima do limite esperando o supervisor aprovar
  descontoQuitacao?: number;   // quitou pagando menos (diferença tratada como desconto)           // PIX/retorno: id na tabela de origem (para excluir daqui)
  meio: string; identificacao: string;
  /** por onde o cliente informou o pagamento ('' = lançamento antigo, PIX ou retorno) */
  canal?: string;
  autorizadoPor?: string; parcial?: boolean; conferir?: boolean; conciliadoEm?: string; conciliadoCom?: string;
  /** confirmado pelo supervisor: sem prazo, não volta para a cobrança (só falta baixar no ERP) */
  confirmadoEm?: string; confirmadoPor?: string;
}
/** Como o operador ficou sabendo do pagamento (vira a ocorrência no histórico).
 *  EXTRATO = ninguém falou com o cliente: só conferiu no extrato da empresa. */
export type CanalPagamento = 'LIGACAO' | 'WHATSAPP' | 'EMAIL' | 'COMPROVANTE' | 'EXTRATO';
export interface NovoComprovante {
  codigo: string; cliente: string; documentos: { documento: string; valor: number; original?: number; juros?: number; multa?: number; jurosCalc?: number; multaCalc?: number;
    pagoJuros?: number; pagoMulta?: number; pagoPrincipal?: number; saldo?: number;
    /** dados do título para a ocorrência no histórico */
    vencimento?: string; vendedor?: string; parcela?: string }[];
  /** obrigatório: por onde o cliente informou o pagamento */
  canal?: CanalPagamento;
  regraParcial?: string;
  /** senha do SUPERVISOR quando a isenção passa da alçada · parcial: o título continua sendo cobrado pelo saldo */
  senhaSupervisor?: string; parcial?: boolean; pedirAprovacao?: boolean;
  valor: number | null; dataPagamento: string; obs: string; nomeArquivo: string; tipo: string; base64: string;
  /** conferido no extrato, sem arquivo: valor, data e meio são obrigatórios */
  semArquivo?: boolean; meio?: string; identificacao?: string;
}

// ---------- baixa de contas a receber (pagamentos confirmados) ----------
/** Um título de um pagamento confirmado, pronto para baixar no Contas a Receber do ERP. */
export interface TituloParaBaixa {
  chave: string;               // "<id do lançamento>|<documento>" (o mesmo título pode estar em dois lançamentos parciais)
  idComprovante: number;
  documento: string;           // como aparece no sistema (com o prefixo da base, ex.: E2:123)
  docErp: string;              // número do documento no ERP
  empresa: string; ordem: number;
  tipoDoc: string;             // abreviação do tipo de documento do ERP
  codigo: string; cliente: string;
  emissao: string; vencimento: string;   // dd/mm/aaaa
  valor: number;               // valor do título (principal)
  desconto: number; multa: number; juros: number;
  total: number;               // o que entrou: valor - desconto + multa + juros (no parcial: o que foi pago)
  saldo: number;               // o que fica em aberto (só no pagamento parcial)
  parcial: boolean;
  dataPagamento: string;       // dd/mm/aaaa (vira a data da baixa)
  meio: string;                // PIX, TED, DEPÓSITO, BOLETO, OUTRO
  origem: 'COMPROVANTE' | 'EXTRATO';
  confirmadoPor: string;
  observacao: string;
  /** forma de pagamento do ERP (Tipos de Recebimento) sugerida pelo meio (PIX, TED...); '' = não achou, escolher na tela */
  formaSugerida: string;
}
/** Forma de pagamento do ERP (tabela Tipos de Recebimento): para onde vai o dinheiro no caixa/banco. */
export interface FormaErp { codigo: string; nome: string; conta: string; grupo: string; historico: string }
/** variasEmpresas: a carteira tem mais de uma empresa (base do ERP): a coluna Empresa aparece (padrão do sistema) */
export interface ListaParaBaixa { titulos: TituloParaBaixa[]; empresas: string[]; tipos: string[]; meios: string[]; variasEmpresas: boolean;
  /** formas de pagamento do ERP; avisoFormas: por que a lista veio vazia (tabela não achada) */
  formas: FormaErp[]; avisoFormas: string;
  /** tipos de recebimento de cada empresa (base do ERP): cada base tem os seus códigos; aviso = por que veio vazia */
  formasPorEmpresa: Record<string, FormaErp[]>; avisosFormas: Record<string, string> }
/** O que vai para o ERP em cada título (já com o que foi redefinido na tela). forma = código da forma de pagamento do ERP. */
export interface ItemBaixa {
  /** dataRecebimento = dia em que o cliente pagou; dataBaixa = dia em que o dinheiro entrou na conta (dd/mm/aaaa) */
  chave: string; dataRecebimento?: string; dataBaixa: string; forma: string;
  desconto: number; multa: number; juros: number; total: number; cheque: string; observacao: string;
}

// ---------- clientes sem contato ----------
export interface ClienteSemContato {
  codigo: string; cliente: string; cnpj: string; empresas: string;
  titulos: number; valor: number; maiorAtraso: number;
  telefoneErp: string; emailErp: string;
  vendedor: string; emailVendedor: string;
  pedidoEm: string; pedidoPor: string;   // último pedido de contato feito ao vendedor ('' = nunca)
  pedidos?: number;                      // quantas vezes já foi pedido ao vendedor
}
