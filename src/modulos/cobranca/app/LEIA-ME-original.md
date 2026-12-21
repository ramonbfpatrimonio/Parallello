# Cobrança — versão web

O sistema roda em **um computador da empresa**, que funciona como servidor. Os operadores e supervisores entram pelo navegador (Chrome ou Edge), sem instalar nada.

- **Atualizar**: só no servidor. Todo mundo usa a versão nova assim que recarregar a página (F5).
- **Senha do SQL Server**: fica só no servidor, criptografada em `dados\config.json`.
- **Banco**: o mesmo SQL Server do ERP, com as mesmas tabelas da versão desktop.

## Requisitos (só no servidor)

- Windows com [Node.js](https://nodejs.org) 20 ou mais novo (versão LTS)
- Acesso de rede ao SQL Server do ERP
- O computador precisa ficar ligado no horário de trabalho

## Primeira instalação no servidor

Abra o **cmd** na pasta do sistema e rode:

```
cd /d C:\RUPTURA\cobranca-web
npm install
npm run build
iniciar.bat
```

A janela mostra os endereços de acesso, por exemplo:

```
Neste computador:  http://localhost:3000
Na rede:           http://192.168.0.50:3000
```

1. No próprio servidor, abra **http://localhost:3000** e informe o servidor do banco (instância, banco, usuário e senha).
2. Entre com o usuário padrão **SUPERVISOR** e a senha **pa** (ele é criado sozinho e não pode ser excluído). Troque a senha em seguida.
3. Nos outros computadores, abra o endereço **"Na rede"** e crie um atalho na área de trabalho.

### Ligar sozinho e liberar a rede

Clique com o botão direito em **`instalar-inicio-automatico.bat`** → **Executar como administrador**. Ele faz duas coisas:

- libera a porta 3000 no firewall do Windows, para os outros computadores acessarem;
- cria uma tarefa agendada que liga o sistema quando o computador inicia, mesmo sem ninguém logado.

Para ligar na hora, sem reiniciar: `schtasks /Run /TN "Cobranca Web"`.
Para parar: `schtasks /End /TN "Cobranca Web"`.

## Programa de desktop (Electron) — versão 2.2.0

| Comando | O que faz |
|---|---|
| `npm run app` | compila e abre o programa (janela própria, sem navegador) |
| `npm run dist` | compila e gera o instalador em `instalador\Cobranca-Setup-<versão>.exe` |

O `npm run dist` usa o Electron que já está em `node_modules\electron\dist` (`electronDist`), então não baixa o Electron do GitHub de novo (evita o erro 504). Os dados continuam no SQL Server do ERP (tabelas `Cob_*`) e a configuração do banco em `C:\ProgramData\Cobranca`.

Novidades de tela nesta versão: mostrar senha e aviso de Caps Lock no login; "Meu mês" recolhível no painel do operador; ícones nos grupos do menu da supervisão; contador da observação em vermelho enquanto faltam caracteres; acabamento de botões e campos.

## Dia a dia do desenvolvimento

```
npm run dev
```

Esse comando compila e sobe o servidor. Depois de mudar o código, pare com **Ctrl+C**, rode `npm run dev` de novo e aperte **F5** no navegador. O **F12** abre o DevTools, com os erros na aba Console.

| Comando | O que faz |
|---|---|
| `npm run dev` | compila e liga o servidor |
| `npm run build` | só compila |
| `npm start` | liga o servidor (já compilado) |
| `npm test` | testes das regras de negócio |

Para usar outra porta: `set PORTA=3001` antes do `npm start` (e ajuste a regra do firewall).

## Atualizar a versão em produção

1. Copie os arquivos novos para a pasta do servidor.
2. `npm install` (só se mudou o `package.json`) e `npm run build`.
3. Reinicie o servidor: `schtasks /End /TN "Cobranca Web"` e depois `schtasks /Run /TN "Cobranca Web"`.
4. Os usuários apertam **F5**. Quem estava logado precisa entrar de novo.

## O que mudou em relação à versão desktop (Electron)

| Antes (desktop) | Agora (web) |
|---|---|
| Instalador em cada máquina | Navegador, sem instalar |
| Senha do banco em cada máquina | Senha do banco só no servidor (`dados\`) |
| Importar planilha: escolhia o caminho no disco | Envia o arquivo pelo navegador |
| WhatsApp aberto pelo programa | O navegador abre o WhatsApp Desktop do operador (na primeira vez o Chrome pergunta se pode abrir: marque "Sempre permitir") |
| Distribuição automática "HORARIO" rodava na máquina do supervisor logado | Roda no servidor, mesmo sem ninguém logado |
| "Online agora": nome do computador | Endereço IP de quem está usando |
| 3 senhas erradas fechavam o programa | 3 senhas erradas bloqueiam o usuário por 5 minutos |
| Configuração em `%APPDATA%\Cobrança` | Configuração em `dados\` dentro da pasta do sistema |

A escolha de colunas e o último usuário ficam salvos em cada navegador.

**Segurança:**
- Depois do primeiro uso, só um supervisor troca o servidor do banco.
- Se o banco estiver fora do ar, a troca só pode ser feita no próprio servidor (`http://localhost:3000`).
- A pasta `dados\` guarda a senha do banco e a chave dela. Não compartilhe essa pasta na rede.
- O acesso é por HTTP, sem cadeado, e deve ficar só na rede interna. Não abra a porta 3000 para a internet.

## Estrutura

```
src/main/            servidor (Node)
  servidor.ts        HTTP: telas, /api/<canal>, upload, /eventos
  canais.ts          funções que as telas chamam
  eventos.ts         avisos em tempo real para as telas
  core/              regras de negócio puras
  services/          acesso ao banco por assunto
  config.ts          configuração do banco (dados\config.json)
src/renderer/        telas (TypeScript sem framework)
sql/001_tabelas.sql  script das tabelas (opcional)
tests/               testes das regras
```

## HTTPS (opcional)

Para o sistema atender também em `https://`, crie a pasta `dados\https` e coloque nela **um** destes conjuntos:

- `certificado.pfx` (ou `.p12`) e, se ele tiver senha, um arquivo `senha.txt` só com a senha; ou
- `certificado.pem` (ou `.crt`) e `chave.pem` (ou `.key`).

Reinicie o serviço (`parar.bat` e `ligar.bat`). O endereço com HTTPS usa a porta 3443 (mude com a variável `PORTA_HTTPS`). O `http://` na porta 3000 continua funcionando na rede interna.

Para o link de autoatendimento e o WhatsApp receberem respostas pela internet, o caminho mais simples continua sendo o Cloudflare Tunnel, que já entrega HTTPS sem precisar de certificado no servidor.
