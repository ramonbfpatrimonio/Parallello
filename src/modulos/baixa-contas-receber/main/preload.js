// Ponte da tela do Baixar Contas a Receber por Tipo de Documento com o processo principal (só os canais deste módulo).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bx', {
  api: async (metodo, dados) => {
    const r = await ipcRenderer.invoke('api', { metodo, dados });
    if (!r.ok) throw new Error(r.erro);
    return r.dados;
  },
});
