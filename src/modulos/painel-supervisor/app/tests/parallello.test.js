// Dentro do Parallello: as bases do painel são as conexões do Parallello (a conexão não é cadastrada aqui).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// cada cenário roda num processo novo (o config.js lê as conexões uma vez, ao carregar)
function rodar(dados, conexoes, codigo) {
  const r = spawnSync(process.execPath, ['-e', `const config = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'config.js'))});\n${codigo}`], {
    env: { ...process.env, PAINEL_DADOS: dados, ...(conexoes ? { PARALLELLO_CONEXOES: JSON.stringify(conexoes) } : {}) }, encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}
const CX = [
  { id: 'a1', nome: 'INDUSTRIA', servidor: 'SRV\\SQL', porta: null, banco: 'Hage.0001', usuario: 'sa', senha: 'x1', windows: false },
  { id: 'b2', nome: 'COMERCIO', servidor: 'SRV\\SQL', porta: null, banco: 'Hage.0002', usuario: 'sa', senha: 'x2', windows: false },
];

test('cada conexão do Parallello vira uma base; a senha nunca vai para o arquivo', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-pl-'));
  const r = rodar(dados, CX, `
    const c = config.conexoes();
    const b1 = config.comBase('1', () => config.ler().banco);
    const b2 = config.comBase(c[1].id, () => config.ler().banco);
    // gravar (ex.: calibração) não leva a conexão para o arquivo
    config.comBase('1', () => { const x = config.ler(); x.codigos.margemMinima = 20; config.gravar(x); });
    let erro = ''; try { config.salvar({ banco: { servidor: 'X', banco: 'Y', usuario: 'Z', senha: 'W' } }); } catch (e) { erro = e.message; }
    console.log(JSON.stringify({ c, b1, b2, erro, arquivo: require('fs').readFileSync(require('path').join(process.env.PAINEL_DADOS, 'config.json'), 'utf8') }));`);
  assert.deepEqual(r.c.map((x) => [x.id, x.nome, x.configurada]), [['1', 'INDUSTRIA', true], ['2', 'COMERCIO', true]]);
  assert.equal(r.b1.banco, 'Hage.0001'); assert.equal(r.b1.senha, 'x1');
  assert.equal(r.b2.banco, 'Hage.0002');
  assert.match(r.erro, /Parallello/);
  assert.ok(!r.arquivo.includes('x1') && !r.arquivo.includes('x2'), 'senha no arquivo');
  assert.match(r.arquivo, /"margemMinima": 20/);
  // abrindo de novo com a ordem trocada, cada conexão continua na mesma base
  const r2 = rodar(dados, [CX[1], CX[0]], `console.log(JSON.stringify(config.conexoes().map((x) => [x.id, x.nome])))`);
  assert.deepEqual(r2, [['1', 'INDUSTRIA'], ['2', 'COMERCIO']]);
});

test('sem conexão no Parallello: base principal sem conexão (demonstração)', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-pl-'));
  const r = rodar(dados, [], `console.log(JSON.stringify(config.conexoes()))`);
  assert.equal(r.length, 1); assert.equal(r[0].id, '1'); assert.equal(r[0].configurada, false);
});

test('fora do Parallello continua como antes (conexão própria)', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-pl-'));
  const r = rodar(dados, null, `config.salvar({ banco: { servidor: 'S', banco: 'B', usuario: 'U', senha: 'P' } }); console.log(JSON.stringify(config.ler().banco))`);
  assert.equal(r.banco, 'B'); assert.ok(r.senhaCifrada && !r.senha);
});
