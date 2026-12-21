// PIX dinâmico e link de autoatendimento: configuração (supervisão), geração pelo operador e lista de recebidos.
import type { ClientePainel, CobrancaPix, ConfigPix, ConfigPortal, LinhaPix } from '../../shared/types.js';
import { chamar, enviarArquivo } from '../api.js';
import { baixarCsv, campo, comEspera, docTela, faixaPassoAPasso, h, inteiro, limpar, modal, moeda, perguntar, selecao, tabela, toast } from '../ui.js';
import { abrirHistorico } from './historico.js';
import { abrirWhatsApp } from './whatsapp.js';

const ent = (v: string, extra: Record<string, string> = {}) => { const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement; i.value = v; return i; };
const chk = (v: boolean, rot: string) => { const i = h('input', { type: 'checkbox' }) as HTMLInputElement; i.checked = v; return { i, el: h('label', { class: 'auto-liga' }, i, h('span', null, rot)) }; };
const copiar = async (texto: string, ok = 'Copiado.') => { try { await navigator.clipboard.writeText(texto); toast(ok, 'ok'); } catch { void perguntar('Não deu para copiar sozinho. Selecione o texto abaixo e aperte Ctrl+C:', 'Copiar', texto); } };

// ---------------------------------------------------------------- configuração
export async function configPixPortal(): Promise<void> {
  const r = await comEspera(() => Promise.all([chamar<ConfigPix>('pix:config'), chamar<ConfigPortal>('portal:config'),
    chamar<Record<string, { nome: string; urlApi: string; urlToken: string; escopo: string; cabecalho?: string; parametro?: string }>>('pix:bancos')]));
  if (!r) return;
  const [c, p, bancos] = r;
  const m = modal('PIX e link de autoatendimento', { largura: 'min(1000px, 97vw)', classe: 'modal-auto' });

  // ---- PIX
  const ativo = chk(c.ativo, 'Gerar PIX dinâmico pela API do banco (confirma o pagamento sozinho)');
  const banco = selecao(Object.values(bancos).map((b) => b.nome), bancos[c.banco]?.nome ?? bancos.OUTRO.nome);
  const urlApi = ent(c.urlApi), urlToken = ent(c.urlToken), escopo = ent(c.escopo, { placeholder: 'ex.: cob.write cob.read pix.read' });
  const clientId = ent(c.clientId, { autocomplete: 'off' });
  const secret = ent('', { type: 'password', autocomplete: 'new-password', placeholder: c.temSecret ? '•••••••• (gravado; deixe em branco para manter)' : 'não informado' });
  const senhaCert = ent('', { type: 'password', autocomplete: 'new-password', placeholder: c.temSenhaCertificado ? '•••••••• (gravada)' : 'em branco se o certificado não tem senha' });
  const chave = ent(c.chave, { placeholder: 'CNPJ, e-mail, telefone ou chave aleatória' });
  const validade = ent(String(c.expiracaoHoras), { type: 'number', min: '1', style: 'width:90px' });
  const consulta = ent(String(c.consultaMinutos), { type: 'number', min: '1', style: 'width:90px' });
  const cabN = ent(c.cabecalhoNome, { placeholder: 'opcional' }), cabV = ent(c.cabecalhoValor);
  const parN = ent(c.parametroNome, { placeholder: 'opcional' }), parV = ent(c.parametroValor);
  const infoCert = h('span', { class: 'cinza' }, c.temCertificado ? c.certificadoInfo : 'nenhum certificado enviado');
  const arquivo = h('input', { type: 'file', accept: '.p12,.pfx', style: 'display:none' }) as HTMLInputElement;
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files?.[0];
    if (!f) return;
    const res = await comEspera(() => enviarArquivo<string>('certificado', f), 'Enviando o certificado...');
    if (res) { toast(res, 'ok'); infoCert.textContent = `${f.name} enviado agora`; c.temCertificado = true; }
    arquivo.value = '';
  });
  banco.addEventListener('change', () => {
    const k = Object.entries(bancos).find(([, b]) => b.nome === banco.value)?.[0] ?? 'OUTRO';
    const b = bancos[k];
    if (k !== 'OUTRO') { urlApi.value = b.urlApi; urlToken.value = b.urlToken; escopo.value = b.escopo; cabN.value = b.cabecalho ?? ''; parN.value = b.parametro ?? ''; }
  });
  const dadosPix = (): ConfigPix => ({
    ...c, ativo: ativo.i.checked, banco: Object.entries(bancos).find(([, b]) => b.nome === banco.value)?.[0] ?? 'OUTRO',
    urlApi: urlApi.value.trim(), urlToken: urlToken.value.trim(), escopo: escopo.value.trim(), clientId: clientId.value.trim(), chave: chave.value.trim(),
    expiracaoHoras: parseInt(validade.value, 10) || 72, consultaMinutos: parseInt(consulta.value, 10) || 3,
    cabecalhoNome: cabN.value.trim(), cabecalhoValor: cabV.value.trim(), parametroNome: parN.value.trim(), parametroValor: parV.value.trim(),
  });
  const salvarPix = async () => {
    const res = await comEspera(() => chamar<string>('pix:salvar', dadosPix(), { secret: secret.value, senhaCert: senhaCert.value }), 'Salvando...');
    if (res) { secret.value = ''; senhaCert.value = ''; }
    return res;
  };

  // ---- portal
  const pAtivo = chk(p.ativo, 'Enviar um link para o cliente pagar ou negociar sozinho ({link} nas mensagens)');
  const pEnd = ent(p.enderecoPublico, { placeholder: 'https://cobranca.suaempresa.com.br' });
  const pVal = ent(String(p.validadeDias), { type: 'number', min: '1', style: 'width:90px' });
  const pAc = chk(p.permitirAcordo, 'Permitir que o cliente feche um parcelamento pelo link');
  const pMax = ent(String(p.maxParcelas), { type: 'number', min: '1', max: '24', style: 'width:90px' });
  const pDJ = ent(String(p.descJuros), { type: 'number', min: '0', max: '100', style: 'width:90px' });
  const pDM = ent(String(p.descMulta), { type: 'number', min: '0', max: '100', style: 'width:90px' });
  const pEnt = ent(String(p.entradaMinimaPerc), { type: 'number', min: '0', max: '100', style: 'width:90px' });
  const pMsg = ent(p.mensagem);
  const dadosPortal = (): ConfigPortal => ({
    ativo: pAtivo.i.checked, enderecoPublico: pEnd.value.trim(), validadeDias: parseInt(pVal.value, 10) || 30, permitirAcordo: pAc.i.checked,
    maxParcelas: parseInt(pMax.value, 10) || 3, descJuros: Number(pDJ.value) || 0, descMulta: Number(pDM.value) || 0, entradaMinimaPerc: Number(pEnt.value) || 0, mensagem: pMsg.value.trim(),
  });

  const secao = (titulo: string, desc: string, ...corpo: HTMLElement[]) => h('section', { class: 'auto-sec' }, h('h3', null, titulo), h('p', { class: 'ajuda' }, desc), ...corpo);
  const lin = (...x: HTMLElement[]) => h('div', { class: 'integ-linha' }, ...x);
  m.corpo.append(
    faixaPassoAPasso('PIX e link de autoatendimento', 'Custo: tarifa de PIX recebido do seu banco (varia por banco).'),
    secao('PIX dinâmico (API Pix do banco)',
      'Cada cobrança vira um PIX com valor e identificação próprios. O sistema pergunta ao banco de tempos em tempos se foi pago, avisa a equipe, registra no histórico e para de cobrar aquele título. Para ligar, peça ao seu banco o acesso à "API Pix" (Client ID, Client Secret e certificado .p12).',
      ativo.el, lin(campo('Banco', banco), campo('Chave PIX que recebe', chave)),
      lin(campo('URL da API', urlApi), campo('URL do token', urlToken)),
      lin(campo('Client ID', clientId), campo('Client Secret', secret)),
      lin(campo('Escopo', escopo, 'O banco informa. Na Efí pode ficar vazio.'), campo('Senha do certificado', senhaCert)),
      h('div', { class: 'integ-teste' }, h('span', null, 'Certificado: ', infoCert), h('button', { class: 'btn', onclick: () => arquivo.click() }, 'Enviar certificado (.p12)'), arquivo),
      lin(campo('Validade do PIX (horas)', validade), campo('Consultar pagamentos a cada (minutos)', consulta)),
      h('details', { class: 'pix-avancado' }, h('summary', null, 'Avançado (cabeçalho ou parâmetro que alguns bancos pedem)'),
        lin(campo('Cabeçalho extra (nome)', cabN, 'Inter: x-conta-corrente'), campo('Valor', cabV)),
        lin(campo('Parâmetro na URL (nome)', parN, 'Banco do Brasil: gw-dev-app-key'), campo('Valor', parV))),
      h('div', { class: 'auto-botoes' },
        h('button', { class: 'btn', onclick: async () => { if (await salvarPix()) { const t = await comEspera(() => chamar<string>('pix:testar'), 'Conectando ao banco...'); if (t) toast(t, 'ok', 8000); } } }, 'Salvar e testar a conexão'),
        h('button', { class: 'btn', onclick: async () => { const t = await comEspera(() => chamar<string>('pix:conferirAgora'), 'Consultando o banco...'); if (t) toast(t, 'ok', 8000); } }, 'Consultar pagamentos agora'))),
    secao('Link de autoatendimento',
      'O cliente abre o link no celular, vê os títulos em aberto, paga por PIX, faz um parcelamento dentro dos limites abaixo ou manda uma mensagem. Para o link abrir fora da empresa, o sistema precisa de um endereço público com HTTPS (por exemplo, Cloudflare Tunnel ou redirecionamento de porta no roteador).',
      pAtivo.el, lin(campo('Endereço público do sistema', pEnd), campo('Validade do link (dias)', pVal)),
      pAc.el, h('div', { class: 'auto-linha' }, campo('Máximo de parcelas', pMax), campo('Desconto nos juros (%)', pDJ), campo('Desconto na multa (%)', pDM), campo('Entrada mínima (%)', pEnt)),
      campo('Mensagem de boas-vindas', pMsg)));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const a = await salvarPix(); if (!a) return;
      const b = await comEspera(() => chamar<string>('portal:salvar', dadosPortal()), 'Salvando...'); if (!b) return;
      toast(`${a} ${b}`, 'ok', 7000); m.fechar();
    } }, 'Salvar'));
}

// ---------------------------------------------------------------- operador
/** Um clique: gera o PIX e já abre o WhatsApp com a mensagem pronta (usado no registro da cobrança). */
export async function pixNoWhatsApp(cli: ClientePainel, documentos: string[], aoEnviar?: (valor: number) => void): Promise<void> {
  const p = await comEspera(() => chamar<CobrancaPix>('pix:gerar', cli, documentos), 'Gerando o PIX...');
  if (!p) return;
  const docs = (documentos.length ? cli.titulos.filter((t) => documentos.includes(t.documento)) : cli.titulos).map((t) => docTela(t.documento));
  const texto = `Olá, ${cli.nome}! Segue o PIX para pagamento de ${moeda(p.valor)} (${docs.join(', ')}).\n\nPIX copia e cola:\n${p.copiaECola}\n\nÉ só abrir o app do banco, escolher PIX "copia e cola" e colar o código.`;
  if (p.aviso) toast(p.aviso, 'info', 6000);
  await abrirWhatsApp(cli, documentos, texto, () => aoEnviar?.(p.valor));
}

export async function gerarPix(cli: ClientePainel, documentos: string[]): Promise<void> {
  const p = await comEspera(() => chamar<CobrancaPix>('pix:gerar', cli, documentos), 'Gerando o PIX...');
  if (!p) return;
  const m = modal(`PIX · ${cli.nome}`, { largura: '560px' });
  const docs = (documentos.length ? cli.titulos.filter((t) => documentos.includes(t.documento)) : cli.titulos).map((t) => docTela(t.documento));
  m.corpo.append(
    p.aviso ? h('div', { class: 'auto-aviso' }, p.aviso) : h('span'),
    h('div', { class: 'pix-qr' },
      h('div', { class: 'pix-valor' }, moeda(p.valor)),
      h('img', { src: p.qrCode, alt: 'QR Code do PIX', width: '240', height: '240' }),
      h('div', { class: 'cinza' }, `${docs.length} título(s): ${docs.join(', ')}${p.expiraEm ? ` · vale até ${p.expiraEm}` : ''}`)),
    campo('PIX copia e cola', h('textarea', { class: 'campo mono', rows: 4, readonly: true }, p.copiaECola)));
  const texto = `Olá, ${cli.nome}! Segue o PIX para pagamento de ${moeda(p.valor)} (${docs.join(', ')}).\n\nPIX copia e cola:\n${p.copiaECola}\n\nÉ só abrir o app do banco, escolher PIX "copia e cola" e colar o código.`;
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => void copiar(p.copiaECola, 'Código PIX copiado.') }, 'Copiar código'),
    h('button', { class: 'btn btn-whats', onclick: () => { m.fechar(); void abrirWhatsApp(cli, documentos, texto); } }, 'Enviar no WhatsApp'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}

export async function linkCliente(cli: ClientePainel): Promise<void> {
  const l = await comEspera(() => chamar<string>('portal:link', cli.codigo));
  if (l) await copiar(l, 'Link de autoatendimento copiado. Cole no WhatsApp ou no e-mail do cliente.');
}

// ---------------------------------------------------------------- supervisão
export async function telaPixRecebidos(): Promise<void> {
  let lista = await comEspera(() => chamar<LinhaPix[]>('pix:listar', 30), 'Buscando os PIX...');
  if (!lista) return;
  const m = modal('PIX gerados e recebidos · últimos 30 dias', { largura: 'min(1250px, 97vw)' });
  let filtro = 'BAIXA';
  const chips = h('div', { class: 'hg-operadores' });
  const area = h('div', { class: 'rolagem hg-tabela', style: 'max-height:60vh' });
  const info = h('div', { class: 'total-linha' });
  const grupos: [string, string, (x: LinhaPix) => boolean][] = [
    ['BAIXA', 'Pagos, falta baixar no ERP', (x) => x.status === 'PAGA' && x.docsAbertos > 0],
    ['PAGA', 'Todos os pagos', (x) => x.status === 'PAGA'],
    ['ATIVA', 'Aguardando pagamento', (x) => x.status === 'ATIVA'],
    ['EXPIRADA', 'Expirados', (x) => x.status === 'EXPIRADA'],
    ['', 'Todos', () => true],
  ];
  const desenhar = () => {
    const ls = lista ?? [];
    limpar(chips).append(...grupos.map(([k, rot, f]) => h('button', { class: `chip${filtro === k ? ' ativo' : ''}${k === 'BAIXA' && ls.some(f) ? ' chip-alerta' : ''}`, onclick: () => { filtro = k; desenhar(); } },
      rot, h('span', { class: 'chip-num' }, inteiro(ls.filter(f).length)))));
    const f = grupos.find(([k]) => k === filtro)![2];
    const v = ls.filter(f);
    limpar(area).append(v.length ? tabela<LinhaPix>([
      { titulo: 'Gerado em', valor: (x) => x.criadoEm },
      { titulo: 'Cliente', classe: 'cli', valor: (x) => h('a', { class: 'link-discreto', onclick: () => void abrirHistorico(x.codigo, x.cliente) }, `${x.codigo} - ${x.cliente}`) },
      { titulo: 'Títulos', valor: (x) => x.documentos.map(docTela).join(', ') },
      { titulo: 'Valor', valor: (x) => moeda(x.valor), classe: 'd' },
      { titulo: 'Por', valor: (x) => (x.origem === 'PORTAL' ? 'Cliente (link)' : x.usuario) },
      { titulo: 'Situação', classe: 'c', valor: (x) => h('span', { class: `status ${x.status === 'PAGA' ? 'st-ok' : x.status === 'ATIVA' ? 'st-pendente' : ''}` }, x.status === 'PAGA' ? 'Pago' : x.status === 'ATIVA' ? 'Aguardando' : x.status === 'EXPIRADA' ? 'Expirado' : x.status) },
      { titulo: 'Pago em', valor: (x) => (x.pagoEm ? `${x.pagoEm}${x.pagador ? ` · ${x.pagador}` : ''}` : '-') },
      { titulo: 'Baixa no ERP', classe: 'c', valor: (x) => (x.status !== 'PAGA' ? '-' : x.docsAbertos ? h('span', { class: 'status st-erro' }, `falta (${x.docsAbertos})`) : h('span', { class: 'status st-ok' }, 'feita')) },
    ], v) : h('div', { class: 'vazio' }, 'Nada aqui.'));
    info.textContent = `${inteiro(v.length)} PIX · ${moeda(v.reduce((a, x) => a + (x.status === 'PAGA' ? x.valorPago : x.valor), 0))}`;
  };
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' }, 'O sistema confirma o pagamento com o banco e para de cobrar o título, mas a baixa no contas a receber continua sendo feita no ERP. Use "Pagos, falta baixar no ERP" como lista de trabalho do financeiro.'), chips, area, info);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => baixarCsv('pix.csv', ['Gerado em', 'Código', 'Cliente', 'Títulos', 'Valor', 'Situação', 'Pago em', 'Valor pago', 'Pagador', 'Títulos em aberto no ERP'],
      (lista ?? []).map((x) => [x.criadoEm, x.codigo, x.cliente, x.documentos.join(' '), x.valor.toFixed(2).replace('.', ','), x.status, x.pagoEm, x.valorPago.toFixed(2).replace('.', ','), x.pagador, x.docsAbertos])) }, 'Exportar CSV'),
    h('button', { class: 'btn', onclick: async () => { const t = await comEspera(() => chamar<string>('pix:conferirAgora'), 'Consultando o banco...'); if (t) toast(t, 'ok'); lista = await chamar<LinhaPix[]>('pix:listar', 30).catch(() => lista); desenhar(); } }, 'Consultar o banco agora'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
