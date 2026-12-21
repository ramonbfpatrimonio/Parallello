// Supervisão → Telefonia, Alertas e Privacidade (LGPD).
import type { ConfigAlertas, ConfigLgpd, ConfigTelefonia } from '../../shared/types.js';
import { abrirExterno, chamar } from '../api.js';
import { alerta, campo, comEspera, faixaPassoAPasso, h, limpar, modal, perguntar, selecao, tabela, toast } from '../ui.js';

const ent = (v: string, extra: Record<string, string> = {}) => { const i = h('input', { class: 'campo', ...extra }) as HTMLInputElement; i.value = v; return i; };
const chk = (v: boolean, rot: string) => { const i = h('input', { type: 'checkbox' }) as HTMLInputElement; i.checked = v; return { i, el: h('label', { class: 'auto-liga' }, i, h('span', null, rot)) }; };

// ---------------------------------------------------------------- clique para ligar
let cfgTel: ConfigTelefonia | null | undefined;
/** Modo de telefonia (guardado depois da primeira consulta). */
export async function modoTelefonia(): Promise<ConfigTelefonia['modo']> {
  if (!cfgTel) cfgTel = await chamar<ConfigTelefonia>('tel:config').catch(() => undefined);
  return cfgTel?.modo ?? 'DESLIGADO';
}

/** Telefones do cliente como botões de ligar (quando a telefonia está configurada). */
export function telefonesClicaveis(codigo: string, telefone: string, modo: ConfigTelefonia['modo']): HTMLElement {
  const nums = telefone.split(/[\/,;]| - /).map((x) => x.trim()).filter((x) => x.replace(/\D/g, '').length >= 8);
  if (modo === 'DESLIGADO' || !nums.length) return h('strong', null, telefone);
  return h('span', { class: 'tel-lista' }, nums.map((n) => h('button', { class: 'tel-ligar', title: 'Ligar para este número', onclick: async () => {
    const r = await comEspera(() => chamar<{ modo: string; link?: string; mensagem: string }>('tel:ligar', codigo, n), 'Ligando...');
    if (!r) return;
    if (r.link) abrirExterno(r.link);
    toast(r.mensagem, 'ok');
  } }, n)));
}

export async function configTelefonia(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigTelefonia>('tel:config'));
  if (!c) return;
  const m = modal('Telefonia: ligar pelo sistema', { largura: 'min(900px, 96vw)', classe: 'modal-auto' });
  const NOMES: Record<ConfigTelefonia['modo'], string> = { DESLIGADO: 'Desligado', TEL: 'Abrir o softphone do computador (tel:)', SIP: 'Abrir o softphone do computador (sip:)', URL: 'Pedir ao PABX para ligar (API)' };
  const modo = selecao(Object.values(NOMES), NOMES[c.modo]);
  const prefixo = ent(c.prefixo, { placeholder: 'ex.: 0 para linha externa', style: 'width:120px' });
  const ddd = ent(c.dddLocal, { placeholder: 'ex.: 92', style: 'width:90px' });
  const tirar = chk(c.tirarDDI, 'Tirar o 55 do começo do número');
  const operadora = ent(c.operadora ?? '', { placeholder: 'ex.: 21', style: 'width:90px', maxlength: '2' });
  const prefCel = ent(c.prefixoCelular ?? '', { placeholder: 'vazio', style: 'width:90px' });
  const teste = ent('', { placeholder: 'digite um telefone, ex.: (92) 99123-4567', style: 'width:260px' });
  const saida = h('strong', { style: 'margin-left:8px' });
  const previa = () => {
    let d = teste.value.replace(/\D/g, '');
    if (!d) { saida.textContent = ''; return; }
    if (tirar.i.checked && d.length >= 12 && d.startsWith('55')) d = d.slice(2);
    const dl = ddd.value.replace(/\D/g, ''); const op = operadora.value.replace(/\D/g, '');
    const cel = (d.length === 11 && d[2] === '9') || (d.length === 9 && d[0] === '9');
    if (dl && d.length >= 10 && d.startsWith(dl)) d = d.slice(dl.length); else if (d.length >= 10) d = `0${op}${d}`;
    saida.textContent = `vai discar: ${prefixo.value}${cel ? prefCel.value : ''}${d}${cel ? ' (celular)' : ''}`;
  };
  for (const e of [teste, prefixo, ddd, operadora, prefCel]) e.addEventListener('input', previa);
  tirar.i.addEventListener('change', previa);
  const url = ent(c.url, { placeholder: 'http://192.168.0.10/originate?ramal={ramal}&numero={numero}' });
  const metodo = selecao(['GET', 'POST'], c.metodo);
  const corpo = ent(c.corpo, { placeholder: 'só para POST: {"ramal":"{ramal}","destino":"{numero}"}' });
  const usuario = ent(c.usuario, { placeholder: 'opcional' });
  const senha = ent('', { type: 'password', autocomplete: 'new-password', placeholder: c.temSenha ? '•••••••• (gravada)' : 'opcional' });
  const ramais = h('textarea', { class: 'campo', rows: '5', style: 'width:100%;font-family:inherit', placeholder: 'THIAGO ALVES = 201\nBRUNO LIMA = 202' }) as HTMLTextAreaElement;
  ramais.value = c.ramais;
  const blocoUrl = h('div', null,
    h('div', { class: 'integ-linha' }, campo('URL do PABX', url, 'Use {ramal}, {numero} e {usuario} onde eles entram.'), campo('Método', metodo)),
    campo('Corpo (POST)', corpo), h('div', { class: 'integ-linha' }, campo('Usuário do PABX', usuario), campo('Senha do PABX', senha)),
    campo('Ramal de cada usuário (uma linha por usuário: NOME = ramal)', ramais));
  const atualizar = () => { blocoUrl.hidden = modo.value !== NOMES.URL; };
  modo.addEventListener('change', atualizar);
  const lista = h('div', { class: 'rolagem', style: 'max-height:28vh' });
  m.corpo.append(
    faixaPassoAPasso('Telefonia: ligar pelo sistema', 'Custo: softphone grátis; os minutos são da operadora.'),
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Com a telefonia ligada, os telefones do cliente viram botões: um clique e o telefone do operador começa a chamar. "Softphone" serve para quem usa MicroSIP, Zoiper, 3CX, Teams ou similar no computador (ele precisa estar configurado para abrir links tel: ou sip:). "API" serve para PABX com URL de discagem (Asterisk/Issabel, 3CX, provedores de VoIP).'),
    campo('Modo', modo), h('div', { class: 'integ-linha' }, campo('Prefixo para ligar', prefixo), campo('DDD local', ddd, 'Números deste DDD são discados sem DDD; os outros com 0 + operadora + DDD.'),
      campo('Operadora (interurbano)', operadora, 'Código da operadora para outro DDD (21 Claro, 15 Vivo, 41 TIM, 31 Oi). Vazio: 0 + DDD.'),
      campo('Prefixo para celular', prefCel, 'Só se o PABX usa uma rota própria para celular (ex.: 8). Vazio na maioria.')), tirar.el,
    h('div', { class: 'integ-linha', style: 'align-items:center' }, campo('Testar o formato', teste), saida),
    h('p', { class: 'ajuda' }, 'MicroSIP não liga para celular? Quase sempre é a conta SIP (operadora/PABX) que não tem saída para celular ou espera outro formato. Teste aqui o formato que o seu provedor pede (ex.: com 0 + operadora, ou com o prefixo de celular) e confirme com ele se a conta liga para móvel.'),
    blocoUrl, h('h3', { style: 'margin:14px 0 6px' }, 'Últimas ligações'), lista);
  atualizar();
  void chamar<{ dataHora: string; usuario: string; ramal: string; codigo: string; telefone: string; ok: boolean; resposta: string }[]>('tel:recentes', 7).then((r) => {
    limpar(lista).append(r.length ? tabela([
      { titulo: 'Quando', valor: (x) => x.dataHora }, { titulo: 'Usuário', valor: (x) => x.usuario }, { titulo: 'Ramal', valor: (x) => x.ramal || '-' },
      { titulo: 'Cliente', valor: (x) => x.codigo }, { titulo: 'Número', valor: (x) => x.telefone },
      { titulo: 'Resultado', valor: (x) => h('span', { class: `status ${x.ok ? 'st-ok' : 'st-erro'}`, title: x.resposta }, x.ok ? 'OK' : 'Falhou') },
    ], r.slice(0, 100)) : h('div', { class: 'vazio' }, 'Nenhuma ligação pelo sistema nos últimos 7 dias.'));
  }).catch(() => undefined);
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const k = (Object.entries(NOMES).find(([, v]) => v === modo.value)?.[0] ?? 'DESLIGADO') as ConfigTelefonia['modo'];
      const r = await comEspera(() => chamar<string>('tel:salvar', { ...c, modo: k, prefixo: prefixo.value, dddLocal: ddd.value, operadora: operadora.value, prefixoCelular: prefCel.value, tirarDDI: tirar.i.checked, url: url.value, metodo: metodo.value as 'GET' | 'POST', corpo: corpo.value, usuario: usuario.value, ramais: ramais.value }, senha.value));
      if (r) { cfgTel = undefined; toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar'));
}

// ---------------------------------------------------------------- alertas
export async function configAlertas(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigAlertas>('alertas:config'));
  if (!c) return;
  const m = modal('Alertas por e-mail', { largura: 'min(700px, 95vw)' });
  const ativo = chk(c.ativo, 'Mandar e-mail quando algo parar de funcionar');
  const emails = ent(c.emails, { placeholder: 'ti@empresa.com, financeiro@empresa.com' });
  const dias = ent(String(c.diasBackup), { type: 'number', min: '1', style: 'width:90px' });
  const disco = ent(String(c.discoMinimoGb), { type: 'number', min: '0', step: '0.5', style: 'width:90px' });
  const dados = (): ConfigAlertas => ({ ativo: ativo.i.checked, emails: emails.value, diasBackup: Number(dias.value) || 2, discoMinimoGb: Number(disco.value) || 0 });
  m.corpo.append(
    h('p', { class: 'ajuda', style: 'margin-top:0' }, 'Avisa quando: o banco de dados fica fora do ar por mais de 5 minutos (e quando volta), uma tarefa automática falha (backup, régua, resumo...), o último backup está atrasado, o disco está ficando cheio ou acontece um erro inesperado no servidor. Usa o e-mail do sistema (Supervisão → E-mail).'),
    ativo.el, campo('Enviar para', emails), h('div', { class: 'integ-linha' }, campo('Avisar se o backup tiver mais de (dias)', dias), campo('Avisar com espaço livre abaixo de (GB)', disco)),
    h('p', { class: 'ajuda' }, 'Para saber se o servidor está ligado mesmo quando ele cai de vez, cadastre o endereço /saude (por exemplo http://servidor:3000/saude) num monitor gratuito como o UptimeRobot.'));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn', onclick: async () => { const r = await comEspera(() => chamar<string>('alertas:salvar', dados()).then(() => chamar<string>('alertas:testar'))); if (r) toast(r, 'ok'); } }, 'Salvar e mandar um teste'),
    h('button', { class: 'btn btn-verde', onclick: async () => { const r = await comEspera(() => chamar<string>('alertas:salvar', dados())); if (r) { toast(r, 'ok'); m.fechar(); } } }, 'Salvar'));
}

// ---------------------------------------------------------------- LGPD
export async function telaLgpd(): Promise<void> {
  const c = await comEspera(() => chamar<ConfigLgpd>('lgpd:config'));
  if (!c) return;
  const m = modal('Privacidade (LGPD)', { largura: 'min(760px, 95vw)', classe: 'modal-auto' });
  const n = (v: number) => ent(String(v), { type: 'number', min: '0', style: 'width:90px' });
  const aH = n(c.anosHistorico), aM = n(c.anosMensagens), aA = n(c.anosAuditoria);
  const dC = n(c.diasComprovante ?? 180), dV = n(c.diasConversa ?? 90);
  const codigo = ent('', { placeholder: 'código do cliente', style: 'width:160px' });
  const secao = (titulo: string, desc: string, ...corpo: HTMLElement[]) => h('section', { class: 'auto-sec' }, h('h3', null, titulo), h('p', { class: 'ajuda' }, desc), ...corpo);
  m.corpo.append(
    secao('Pedido de um cliente', 'Quando um cliente pede para ver ou apagar os dados dele. Vale só para o que o sistema de cobrança guarda (histórico, mensagens, acordos, PIX, ligações). O cadastro e os títulos ficam no ERP.',
      h('div', { class: 'integ-linha' }, campo('Cliente', codigo),
        h('button', { class: 'btn', style: 'align-self:end', onclick: async () => {
          const r = await comEspera(() => chamar<{ nome: string; conteudo: string }>('lgpd:exportarDados', codigo.value), 'Juntando os dados...');
          if (!r) return;
          const a = h('a', { href: URL.createObjectURL(new Blob([r.conteudo], { type: 'application/json' })), download: r.nome });
          document.body.appendChild(a); a.click(); a.remove();
        } }, 'Exportar dados'),
        h('button', { class: 'btn btn-vermelho', style: 'align-self:end', onclick: async () => {
          if (!codigo.value.trim()) { toast('Informe o código do cliente.', 'info'); return; }
          const conf = await perguntar(`Anonimizar o cliente ${codigo.value}?\n\nNomes, telefones, e-mails e observações dele no sistema de cobrança viram "ANONIMIZADO". Valores e datas ficam. Não dá para desfazer (só restaurando um backup).\n\nSó funciona se ele não tiver títulos em aberto. Digite ANONIMIZAR:`, 'Anonimizar cliente', '');
          if (conf === null) return;
          const r = await comEspera(() => chamar<string>('lgpd:anonimizar', codigo.value, conf));
          if (r) await alerta(r, 'Anonimização');
        } }, 'Anonimizar'))),
    secao('Prazo de guarda', 'Apaga automaticamente, toda madrugada, o que passar do prazo. 0 = não apagar. Converse com o jurídico/contador antes: dívidas podem ser cobradas por até 5 anos e o histórico serve de prova.',
      h('div', { class: 'integ-linha' }, campo('Histórico de cobrança (anos)', aH), campo('Mensagens e ligações (anos)', aM), campo('Auditoria (anos)', aA))),
    secao('Comprovantes e conversas', 'Dados com mais risco, que já vêm com prazo. Do comprovante de pagamento é apagado só o arquivo (imagem/PDF, que tem dado bancário), depois que o título foi baixado ou o comprovante foi recusado; nunca enquanto aguarda a baixa. Da ligação transcrita é apagada só a conversa: a nota, o checklist e o resumo ficam para os indicadores. 0 = não apagar.',
      h('div', { class: 'integ-linha' }, campo('Arquivo do comprovante (dias)', dC), campo('Conversa transcrita (dias)', dV))));
  m.rodape.append(
    h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'),
    h('button', { class: 'btn btn-verde', onclick: async () => {
      const r = await comEspera(() => chamar<string>('lgpd:salvar', { anosHistorico: Number(aH.value) || 0, anosMensagens: Number(aM.value) || 0, anosAuditoria: Number(aA.value) || 0, diasComprovante: Number(dC.value) || 0, diasConversa: Number(dV.value) || 0 }));
      if (r) { toast(r, 'ok'); m.fechar(); }
    } }, 'Salvar prazos'));
}
