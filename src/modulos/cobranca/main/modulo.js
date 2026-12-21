// Cobrança (cobranca-web) dentro do Parallello.
// O sistema é o mesmo da versão web/desktop (pasta app/): um servidor Node que grava nas tabelas Cob_* do
// SQL Server do ERP. O Parallello liga esse servidor num processo separado (utilityProcess), só para este
// computador (127.0.0.1, porta livre), e a aba mostra a tela dele. O login da Cobrança continua o dela.
const { utilityProcess } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');

/** Onde está o servidor compilado (out/cobranca/dist/main/servidor.js). Instalado, fica fora do .asar. */
function arquivoServidor() {
  const p = path.join(__dirname, '..', 'cobranca', 'dist', 'main', 'servidor.js');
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
    const r = http.get(url + 'saude', (res) => {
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
 * Primeira vez no Parallello: se este computador já tem o programa Cobrança (C:\ProgramData\Cobranca),
 * aproveita a configuração do banco dele (config.json + chave.key), para não configurar de novo.
 */
function aproveitarConfigDoPrograma(pastaDados) {
  try {
    if (fs.existsSync(path.join(pastaDados, 'config.json'))) return;
    const antiga = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Cobranca');
    if (!fs.existsSync(path.join(antiga, 'config.json')) || !fs.existsSync(path.join(antiga, 'chave.key'))) return;
    for (const f of ['config.json', 'chave.key']) fs.copyFileSync(path.join(antiga, f), path.join(pastaDados, f));
    console.log('[cobranca] configuração do banco copiada do programa Cobrança deste computador.');
  } catch (e) {
    console.warn('[cobranca] não deu para aproveitar a configuração do programa Cobrança:', e.message);
  }
}

module.exports = function criarModulo(ctx) {
  fs.mkdirSync(ctx.pastaDados, { recursive: true });
  aproveitarConfigDoPrograma(ctx.pastaDados);

  let filho = null;
  let ligando = null; // Promise<string> do endereço
  let saindo = false;

  async function ligar() {
    const porta = await portaLivre();
    const endereco = `http://127.0.0.1:${porta}/`;
    filho = utilityProcess.fork(arquivoServidor(), [], {
      serviceName: 'Cobrança',
      stdio: 'pipe',
      env: {
        ...process.env,
        PORTA: String(porta),
        COBRANCA_LOCAL: '1', // só este computador acessa
        COBRANCA_DESKTOP: '1', // não se desliga sozinho: quem fecha é o Parallello
        COBRANCA_DADOS: ctx.pastaDados, // config.json (banco), chave e logs
      },
    });
    filho.stdout?.on('data', (b) => console.log('[cobranca]', String(b).trim()));
    filho.stderr?.on('data', (b) => console.error('[cobranca]', String(b).trim()));
    filho.on('exit', (codigo) => {
      filho = null;
      ligando = null; // abrir de novo liga outra vez
      if (!saindo) console.warn(`[cobranca] o servidor parou (código ${codigo}).`);
    });
    for (let i = 0; i < 120; i++) {
      if (await respondendo(endereco)) return endereco;
      if (!filho) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`A Cobrança não ligou. Veja o log em ${path.join(ctx.pastaDados, 'logs')}.`);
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
};
