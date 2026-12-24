// Parallello Servidor ("versão pai"), do lado do Parallello de cada computador:
//  - acha o servidor na rede (UDP) ou pelo endereço informado na Configuração;
//  - pede as senhas do SQL que faltam neste computador (depois do login, com o token da nuvem);
//  - envia as senhas deste computador para o servidor (administrador);
//  - liga/desliga o Parallello Servidor NESTE computador (tarefa do Windows, pede permissão de administrador).
import dgram from 'dgram';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { app } from 'electron';
import cripto from '../servidor/cripto.js';

const PORTA = 47800;
const NOME_TAREFA = 'Parallello Servidor';

async function obterInfo(endereco, ms = 2500) {
  const base = endereco.includes(':') ? endereco : `${endereco}:${PORTA}`;
  const r = await fetch(`http://${base}/info`, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`O endereço ${base} respondeu ${r.status}.`);
  const i = await r.json();
  if (i?.nome !== 'Parallello Servidor' || !i.chavePublica) throw new Error(`Em ${base} não há um Parallello Servidor.`);
  return { ...i, endereco: base };
}

/** Procura na rede (broadcast UDP). Devolve os servidores que responderam. */
function procurarNaRede(ms = 1500) {
  return new Promise((ok) => {
    const achados = new Map();
    const s = dgram.createSocket('udp4');
    const fim = () => { try { s.close(); } catch { /* já fechado */ } ok([...achados.values()]); };
    s.on('message', (msg, rinfo) => {
      try {
        const r = JSON.parse(String(msg));
        if (r?.nome === 'Parallello Servidor') achados.set(rinfo.address, { endereco: `${rinfo.address}:${r.porta || PORTA}`, computador: r.computador, impressao: r.impressao });
      } catch { /* resposta estranha: ignora */ }
    });
    s.on('error', fim);
    s.bind(0, () => {
      try {
        s.setBroadcast(true);
        const m = Buffer.from('PARALLELLO-SERVIDOR?');
        s.send(m, PORTA + 1, '255.255.255.255');
        // também o broadcast de cada placa de rede (algumas redes não repassam o 255.255.255.255)
        for (const lista of Object.values(os.networkInterfaces())) {
          for (const n of lista ?? []) {
            if (n.family !== 'IPv4' || n.internal || !n.netmask) continue;
            const ip = n.address.split('.').map(Number), mask = n.netmask.split('.').map(Number);
            s.send(m, PORTA + 1, ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.'));
          }
        }
      } catch { /* sem rede */ }
      setTimeout(fim, ms);
    });
  });
}

/**
 * @param {object} o
 * @param {() => object} o.lerConfig        config-geral.json
 * @param {(cfg: object) => void} o.gravarConfig
 * @param {() => Promise<string|null>} o.token   token do login na nuvem
 * @param {object} o.conexoes  { listar, senha, salvarSenha } das conexões deste computador
 */
export function criarServidorPai(o) {
  const cfg = () => o.lerConfig().servidorPai ?? {};
  const salvarCfg = (parcial) => o.gravarConfig({ ...o.lerConfig(), servidorPai: { ...cfg(), ...parcial } });

  /** O servidor a usar: o endereço informado; senão o que responder na rede (fica lembrado). */
  async function encontrar() {
    const c = cfg();
    if (c.endereco) return obterInfo(c.endereco);
    if (c.ultimo) { try { return await obterInfo(c.ultimo); } catch { /* mudou de lugar: procura de novo */ } }
    const lista = await procurarNaRede();
    for (const x of lista) {
      try {
        const i = await obterInfo(x.endereco);
        salvarCfg({ ultimo: i.endereco });
        return i;
      } catch { /* tenta o próximo */ }
    }
    throw new Error('Nenhum Parallello Servidor encontrado na rede. Informe o endereço do servidor.');
  }

  /** Confere que é o mesmo servidor de antes (a chave dele não muda); na primeira vez, guarda. */
  function conferirChave(info) {
    const c = cfg();
    const chave = `${info.endereco}`;
    const conhecidas = c.chaves ?? {};
    if (conhecidas[chave] && conhecidas[chave] !== info.impressao) {
      throw new Error(`O Parallello Servidor em ${info.endereco} mudou de chave. Se ele foi reinstalado, clique em "Esquecer o servidor" na Configuração e procure de novo.`);
    }
    if (!conhecidas[chave]) salvarCfg({ chaves: { ...conhecidas, [chave]: info.impressao } });
  }

  async function chamar(info, rota, dados) {
    conferirChave(info);
    const { corpo, abrirResposta } = cripto.pedido(info.chavePublica, dados);
    const r = await fetch(`http://${info.endereco}${rota}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.erro) throw new Error(j.erro || `O servidor respondeu ${r.status}.`);
    const resp = abrirResposta(j);
    if (!resp.ok) throw new Error(resp.erro || 'O servidor recusou.');
    return resp;
  }

  let rodando = null;
  /** Busca no servidor as senhas que faltam neste computador. Silencioso: sem servidor, nada muda. */
  function completarSenhas({ avisarErro = false } = {}) {
    if (rodando) return rodando;
    rodando = (async () => {
      const faltam = (await o.conexoes.listar()).filter((p) => !p.temSenha && p.autenticacao !== 'windows');
      if (!faltam.length) return { recebidas: 0, faltavam: 0 };
      const token = await o.token();
      if (!token) throw new Error('Entre no Parallello com o seu usuário da nuvem.');
      const info = await encontrar();
      let recebidas = 0;
      const erros = [];
      for (const p of faltam) {
        try {
          const { senha } = await chamar(info, '/senha', { token, conexaoId: p.id });
          await o.conexoes.salvarSenha(p.id, senha);
          recebidas += 1;
        } catch (e) {
          erros.push(`${p.nome}: ${e.message}`);
        }
      }
      if (recebidas) console.log(`[parallello] ${recebidas} senha(s) de conexão recebida(s) do Parallello Servidor (${info.endereco}).`);
      return { recebidas, faltavam: faltam.length, erros, servidor: info.endereco };
    })()
      .catch((e) => {
        if (avisarErro) throw e;
        console.warn('[parallello] Parallello Servidor:', e.message);
        return { recebidas: 0, erro: e.message };
      })
      .finally(() => { rodando = null; });
    return rodando;
  }

  /** Envia para o servidor as senhas guardadas neste computador (administrador). */
  async function enviarSenhas() {
    const token = await o.token();
    if (!token) throw new Error('Entre com um usuário da nuvem (o master "sem nuvem" não envia).');
    const info = await encontrar();
    const lista = (await o.conexoes.listar()).filter((p) => p.temSenha && p.autenticacao !== 'windows');
    if (!lista.length) throw new Error('Este computador não tem senha guardada em nenhuma conexão.');
    let enviadas = 0;
    const erros = [];
    for (const p of lista) {
      try {
        await chamar(info, '/guardar', { token, conexaoId: p.id, senha: await o.conexoes.senha(p.id) });
        enviadas += 1;
      } catch (e) {
        erros.push(`${p.nome}: ${e.message}`);
      }
    }
    return { enviadas, total: lista.length, erros, servidor: info.endereco };
  }

  // ---------- este computador como Parallello Servidor ----------
  const script = () => {
    const p = path.join(app.getAppPath(), 'out', 'servidor', 'parallello-servidor.js');
    const fora = p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return fs.existsSync(fora) ? fora : p;
  };
  async function estadoLocal() {
    try { return { ligado: true, ...(await obterInfo('127.0.0.1', 1200)) }; } catch { return { ligado: false }; }
  }
  /** Roda um script do PowerShell como administrador (o Windows pergunta). */
  function comoAdministrador(conteudo) {
    if (process.platform !== 'win32') throw new Error('O Parallello Servidor roda só no Windows.');
    const arq = path.join(os.tmpdir(), `parallello-servidor-${Date.now()}.ps1`);
    fs.writeFileSync(arq, '\ufeff' + conteudo, 'utf8');
    return new Promise((ok, falha) => {
      const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${arq}"'; exit $p.ExitCode`], { windowsHide: true });
      ps.on('error', falha);
      ps.on('exit', (codigo) => {
        try { fs.unlinkSync(arq); } catch { /* temporário */ }
        if (codigo === 0) ok(); else falha(new Error('Não foi possível (o Windows não deu permissão de administrador ou deu erro).'));
      });
    });
  }
  const aspas = (s) => String(s).replace(/'/g, "''");
  async function ligarAqui() {
    const exe = process.execPath, js = script();
    if (!fs.existsSync(js)) throw new Error('O Parallello Servidor não veio nesta versão do Parallello.');
    await comoAdministrador(`
$ErrorActionPreference = 'Stop'
$pasta = Join-Path $env:ProgramData 'Parallello Servidor'
New-Item -ItemType Directory -Force -Path $pasta | Out-Null
# pasta só para o Windows (SYSTEM) e administradores: as senhas ficam aqui
icacls $pasta /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
$cmd = Join-Path $pasta 'executar.cmd'
@"
@echo off
REM Parallello Servidor: liga de novo sozinho se parar (e quando o Parallello for atualizado)
set ELECTRON_RUN_AS_NODE=1
:loop
"${aspas(exe)}" "${aspas(js)}"
timeout /t 5 /nobreak >NUL
goto loop
"@ | Out-File -Encoding ascii $cmd
Unregister-ScheduledTask -TaskName '${NOME_TAREFA}' -Confirm:$false -ErrorAction SilentlyContinue
$acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c \`"$cmd\`"" -WorkingDirectory $pasta
$gatilho = New-ScheduledTaskTrigger -AtStartup
$conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName '${NOME_TAREFA}' -Action $acao -Trigger $gatilho -Principal $conta -Settings $ajustes -Description 'Entrega as senhas das conexões para o Parallello dos computadores da empresa.' | Out-Null
netsh advfirewall firewall delete rule name='Parallello Servidor' | Out-Null
netsh advfirewall firewall add rule name='Parallello Servidor' dir=in action=allow protocol=TCP localport=${PORTA} | Out-Null
netsh advfirewall firewall add rule name='Parallello Servidor' dir=in action=allow protocol=UDP localport=${PORTA + 1} | Out-Null
Start-ScheduledTask -TaskName '${NOME_TAREFA}'
exit 0
`);
    for (let i = 0; i < 20; i++) {
      const e = await estadoLocal();
      if (e.ligado) return e;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('A tarefa foi criada, mas o servidor não respondeu. Veja C:\\ProgramData\\Parallello Servidor\\servidor.log.');
  }
  async function desligarAqui() {
    await comoAdministrador(`
Stop-ScheduledTask -TaskName '${NOME_TAREFA}' -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName '${NOME_TAREFA}' -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*parallello-servidor.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
netsh advfirewall firewall delete rule name='Parallello Servidor' | Out-Null
exit 0
`);
    return estadoLocal();
  }

  async function estado() {
    const c = cfg();
    const [local, rede] = await Promise.all([estadoLocal(), encontrar().then((i) => ({ ok: true, ...i })).catch((e) => ({ ok: false, erro: e.message }))]);
    return { local, servidor: rede, endereco: c.endereco ?? '', windows: process.platform === 'win32' };
  }

  return {
    estado,
    completarSenhas,
    enviarSenhas,
    ligarAqui,
    desligarAqui,
    definirEndereco: (endereco) => salvarCfg({ endereco: String(endereco ?? '').trim(), ultimo: '' }),
    esquecer: () => salvarCfg({ endereco: '', ultimo: '', chaves: {} }),
  };
}
