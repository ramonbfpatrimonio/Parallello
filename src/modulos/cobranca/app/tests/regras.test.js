// Testes das regras de negócio (rodar com: npm test)
const test = require('node:test');
const assert = require('node:assert/strict');
const r = require('../dist/main/core/regras.js');
const p = require('../dist/main/core/painel.js');
const m = require('../dist/main/core/mensagens.js');

const HOJE = new Date(2026, 10, 23); // 23/11/2026
const dias = (n) => r.addDias(HOJE, n);

test('cálculo do título: juros, valor atual, faixa e ação', () => {
  const c = r.calcularTitulo(1000, 0.33, 20, dias(-10), HOJE);
  assert.equal(c.dias, 10);
  assert.equal(c.juros, 33);
  assert.equal(c.valorAtual, 1053);
  assert.equal(c.faixa, 'VENCIDO 1-30');
  assert.equal(c.acao, 'Ligar / Email');
  // não vencido: sem juros nem multa
  const a = r.calcularTitulo(500, 1, 50, dias(3), HOJE);
  assert.deepEqual([a.dias, a.juros, a.valorAtual, a.faixa], [0, 0, 500, 'PRÓXIMOS 7']);
});

test('limites das faixas', () => {
  const f = (n) => r.calcularTitulo(100, 0, 0, dias(n), HOJE).faixa;
  assert.equal(f(0), 'VENCE HOJE');
  assert.equal(f(7), 'PRÓXIMOS 7');
  assert.equal(f(8), 'A VENCER');
  assert.equal(f(-1), 'VENCIDO 1-30');
  assert.equal(f(-30), 'VENCIDO 1-30');
  assert.equal(f(-31), 'VENCIDO 31-60');
  assert.equal(f(-60), 'VENCIDO 31-60');
  assert.equal(f(-61), 'VENCIDO 61-90');
  assert.equal(f(-90), 'VENCIDO 61-90');
  assert.equal(f(-91), 'VENCIDO +90');
});

test('dias sem cobrança', () => {
  const c = (n) => r.classificarSemCobranca(n === null ? null : dias(-n), HOJE);
  assert.equal(c(null).texto, 'Nunca cobrado');
  assert.equal(c(0).texto, '0 dias - Normal');
  assert.equal(c(1).texto, '1 dia - Normal');
  assert.equal(c(4).classe, 'ATENCAO');
  assert.equal(c(6).classe, 'PRIORIDADE');
  assert.equal(c(13).classe, 'CRITICO');
  assert.equal(c(14).classe, 'URGENTE');
});

test('parcela pela letra do documento e código padrão', () => {
  assert.equal(r.parcelaDoDocumento('002650-A/C'), 3);
  assert.equal(r.parcelaDoDocumento('002650'), 1);
  assert.equal(r.codPadrao("'123"), '00123');
  assert.equal(r.codPadrao('00123'), '00123');
});

test('CRC16 do PIX confere com o exemplo do Banco Central', () => {
  const s = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(r.crc16Pix(s), '1D3D');
});

test('PIX copia e cola: chave celular, valor e CRC', () => {
  const cfg = { 'Chave PIX': '(92) 98131-9638', 'Tipo da chave PIX': 'CELULAR', Titular: 'Hagé Indústria', 'Cidade do PIX': 'Manaus' };
  const pix = r.gerarPixCopiaCola(cfg, 150.5);
  assert.ok(pix.includes('0114+5592981319638'));
  assert.ok(pix.includes('5406150.50'));
  assert.ok(pix.includes('5914HAGE INDUSTRIA'));
  assert.ok(pix.includes('6006MANAUS'));
  assert.equal(r.crc16Pix(pix.slice(0, -4)), pix.slice(-4));
});

test('rodapé respeita SIM/NÃO e campos vazios', () => {
  const cfg = { 'E-mail do financeiro': 'fin@x.com', 'Incluir dados bancários': 'NÃO', 'Mensagem adicional': 'Obrigado' };
  const t = r.montarRodape(cfg, 'WHATSAPP', 0, HOJE);
  assert.ok(t.includes('*CONTATO DO FINANCEIRO*'));
  assert.ok(t.includes('E-mail: fin@x.com'));
  assert.ok(!t.includes('Telefone'));
  assert.ok(!t.includes('DADOS BANCÁRIOS'));
  assert.ok(t.includes('Obrigado'));
});

test('valor do PIX projetado até a validade', () => {
  // atual 1053, 10 dias, juros 33 -> 3,30/dia; validade 2 dias -> 1059,60
  assert.equal(r.valorPixTitulo(1053, 10, 33, 2), 1059.6);
  assert.equal(r.valorPixTitulo(500, 0, 0, 2), 500);
});

test('ligações e validação do registro', () => {
  assert.equal(r.statusLigacao('01 - Atendido - Conversa Realizada'), 'ATENDIDA');
  assert.equal(r.statusLigacao('26 - Não Atendido - Linha Ocupada'), 'NÃO ATENDIDA');
  assert.equal(r.statusLigacao('04 - WhatsApp - Mensagem Enviada'), null);
  assert.equal(r.validarRegistro('curto', 'Promessa (1)').campo, 'observacao');
  assert.equal(r.validarRegistro('cliente prometeu pagar amanhã cedo', '').campo, 'situacao');
  assert.equal(r.validarRegistro('cliente prometeu pagar amanhã cedo', 'Promessa (1)'), null);
  assert.equal(r.codigoSituacao('Acordo Fechado (12)'), '12');
});

test('distribuição: menor carga, capacidade e faixas', () => {
  const ops = [
    { nome: 'ANA', perfil: 'OPERADOR', ativo: true, cap: 2, faixas: 'TODAS' },
    { nome: 'BIA', perfil: 'OPERADOR', ativo: true, cap: 5, faixas: '+90' },
    { nome: 'SUP', perfil: 'SUPERVISOR', ativo: true, cap: 30, faixas: 'TODAS' },
  ];
  const aberto = [0, 0, 0];
  const rr = { pos: -1 };
  assert.equal(r.escolherOperador(ops, aberto, '1-30', false, rr), 0);   // só ANA atende 1-30
  aberto[0] = 2;
  assert.equal(r.escolherOperador(ops, aberto, '1-30', false, rr), -1);  // ANA cheia
  assert.equal(r.escolherOperador(ops, aberto, '+90', false, rr), 1);    // BIA tem menos carga
  // rodízio alterna entre elegíveis
  const a2 = [0, 0, 0];
  const r2 = { pos: -1 };
  assert.equal(r.escolherOperador(ops, a2, '+90', true, r2), 0);
  assert.equal(r.escolherOperador(ops, a2, '+90', true, r2), 1);
  assert.equal(r.escolherOperador(ops, a2, '+90', true, r2), 0);
});

test('distribuição: regras de candidatos e prioridade', () => {
  const lista = [
    { cod: '00001', nome: 'A', qtd: 1, valor: 100, dias: 10 },
    { cod: '00002', nome: 'B', qtd: 1, valor: 5000, dias: 5 },
    { cod: '00003', nome: 'C', qtd: 1, valor: 900, dias: 95 },
    { cod: '00004', nome: 'D', qtd: 1, valor: 900, dias: 40 },  // já tem tarefa
    { cod: '00005', nome: 'E', qtd: 1, valor: 900, dias: 40 },  // agenda futura
    { cod: '00006', nome: 'F', qtd: 1, valor: 900, dias: 40 },  // cobrado ontem
  ];
  const regras = { diasMin: 1, diasMax: 0, valMin: 0, faixasInc: '1-30,31-60,61-90,+90', semCob: 2, ignAg: true, maxNovas: 0, rodizio: false, porValor: false };
  const ag = new Map([['00005', true]]);
  const ult = new Map([['00006', dias(-1)]]);
  const porAtraso = r.filtrarCandidatos(lista, regras, new Set(['00004']), ag, ult, HOJE);
  assert.deepEqual(porAtraso.map((c) => c.cod), ['00003', '00001', '00002']);
  const porValor = r.filtrarCandidatos(lista, { ...regras, porValor: true }, new Set(['00004']), ag, ult, HOJE);
  assert.deepEqual(porValor.map((c) => c.cod), ['00002', '00003', '00001']);
  const so90 = r.filtrarCandidatos(lista, { ...regras, faixasInc: '+90' }, new Set(), new Map(), new Map(), HOJE);
  assert.deepEqual(so90.map((c) => c.cod), ['00003']);
});

test('não atendidos contam só depois do último atendimento', () => {
  const l = (cod, n, res) => ({ cod, cliente: 'X' + cod, quando: dias(-n), resultado: res, usuario: 'ANA' });
  const linhas = [
    l('00001', 9, '25 - Não Atendido'), l('00001', 8, '01 - Atendido'), l('00001', 3, '25 - Não Atendido'), l('00001', 2, '26 - Ocupada'),
    l('00002', 5, '25 - Não Atendido'),
    l('00003', 4, '27 - Inválido'), l('00003', 3, '31 - Caiu'), l('00003', 1, '25 - x'),
  ];
  const res = r.analisarNaoAtendidos(linhas, 2, null, '25,26,27,31');
  assert.deepEqual(res.map((x) => [x.codigo, x.tentativas]), [['00003', 3], ['00001', 2]]);
});

function linhaCR(cod, nome, doc, venc, valor, extra = {}) {
  return { codigo: cod, nome, cnpj: '', tel: '92999999999', email: 'a@b.com', doc, abrevDoc: 'DP', nf: '1', vendedor: 'JOAO',
    emissao: dias(-60), vencimento: venc, valor, taxaJuros: 0, multa: 0, protestado: false, ...extra };
}

test('painel: totais, filtros, agenda futura escondida e Top 10', () => {
  const entrada = {
    titulos: [
      linhaCR('1', 'ALFA', 'D1', dias(-100), 1000),
      linhaCR('1', 'ALFA', 'D2', dias(5), 200),
      linhaCR('2', 'BETA', 'D3', dias(-20), 300),
      linhaCR('3', 'GAMA', 'D4', dias(0), 50),
    ],
    histErp: new Map(),
    histLocal: [
      { id: 1, dataHora: dias(-2), cod: '00002', doc: 'D3', obs: 'LIGUEI', proxima: 'SIM', dataPrevista: dias(3), horaPrevista: '09:00', situacao: 'Acordo Fechado (5)', tipo: 'REGISTRO' },
      { id: 2, dataHora: dias(-1), cod: '00001', doc: 'D1', obs: 'Envio de WhatsApp', proxima: '', dataPrevista: null, horaPrevista: '', situacao: 'WHATSAPP ENVIADO', tipo: 'WHATSAPP' },
    ],
    tarefasPendentes: new Map([['00001', 'ANA']]),
  };
  const t = p.montarPainel(entrada, 'TODOS', HOJE);
  const c = t.contagens;
  assert.equal(c.totalReceber, 1550);
  assert.equal(c.totalVencido, 1300);
  assert.equal(c.aVencer, 250);
  assert.equal(c.perdaEstimada, 1000);
  assert.equal(c.clientesVencidos, 2);
  assert.equal(c.filtros['VENCE HOJE'].qtd, 1);
  assert.equal(c.filtros['ACORDO'].qtd, 1);
  // D3 tem próxima cobrança futura: some da lista (mas continua nos totais)
  assert.deepEqual(t.clientes.map((x) => x.codigo), ['00001', '00003']);
  const alfa = t.clientes[0];
  assert.equal(alfa.tarefaCom, 'ANA');
  assert.equal(alfa.enviosWhatsApp, 1);
  assert.equal(alfa.titulos[0].protesto, 'PROTESTAR');
  assert.equal(alfa.titulos[0].semCobranca.classe, 'NUNCA'); // WhatsApp não conta como cobrança
  // filtro de acordo usa a situação do documento
  assert.deepEqual(p.montarPainel(entrada, 'ACORDO', HOJE, false).clientes.map((x) => x.codigo), ['00002']);
  // e também no painel normal (com agenda futura escondida): o botão conta e a lista mostra
  assert.deepEqual(p.montarPainel(entrada, 'ACORDO', HOJE).clientes.map((x) => x.codigo), ['00002']);
  // Top 10: só vencidos, maior valor primeiro
  const top = p.montarPainel(entrada, 'TOP10', HOJE);
  assert.deepEqual(top.clientes.map((x) => x.codigo), ['00001', '00002']);
  assert.equal(top.clientes[0].titulos.length, 1);
});

test('e-mail com todos os vencidos agrupa por faixa', () => {
  const t = (doc, faixa, dias, v) => ({ documento: doc, faixa, dias, valor: v, juros: 0, multa: 0, valorAtual: v, vencimento: '2026-01-01' });
  const cli = { codigo: '00001', nome: 'ALFA', titulos: [t('A', 'VENCIDO +90', 120, 100), t('B', 'VENCIDO 1-30', 3, 50), t('C', 'A VENCER', 0, 70)] };
  const e = m.emailTodosVencidos(cli, 'EMPRESA', {}, 150, HOJE);
  assert.ok(e.assunto.startsWith('Notificação Extrajudicial'));
  assert.ok(e.corpo.indexOf('+90 DIAS') < e.corpo.indexOf('1 A 30 DIAS'));
  assert.ok(!e.corpo.includes('Título / Documento: C'));
  assert.equal(m.emailTodosVencidos({ ...cli, titulos: [t('C', 'A VENCER', 0, 70)] }, 'E', {}, 0, HOJE), null);
});

test('títulos com o mesmo número de documento: reagendar um não esconde o outro', () => {
  const v1 = dias(-30), v2 = dias(-10);
  const entrada = {
    titulos: [linhaCR('7', 'DELTA', 'X1', v1, 100), linhaCR('7', 'DELTA', 'X1', v2, 200)],
    histErp: new Map(),
    histLocal: [
      { id: 1, dataHora: dias(0), cod: '00007', doc: 'X1', obs: 'LIGUEI', proxima: 'SIM', dataPrevista: dias(4), horaPrevista: '', situacao: 'Negociando (2)', tipo: 'REGISTRO', venc: r.isoData(v1) },
    ],
    tarefasPendentes: new Map(),
  };
  const t = p.montarPainel(entrada, 'TODOS', HOJE);
  assert.equal(t.clientes.length, 1);
  assert.deepEqual(t.clientes[0].titulos.map((x) => x.valor), [200]);   // só o reagendado some
  // registro antigo, sem vencimento, continua valendo para os dois
  entrada.histLocal[0].venc = '';
  assert.equal(p.montarPainel(entrada, 'TODOS', HOJE).clientes.length, 0);
});

test('situações marcadas como acordo/negociação no cadastro', () => {
  const g = new Map([['07', 'ACORDO'], ['02', 'NEGOCIACAO']]);
  assert.equal(p.grupoDaSituacao('Parcelado com o financeiro (07)', g), 'ACORDO');
  assert.equal(p.grupoDaSituacao('Negociação em andamento (02)', g), 'NEGOCIACAO');
  assert.equal(p.grupoDaSituacao('Acordo antigo desmarcado (09)', g), '');        // marcação manda, não a palavra
  assert.equal(p.grupoDaSituacao('ACORDO FECHADO', g), 'ACORDO');                  // texto sem código (ERP): usa a palavra
  assert.equal(p.grupoDaSituacao('Acordo Fechado (5)', new Map()), 'ACORDO');      // sem marcação: usa a palavra
});

test('distribuição por perfil de cobrador (júnior/pleno/sênior pelos dias de atraso)', () => {
  const ops = [
    { nome: 'JUNIOR', perfil: 'OPERADOR', ativo: true, cap: 10, faixas: 'TODAS', intervalos: [[1, 30]] },
    { nome: 'PLENO', perfil: 'OPERADOR', ativo: true, cap: 10, faixas: 'TODAS', intervalos: [[31, 60], [61, 90]] },
    { nome: 'SENIOR', perfil: 'OPERADOR', ativo: true, cap: 10, faixas: '1-30', intervalos: [[91, null]] },
    { nome: 'SEMPERFIL', perfil: 'OPERADOR', ativo: true, cap: 10, faixas: '61-90' },
  ];
  const aberto = [0, 0, 0, 5];
  const rr = { pos: -1 };
  assert.equal(r.escolherOperador(ops, aberto, '1-30', false, rr, 12), 0);
  assert.equal(r.escolherOperador(ops, aberto, '31-60', false, rr, 45), 1);
  assert.equal(r.escolherOperador(ops, aberto, '+90', false, rr, 400), 2);     // perfil vale no lugar das faixas do usuário
  assert.equal(r.escolherOperador(ops, aberto, '61-90', false, rr, 70), 1);    // PLENO (0 abertas) ganha do SEMPERFIL (5)
  assert.equal(r.podeAtender(ops[2], '1-30', 10), false);
  assert.equal(r.podeAtender(ops[3], '61-90', 70), true);
});

test('chance de receber: maior atraso tira até 15 pontos e tira a classe de bom pagador', () => {
  const pf = require('../dist/main/services/perfil.js');
  assert.equal(pf.descontoMaiorAtraso(60), 0);
  assert.equal(pf.descontoMaiorAtraso(120), 8);
  assert.equal(pf.descontoMaiorAtraso(400), 15);
  assert.deepEqual(pf.classificar(15, 73, 12, 0, 182), { classe: 'REGULAR', score: 66 });
  assert.equal(pf.classificar(12, 90, 3, 0, 30).classe, 'BOM');
  assert.equal(pf.classificar(12, 90, 3, 0, 120).classe, 'ATRASA_POUCO');
  assert.deepEqual(pf.classificar(2, 100, 0, 0, 0), { classe: 'SEM_HISTORICO', score: 50 });
});

test('e-mail do cliente em HTML: títulos viram tabela, faixa e subtotal, rodapé na caixa', () => {
  const { emailClienteHtml } = require('../dist/main/core/emailHtml.js');
  const html = emailClienteHtml('Prezado(a) ANA,\n\n*** TÍTULOS VENCIDOS DE 1 A 30 DIAS ***\n\nTítulo / Documento: 0001-A\nNota Fiscal: 55123\nData de Vencimento: 01/11/2026\nValor Original: R$ 10,00\nDias em Atraso: 5 dias\nJuros e Multa: R$ 1,00\nValor Atualizado: R$ 11,00\n--------------------------------------------------\n\nSubtotal: R$ 11,00\n\n- item um\n\n--------------------------------------------------\nCONTATO DO FINANCEIRO\nE-mail: a@b.com\n');
  assert.match(html, /<table/);
  assert.match(html, /0001-A/);
  assert.match(html, /Nota fiscal<\/th>/);
  assert.match(html, /55123/);
  assert.match(html, /Subtotal<\/td>/);
  assert.match(html, /<h3[^>]*>TÍTULOS VENCIDOS DE 1 A 30 DIAS<\/h3>/);
  assert.match(html, /<li[^>]*>item um<\/li>/);
  assert.match(html, /CONTATO DO FINANCEIRO/);
  assert.doesNotMatch(html, /\*\*\*/);
});

// ---------- arquivo do birô (layout posicional e separado, retorno) ----------
const lb = require('../dist/main/core/layoutBiro.js');
test('birô: arquivo posicional com header, detalhe e trailer', () => {
  const L = { formato: 'POSICIONAL', separador: ';', cabecalhoColunas: false, tamanhoLinha: 40, quebra: 'CRLF', maiusculas: true,
    header: [{ nome: 'tipo', ini: 1, tam: 1, tipo: 'F', fonte: '', fixo: '0' }, { nome: 'cnpj', ini: 2, tam: 14, tipo: 'N', fonte: 'credorCnpj' }, { nome: 'data', ini: 16, tam: 8, tipo: 'D', fonte: 'dataArquivo', formatoData: 'AAAAMMDD' }],
    detalhe: [{ nome: 'tipo', ini: 1, tam: 1, tipo: 'F', fonte: '', fixo: '1' }, { nome: 'nome', ini: 2, tam: 10, tipo: 'A', fonte: 'devedorNome' }, { nome: 'valor', ini: 12, tam: 10, tipo: 'V', fonte: 'valor' }, { nome: 'venc', ini: 22, tam: 8, tipo: 'D', fonte: 'vencimento', formatoData: 'DDMMAAAA' }],
    trailer: [{ nome: 'tipo', ini: 1, tam: 1, tipo: 'F', fonte: '', fixo: '9' }, { nome: 'qtd', ini: 2, tam: 6, tipo: 'N', fonte: 'qtdLinhas' }, { nome: 'total', ini: 8, tam: 12, tipo: 'V', fonte: 'valorTotal' }] };
  assert.deepEqual(lb.conferirLayout(L), []);
  const txt = lb.montarArquivo(L, { geral: { credorCnpj: '12.345.678/0001-95', dataArquivo: new Date(2026, 11, 5) }, itens: [
    { devedorNome: 'São João Comércio Ltda', valor: 1234.5, vencimento: '06/01/2025' }, { devedorNome: 'Ana', valor: 10, vencimento: '2026-02-03' }] });
  const ls = txt.split('\r\n');
  assert.equal(ls.length, 5); // 4 linhas + final vazio
  assert.equal(ls[0], '01234567800019520261205'.padEnd(40));
  assert.equal(ls[1], ('1SAO JOAO C' + '0000123450' + '06012025').padEnd(40));
  assert.equal(ls[2].slice(11, 21), '0000001000');
  assert.equal(ls[3], ('9000004' + '000000124450').padEnd(40));
});
test('birô: layout com campos sobrepostos é recusado', () => {
  const L = { formato: 'POSICIONAL', separador: ';', cabecalhoColunas: false, tamanhoLinha: 10, quebra: 'CRLF', maiusculas: true, header: [], trailer: [],
    detalhe: [{ nome: 'a', ini: 1, tam: 5, tipo: 'A', fonte: 'devedorNome' }, { nome: 'b', ini: 4, tam: 8, tipo: 'N', fonte: 'cep' }] };
  const e = lb.conferirLayout(L);
  assert.ok(e.some((x) => /passa por cima/.test(x)));
  assert.ok(e.some((x) => /passa do tamanho/.test(x)));
});
test('birô: arquivo separado e leitura do retorno', () => {
  const L = lb.layoutInicial();
  const txt = lb.montarArquivo(L, { geral: { credorCnpj: '12345678000195' }, itens: [{ operacao: 'I', devedorDocumento: '11222333000181', devedorNome: 'X; Y', valor: 99.9, vencimento: '10/10/2026', contrato: '010818-A/A' }] });
  const [cab, det] = txt.split('\r\n');
  assert.ok(cab.startsWith('OPERACAO;CNPJ_CPF'));
  assert.ok(det.includes(';X  Y;') || det.includes(';X Y;'));
  assert.ok(det.includes(';9990;'));
  const ret = lb.lerRetorno('010818-A/A;11222333000181;00;OK\n010857-A/A;11222333000181;23;CEP INVALIDO\n', lb.retornoInicial());
  assert.equal(ret.length, 2);
  assert.equal(ret[0].ok, true);
  assert.equal(ret[1].ok, false);
  assert.equal(ret[1].mensagem, 'CEP INVALIDO');
});

test('acordo cancelado depois do último registro: não conta mais como acordo (card, régua e negativação)', () => {
  const reg = dias(-10), cancel = dias(-5);
  const entrada = {
    titulos: [linhaCR('8', 'VITORIA', 'A1', dias(-40), 500), linhaCR('9', 'ASSAI', 'B1', dias(-40), 700)],
    histErp: new Map([
      ['00008', { ultimaData: reg, usuario: 'THIAGO', situacao: 'ACORDO', proxContato: null }],
      ['00009', { ultimaData: reg, usuario: 'THIAGO', situacao: 'ACORDO', proxContato: null }],
    ]),
    histLocal: [
      { id: 1, dataHora: reg, cod: '00008', doc: 'A1', obs: '', proxima: '', dataPrevista: null, horaPrevista: '', situacao: 'ACORDO', tipo: 'REGISTRO' },
      { id: 2, dataHora: reg, cod: '00009', doc: 'B1', obs: '', proxima: '', dataPrevista: null, horaPrevista: '', situacao: 'ACORDO', tipo: 'REGISTRO' },
    ],
    tarefasPendentes: new Map(),
    acordosCancelados: new Map([['A1', cancel]]),
  };
  const t = p.montarPainel(entrada, 'TODOS', HOJE, false);
  assert.equal(t.contagens.filtros['ACORDO'].qtd, 1);
  const vit = t.clientes.find((c) => c.codigo === '00008');
  assert.equal(vit.titulos[0].situacao, 'ACORDO CANCELADO');
  assert.equal(p.grupoDaSituacao(vit.titulos[0].situacao), '');
  assert.equal(t.clientes.find((c) => c.codigo === '00009').titulos[0].situacao, 'ACORDO');
  // acordo novo registrado depois do cancelamento volta a contar
  entrada.histErp.get('00008').ultimaData = dias(-1);
  entrada.histLocal[0].dataHora = dias(-1);
  const t2 = p.montarPainel(entrada, 'TODOS', HOJE, false);
  assert.equal(t2.contagens.filtros['ACORDO'].qtd, 2);
  assert.equal(t2.clientes.find((c) => c.codigo === '00008').titulos[0].situacao, 'ACORDO');
});

// ---------- regra única do agendamento (core/agenda) ----------
const ag = require('../dist/main/core/agenda.js');
const linha = (id, tipo, usuario, prev, extra = {}) => ({
  id, tipo, doc: '011222-B/B', venc: '2026-09-24', usuario, obs: '', cod: '01468',
  dataPrevista: prev, horaPrevista: '', resultado: '01 - ATENDIDO', situacao: '', ...extra,
});

test('agenda: dono é quem registrou; reagendamento da supervisão não muda o dono', () => {
  const h = [linha(1, 'REGISTRO', 'JOAO', dias(-1)), linha(2, 'AGENDA', 'SUPERVISOR', HOJE, { obs: 'REAGENDADO POR SUPERVISOR: ...' })];
  const s = [...ag.situacaoDosTitulos(h).values()][0];
  assert.equal(s.dono, 'JOAO');
  assert.equal(s.ultimo.id, 2);
  assert.equal(ag.agendamentosDoDia(h, HOJE, 'JOAO').length, 1);
  assert.equal(ag.agendamentosDoDia(h, HOJE, 'SUPERVISOR').length, 0);
  assert.equal(ag.agendamentosDoDia(h, HOJE).length, 1);   // equipe toda
});

test('agenda: direcionado passa o agendamento para o operador que recebeu', () => {
  const h = [linha(1, 'REGISTRO', 'JOAO', dias(-1)), linha(2, 'AGENDA', 'MARIA', HOJE, { obs: 'DIRECIONADO POR SUPERVISOR PARA MARIA: ...' })];
  assert.equal(ag.agendamentosDoDia(h, HOJE, 'MARIA').length, 1);
  assert.equal(ag.agendamentosDoDia(h, HOJE, 'JOAO').length, 0);
  assert.ok(ag.mudaDono('AGENDA', 'DIRECIONADO POR X PARA Y'));
  assert.ok(!ag.mudaDono('AGENDA', 'AGENDAMENTO ALTERADO POR JOAO: ...'));
});

test('agenda: reagendamento sem vencimento vale para o título já visto e mantém o dono', () => {
  const h = [linha(1, 'REGISTRO', 'THIAGO', dias(-1)), linha(2, 'AGENDA', 'SUPERVISOR', HOJE, { venc: '' })];
  const r = ag.agendamentosDoDia(h, HOJE, 'THIAGO');
  assert.equal(r.length, 1);
  assert.equal(r[0].chave, '011222-B/B#2026-09-24');
});

test('agenda: novo registro sem data tira o título do dia', () => {
  const h = [linha(1, 'REGISTRO', 'JOAO', HOJE), linha(2, 'REGISTRO', 'JOAO', null)];
  assert.equal(ag.agendamentosDoDia(h, HOJE, 'JOAO').length, 0);
});

test('perfil: ajuste pelo comportamento na cobrança', () => {
  const pf = require('../dist/main/services/perfil.js');
  assert.equal(pf.ajusteComportamento(0, 0, 0), 0);
  assert.equal(pf.ajusteComportamento(4, 0, 0), -15);   // não atende
  assert.equal(pf.ajusteComportamento(8, 1, 0), -8);    // atende pouco
  assert.equal(pf.ajusteComportamento(4, 3, 0), 0);
  assert.equal(pf.ajusteComportamento(2, 0, 1), -10);   // acordo quebrado
  assert.equal(pf.ajusteComportamento(5, 0, 3), -35);   // limite de 20 pelos acordos
});

test('regra pela quantidade de operadores', () => {
  const pt = require('../dist/main/core/padraoTarefas.js');
  assert.equal(pt.escolherPadrao(1, 0).padrao, 'LISTA_DO_DIA');
  assert.equal(pt.escolherPadrao(4, 0).padrao, 'EQUILIBRADA');
  assert.equal(pt.escolherPadrao(7, 5).padrao, 'POR_NIVEL');
  assert.equal(pt.escolherPadrao(7, 0, 8).padrao, 'EQUILIBRADA');   // limite da equipe pequena configurável
  const semNivel = pt.escolherPadrao(7, 1);
  assert.equal(semNivel.padrao, 'EQUILIBRADA');
  assert.ok(semNivel.aviso.includes('nível'));
  assert.equal(pt.capacidadeDoDia(40, 10, 30), 30);
  assert.equal(pt.capacidadeDoDia(40, 50, 30), 5);
  assert.equal(pt.capacidadeDoDia(0, 10, 25), 25);
  // só os campos "Equipe: ..." valem; os da regra da empresa não entram
  const c = pt.configDaEquipe({ 'Prazo da tarefa (dias)': '9', 'Equipe: 1 operador - prazo (dias)': '1', 'Equipe: horário da distribuição': '07:30' }, 'LISTA_DO_DIA');
  assert.equal(c['Prazo da tarefa (dias)'], '1');
  assert.equal(c['Distribuição automática'], 'HORARIO');
  assert.equal(c['Horário da distribuição automática'], '07:30');
  assert.equal(c['Prioridade de distribuição'], 'VALOR');
  assert.equal(pt.configDaEquipe({}, 'POR_NIVEL')['Modo de distribuição'], 'RODIZIO');
  assert.equal(pt.configDaEquipe({}, 'POR_NIVEL')['Prazo da tarefa (dias)'], '2');
  assert.equal(pt.configDaEquipe({ 'Equipe: horário da distribuição': 'xx' }, 'EQUILIBRADA')['Horário da distribuição automática'], '08:00');
  assert.ok(pt.usaRegraEquipe('PELA QUANTIDADE DE OPERADORES'));
  assert.ok(!pt.usaRegraEquipe('REGRAS DA EMPRESA'));
  assert.ok(!pt.usaRegraEquipe(undefined));
  assert.ok(pt.usaMetaNaQuantidade({}));
  assert.ok(!pt.usaMetaNaQuantidade({ 'Equipe: quantidade por operador': 'FIXA' }));
  assert.equal(pt.travaDaTarefa('LISTA_DO_DIA'), false);
  assert.equal(pt.travaDaTarefa('EQUILIBRADA'), true);
  assert.equal(pt.travaDaTarefa(null), true);
});

test('cobertura da carteira: urgentes + rodízio, dias úteis e plano', () => {
  const pt = require('../dist/main/core/padraoTarefas.js');
  const hoje = new Date(2026, 11, 9);   // quarta
  const cands = [
    { cod: 'A', valor: 100000, dias: 80 }, { cod: 'B', valor: 90000, dias: 80 }, { cod: 'C', valor: 500, dias: 200 },
    { cod: 'D', valor: 800, dias: 150 }, { cod: 'E', valor: 70000, dias: 20 },
  ];
  const ult = { A: new Date(2026, 11, 1), B: new Date(2026, 11, 2), D: new Date(2026, 9, 1), E: new Date(2026, 11, 3) };   // C nunca
  const r = pt.ordenarParaCobertura(cands, () => 50, (c) => ult[c], hoje, 60).map((x) => x.cod);
  assert.equal(r.length, 5);
  assert.equal(new Set(r).size, 5);
  assert.equal(r[0], 'A');          // 1º urgente: maior valor esperado
  const tags = pt.ordenarParaCobertura(cands, () => 50, (c) => ult[c], hoje, 60);
  assert.equal(tags[0].motivoLista, 'URGENTE');
  assert.ok(tags.some((x) => x.motivoLista === 'RODIZIO'));
  assert.ok(r.indexOf('C') <= 2);   // nunca contatado entra cedo pelo rodízio, mesmo pequeno
  assert.deepEqual(pt.ordenarParaCobertura(cands, () => 50, (c) => ult[c], hoje, 0).map((x) => x.cod)[0], 'C');   // só rodízio
  // 5 dias úteis antes de quarta 09/12 = quarta 02/12 (sem sábado)
  assert.equal(pt.diasUteisAtras(hoje, 5).getDate(), 2);
  // faltam 350 de 450, 10 dias de cobrança restantes: 35 por dia; capacidade 37 cabe
  const p = pt.calcularCobertura(450, 100, 37, 1, 22, 10);
  assert.equal(p.faltam, 350);
  assert.equal(p.necessarioPorOperador, 35);
  assert.equal(p.diasParaCobrir, 10);
  assert.ok(p.dentroDaMeta);
  const p2 = pt.calcularCobertura(900, 0, 37, 1, 22, 10);
  assert.equal(p2.diasParaCobrir, 25);
  assert.ok(!p2.dentroDaMeta);
  assert.equal(p2.operadoresNecessarios, 3);
});

test('quantidade pela carteira e ciclo do mês', () => {
  const pt = require('../dist/main/core/padraoTarefas.js');
  assert.equal(pt.quantidadePelaCarteira(450, 1, 15), 30);
  assert.equal(pt.quantidadePelaCarteira(451, 2, 15), 16);
  assert.equal(pt.quantidadePelaCarteira(0, 1, 15), 0);
  assert.equal(pt.modoQuantidade({ 'Equipe: quantidade por operador': 'PELA CARTEIRA' }), 'CARTEIRA');
  assert.equal(pt.modoQuantidade({}), 'META');
  // ciclo 1 a 31 em dezembro/2026: 23 dias de seg a sex; tirando 25/12 (sexta) = 22
  const hoje = new Date(2026, 11, 9);
  const c = pt.calcularCiclo({ 'Equipe: dias sem cobrança no ciclo': '25/12' }, hoje);
  assert.equal(c.inicio.getDate(), 1);
  assert.equal(c.fim.getDate(), 31);
  assert.equal(c.diasCiclo, 22);
  // de 09/12 (quarta) a 31/12: 17 dias de seg a sex, menos 25/12 = 16
  assert.equal(c.diasRestantes, 16);
  // com sábado: soma os 4 sábados de dezembro (5, 12, 19, 26) no ciclo
  assert.equal(pt.calcularCiclo({ 'Equipe: cobra aos sábados': 'SIM', 'Equipe: dias sem cobrança no ciclo': '25/12' }, hoje).diasCiclo, 26);
  // ciclo que atravessa o mês: 26 a 25
  const c2 = pt.cicloAtual(new Date(2026, 11, 9), 26, 25);
  assert.equal(c2.inicio.getMonth(), 10); assert.equal(c2.inicio.getDate(), 26);
  assert.equal(c2.fim.getMonth(), 11); assert.equal(c2.fim.getDate(), 25);
  // fevereiro: dia 31 vira o último dia do mês
  const f = pt.cicloAtual(new Date(2027, 1, 10), 1, 31);
  assert.equal(f.fim.getDate(), 28);
  // pela carteira com ciclo: faltam 395 ÷ 1 ÷ 16 = 25
  const cob = pt.calcularCobertura(404, 9, 37, 1, 22, 16, 25);
  assert.equal(cob.necessarioPorOperador, 25);
  assert.equal(cob.sobraDia, 12);
  assert.ok(cob.dentroDaMeta);
});

