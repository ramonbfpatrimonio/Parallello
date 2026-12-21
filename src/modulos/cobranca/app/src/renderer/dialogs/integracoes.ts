// Supervisão → E-mail (SMTP) e WhatsApp (API)
import type { ConfigEmail, ConfigWhatsApp, ProvedorWhats } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, faixaPassoAPasso, h, modal, selecao, toast } from '../ui.js';

const entrada = (valor = '', extra: Record<string, string> = {}) => {
  const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement;
  i.value = valor;
  return i;
};
const segredo = (tem: boolean, rotuloVazio = 'não informado') =>
  entrada('', { type: 'password', autocomplete: 'new-password', placeholder: tem ? '•••••••• (gravado; deixe em branco para manter)' : rotuloVazio });

// ---------------------------------------------------------------- E-MAIL
export async function integracaoEmail(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigEmail>('integ:email:ler'));
  if (!c) return;
  const m = modal('E-mail (SMTP)', { largura: '760px', classe: 'modal-integ' });

  const origem = selecao(['SMTP do ERP (como hoje)', 'SMTP próprio do sistema'], c.origem === 'SISTEMA' ? 'SMTP próprio do sistema' : 'SMTP do ERP (como hoje)');
  const servidor = entrada(c.servidor, { placeholder: 'smtp.gmail.com' });
  const porta = entrada(String(c.porta || 587), { style: 'width:90px' });
  const seguranca = selecao(['SSL (porta 465)', 'STARTTLS (porta 587)', 'Nenhuma (porta 25, rede interna)'],
    c.seguranca === 'SSL' ? 'SSL (porta 465)' : c.seguranca === 'NENHUMA' ? 'Nenhuma (porta 25, rede interna)' : 'STARTTLS (porta 587)');
  const usuario = entrada(c.usuario, { placeholder: 'cobranca@suaempresa.com.br', autocomplete: 'off' });
  const senha = segredo(c.temSenha);
  const nome = entrada(c.remetenteNome, { placeholder: 'Financeiro - Sua Empresa' });
  const remetente = entrada(c.remetenteEmail, { placeholder: 'em branco = o próprio usuário' });
  const responder = entrada(c.responderPara, { placeholder: 'opcional' });
  const bcc = entrada(c.copiaOculta, { placeholder: 'opcional, separe por vírgula' });
  const validar = h('input', { type: 'checkbox' }) as HTMLInputElement;
  validar.checked = c.validarCertificado;
  const destino = entrada('', { placeholder: 'seu e-mail para receber o teste' });

  seguranca.addEventListener('change', () => {
    if (seguranca.value.startsWith('SSL')) porta.value = '465';
    else if (seguranca.value.startsWith('STARTTLS')) porta.value = '587';
    else porta.value = '25';
  });
  const blocoProprio = h('div', { class: 'integ-bloco' },
    h('div', { class: 'integ-linha' }, campo('Servidor SMTP', servidor), campo('Porta', porta), campo('Segurança', seguranca)),
    h('div', { class: 'integ-linha' }, campo('Usuário', usuario), campo('Senha', senha, 'Gmail e Office 365: use uma "senha de app", não a senha normal.')),
    h('div', { class: 'integ-linha' }, campo('Nome do remetente', nome), campo('E-mail do remetente', remetente)),
    h('div', { class: 'integ-linha' }, campo('Responder para', responder), campo('Cópia oculta (BCC)', bcc, 'Recebe uma cópia de cada e-mail de cobrança.')),
    h('label', { class: 'integ-check' }, validar, ' Validar o certificado do servidor (desmarque só para servidor interno com certificado próprio)'),
    h('div', { class: 'integ-teste' }, campo('Testar', destino),
      h('button', { class: 'btn', onclick: () => void salvarETestar(true) }, 'Testar conexão'),
      h('button', { class: 'btn', onclick: () => void salvarETestar(false) }, 'Enviar e-mail de teste')));
  const mostrar = () => { blocoProprio.hidden = !origem.value.startsWith('SMTP próprio'); };
  origem.addEventListener('change', mostrar);

  const dados = (): ConfigEmail => ({
    origem: origem.value.startsWith('SMTP próprio') ? 'SISTEMA' : 'ERP',
    servidor: servidor.value.trim(), porta: parseInt(porta.value, 10) || 0,
    seguranca: seguranca.value.startsWith('SSL') ? 'SSL' : seguranca.value.startsWith('STARTTLS') ? 'STARTTLS' : 'NENHUMA',
    usuario: usuario.value.trim(), temSenha: c.temSenha,
    remetenteNome: nome.value.trim(), remetenteEmail: remetente.value.trim(), responderPara: responder.value.trim(), copiaOculta: bcc.value.trim(),
    validarCertificado: validar.checked,
  });
  const salvar = async () => {
    const r = await comEspera(() => chamar<string>('integ:email:salvar', dados(), { senha: senha.value }), 'Salvando...');
    if (r) { if (senha.value) { c.temSenha = true; senha.value = ''; senha.placeholder = '•••••••• (gravado; deixe em branco para manter)'; } }
    return r;
  };
  async function salvarETestar(soConexao: boolean) {
    if (!soConexao && !destino.value.trim()) { toast('Informe o e-mail que vai receber o teste.', 'erro'); destino.focus(); return; }
    if (!(await salvar())) return;
    const r = await comEspera(() => chamar<string>('integ:email:testar', soConexao ? '' : destino.value.trim()), 'Testando o servidor...');
    if (r) toast(r, 'ok', 8000);
  }

  m.corpo.append(
    faixaPassoAPasso('E-mail (SMTP)', 'Custo: grátis, com o e-mail que a empresa já tem.'),
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Todos os e-mails de cobrança (título, todos os vencidos e alerta de 7 dias) saem por este servidor. A senha fica gravada cifrada no servidor e não aparece de volta na tela.'),
    campo('Enviar e-mails usando', origem), blocoProprio);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => { const r = await salvar(); if (r) { toast(r, 'ok'); m.fechar(); } } }, 'Salvar'));
  mostrar();
}

// ---------------------------------------------------------------- WHATSAPP
const PROVEDORES: Record<ProvedorWhats, string> = {
  META: 'Meta (WhatsApp Business Cloud API oficial)',
  EVOLUTION: 'Evolution API',
  ZAPI: 'Z-API',
  WEBHOOK: 'Webhook genérico (n8n, Make, sistema próprio)',
};

export async function integracaoWhatsApp(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigWhatsApp>('integ:whats:ler'));
  if (!c) return;
  const m = modal('WhatsApp (API)', { largura: '780px', classe: 'modal-integ' });

  const modo = selecao(['Abrir o WhatsApp no computador do operador (como hoje)', 'Enviar direto pela API'],
    c.modo === 'API' ? 'Enviar direto pela API' : 'Abrir o WhatsApp no computador do operador (como hoje)');
  const provedor = selecao(Object.values(PROVEDORES), PROVEDORES[c.provedor]);
  const url = entrada(c.url, { placeholder: 'https://' });
  const instancia = entrada(c.instancia);
  const token = segredo(c.temToken);
  const clientToken = segredo(c.temClientToken, 'opcional');
  const phoneId = entrada(c.phoneNumberId, { placeholder: 'ex.: 106540352242922' });
  const versao = entrada(c.versaoGraph || 'v23.0', { style: 'width:90px' });
  const metaTipo = selecao(['Texto livre (só dentro de 24 h da última mensagem do cliente)', 'Template aprovado (pode iniciar a conversa)'],
    c.metaTipo === 'TEMPLATE' ? 'Template aprovado (pode iniciar a conversa)' : 'Texto livre (só dentro de 24 h da última mensagem do cliente)');
  const template = entrada(c.template, { placeholder: 'ex.: aviso_cobranca' });
  const idioma = entrada(c.idioma || 'pt_BR', { style: 'width:90px' });
  const parametros = entrada(c.parametros, { placeholder: 'ex.: nome,valor,qtd' });
  const telTeste = entrada('', { placeholder: '5592999999999' });

  const lin = (...x: HTMLElement[]) => h('div', { class: 'integ-linha' }, ...x);
  const cUrl = campo('URL', url), cInst = campo('Instância', instancia), cTok = campo('Token', token), cCli = campo('Client-Token (segurança da conta)', clientToken);
  const cPhone = campo('Phone Number ID', phoneId), cVer = campo('Versão da API', versao), cTipo = campo('Tipo de envio', metaTipo);
  const cTpl = campo('Nome do template', template), cIdi = campo('Idioma', idioma),
    cPar = campo('Variáveis do template, na ordem {{1}}, {{2}}…', parametros, 'Use: nome, valor, qtd, vencimento, empresa ou mensagem.');
  const dica = h('div', { class: 'integ-dica' });
  const blocoApi = h('div', { class: 'integ-bloco' },
    campo('Provedor', provedor), dica,
    lin(cUrl, cInst), lin(cTok, cCli), lin(cPhone, cVer), cTipo, lin(cTpl, cIdi), cPar,
    h('div', { class: 'integ-teste' }, campo('Telefone para teste (com DDI e DDD)', telTeste),
      h('button', { class: 'btn btn-whats', onclick: () => void testar() }, 'Salvar e enviar teste')));

  const prov = (): ProvedorWhats => (Object.entries(PROVEDORES).find(([, v]) => v === provedor.value)?.[0] ?? 'META') as ProvedorWhats;
  const ajustar = () => {
    blocoApi.hidden = !modo.value.startsWith('Enviar direto');
    const p = prov();
    const mostrar = (el: HTMLElement, sim: boolean) => { el.hidden = !sim; };
    mostrar(cUrl, p === 'EVOLUTION' || p === 'WEBHOOK');
    mostrar(cInst, p === 'EVOLUTION' || p === 'ZAPI');
    mostrar(cCli, p === 'ZAPI');
    [cPhone, cVer, cTipo].forEach((x) => mostrar(x, p === 'META'));
    const tpl = p === 'META' && metaTipo.value.startsWith('Template');
    [cTpl, cIdi, cPar].forEach((x) => mostrar(x, tpl));
    const rot = (el: HTMLElement, txt: string) => { const r = el.querySelector('.rotulo'); if (r) r.textContent = txt; };
    rot(cTok,
      p === 'META' ? 'Token de acesso (permanente, do usuário do sistema)' : p === 'EVOLUTION' ? 'apikey da instância' : p === 'ZAPI' ? 'Token da instância' : 'Token (enviado como Bearer, opcional)');
    rot(cInst, p === 'ZAPI' ? 'ID da instância' : 'Nome da instância');
    rot(cUrl, p === 'WEBHOOK' ? 'URL que recebe o POST' : 'Endereço do servidor Evolution');
    const gravado = c.tokensGravados.includes(p);
    token.placeholder = gravado ? '•••••••• (gravado; deixe em branco para manter)' : (p === 'WEBHOOK' ? 'opcional' : 'não informado');
    dica.textContent = {
      META: 'API oficial e mais estável. Precisa de conta no Meta Business com o número verificado. Para iniciar conversa com o cliente, a Meta exige um template aprovado; texto livre só funciona até 24 h depois de o cliente mandar mensagem. A Meta cobra por conversa.',
      EVOLUTION: 'Servidor próprio (gratuito) que conecta um número lendo o QR Code. Simples de usar, mas não é oficial: o número pode ser bloqueado se enviar muitas mensagens para quem não tem o número salvo.',
      ZAPI: 'Serviço brasileiro pago que conecta um número pelo QR Code. Fácil de configurar; mesmo cuidado da Evolution com bloqueio do número.',
      WEBHOOK: 'O sistema faz um POST com { telefone, mensagem, cliente, valor, titulos } na URL informada. Útil para n8n, Make ou um serviço da própria empresa.',
    }[p];
  };
  [modo, provedor, metaTipo].forEach((x) => x.addEventListener('change', ajustar));

  const dados = (): ConfigWhatsApp => ({
    modo: modo.value.startsWith('Enviar direto') ? 'API' : 'LINK', provedor: prov(),
    url: url.value.trim(), instancia: instancia.value.trim(), temToken: c.temToken, temClientToken: c.temClientToken, tokensGravados: c.tokensGravados,
    phoneNumberId: phoneId.value.trim(), versaoGraph: versao.value.trim() || 'v23.0',
    metaTipo: metaTipo.value.startsWith('Template') ? 'TEMPLATE' : 'TEXTO', template: template.value.trim(), idioma: idioma.value.trim() || 'pt_BR',
    parametros: parametros.value.trim(), webhook: c.webhook,
  });
  const salvar = async () => {
    const r = await comEspera(() => chamar<string>('integ:whats:salvar', dados(), { token: token.value, clientToken: clientToken.value }), 'Salvando...');
    if (r) {
      if (token.value) { c.temToken = true; if (!c.tokensGravados.includes(prov())) c.tokensGravados.push(prov()); token.value = ''; token.placeholder = '•••••••• (gravado; deixe em branco para manter)'; }
      if (clientToken.value) { c.temClientToken = true; clientToken.value = ''; clientToken.placeholder = '•••••••• (gravado; deixe em branco para manter)'; }
    }
    return r;
  };
  async function testar() {
    if (telTeste.value.replace(/\D/g, '').length < 12) { toast('Informe o telefone de teste com DDI e DDD (ex.: 5592999999999).', 'erro'); telTeste.focus(); return; }
    if (!(await salvar())) return;
    const r = await comEspera(() => chamar<string>('integ:whats:testar', telTeste.value), 'Enviando mensagem de teste...');
    if (r) toast(r, 'ok', 8000);
  }

  const urlWebhook = `${location.origin}${c.webhook}`;
  const campoUrl = entrada(urlWebhook, { readonly: 'true' });
  const blocoWebhook = h('div', { class: 'integ-bloco' },
    h('div', { class: 'ac-tit', style: 'margin-top:0' }, 'Receber as respostas dos clientes'),
    h('p', { class: 'ajuda', style: 'margin-top:0' },
      'Cadastre este endereço como webhook no provedor (Meta: Webhooks → URL de callback, com o mesmo código final como "token de verificação"; Evolution: Webhook → evento MESSAGES_UPSERT; Z-API: "Ao receber"). '
      + 'A API precisa enxergar este computador: na rede interna (Evolution instalada aqui) funciona como está; para Meta e Z-API, que ficam na internet, é preciso um endereço público com HTTPS (ex.: Cloudflare Tunnel ou redirecionamento de porta no roteador) trocando o começo do endereço.'),
    h('div', { class: 'integ-teste' }, campo('Endereço do webhook', campoUrl),
      h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(campoUrl.value); toast('Endereço copiado.', 'ok'); } catch { campoUrl.select(); } } }, 'Copiar')));
  blocoApi.append(blocoWebhook);
  m.corpo.append(
    faixaPassoAPasso('WhatsApp (API)', 'Meta: R$ 0,035 por lembrete · Z-API: cerca de R$ 97/mês · Evolution: grátis + servidor.'),
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Com a API ligada, o botão WhatsApp do operador envia a mensagem direto, sem abrir o aplicativo, e o envio fica no histórico. Os tokens ficam gravados cifrados no servidor.'),
    campo('Como enviar', modo), blocoApi);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => { const r = await salvar(); if (r) { toast(r, 'ok'); m.fechar(); } } }, 'Salvar'));
  ajustar();
}
