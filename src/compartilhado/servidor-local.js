// Sistemas web com servidor próprio (Cobrança, Painel de Supervisão) dentro do Parallello.
// O servidor roda num processo separado (utilityProcess), só para este computador (127.0.0.1, porta livre),
// e a aba do Parallello mostra o endereço dele. Liga na primeira vez que o sistema é aberto e desliga
// junto com o Parallello.
const { utilityProcess } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');

/** Caminho de um arquivo do build (out/...). Instalado, a pasta do sistema fica fora do .asar (asarUnpack). */
function noBuild(...partes) {
  // o processo principal compilado fica em out/main: a pasta out é a de cima
  const p = path.join(__dirname, '..', ...partes);
  const fora = p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  return fs.existsSync(fora) ? fora : p;
}

function portaLivre() {
  return new Promise((ok, falha) => {
    const s = net.createServer();
    s.once('error', falha);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });
}

function respondendo(url) {
  return new Promise((ok) => {
    const r = http.get(url, (res) => {
      res.resume();
      ok(true);
    });
    r.on('error', () => ok(false));
    r.setTimeout(1500, () => {
      r.destroy();
      ok(false);
    });
  });
}

/**
 * @param {object} o
 * @param {string} o.nome        nome do sistema (mensagens e log)
 * @param {string} o.arquivo     servidor compilado (caminho absoluto)
 * @param {(porta:number) => Record<string,string> | Promise<Record<string,string>>} o.ambiente  variáveis de ambiente do servidor
 * @param {() => Promise<string>} [o.assinatura]  muda quando o servidor precisa ser religado (ex.: conexões do Parallello alteradas)
 * @param {string} [o.saude]     caminho que responde quando o servidor está no ar (padrão: '/')
 * @param {string} [o.pastaLog]  onde procurar o log, para a mensagem de erro
 */
function criarServidorLocal(o) {
  let filho = null;
  let ligando = null; // Promise<string> do endereço
  let saindo = false;
  let assinaturaLigada = null;
  let fila = Promise.resolve(); // uma checagem por vez

  async function ligar() {
    const porta = await portaLivre();
    const endereco = `http://127.0.0.1:${porta}/`;
    const ambiente = await o.ambiente(porta);
    filho = utilityProcess.fork(o.arquivo, [], {
      serviceName: o.nome,
      stdio: 'pipe',
      env: { ...process.env, ...ambiente },
    });
    filho.stdout?.on('data', (b) => console.log(`[${o.nome}]`, String(b).trim()));
    filho.stderr?.on('data', (b) => console.error(`[${o.nome}]`, String(b).trim()));
    filho.on('exit', (codigo) => {
      filho = null;
      ligando = null; // abrir de novo liga outra vez
      if (!saindo) console.warn(`[${o.nome}] o servidor parou (código ${codigo}).`);
    });
    const teste = endereco + String(o.saude ?? '').replace(/^\//, '');
    for (let i = 0; i < 120; i++) {
      if (await respondendo(teste)) return endereco;
      if (!filho) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`${o.nome} não ligou.${o.pastaLog ? ` Veja o log em ${o.pastaLog}.` : ''}`);
  }

  async function parar() {
    if (!filho) return;
    const f = filho;
    const antes = saindo;
    saindo = true; // não avisa "parou" ao religar
    await new Promise((ok) => {
      f.once('exit', ok);
      f.kill();
      setTimeout(ok, 3000);
    });
    saindo = antes;
    filho = null;
    ligando = null;
  }

  return {
    /** Endereço da tela (a aba do Parallello carrega este endereço). Liga o servidor se precisar. */
    endereco() {
      const r = fila.then(async () => {
        if (o.assinatura) {
          const a = await o.assinatura();
          // a configuração mudou (ex.: conexões do Parallello): religa com a nova
          if (ligando && assinaturaLigada !== null && a !== assinaturaLigada) await parar();
          assinaturaLigada = a;
        }
        if (!ligando) {
          ligando = ligar().catch((e) => {
            ligando = null;
            throw e;
          });
        }
        return ligando;
      });
      fila = r.catch(() => undefined);
      return r;
    },
    async encerrar() {
      saindo = true;
      await parar();
    },
  };
}

/** Primeira vez no Parallello: copia os arquivos do programa avulso (mesmo computador), se houver. */
function aproveitarDoPrograma(pastaDados, pastaAntiga, arquivos, nome) {
  try {
    if (!pastaAntiga || !fs.existsSync(pastaAntiga)) return false;
    if (arquivos.some((f) => fs.existsSync(path.join(pastaDados, f)))) return false;
    if (!fs.existsSync(path.join(pastaAntiga, arquivos[0]))) return false;
    fs.cpSync(pastaAntiga, pastaDados, { recursive: true, force: false, errorOnExist: false });
    console.log(`[${nome}] dados copiados do programa avulso: ${pastaAntiga}`);
    return true;
  } catch (e) {
    console.warn(`[${nome}] não deu para aproveitar os dados do programa avulso:`, e.message);
    return false;
  }
}

/**
 * Conexões do Parallello (empresa atual), com a senha, para o servidor de um sistema conectar no ERP.
 * Vão na variável PARALLELLO_CONEXOES, que o servidor lê e apaga do ambiente logo ao ligar.
 */
async function conexoesDoParallello(ctx) {
  const lista = [];
  for (const p of await ctx.conexoes.listar().catch(() => [])) {
    const servidor = String(p.servidor || '').trim();
    const inst = String(p.instancia || '').trim();
    const instancia = inst && !servidor.includes('\\') ? `${servidor}\\${inst}` : !inst && p.porta && !servidor.includes(',') ? `${servidor},${p.porta}` : servidor;
    const windows = p.autenticacao === 'windows';
    lista.push({
      id: p.id,
      nome: String(p.nome || p.banco || '').trim(),
      servidor: inst && !servidor.includes('\\') ? `${servidor}\\${inst}` : servidor, // SERVIDOR ou SERVIDOR\INSTANCIA
      porta: !inst && p.porta ? Number(p.porta) : null,
      instancia, // SERVIDOR\INSTANCIA ou SERVIDOR,PORTA
      banco: String(p.banco || '').trim(),
      usuario: String(p.usuario || '').trim(),
      senha: windows ? '' : await ctx.conexoes.senha(p.id).catch(() => ''),
      windows,
      criptografar: !!p.criptografar,
    });
  }
  return lista;
}

/** Muda quando alguma conexão do Parallello muda (o servidor do sistema é religado com a nova). */
async function assinaturaConexoes(ctx) {
  const l = await ctx.conexoes.listar().catch(() => []);
  const senhas = await Promise.all(l.map((p) => ctx.conexoes.senha(p.id).catch(() => '')));
  // só o que muda a conexão (a sincronização com a nuvem regrava a data de alteração sem mudar nada)
  return JSON.stringify(l.map((p, i) => [p.id, p.nome, p.servidor, p.instancia, p.porta, p.banco, p.usuario, p.autenticacao, !!p.criptografar, senhas[i].length]));
}

module.exports = { criarServidorLocal, aproveitarDoPrograma, noBuild, conexoesDoParallello, assinaturaConexoes };
