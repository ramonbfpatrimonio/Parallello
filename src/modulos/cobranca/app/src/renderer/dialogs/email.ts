// E-mail de cobrança (antigo frmEmail) e disparo em massa de 7 dias.
import type { ClientePainel, EmailPreparado } from '../../shared/types.js';
import { aoProgresso, chamar } from '../api.js';
import { campo, comEspera, textoCarregando, confirmar, h, imprimir, modal, tabela, toast } from '../ui.js';

function telaEmail(e: EmailPreparado, cli: ClientePainel | null, permitirModelos: boolean, aoEnviar?: (para: string) => void, paraInicial?: string): void {
  const m = modal('Enviar e-mail de cobrança', { largura: '760px' });
  // cliente sem e-mail válido no cadastro: a tela abre do mesmo jeito; o "Para" vem com o e-mail de um contato
  // (+ Contato), se houver, ou em branco para o operador digitar
  const valido = (x: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x.trim());
  const doCadastro = e.para.split(/[;,]/).map((x) => x.trim()).filter(valido).join(', ');
  const doContato = (cli?.contatos ?? []).map((x) => x.email ?? '').find(valido) ?? '';
  const para = h('input', { class: 'campo', value: paraInicial || doCadastro || doContato, placeholder: 'Digite o e-mail do cliente (ex.: financeiro@cliente.com.br)' }) as HTMLInputElement;
  const semCadastro = !doCadastro && !paraInicial;
  const assunto = h('input', { class: 'campo', value: e.assunto });
  const corpo = h('textarea', { class: 'campo mono', rows: 18 }, e.corpo);
  corpo.value = e.corpo;
  let tipo = e.tipo;

  if (e.aviso) m.corpo.append(h('div', { class: 'auto-aviso' }, e.aviso));
  m.corpo.append(campo('Para (e-mail)', para));
  if (semCadastro) m.corpo.append(h('p', { class: 'ajuda', style: 'margin:-4px 0 10px;color:#9A5B00' },
    e.para.trim() ? `O e-mail do cadastro (${e.para.trim()}) não é válido. ` : 'Este cliente não tem e-mail no cadastro do ERP. ',
    doContato ? 'Veio o e-mail do contato do cliente; confira antes de enviar.' : 'Digite o e-mail para onde mandar. Para guardar, cadastre em + Contato ou no ERP.'));
  // e-mails do cadastro + e-mails alternativos dos contatos do cliente: um clique adiciona/remove no "Para"
  const opcoes: { email: string; rotulo: string }[] = [];
  const juntar = (email: string, rotulo: string) => {
    const x = email.trim().toLowerCase();
    if (x.includes('@') && !opcoes.some((o) => o.email === x)) opcoes.push({ email: x, rotulo });
  };
  for (const x of e.para.split(/[;,]/)) juntar(x, 'cadastro');
  for (const c of cli?.contatos ?? []) if (c.email) juntar(c.email, c.nome || 'contato');
  if (opcoes.length > 1) {
    const lista = () => para.value.split(/[;,]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const chips = h('div', { class: 'acoes-esq email-chips' }, h('span', { class: 'sub' }, 'Enviar também para:'));
    const pintar = () => { for (const b of chips.querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('btn-verde', lista().includes(b.dataset.email!)); };
    for (const o of opcoes) {
      const b = h('button', { class: 'btn btn-mini', title: o.rotulo, onclick: () => {
        const l = lista();
        para.value = (l.includes(o.email) ? l.filter((x) => x !== o.email) : [...l, o.email]).join(', ');
        pintar();
      } }, `✉ ${o.email}${o.rotulo !== 'cadastro' ? ` (${o.rotulo})` : ''}`);
      b.dataset.email = o.email;
      chips.append(b);
    }
    para.addEventListener('input', pintar);
    m.corpo.append(chips);
    pintar();
  }
  m.corpo.append(campo('Assunto', assunto));
  if (permitirModelos && cli) {
    const usar = async (modelo: 'AVENCER' | 'VENCEHOJE') => {
      const r = await comEspera(() => chamar<{ assunto: string; corpo: string; tipo: 'Cobrança' | 'Notificação' }>('email:modelo', cli, e.documento, modelo, e.valorPix));
      if (r) { assunto.value = r.assunto; corpo.value = r.corpo; tipo = r.tipo; }
    };
    m.corpo.append(h('div', { class: 'acoes-esq' },
      h('button', { class: 'btn btn-mini', onclick: () => void usar('AVENCER') }, 'Modelo: Notificação (a vencer)'),
      h('button', { class: 'btn btn-mini', onclick: () => void usar('VENCEHOJE') }, 'Modelo: Vence hoje')));
  }
  m.corpo.append(campo('Mensagem', corpo));

  const enviar = h('button', { class: 'btn btn-verde' }, 'ENVIAR E-MAIL');
  enviar.addEventListener('click', async () => {
    const ends = para.value.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    if (!ends.length || ends.some((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x))) { toast('Informe e-mail(s) válido(s), separados por vírgula.', 'erro'); para.focus(); return; }
    para.value = ends.join(', ');
    enviar.disabled = true;
    const r = await comEspera(() => chamar<string>('email:enviar', { ...e, para: para.value.trim(), assunto: assunto.value, corpo: corpo.value, tipo }), 'Enviando e-mail...');
    enviar.disabled = false;
    if (r) { toast(r, 'ok'); m.fechar(); aoEnviar?.(para.value.trim()); }
  });
  m.rodape.append(h('button', { class: 'btn', onclick: () => m.fechar() }, 'CANCELAR'), enviar);
}

export async function abrirEmailTitulo(cli: ClientePainel, documento: string, aoEnviar?: (para: string) => void, paraInicial?: string): Promise<void> {
  const e = await comEspera(() => chamar<EmailPreparado>('email:prepararTitulo', cli, documento));
  if (e) telaEmail(e, cli, true, aoEnviar, paraInicial);
}

export async function abrirEmailTodos(cli: ClientePainel, aoEnviar?: (para: string) => void, paraInicial?: string): Promise<void> {
  const e = await comEspera(() => chamar<EmailPreparado>('email:prepararTodos', cli));
  if (e) telaEmail(e, cli, false, aoEnviar, paraInicial);
}

interface LinhaDisparo { status: string; codigo: string; cliente: string; obs: string }

export async function disparoEmailVenceHoje(): Promise<void> {
  if (!(await confirmar('Enviar o e-mail "vence hoje" para todos os clientes com título vencendo hoje?\n\nQuem já recebeu esse aviso hoje ou pediu para não receber e-mails fica de fora.', 'Alerta vence hoje', 'Enviar', 'Voltar'))) return;
  aoProgresso((p) => textoCarregando(`Enviando e-mails... ${p.atual} de ${p.total}`));
  const r = await comEspera(() => chamar<LinhaDisparo[]>('email:disparoHoje'), 'Preparando o envio...');
  if (!r) return;
  relatorioDisparo(r, 'vence hoje');
}

function relatorioDisparo(r: LinhaDisparo[], nome: string): void {
  const env = r.filter((x) => x.status === 'ENVIADO').length;
  const sem = r.filter((x) => x.status === 'SEM E-MAIL').length;
  const fal = r.filter((x) => x.status === 'FALHA').length;
  const nao = r.filter((x) => x.status === 'NÃO ENVIADO').length;
  const m = modal(`Relatório do disparo de e-mails (${nome})`, { largura: '900px' });
  const t = tabela<LinhaDisparo>([
    { titulo: 'Status', valor: (l) => h('span', { class: `status st-${l.status === 'ENVIADO' ? 'ok' : l.status === 'FALHA' || l.status === 'NÃO ENVIADO' ? 'aviso' : 'erro'}` }, l.status) },
    { titulo: 'Código', valor: (l) => l.codigo },
    { titulo: 'Cliente', valor: (l) => l.cliente },
    { titulo: 'Observação', valor: (l) => l.obs },
  ], [...r].sort((a, b) => a.status.localeCompare(b.status)));
  m.corpo.append(h('p', null, `E-mails enviados: ${env} · Sem e-mail cadastrado: ${sem}${nao ? ` · Não enviados (já avisados ou pediram para sair): ${nao}` : ''} · Falhas de envio: ${fal}`), h('div', { class: 'rolagem' }, t));
  m.rodape.append(h('button', { class: 'btn', onclick: () => imprimir(`Relatório de disparo de e-mails (${nome})`, t) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}

export async function disparoEmail7Dias(): Promise<void> {
  if (!(await confirmar('Deseja disparar os e-mails de alerta (títulos que vencem nos próximos 7 dias) via SMTP para todos os clientes?', 'Disparo em massa'))) return;
  aoProgresso((p) => textoCarregando(`Enviando e-mails... ${p.atual} de ${p.total}`));
  const r = await comEspera(() => chamar<LinhaDisparo[]>('email:disparo7'), 'Preparando disparo...');
  if (!r) return;
  const env = r.filter((x) => x.status === 'ENVIADO').length;
  const sem = r.filter((x) => x.status === 'SEM E-MAIL').length;
  const fal = r.filter((x) => x.status === 'FALHA').length;
  const m = modal('Relatório do disparo de e-mails (7 dias)', { largura: '900px' });
  const t = tabela<LinhaDisparo>([
    { titulo: 'Status', valor: (l) => h('span', { class: `status st-${l.status === 'ENVIADO' ? 'ok' : l.status === 'FALHA' ? 'aviso' : 'erro'}` }, l.status) },
    { titulo: 'Código', valor: (l) => l.codigo },
    { titulo: 'Cliente', valor: (l) => l.cliente },
    { titulo: 'Observação', valor: (l) => l.obs },
  ], [...r].sort((a, b) => a.status.localeCompare(b.status)));
  m.corpo.append(h('p', null, `E-mails enviados: ${env} · Sem e-mail cadastrado: ${sem} · Falhas de envio: ${fal}`), h('div', { class: 'rolagem' }, t));
  m.rodape.append(h('button', { class: 'btn', onclick: () => imprimir('Relatório de disparo de e-mails (7 dias)', t) }, 'Imprimir'),
    h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
}
