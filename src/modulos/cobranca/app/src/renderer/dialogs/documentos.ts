// Documentos formais: borderô de envio (assessoria/jurídico) e carta de anuência / declaração de quitação.
import type { AssinaturaDoc, CredorDoc, DadosAnuencia, DadosBordero, TituloAnuencia } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, docTela, h, limpar, modal, moeda, tabela, toast, docEl } from '../ui.js';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dataExtenso = (d = new Date()) => `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
const falta = (v: string, rot: string) => v || h('span', { class: 'doc-falta' }, `[${rot}]`);

/** Imprime páginas em formato retrato, sem o cabeçalho do sistema (uma página por elemento). */
export function imprimirDocumento(paginas: HTMLElement[]): void {
  const area = h('div', { id: 'area-impressao', class: 'retrato' }, ...paginas.map((p) => { const c = p.cloneNode(true) as HTMLElement; c.classList.add('doc-pagina'); return c; }));
  document.body.appendChild(area);
  document.body.classList.add('imprimindo');
  setTimeout(() => { window.print(); document.body.classList.remove('imprimindo'); area.remove(); }, 50);
}

function assinatura(c: CredorDoc, eletronica = false): HTMLElement {
  const img = eletronica && c.assinatura ? h('img', { class: 'doc-ass-img', src: c.assinatura, alt: 'assinatura' }) : null;
  return h('div', { class: 'doc-assina' }, img, h('div', { class: 'doc-linha-ass' }),
    h('div', null, c.responsavel ? h('strong', null, c.responsavel) : 'Assinatura do responsável'), c.cargo ? h('div', null, c.cargo) : null,
    h('div', null, c.responsavel ? '' : h('strong', null, falta(c.razaoSocial, 'razão social')), c.responsavel ? falta(c.razaoSocial, 'razão social') : ''), h('div', null, 'CNPJ ', falta(c.cnpj, 'CNPJ')));
}

/** Cria ou troca a assinatura: desenhar com o mouse/dedo ou enviar a imagem escaneada. */
export async function editarAssinatura(aoSalvar: (a: AssinaturaDoc) => void = () => {}): Promise<void> {
  const atual = await comEspera(() => chamar<AssinaturaDoc>('doc:assinatura'));
  if (!atual) return;
  const m = modal('Assinatura eletrônica para os documentos', { largura: 'min(700px, 95vw)' });
  const cv = h('canvas', { width: '640', height: '200', class: 'ass-canvas' }) as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  let imagem = atual.imagem;
  let rabiscou = false;
  const limparCanvas = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.strokeStyle = '#ddd'; ctx.beginPath(); ctx.moveTo(30, 160); ctx.lineTo(610, 160); ctx.stroke(); rabiscou = false; };
  const mostrarAtual = () => {
    limparCanvas();
    if (!imagem) return;
    const im = new Image();
    im.onload = () => { const r = Math.min((cv.width - 40) / im.width, (cv.height - 20) / im.height, 1); ctx.drawImage(im, (cv.width - im.width * r) / 2, (cv.height - im.height * r) / 2, im.width * r, im.height * r); };
    im.src = imagem;
  };
  // desenho
  let desenhando = false;
  const pos = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * (cv.width / r.width), (e.clientY - r.top) * (cv.height / r.height)]; };
  cv.addEventListener('pointerdown', (e) => {
    if (!rabiscou) { limparCanvas(); imagem = ''; }
    desenhando = true; rabiscou = true; cv.setPointerCapture(e.pointerId);
    const [x, y] = pos(e); ctx.strokeStyle = '#102a6b'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x, y);
  });
  cv.addEventListener('pointermove', (e) => { if (!desenhando) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
  const parar = () => { desenhando = false; };
  cv.addEventListener('pointerup', parar); cv.addEventListener('pointerleave', parar);
  // imagem do canvas recortada (só a área com traço, fundo transparente)
  const doCanvas = (): string => {
    const d = ctx.getImageData(0, 0, cv.width, cv.height);
    let x0 = cv.width; let y0 = cv.height; let x1 = 0; let y1 = 0;
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      const i = (y * cv.width + x) * 4;
      const tinta = d.data[i] < 150 && d.data[i + 2] > d.data[i] + 20;   // azul do traço (a linha guia é cinza)
      if (tinta) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 <= x0 || y1 <= y0) return '';
    const p = 6; x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(cv.width - 1, x1 + p); y1 = Math.min(cv.height - 1, y1 + p);
    const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    const o = out.getContext('2d')!; const src = ctx.getImageData(x0, y0, out.width, out.height);
    for (let i = 0; i < src.data.length; i += 4) { const azul = src.data[i] < 150 && src.data[i + 2] > src.data[i] + 20; if (!azul) src.data[i + 3] = 0; }
    o.putImageData(src, 0, 0);
    return out.toDataURL('image/png');
  };
  const arquivo = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: 'display:none' }) as HTMLInputElement;
  arquivo.addEventListener('change', () => {
    const f = arquivo.files?.[0]; if (!f) return;
    if (f.size > 200 * 1024) { toast('Imagem grande demais: use uma de até 200 KB.', 'erro'); return; }
    const r = new FileReader(); r.onload = () => { imagem = String(r.result); rabiscou = false; mostrarAtual(); }; r.readAsDataURL(f);
  });
  const nome = h('input', { class: 'campo', placeholder: 'nome completo de quem assina' }) as HTMLInputElement; nome.value = atual.nome;
  const cargo = h('input', { class: 'campo', placeholder: 'ex.: Sócio-administrador, Gerente financeiro' }) as HTMLInputElement; cargo.value = atual.cargo;
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Desenhe a assinatura no quadro com o mouse (ou com o dedo, em tela touch), ou envie a imagem da assinatura escaneada. Ela aparece no borderô e na carta de anuência, acima do nome de quem assina.'),
    cv, h('div', { style: 'display:flex;gap:8px;margin:6px 0 10px' },
      h('button', { class: 'btn btn-mini', onclick: () => { imagem = ''; limparCanvas(); } }, 'Limpar'),
      h('button', { class: 'btn btn-mini', onclick: () => arquivo.click() }, 'Enviar imagem da assinatura'), arquivo),
    h('div', { class: 'integ-linha' }, campo('Nome de quem assina', nome), campo('Cargo', cargo)),
    h('div', { class: 'ajuda' }, 'É uma assinatura eletrônica simples (imagem). Para cancelar protesto, alguns cartórios exigem firma reconhecida ou certificado digital ICP-Brasil.'));
  m.rodape.append(
    h('button', { class: 'btn', style: 'margin-right:auto', onclick: async () => {
      const r = await comEspera(() => chamar<string>('doc:salvarAssinatura', { ...atual, imagem: '', nome: nome.value, cargo: cargo.value }));
      if (r) { toast(r, 'ok'); m.fechar(); aoSalvar({ ...atual, imagem: '', nome: nome.value, cargo: cargo.value }); }
    } }, 'Remover assinatura'),
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      const img = rabiscou ? doCanvas() : imagem;
      if (!img) { toast('Desenhe a assinatura ou envie a imagem.', 'erro'); return; }
      const nova = { ...atual, imagem: img, nome: nome.value.trim(), cargo: cargo.value.trim() };
      const r = await comEspera(() => chamar<string>('doc:salvarAssinatura', nova), 'Salvando...');
      if (r) { toast(r, 'ok'); m.fechar(); aoSalvar(nova); }
    } }, 'Salvar assinatura'));
  mostrarAtual();
}

/** Caixa "Assinar eletronicamente" + botão para criar/trocar a assinatura, usada no borderô e na carta. */
async function controleAssinatura(onde: 'bordero' | 'carta', cred: CredorDoc, redesenhar: () => void): Promise<{ el: HTMLElement; usar: () => boolean }> {
  const a = (await chamar<AssinaturaDoc>('doc:assinatura').catch(() => null)) ?? { imagem: '', nome: '', cargo: '', usarNoBordero: true, usarNaCarta: true };
  const chk = h('input', { type: 'checkbox' }) as HTMLInputElement;
  chk.checked = !!a.imagem && (onde === 'bordero' ? a.usarNoBordero : a.usarNaCarta);
  const rot = h('span');
  const atualizar = () => { chk.disabled = !a.imagem; limpar(rot).append(a.imagem ? `Assinar eletronicamente (${a.nome || 'sem nome'})` : 'Nenhuma assinatura cadastrada'); };
  chk.addEventListener('change', () => { redesenhar(); void chamar<string>('doc:opcaoBordero', onde === 'bordero' ? 'Assinatura: usar no borderô' : 'Assinatura: usar na carta', chk.checked).catch(() => ''); });
  const bt = h('button', { class: 'btn btn-mini', onclick: () => void editarAssinatura((n) => {
    a.imagem = n.imagem; a.nome = n.nome; a.cargo = n.cargo;
    cred.assinatura = n.imagem; cred.responsavel = n.nome; cred.cargo = n.cargo;
    chk.checked = !!n.imagem; atualizar(); redesenhar();
  }) }, a.imagem ? '✍ Trocar assinatura' : '✍ Criar assinatura');
  atualizar();
  return { el: h('div', { style: 'display:flex;align-items:center;gap:10px;margin:0 0 8px' }, h('label', { class: 'auto-liga', style: 'margin:0' }, chk, rot), bt), usar: () => chk.checked && !!a.imagem };
}

/** Cabeçalho com o logotipo e o nome da empresa (Dados da empresa). */
function topo(c: CredorDoc, direita: HTMLElement | string = ''): HTMLElement {
  return h('div', { class: 'doc-topo' },
    h('div', { class: 'doc-marca' }, c.logo ? h('img', { src: c.logo, alt: '' }) : null,
      h('div', null, h('strong', null, falta(c.razaoSocial, 'razão social')), h('br'), `CNPJ ${c.cnpj || '-'}`)),
    h('div', { class: 'doc-num' }, direita));
}

/** Rodapé com os dados da empresa (Dados da empresa). */
function rodape(c: CredorDoc): HTMLElement {
  const partes = [c.razaoSocial, c.cnpj ? `CNPJ ${c.cnpj}` : '', c.endereco, c.telefone ? `Tel. ${c.telefone}` : '', c.email, c.site].filter(Boolean);
  return h('div', { class: 'doc-rodape' }, partes.length ? partes.join(' · ') : h('span', { class: 'doc-falta' }, 'Preencha Supervisão → Dados da empresa (razão social, CNPJ, endereço, telefone, e-mail)'));
}

// ---------------- borderô ----------------
function paginaBordero(d: DadosBordero, assinar = false): HTMLElement {
  const c0 = d.credores[0];
  const linhas: HTMLElement[] = [];
  let n = 0;
  for (const c of d.clientes) {
    if (d.clientes.length > 1) linhas.push(h('tr', { class: 'doc-cli' }, h('td', { colspan: '8' }, h('strong', null, `${c.codigo} - ${c.nome}`),
      c.cnpj ? ` · CNPJ/CPF ${c.cnpj}` : '', c.telefone ? ` · tel. ${c.telefone}` : '', c.email ? ` · ${c.email}` : '')));
    for (const t of c.titulos) linhas.push(h('tr', null, h('td', null, String(++n)), h('td', null, docTela(t.documento)), h('td', null, t.empresa), h('td', null, t.nf || '-'),
      h('td', null, t.parcela || '-'), h('td', null, t.emissao || '-'), h('td', null, t.vencimento), h('td', { class: 'd' }, moeda(t.valor))));
    if (d.clientes.length > 1) linhas.push(h('tr', { class: 'doc-sub' }, h('td', { colspan: '7' }, `Subtotal ${c.nome} · ${c.titulos.length} título(s)`), h('td', { class: 'd' }, moeda(c.total))));
  }
  const um = d.clientes.length === 1 ? d.clientes[0] : null;
  return h('div', { class: 'doc-folha' },
    topo(c0, h('span', null, 'Borderô nº ', h('strong', null, d.numero), h('br'), `Data: ${d.data}`)),
    h('h1', null, 'Borderô de envio para cobrança'),
    h('table', { class: 'doc-dados' },
      h('tr', null, h('th', null, 'Credora'), h('td', null, falta(c0.razaoSocial, 'razão social'), c0.cnpj ? ` · CNPJ ${c0.cnpj}` : '')),
      h('tr', null, h('th', null, 'Escritório'), h('td', null, d.escritorio.nome, d.escritorio.documento ? ` · ${d.escritorio.documento}` : '', d.escritorio.contato ? ` · ${d.escritorio.contato}` : '', d.escritorio.telefone ? ` · ${d.escritorio.telefone}` : '')),
      h('tr', null, h('th', null, 'Contrato'), h('td', null, `${d.escritorio.nroContrato || 'sem número'}${d.escritorio.vigencia ? ` · vigência ${d.escritorio.vigencia}` : ''}`)),
      h('tr', null, h('th', null, 'Modalidade'), h('td', null, `${d.destino === 'JURIDICO' ? 'Cobrança jurídica' : 'Assessoria de cobrança'} · fase ${d.fase.toLowerCase()}${d.processo ? ` · processo ${d.processo}` : ''}`)),
      !d.mostrarRemuneracao ? null : h('tr', null, h('th', null, 'Remuneração'), h('td', null, `${d.escritorio.remuneracao.charAt(0).toUpperCase()}${d.escritorio.remuneracao.slice(1)}.${d.escritorio.prazoRepasse ? ` Repasse em até ${d.escritorio.prazoRepasse} dias após o recebimento.` : ''}`)),
      um ? h('tr', null, h('th', null, 'Devedor'), h('td', null, h('strong', null, `${um.codigo} - ${um.nome}`), um.cnpj ? ` · CNPJ/CPF ${um.cnpj}` : '', um.telefone ? ` · tel. ${um.telefone}` : '', um.email ? ` · ${um.email}` : ''))
        : h('tr', null, h('th', null, 'Devedores'), h('td', null, `${d.clientes.length} clientes (relacionados abaixo)`))),
    h('table', { class: 'doc-titulos' },
      h('thead', null, h('tr', null, ...['#', 'Título', 'Empresa', 'NF', 'Parcela', 'Emissão', 'Vencimento', 'Valor'].map((t) => h('th', null, t)))),
      h('tbody', null, ...linhas),
      h('tfoot', null, h('tr', null, h('td', { colspan: '7' }, `Total: ${d.clientes.length > 1 ? `${d.clientes.length} clientes · ` : ''}${d.qtdTitulos} título(s)`), h('td', { class: 'd' }, moeda(d.total))))),
    d.observacao ? h('p', null, h('strong', null, 'Observação: '), d.observacao) : null,
    h('p', { class: 'doc-texto' }, `O escritório acima declara ter recebido, nesta data, os títulos relacionados neste borderô para cobrança em nome da credora, nos termos do contrato ${d.escritorio.nroContrato ? `nº ${d.escritorio.nroContrato}` : 'firmado entre as partes'}, comprometendo-se a não conceder descontos ou condições além do autorizado, a prestar contas de todos os valores recebidos e a repassá-los à credora no prazo contratual. A baixa dos títulos será feita pela credora após o recebimento dos repasses.`),
    h('p', null, `${dataExtenso()}.`),
    h('div', { class: 'doc-assinaturas' }, assinatura(c0, assinar),
      h('div', { class: 'doc-assina' }, h('div', { class: 'doc-linha-ass' }), h('div', null, 'Recebido por'), h('div', null, h('strong', null, d.escritorio.nome)), h('div', null, d.escritorio.documento || ''), h('div', null, 'Data: ____/____/______'))),
    rodape(c0));
}

/** Borderô pelo caso (traz o borderô inteiro em que ele foi enviado) ou pelo número do borderô.
 *  perguntarEmail: logo depois do envio, já abre o envio por e-mail para o escritório. */
export async function abrirBordero(casoId: number, borderoId = 0, perguntarEmail = false): Promise<void> {
  const d = await comEspera(() => chamar<DadosBordero>('doc:bordero', casoId, borderoId), 'Montando o borderô...');
  if (!d) return;
  const m = modal(`Borderô nº ${d.numero} · ${d.clientes.length === 1 ? d.clientes[0].nome : `${d.clientes.length} clientes`}`, { largura: 'min(980px, 96vw)' });
  const prev = h('div', { class: 'doc-previa' });
  const situacao = h('div');
  const mostrarSituacao = () => limpar(situacao).append(d.emailEnviadoEm
    ? h('div', { class: 'aviso-pago', style: 'margin:0 0 8px' }, `✉ Enviado por e-mail em ${d.emailEnviadoEm} para ${d.emailPara}.`)
    : h('div', { class: 'aviso-promessa', style: 'margin:0 0 8px' }, 'Este borderô ainda não foi enviado por e-mail ao escritório.'));
  let ass: { el: HTMLElement; usar: () => boolean } = { el: h('span'), usar: () => false };
  const desenhar = () => limpar(prev).append(paginaBordero(d, ass.usar()));
  ass = await controleAssinatura('bordero', d.credores[0], () => desenhar());
  const email = () => void emailBordero(d, () => paginaBordero(d, ass.usar()).outerHTML, d.credores[0], casoId, (para, quando) => { d.emailPara = para; d.emailEnviadoEm = quando; if (!d.escritorio.email) d.escritorio.email = para; mostrarSituacao(); });
  const chkRem = h('input', { type: 'checkbox' }) as HTMLInputElement;
  chkRem.checked = d.mostrarRemuneracao;
  chkRem.addEventListener('change', async () => {
    d.mostrarRemuneracao = chkRem.checked;
    desenhar();
    await chamar<string>('doc:opcaoBordero', 'Borderô: exibir remuneração', chkRem.checked).catch(() => '');
  });
  m.corpo.append(situacao, h('label', { class: 'auto-liga', style: 'margin:0 0 8px' }, chkRem,
    h('span', null, 'Mostrar a remuneração do escritório (comissão / honorários) no borderô'), h('small', { class: 'cinza' }, ' · fica gravado para os próximos')), ass.el, prev);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn', onclick: email }, '✉ Enviar por e-mail ao escritório'),
    h('button', { class: 'btn btn-primario', onclick: () => imprimirDocumento([paginaBordero(d, ass.usar())]) }, 'Imprimir / salvar PDF'));
  mostrarSituacao();
  desenhar();
  if (perguntarEmail) setTimeout(email, 150);
}

function emailBordero(d: DadosBordero, html: () => string, credora: CredorDoc, casoId: number, aoEnviar: (para: string, quando: string) => void): void {
  const m = modal(`Enviar o borderô nº ${d.numero} por e-mail`, { largura: 'min(720px, 95vw)' });
  const semEmail = !d.escritorio.email.trim();
  const para = h('input', { class: 'campo', style: 'width:100%', placeholder: 'e-mail do escritório (separe vários com ;)' }) as HTMLInputElement;
  para.value = d.escritorio.email;
  const cc = h('input', { class: 'campo', style: 'width:100%', placeholder: 'opcional: cópia para (ex.: o seu e-mail)' }) as HTMLInputElement;
  const salvar = h('input', { type: 'checkbox' }) as HTMLInputElement;
  salvar.checked = semEmail;
  const boxSalvar = h('label', { class: 'auto-liga', style: semEmail ? '' : 'display:none' }, salvar, h('span', null, `Salvar este e-mail no cadastro do escritório ${d.escritorio.nome}`));
  para.addEventListener('input', () => { const mudou = para.value.trim() !== d.escritorio.email.trim(); boxSalvar.style.display = mudou || semEmail ? '' : 'none'; if (mudou) salvar.checked = true; });
  const msg = h('textarea', { class: 'campo', rows: '8', style: 'width:100%' }) as HTMLTextAreaElement;
  msg.value = `Prezados,\n\nSegue o borderô nº ${d.numero} de ${d.data} com ${d.clientes.length} cliente(s) e ${d.qtdTitulos} título(s), total de ${moeda(d.total)}, enviados para ${d.destino === 'JURIDICO' ? 'cobrança jurídica' : 'cobrança'}${d.escritorio.nroContrato ? ` conforme o contrato nº ${d.escritorio.nroContrato}` : ''}.\n\nPor favor, confiram os títulos, assinem o borderô (segue em anexo para impressão) e nos devolvam uma via.\n\nAtenciosamente,\n${credora.razaoSocial || ''}`;
  m.corpo.append(
    semEmail ? h('div', { class: 'aviso-promessa', style: 'margin:0 0 10px' }, `O escritório ${d.escritorio.nome} não tem e-mail no cadastro. Informe abaixo: ele fica salvo para os próximos envios.`) : '',
    campo('Para', para), boxSalvar, campo('Cópia (CC)', cc), campo('Mensagem', msg),
    h('p', { class: 'ajuda' }, 'O borderô vai no corpo do e-mail e também em anexo (arquivo que o escritório abre no navegador e imprime para assinar). O envio fica no histórico de cada cliente.'));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Agora não'), h('button', { class: 'btn btn-primario', onclick: async () => {
    if (!para.value.trim()) { toast('Informe o e-mail do escritório.', 'erro'); para.focus(); return; }
    const r = await comEspera(() => chamar<string>('doc:emailBordero', { casoId, borderoId: d.borderoId, para: para.value, cc: cc.value, mensagem: msg.value, html: html(), salvarNoCadastro: salvar.checked }), 'Enviando o e-mail...');
    if (!r) return;
    toast(r, 'ok', 6000);
    const agora = new Date();
    aoEnviar(para.value.trim(), `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
    m.fechar();
  } }, '✉ Enviar'));
  setTimeout(() => (semEmail ? para : msg).focus(), 60);
}

// ---------------- carta de anuência / declaração de quitação ----------------
function paginaAnuencia(d: DadosAnuencia, c: CredorDoc, cartorio: string, assinar = false): HTMLElement {
  const protesto = d.titulos.some((t) => t.tipo === 'PROTESTO');
  const total = d.titulos.reduce((s, t) => s + (t.valorPago || t.valor), 0);
  return h('div', { class: 'doc-folha' },
    topo(c),
    h('h1', null, protesto ? 'Carta de anuência' : 'Declaração de quitação'),
    protesto ? h('p', null, 'Ao', h('br'), h('strong', null, cartorio || 'Tabelionato de Protesto de Títulos')) : null,
    h('p', { class: 'doc-texto' }, h('strong', null, falta(c.razaoSocial, 'razão social')), ', inscrita no CNPJ sob o nº ', falta(c.cnpj, 'CNPJ'),
      c.endereco ? `, com sede em ${c.endereco}` : '', ', na qualidade de credora, ', h('strong', null, 'DECLARA'), ' para os devidos fins que recebeu de ',
      h('strong', null, d.cliente), d.cnpj ? `, inscrito(a) no CNPJ/CPF sob o nº ${d.cnpj}` : '', ', o pagamento integral do(s) título(s) relacionado(s) abaixo, dando plena e geral quitação',
      protesto ? '. Assim, AUTORIZA e CONCORDA com o cancelamento do(s) respectivo(s) protesto(s), nos termos do art. 26 da Lei nº 9.492/1997, ficando as custas e emolumentos do cancelamento a cargo do devedor.'
        : '. Declara ainda que providenciou a retirada do registro do débito nos órgãos de proteção ao crédito, nada mais havendo a reclamar quanto a este(s) título(s).'),
    h('table', { class: 'doc-titulos' },
      h('thead', null, h('tr', null, ...['Título', 'Vencimento', 'Valor do título', protesto ? 'Protestado em' : 'Registrado em', 'Pago em', 'Valor pago'].map((t) => h('th', null, t)))),
      h('tbody', null, ...d.titulos.map((t) => h('tr', null, h('td', null, docTela(t.documento)), h('td', null, t.vencimento), h('td', { class: 'd' }, moeda(t.valor)),
        h('td', null, t.efetivadoEm || '-'), h('td', null, t.dataPagamento || '-'), h('td', { class: 'd' }, t.valorPago ? moeda(t.valorPago) : '-')))),
      h('tfoot', null, h('tr', null, h('td', { colspan: '5' }, `${d.titulos.length} título(s)`), h('td', { class: 'd' }, moeda(total))))),
    h('p', null, `${dataExtenso()}.`),
    h('div', { class: 'doc-assinaturas um' }, assinatura(c, assinar)),
    protesto ? h('p', { class: 'doc-nota' }, 'Para o cancelamento, o cartório pode exigir firma reconhecida ou assinatura digital (ICP-Brasil) de quem assina.') : null,
    rodape(c));
}

/** Gera a carta para os títulos marcados no funil (uma página por cliente e empresa credora). */
export async function abrirAnuencia(ids: number[], aoTerminar: () => void): Promise<void> {
  const lista = await comEspera(() => chamar<DadosAnuencia[]>('doc:anuencia', ids), 'Montando a carta...');
  if (!lista?.length) return;
  void mostrarCartas(lista, (cred) => chamar<string>('doc:registrarAnuencia', ids, cred), aoTerminar);
}

/** Carta para qualquer cliente e título pago no ERP (protesto feito direto no ERP ou no cartório). */
export async function cartaAvulsa(aoTerminar: () => void = () => {}): Promise<void> {
  const m = modal('Carta de anuência: escolher o cliente', { largura: 'min(860px, 96vw)' });
  const busca = h('input', { class: 'campo', placeholder: 'código ou parte do nome do cliente', style: 'flex:1' }) as HTMLInputElement;
  const area = h('div', { class: 'rolagem', style: 'max-height:50vh;margin-top:8px' });
  const buscar = async () => {
    const r = await comEspera(() => chamar<{ codigo: string; nome: string; cnpj: string; qtd: number; ultimo: string }[]>('doc:clientesPagos', busca.value), 'Buscando...');
    if (!r) return;
    limpar(area).append(r.length ? tabela([
      { titulo: 'Cliente', valor: (c) => `${c.codigo} - ${c.nome}` }, { titulo: 'CNPJ/CPF', valor: (c) => c.cnpj || '-' },
      { titulo: 'Títulos pagos (2 anos)', classe: 'c', valor: (c) => String(c.qtd) }, { titulo: 'Último pagamento', classe: 'c', valor: (c) => c.ultimo },
      { titulo: '', valor: (c) => h('button', { class: 'btn btn-mini', onclick: () => { m.fechar(); void escolherTitulos(c.codigo, c.nome, c.cnpj, aoTerminar); } }, 'Escolher') },
    ], r) : h('div', { class: 'vazio' }, 'Nenhum cliente com título pago nos últimos 2 anos com esse código ou nome.'));
  };
  busca.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') void buscar(); });
  m.corpo.append(h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Use para títulos protestados ou negativados por fora do sistema (direto no ERP ou no cartório) que o cliente já pagou.'),
    h('div', { style: 'display:flex;gap:8px' }, busca, h('button', { class: 'btn btn-primario', onclick: () => void buscar() }, 'Buscar')), area);
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  setTimeout(() => busca.focus(), 50);
}

async function escolherTitulos(codigo: string, nome: string, cnpj: string, aoTerminar: () => void): Promise<void> {
  const ts = await comEspera(() => chamar<TituloAnuencia[]>('doc:titulosPagos', codigo), 'Buscando os títulos pagos...');
  if (!ts) return;
  const m = modal(`Carta de anuência · ${codigo} - ${nome}`, { largura: 'min(900px, 96vw)' });
  const marc = new Set<string>();
  const tipo = h('select', { class: 'campo' }, h('option', { value: 'PROTESTO' }, 'Protesto em cartório (carta de anuência)'), h('option', { value: 'NEGATIVACAO' }, 'Negativação Serasa/SPC (declaração de quitação)')) as HTMLSelectElement;
  const dataProt = h('input', { class: 'campo', placeholder: 'dd/mm/aaaa (opcional)', style: 'width:150px' }) as HTMLInputElement;
  const tab = ts.length ? tabela<TituloAnuencia>([
    { titulo: '', valor: (t) => { const c = h('input', { type: 'checkbox' }) as HTMLInputElement; c.addEventListener('change', () => { c.checked ? marc.add(t.documento) : marc.delete(t.documento); }); return c; }, largura: '28px' },
    { titulo: 'Título', valor: (t) => docEl(t.documento) }, { titulo: 'Empresa', valor: (t) => h('span', { class: 'tag-base' }, t.empresa) },
    { titulo: 'Vencimento', valor: (t) => t.vencimento }, { titulo: 'Valor', classe: 'd', valor: (t) => moeda(t.valor) },
    { titulo: 'Pago em', valor: (t) => t.dataPagamento }, { titulo: 'Valor pago', classe: 'd', valor: (t) => moeda(t.valorPago) },
    { titulo: 'Protesto no sistema', valor: (t) => t.efetivadoEm || '-' },
  ], ts) : h('div', { class: 'vazio' }, 'Nenhum título pago nos últimos 2 anos.');
  m.corpo.append(h('div', { class: 'integ-linha' }, campo('Tipo', tipo), campo('Data do protesto (se souber)', dataProt)),
    h('p', { class: 'ajuda', style: 'margin:4px 0' }, 'Marque os títulos que estavam protestados ou negativados.'), h('div', { class: 'rolagem', style: 'max-height:48vh' }, tab));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Voltar'), h('button', { class: 'btn btn-primario', onclick: async () => {
    const esc = ts.filter((t) => marc.has(t.documento)).map((t) => ({ ...t, tipo: tipo.value as TituloAnuencia['tipo'], efetivadoEm: t.efetivadoEm || dataProt.value.trim() }));
    if (!esc.length) { toast('Marque pelo menos um título.', 'info'); return; }
    const lista = await comEspera(() => chamar<DadosAnuencia[]>('doc:anuenciaAvulsa', codigo, nome, cnpj, esc));
    if (!lista) return;
    m.fechar();
    void mostrarCartas(lista, (cred) => chamar<string>('doc:registrarAvulsa', codigo, nome, esc.map((t) => t.documento), tipo.value === 'PROTESTO', cred), aoTerminar);
  } }, 'Gerar carta'));
}

async function mostrarCartas(lista: DadosAnuencia[], registrar: (cred: CredorDoc[]) => Promise<string>, aoTerminar: () => void): Promise<void> {
  const protesto = lista.some((d) => d.titulos.some((t) => t.tipo === 'PROTESTO'));
  const m = modal(protesto ? 'Carta de anuência' : 'Declaração de quitação', { largura: 'min(980px, 96vw)' });
  const cartorio = h('input', { class: 'campo', style: 'width:100%', placeholder: 'ex.: 1º Tabelionato de Protesto de Títulos de Manaus' }) as HTMLInputElement;
  const prev = h('div', { class: 'doc-previa' });
  let ass: { el: HTMLElement; usar: () => boolean } = { el: h('span'), usar: () => false };
  const paginas = () => lista.map((d) => paginaAnuencia(d, d.credores[0], cartorio.value.trim(), ass.usar()));
  const desenhar = () => limpar(prev).append(...paginas());
  ass = await controleAssinatura('carta', lista[0].credores[0], () => { for (const d of lista) Object.assign(d.credores[0], lista[0].credores[0]); desenhar(); });
  cartorio.addEventListener('input', desenhar);
  const semPag = lista.flatMap((d) => d.titulos).filter((t) => !t.dataPagamento);
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, `${lista.length} carta(s): uma por cliente. Entregue ao cliente em até 5 dias úteis depois do pagamento; o sistema registra a emissão no histórico.`),
    semPag.length ? h('div', { class: 'aviso-promessa', style: 'margin:0 0 8px' }, `Atenção: não achei o pagamento no ERP de ${semPag.map((t) => docTela(t.documento)).join(', ')}. Confira antes de emitir.`) : '',
    protesto ? campo('Cartório (destinatário)', cartorio) : '', ass.el, h('div', { class: 'rolagem', style: 'max-height:55vh' }, prev));
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      const r = await comEspera(() => registrar([]));
      if (r === null) return;
      imprimirDocumento(paginas());
      toast('Carta emitida e registrada no histórico do cliente.', 'ok');
      aoTerminar();
    } }, 'Imprimir / salvar PDF'));
  desenhar();
}
