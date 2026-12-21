// Leituras pesadas em memória: a mesma consulta uma vez só, e gravação apaga.
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../dist/main/memo.js');

test('chamadas juntas usam a mesma consulta; gravação apaga; erro não fica guardado', async () => {
  let n = 0;
  const ler = () => new Promise((ok) => setTimeout(() => ok(++n), 20));
  const [a, b, c] = await Promise.all([m.memo('x', 60000, ler), m.memo('x', 60000, ler), m.memo('x', 60000, ler)]);
  assert.deepEqual([a, b, c, n], [1, 1, 1, 1]);
  assert.equal(await m.memo('x', 60000, ler), 1, 'dentro da validade não relê');
  m.esquecerMemo();
  assert.equal(await m.memo('x', 60000, ler), 2, 'depois de gravar relê');
  await assert.rejects(m.memo('y', 60000, () => Promise.reject(new Error('caiu'))));
  assert.equal(await m.memo('y', 60000, async () => 'ok'), 'ok', 'erro não fica guardado');
});

test('quais canais apagam a memória', () => {
  for (const c of ['sup:painel', 'dist:cobertura', 'terc:listar', 'comp:pendencias', 'app:ping', 'auth:login', 'painel:carregar'])
    assert.equal(m.canalGrava(c), false, c);
  for (const c of ['reg:registrar', 'tarefas:distribuir', 'baixa:executar', 'acordo:registrar', 'cfg:salvar', 'usu:salvar'])
    assert.equal(m.canalGrava(c), true, c);
  for (const c of ['sup:painel', 'semcont:listar', 'rel:gerencial', 'tarefas:listar']) assert.equal(m.canalGuardado(c), true, c);
  for (const c of ['tarefas:distribuir', 'reg:registrar', 'auth:login', 'cfg:ler']) assert.equal(m.canalGuardado(c), false, c);
});
