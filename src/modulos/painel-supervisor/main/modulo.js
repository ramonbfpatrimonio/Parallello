// Painel de Supervisão (painel-supervisor) dentro do Parallello.
// O painel é o mesmo do programa avulso (pasta app/): um servidor Node que só LÊ o ERP (SQL Server).
// O Parallello liga esse servidor num processo separado, só para este computador, e a aba mostra a tela dele.
// Sem conexão configurada, o painel mostra dados de demonstração.
const path = require('path');
const fs = require('fs');
const { criarServidorLocal, aproveitarDoPrograma, noBuild } = require('../../../compartilhado/servidor-local.js');

module.exports = function criarModulo(ctx) {
  fs.mkdirSync(ctx.pastaDados, { recursive: true });
  // primeira vez: se este computador já tem o programa Painel do Supervisor, aproveita conexões, metas e configurações
  const appData = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
  aproveitarDoPrograma(ctx.pastaDados, path.join(appData, 'Painel do Supervisor', 'dados'), ['config.json'], 'painel-supervisor');

  return criarServidorLocal({
    nome: 'Painel de Supervisão',
    arquivo: noBuild('painel-supervisor', 'servidor.js'),
    pastaLog: ctx.pastaDados,
    ambiente: (porta) => ({
      PORTA: String(porta),
      PAINEL_DADOS: ctx.pastaDados, // conexões, metas e configurações
      PAINEL_PUBLIC: noBuild('painel-supervisor', 'public'),
      PAINEL_LEAFLET: noBuild('painel-supervisor', 'vendor', 'leaflet'),
    }),
  });
};
