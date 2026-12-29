// Travas de segurança do executável (Electron fuses), aplicadas depois de empacotar (afterPack).
// Ficam gravadas dentro do Parallello.exe: não dá para desligar por variável de ambiente nem por parâmetro.
const path = require('path')
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses')

module.exports = async function aplicarFuses(contexto) {
  const { appOutDir, packager, electronPlatformName } = contexto
  const nome = packager.appInfo.productFilename
  const exe = electronPlatformName === 'win32' ? path.join(appOutDir, `${nome}.exe`)
    : electronPlatformName === 'darwin' ? path.join(appOutDir, `${nome}.app`)
    : path.join(appOutDir, packager.executableName)
  await flipFuses(exe, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: true, // o Parallello Servidor roda com o próprio Parallello.exe (ELECTRON_RUN_AS_NODE)
    [FuseV1Options.EnableCookieEncryption]: true, // cookies (sessão da Cobrança) cifrados no disco
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, // ninguém injeta código pela variável NODE_OPTIONS
    [FuseV1Options.EnableNodeCliInspectArguments]: false, // ninguém liga o depurador (--inspect) no programa instalado
    [FuseV1Options.OnlyLoadAppFromAsar]: true, // só carrega o programa de dentro do app.asar
  })
  console.log('  • travas de segurança (fuses) aplicadas em', path.basename(exe))
}
