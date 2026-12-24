// Cobrança (cobranca-web) dentro do Parallello.
// O sistema é o mesmo da versão web/desktop (pasta app/): um servidor Node que grava nas tabelas Cob_* do
// SQL Server do ERP. O Parallello liga esse servidor num processo separado, só para este computador,
// e a aba mostra a tela dele. O login da Cobrança continua o dela.
// A conexão com o banco é a do Parallello (Ctrl+Shift+B na tela inicial > Conexão com o banco):
// a Cobrança não tem mais cadastro de banco próprio.
const path = require('path');
const fs = require('fs');
const { criarServidorLocal, noBuild, conexoesDoParallello, assinaturaConexoes } = require('../../../compartilhado/servidor-local.js');

module.exports = function criarModulo(ctx) {
  fs.mkdirSync(ctx.pastaDados, { recursive: true });
  // primeira vez: se este computador já tem o programa Cobrança, aproveita a configuração dele
  // (empresas da carteira, integrações; a conexão com o banco agora vem do Parallello)
  const antiga = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Cobranca');
  try {
    if (!fs.existsSync(path.join(ctx.pastaDados, 'config.json')) && fs.existsSync(path.join(antiga, 'config.json')) && fs.existsSync(path.join(antiga, 'chave.key'))) {
      for (const f of ['config.json', 'chave.key']) fs.copyFileSync(path.join(antiga, f), path.join(ctx.pastaDados, f));
      console.log('[cobranca] configuração do banco copiada do programa Cobrança deste computador.');
    }
  } catch (e) {
    console.warn('[cobranca] não deu para aproveitar a configuração do programa Cobrança:', e.message);
  }

  const servidor = criarServidorLocal({
    nome: 'Cobrança',
    arquivo: noBuild('cobranca', 'dist', 'main', 'servidor.js'),
    saude: 'saude',
    pastaLog: path.join(ctx.pastaDados, 'logs'),
    assinatura: () => assinaturaConexoes(ctx),
    ambiente: async (porta) => ({
      PARALLELLO_CONEXOES: JSON.stringify(await conexoesDoParallello(ctx)), // lido e apagado do ambiente logo ao ligar
      PORTA: String(porta),
      COBRANCA_LOCAL: '1', // só este computador acessa
      COBRANCA_DESKTOP: '1', // não se desliga sozinho: quem fecha é o Parallello
      COBRANCA_DADOS: ctx.pastaDados, // config.json (banco), chave e logs
    }),
  });
  // cada aba do Parallello abre com sessão própria (login próprio), como a "Nova janela" da Cobrança:
  // assim abrir outra aba não encerra o login das que já estão abertas
  servidor.sufixoAba = '#outro-usuario';
  return servidor;
};
