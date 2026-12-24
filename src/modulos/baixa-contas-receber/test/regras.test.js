const { criarErp, encargos } = require('../main/erp.js');
const cols = (lista) => lista.map(([name, tipo, max_length = 10, is_nullable = 1]) => ({ name, tipo, max_length, is_nullable, is_identity: 0, is_computed: 0, default_object_id: 0 }));
const estrut = {
  'Contas a Receber': cols([['Id','int',4,0],['Codigo','char',5,0],['DocPag','varchar',10,0],['TipoDoc','char',2,0],['DataEmi','date',3,0],['DataVen','date',3,0],['ValPre','numeric',9,0],['Juros_Dia','numeric',5,0],['ValorMulta','numeric',5,0],['Observacao','varchar',30,0],['NroCheq','varchar',6,0],['Empresa','char',2,0],['NroRef','varchar',8,0]]),
  'Contas Recebidas': cols([['Id','int',4,0],['Codigo','char',5,0],['DocPag','varchar',10,0],['TipoDoc','char',2,0],['DataEmi','date',3,0],['DataVen','date',3,0],['DataPag','date',3,1],['ValPre','numeric',9,0],['Juros_Dia','numeric',5,0],['ValorMulta','numeric',5,0],['Juros','numeric',5,0],['Desconto','numeric',5,0],['OutrosAcre','numeric',5,0],['TaxCob','numeric',5,0],['Observacao','varchar',30,0],['NroCheq','varchar',6,0],['NroBaixa','char',8,0],['UsuBaixa','varchar',30,0],['TipoRec','char',2,1],['ValorRet','numeric',9,0]]),
  'ContasRecebidasRetencoes': cols([['Id','int',4,0],['Codigo','char',5,0],['DocPag','varchar',10,0],['Empresa','char',2,0],['NroRef','varchar',8,0],['TipoDoc','char',2,0],['Retencao','char',2,0],['Valor','numeric',9,0]]),
  'MovimentosFinanceiros': cols([['Id','int',4,0],['Empresa','char',2,0],['Data','date',3,0],['NroLanc','varchar',4,1],['CentCusto','varchar',5,1],['Conta','varchar',15,0],['Tipo','char',1,0],['Origem','char',1,0],['Valor','numeric',9,0],['Historico','varchar',60,1],['DocPag','varchar',10,1]]),
  'Baixas': cols([['NroBaixa','char',8,0],['TipoRec','char',2,0],['DataPag','date',3,0],['Valor','numeric',9,0],['DataBaixa','date',3,0],['Codigo','char',5,0],['DocPag','varchar',10,0],['NroLanc','varchar',4,0],['Carteira','varchar',2,0],['RowId','char',36,0]]),
};
const stmts = [];
let PERIODO = null; // { de, ate } da tabela de parâmetros (DataFecha / DataAberta); null = tabela não existe
const db = {
  async consultar(sql, p) {
    if (sql.includes("LIKE '%Reten%'")) {
      const c = Object.keys(p).filter(k=>/^c\d/.test(k)).map(k=>p[k]);
      return c.includes('Descricao') ? [{ name: 'TiposRetencoes' }] : [{ name: 'ContasRecebidasRetencoes' }];
    }
    if (sql.includes('is_identity = 1')) return [{ N: 0 }];
    if (sql.includes('[EventosSistema]')) return [{ Tipo: 'A', Hora: '090052' }];
    if (sql.includes('[DataFecha], [DataAberta]')) return [{ DataFecha: PERIODO.de, DataAberta: PERIODO.ate }];
    if (sql.includes('sys.databases')) return [];
    if (sql.includes('[TiposRetencoes]')) return [{ Codigo: '01', Descricao: 'ISS', Conta: '' }, { Codigo: '02', Descricao: '', Conta: '' }, { Codigo: '03', Descricao: 'IR', Conta: '' }];
    if (sql.includes('GROUP BY t.name')) {
      const c = Object.keys(p).filter(k=>/^c\d/.test(k)).map(k=>p[k]);
      if (c.includes('TipoReceb')) return [{ name: 'Tipos de Recebimento' }];
      if (c.includes('DataEncer')) return [{ name: 'Contas' }];
      if (c.includes('Hist1')) return [{ name: 'Movimento' }];
      if (c.includes('NroLanc')) return [{ name: 'Baixas' }];
      if (c.includes('Estacao')) return [{ name: 'EventosSistema' }];
      if (c.includes('DataAberta')) return PERIODO ? [{ name: 'Parametros' }] : [];
    }
    if (sql.includes('sys.columns c INNER JOIN')) { const t = p.t.match(/\.\[([^\]]+)\]$/)[1]; return estrut[t] || []; }
    if (sql.includes('[TipoReceb], [Conta]')) return [{ Codigo: '12', TipoReceb: 'PIX - Banco BMP', Conta: '005', GrupoCxBco: '01', HistPad: '' }, { Codigo: '1 ', TipoReceb: 'DINHEIRO', Conta: '', GrupoCxBco: '', HistPad: '' }];
    throw new Error('consulta inesperada ' + sql);
  },
  async transacao(fn) {
    const tx = {
      consultar: async (sql, p) => {
        stmts.push(['Q', sql.replace(/\s+/g,' ').slice(0,90), JSON.stringify(p)]);
        if (sql.includes('SaldoCred')) return [{ SaldoCred: p.c === '1.01896' ? 500 : 0 }];
        if (sql.includes('RecPend')) return [{ RecPend: p.doc === 'RA1' ? 600 : null, Qtd: p.doc === 'RA1' ? 1 : 0 }];
        if (sql.includes('COUNT(*) AS N')) return [{ N: 1, V: p.doc === 'P1' ? 1000 : 3945, Nome: 'SENDAS DISTRIBUIDORA S/A COM NOME LONGO DEMAIS', Cod: p.doc === 'CR1' ? '01896' : '00001' }];
        if (sql.includes('[DataEncer]')) return [{ Descricao: 'BMP', DataAbert: new Date(2020,0,1), DataEncer: null, DataFecha: new Date(2026,10,30) }];
        if (sql.includes('[Numero]')) return [{ M: 2 }];
        if (sql.includes('[NroBaixa]')) return [{ M: 11775 }];
        if (sql.includes('MAX([Id])')) return [{ M: 40 }];
        return [];
      },
      executar: async (sql, p) => { stmts.push(['X', sql.replace(/\s+/g,' ').trim(), JSON.stringify(p)]); return [1]; },
    };
    return fn(tx);
  },
};
const test = require('node:test');
const assert = require('node:assert');
test('encargos: juros por dia de atraso e multa', () => {
  assert.deepEqual(encargos(3945, 0.033, 78.9, new Date(2026, 10, 14), new Date(2026, 11, 7)), { dias: 23, juros: 30.54, multa: 78.9 });
  // conferido no ERP (Baixa de Documento, 006719-A/B): 88,31 + multa 1,77, 0,2% ao dia, 27 dias = 4,86
  assert.deepEqual(encargos(88.31, 0.2, 1.77, new Date(2026, 10, 10), new Date(2026, 11, 7)), { dias: 27, juros: 4.86, multa: 1.77 });
  assert.deepEqual(encargos(100, 0.033, 2, new Date(2026, 11, 7), new Date(2026, 11, 7)), { dias: 0, juros: 0, multa: 0 });
});
test('baixa integral e parcial: caixa, baixa, recebidas e contas a receber', async () => {
  stmts.length = 0;
  const erp = criarErp(db);
  assert.deepEqual((await erp.tiposRecebimento('Tandar')).lista.map((f) => f.codigo), ['1', '12']);
  const r = await erp.baixar({ banco: 'Tandar', empresa: 'INDUSTRIA', tipoRecebimento: '12', usuario: 'thiago' }, [
    { documento: '006490-A/A', dataRecebimento: '05/12/2026', dataBaixa: '06/12/2026', principal: 3945, desconto: 0, multa: 78.9, juros: 29.94 },
    { documento: 'P1', dataRecebimento: '06/12/2026', dataBaixa: '06/12/2026', principal: 400, desconto: 10, cheque: '123' },
  ]);
  assert.equal(r.baixas[0].nroBaixa, '00011776'); assert.equal(r.baixas[0].lancamento, '0003'); assert.equal(r.baixas[0].total, 4053.84);
  assert.equal(r.baixas[1].parcial, true); assert.equal(r.baixas[1].total, 390);
  const x = stmts.filter((s) => s[0] === 'X').map((s) => s[1]);
  assert.equal(x.filter((s) => s.startsWith('INSERT INTO [Tandar].dbo.[Movimento]')).length, 2);
  assert.ok(x.some((s) => s.startsWith('DELETE CR')));
  assert.ok(x.some((s) => s.startsWith('UPDATE CR SET [ValPre]')));
  assert.ok(stmts.some((s) => s[0] === 'X' && s[1].includes('[UsuBaixa]') && s[2].includes('"quem":"THIAGO"')));
});
test('baixa antes do recebimento e caixa fechado: recusa', async () => {
  const erp = criarErp(db);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ documento: 'X', dataRecebimento: '07/12/2026', dataBaixa: '06/12/2026' }]), /Data da baixa inferior à data do pagamento/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ documento: 'X', dataBaixa: '30/11/2026' }]), /fechado até/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '', usuario: 'T' }, [{ documento: 'X', dataBaixa: '06/12/2026' }]), /tipo de recebimento/);
  const amanha = new Date(); amanha.setDate(amanha.getDate() + 2);
  const br = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ documento: 'X', dataRecebimento: br(amanha), dataBaixa: br(amanha) }]), /recebimento .* está no futuro/);
});
test('data da baixa no futuro (D+1 / D+2) é aceita', async () => {
  const erp = criarErp(db);
  const d2 = new Date(); d2.setDate(d2.getDate() + 2);
  const br = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const r = await erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ documento: '006490-A/A', dataRecebimento: br(new Date()), dataBaixa: br(d2) }]);
  assert.equal(r.baixas[0].baixa, br(d2));
});

test('retenção: sai do total recebido, grava ValorRet e as linhas de retenção', async () => {
  stmts.length = 0;
  const erp = criarErp(db);
  assert.deepEqual((await erp.tiposRetencao('Tandar')).lista.map((x) => x.codigo), ['01', '03']);
  const r = await erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [
    { documento: '006490-A/A', dataRecebimento: '06/12/2026', dataBaixa: '06/12/2026', retencoes: [{ tipo: '01', valor: 100 }, { tipo: '03', valor: 45 }] }]);
  assert.equal(r.baixas[0].retencao, 145);
  assert.equal(r.baixas[0].total, 3800);   // 3945 − 145
  const x = stmts.filter((s) => s[0] === 'X');
  const ins = x.filter((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[ContasRecebidasRetencoes]'));
  assert.equal(ins.length, 2);
  assert.ok(ins[0][1].includes('41') && ins[1][1].includes('42'));   // Id sem identidade: próximo número
  assert.ok(ins[0][1].includes('CR.[Codigo]') && ins[0][1].includes('CR.[TipoDoc]'));
  const mov = x.find((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Movimento]'));
  assert.ok(mov[2].includes('"v":3800'));
  const rcv = x.find((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Contas Recebidas]'));
  assert.ok(rcv[1].includes('[ValorRet]') && rcv[1].includes('@ret') && rcv[2].includes('"ret":145'));
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [
    { documento: '006490-A/A', dataRecebimento: '06/12/2026', dataBaixa: '06/12/2026', retencoes: [{ tipo: '02', valor: 10 }] }]), /não existe/);
  // a ordem: retenções gravadas antes de apagar o título do Contas a Receber
  const iDel = x.findIndex((s) => s[1].startsWith('DELETE CR')), iRet = x.findIndex((s) => s[1].includes('ContasRecebidasRetencoes'));
  assert.ok(iRet < iDel);
});

test('tipo de recebimento com conta e sem grupo: recusa antes de gravar', async () => {
  const db2 = { ...db, consultar: async (q, p) => (q.includes('[TipoReceb], [Conta]') ? [{ Codigo: '09', TipoReceb: 'PIX BB', Conta: '002', GrupoCxBco: '  ', HistPad: '' }] : db.consultar(q, p)) };
  const erp = criarErp(db2);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '09', usuario: 'T' }, [{ documento: '006490-A/A', dataBaixa: '06/12/2026' }]), /sem o Grupo/);
});

test('evento do sistema no padrão do ERP', async () => {
  stmts.length = 0;
  const erp = criarErp(db);
  await erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'thiago', estacao: 'thiago-dell' }, [{ documento: '006490-A/A', dataBaixa: '06/12/2026' }]);
  const e = stmts.find((s) => s[0] === 'X' && s[1].startsWith('INSERT INTO [Tandar].dbo.[EventosSistema]'));
  assert.ok(e, 'gravou o evento');
  assert.ok(e[1].includes("'Baixou Conta a Receber: Empresa=' + ISNULL(LTRIM(RTRIM(CAST(CR.[Empresa]"));
  assert.ok(e[1].includes("';NroRef=' + ISNULL(LTRIM(RTRIM(CAST(CR.[NroRef]"));
  const prm = JSON.parse(e[2]);
  assert.equal(prm.evt, 'A'); assert.equal(prm.evu, 'THIAGO'); assert.equal(prm.eve, 'THIAGO-DELL'); assert.match(prm.evh, /^\d{6}$/);
  const x = stmts.filter((s) => s[0] === 'X').map((s) => s[1]);
  assert.ok(x.findIndex((s) => s.includes('EventosSistema')) < x.findIndex((s) => s.startsWith('DELETE CR')));
});

test('período aberto do ERP (DataFecha a DataAberta): nada antes nem depois', async () => {
  const erp = criarErp(db);
  const br = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dia = (n) => { const d = new Date(hoje); d.setDate(d.getDate() + n); return d; };
  PERIODO = { de: dia(-3), ate: dia(1) };
  try {
    assert.deepEqual(await erp.periodoAberto('Tandar').then((p) => [br(p.de), br(p.ate)]), [br(dia(-3)), br(dia(1))]);
    const baixa = (rec, bx) => erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ documento: '006490-A/A', dataRecebimento: br(rec), dataBaixa: br(bx) }]);
    await assert.rejects(baixa(dia(-4), dia(-4)), /data do recebimento .* fora do período aberto/);   // antes da DataFecha
    await assert.rejects(baixa(dia(0), dia(2)), /data da baixa .* fora do período aberto/);            // depois da DataAberta
    assert.equal((await baixa(dia(-3), dia(1))).baixas.length, 1);                                    // nas duas pontas: aceita
  } finally { PERIODO = null; }
});
test('localizar: vários tipos de documento viram IN (...)', async () => {
  let pego = null;
  const dbL = { ...db, async consultar(sql, p) {
    if (sql.includes('TOP 3000')) { pego = { sql, p }; return []; }
    return db.consultar(sql, p);
  } };
  const erp = criarErp(dbL);
  await erp.localizar('BASE', { de: '01/12/2026', ate: '21/12/2026', tiposDoc: ['BO', 'DP', ''] }).catch((e) => { if (!pego) throw e; });
  assert.match(pego.sql, /\[TipoDoc\] AS NVARCHAR\(10\)\)+ IN \(@td0, @td1\)/);
  assert.strictEqual(pego.p.td0, 'BO'); assert.strictEqual(pego.p.td1, 'DP');
  pego = null;
  await erp.localizar('BASE', { de: '01/12/2026', ate: '21/12/2026', tiposDoc: [] }).catch((e) => { if (!pego) throw e; });
  assert.doesNotMatch(pego.sql, /@td0/);
});

test('recebimento anterior: linha 99 sem caixa, restante no tipo escolhido, tem que fechar', async () => {
  const erp = criarErp(db);
  const base = { documento: 'RA1', dataRecebimento: '06/12/2026', dataBaixa: '06/12/2026', principal: 3945, desconto: 0, multa: 0, juros: 0 };
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [base]), /recebimento anterior de R\$ 600,00.*informe o restante/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, recAnterior: 600, restante: 3000 }]), /não fecha com os recebimentos/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, principal: 2000, recAnterior: 600, restante: 1400 }]), /baixe o título inteiro/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, documento: 'Z9', recAnterior: 600, restante: 3345 }]), /não está mais pendente/);
  stmts.length = 0;
  const r = await erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, recAnterior: 600, restante: 3345 }]);
  assert.equal(r.baixas[0].total, 3945); assert.equal(r.baixas[0].recAnterior, 600);
  const x = stmts.filter((s) => s[0] === 'X');
  const mov = x.filter((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Movimento]'));
  assert.equal(mov.length, 1); assert.equal(JSON.parse(mov[0][2]).v, 3345);
  const bxs = x.filter((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Baixas]')).map((s) => JSON.parse(s[2]));
  assert.deepEqual(bxs.map((b) => [b.tr, b.v, b.nl, b.nb]), [['12', 3345, '0003', '00011776'], ['99', 600, '', '00011776']]);
  assert.match(r.mensagem, /Rec\. Anterior/);
});

test('crédito do cliente (adiantamento): parte do crédito, linha 06 sem caixa e C nos MovimentosFinanceiros', async () => {
  const erp = criarErp(db);
  const base = { documento: 'CR1', dataRecebimento: '06/12/2026', dataBaixa: '06/12/2026', principal: 3945, desconto: 0, multa: 0, juros: 0 };
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, credito: 600, restante: 3345 }]), /maior que o crédito disponível/);
  await assert.rejects(erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, credito: 300 }]), /informe o restante/);
  stmts.length = 0;
  const r = await erp.baixar({ banco: 'Tandar', tipoRecebimento: '12', usuario: 'T' }, [{ ...base, credito: 300, restante: 3645 }]);
  assert.equal(r.baixas[0].credito, 300);
  const x = stmts.filter((s) => s[0] === 'X');
  assert.equal(JSON.parse(x.find((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Movimento]'))[2]).v, 3645);
  const bxs = x.filter((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[Baixas]')).map((s) => JSON.parse(s[2]));
  assert.deepEqual(bxs.map((b) => [b.tr, b.v, b.nl]), [['12', 3645, '0003'], ['06', 300, '']]);
  const mf = x.find((s) => s[1].startsWith('INSERT INTO [Tandar].dbo.[MovimentosFinanceiros]'));
  assert.ok(mf[1].includes("'C'") && mf[1].includes("'R'"));
  const pm = JSON.parse(mf[2]); delete pm.md; assert.deepEqual(pm, { doc: 'CR1', mc: '1.01896', mv: 300, mh: 'Valor cfe. doc. CR1' });
});
