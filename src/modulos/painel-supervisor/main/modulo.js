// Painel de Supervisão (painel-supervisor) dentro do Parallello.
// O painel é o mesmo do programa avulso (pasta app/): um servidor Node que só LÊ o ERP (SQL Server).
// O Parallello liga esse servidor num processo separado, só para este computador, e a aba mostra a tela dele.
// A conexão com o banco é a do Parallello (Ctrl+Shift+B na tela inicial > Conexão com o banco): cada conexão
// do Parallello é uma base do painel. Sem conexão, o painel mostra dados de demonstração.
const path = require('path');
const fs = require('fs');
const { criarServidorLocal, aproveitarDoPrograma, noBuild, conexoesDoParallello, assinaturaConexoes } = require('../../../compartilhado/servidor-local.js');

module.exports = function criarModulo(ctx) {
  fs.mkdirSync(ctx.pastaDados, { recursive: true });
  // primeira vez: se este computador já tem o programa Painel do Supervisor, aproveita conexões, metas e configurações
  const appData = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
  aproveitarDoPrograma(ctx.pastaDados, path.join(appData, 'Painel do Supervisor', 'dados'), ['config.json'], 'painel-supervisor');

  return criarServidorLocal({
    nome: 'Painel de Supervisão',
    arquivo: noBuild('painel-supervisor', 'servidor.js'),
    pastaLog: ctx.pastaDados,
    assinatura: () => assinaturaConexoes(ctx),
    ambiente: async (porta) => ({
      PARALLELLO_CONEXOES: JSON.stringify(await conexoesDoParallello(ctx)), // lido e apagado do ambiente logo ao ligar
      PORTA: String(porta),
      PAINEL_DADOS: ctx.pastaDados, // conexões, metas e configurações
      PAINEL_PUBLIC: noBuild('painel-supervisor', 'public'),
      PAINEL_LEAFLET: noBuild('painel-supervisor', 'vendor', 'leaflet'),
    }),
  });
};
