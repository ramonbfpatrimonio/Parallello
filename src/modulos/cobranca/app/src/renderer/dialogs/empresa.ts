// ============================================================
// DADOS DA EMPRESA: nome e logo que aparecem no topo, no login,
// nos e-mails e no portal do cliente.
// ============================================================
import type { DadosEmpresa } from '../../shared/types.js';
import { chamar } from '../api.js';
import { definirEmpresa, estado, marcaTopo } from '../app.js';
import { campo, comEspera, h, modal, toast } from '../ui.js';

const LADO_MAX = 480;   // o logo é reduzido para caber em 480 px

export async function telaDadosEmpresa(): Promise<void> {
  const d = await comEspera(() => chamar<DadosEmpresa>('empresa:dados'));
  if (!d) return;
  const m = modal('Dados da empresa', { largura: 'min(760px, 96vw)' });
  const inp = (valor: string, ph = '', max = 200) => h('input', { class: 'campo', value: valor ?? '', placeholder: ph, maxlength: max }) as HTMLInputElement;
  const nome = inp(d.nome, 'ex.: HAGE ALIMENTOS', 60);
  const razao = inp(d.razaoSocial, 'ex.: Hage Comércio de Alimentos Ltda');
  const cnpj = inp(d.cnpj, '00.000.000/0000-00', 20);
  const tel = inp(d.telefone, '(92) 3000-0000', 30);
  const whats = inp(d.whatsapp, '(92) 99999-0000', 30);
  const email = inp(d.email, 'financeiro@empresa.com.br', 120);
  const site = inp(d.site, 'www.empresa.com.br', 120);
  const end = inp(d.endereco, 'Rua, número, bairro, cidade - UF');
  let logo = d.logo ?? '';

  const prevLogo = h('div', { class: 'emp-logo-prev' });
  const previa = h('div', { class: 'emp-previa' });
  const desenhar = () => {
    prevLogo.replaceChildren(logo ? h('img', { src: logo, alt: 'logotipo' }) : h('span', null, 'sem logo'));
    btnTirar.hidden = !logo;
    // prévia do topo com o que está digitado
    const antes = estado.empresa;
    estado.empresa = { nome: nome.value.trim(), logo };
    previa.replaceChildren(h('div', { class: 'topo' }, marcaTopo('Painel do operador')));
    estado.empresa = antes;
  };
  const arquivo = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true }) as HTMLInputElement;
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files?.[0];
    arquivo.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast('Use uma imagem PNG, JPG ou WEBP.', 'erro'); return; }
    try { logo = await reduzir(f); desenhar(); }
    catch { toast('Não consegui abrir essa imagem.', 'erro'); }
  });
  const btnTirar = h('button', { class: 'btn', onclick: () => { logo = ''; desenhar(); } }, 'Tirar logo');
  for (const el of [nome]) el.addEventListener('input', desenhar);

  m.corpo.append(
    h('div', { class: 'ajuda', style: 'margin-bottom:10px' }, 'O nome aparece no topo de todas as telas, no login e na aba do navegador. Também assina os e-mails e o portal do cliente.'),
    campo('Nome no sistema', nome, 'Curto, como os clientes conhecem a empresa (até 60 letras).'),
    h('div', { class: 'emp-grade' },
      campo('Razão social', razao), campo('CNPJ', cnpj),
      campo('Telefone', tel), campo('WhatsApp', whats),
      campo('E-mail', email), campo('Site', site)),
    campo('Endereço', end),
    campo('Logotipo', h('div', { class: 'emp-logo-caixa' }, prevLogo,
      h('div', null,
        h('button', { class: 'btn', onclick: () => arquivo.click() }, 'Escolher imagem...'), ' ', btnTirar, arquivo,
        h('div', { class: 'ajuda' }, 'PNG, JPG ou WEBP. Prefira fundo branco ou transparente; a imagem é reduzida sozinha.'))),
    ),
    h('div', { class: 'rotulo', style: 'margin-top:12px' }, 'Como vai ficar o topo'),
    previa,
  );
  desenhar();

  const salvar = h('button', { class: 'btn btn-verde' }, 'Salvar');
  salvar.addEventListener('click', async () => {
    const dados: DadosEmpresa = {
      nome: nome.value.trim(), razaoSocial: razao.value.trim(), cnpj: cnpj.value.trim(), telefone: tel.value.trim(), whatsapp: whats.value.trim(),
      email: email.value.trim(), site: site.value.trim(), endereco: end.value.trim(), logo,
    };
    if (!dados.nome) { toast('Informe o nome da empresa.', 'erro'); nome.focus(); return; }
    const r = await comEspera(() => chamar<string>('empresa:salvar', dados), 'Salvando...');
    if (!r) return;
    definirEmpresa({ nome: dados.nome, logo: dados.logo });
    toast(r, 'ok');
    m.fechar();
  });
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'Cancelar'), salvar);
  setTimeout(() => nome.focus(), 50);
}

/** Lê a imagem e reduz para no máximo LADO_MAX px (PNG mantém a transparência). */
function reduzir(f: File): Promise<string> {
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const esc = Math.min(1, LADO_MAX / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * esc)); c.height = Math.max(1, Math.round(img.height * esc));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      let dados = c.toDataURL('image/png');
      if (dados.length > 380 * 1024) dados = c.toDataURL('image/webp', 0.85);
      if (dados.length > 380 * 1024) dados = c.toDataURL('image/jpeg', 0.8);
      ok(dados);
    };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('imagem')); };
    img.src = url;
  });
}
