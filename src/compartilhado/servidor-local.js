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
 * @param {(porta:number) => Record<string,string>} o.ambiente  variáveis de ambiente do servidor
 * @param {string} [o.saude]     caminho que responde quando o servidor está no ar (padrão: '/')
 * @param {string} [o.pastaLog]  onde procurar o log, para a mensagem de erro
 */
function criarServidorLocal(o) {
  let filho = null;
  let ligando = null; // Promise<string> do endereço
  let saindo = false;

  async function ligar() {
    const porta = await portaLivre();
    const endereco = `http://127.0.0.1:${porta}/`;
    filho = utilityProcess.fork(o.arquivo, [], {
      serviceName: o.nome,
      stdio: 'pipe',
      env: { ...process.env, ...o.ambiente(porta) },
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

  return {
    /** Endereço da tela (a aba do Parallello carrega este endereço). */
    endereco() {
      if (!ligando) {
        ligando = ligar().catch((e) => {
          ligando = null;
          throw e;
        });
      }
      return ligando;
    },
    async encerrar() {
      saindo = true;
      if (!filho) return;
      const f = filho;
      await new Promise((ok) => {
        f.once('exit', ok);
        f.kill();
        setTimeout(ok, 3000);
      });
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

module.exports = { criarServidorLocal, aproveitarDoPrograma, noBuild };
