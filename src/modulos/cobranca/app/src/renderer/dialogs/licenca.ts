// ============================================================
// LICENÇA DO SISTEMA (Supervisão → Sistema → Licença do sistema)
// O supervisor cola a chave enviada pelo fornecedor. A faixa no topo avisa quando
// a licença está para vencer, venceu ou o sistema está só para consulta.
// ============================================================
import { chamar } from '../api.js';
import { comEspera, h, modal, toast } from '../ui.js';

interface DadosLicenca { id: string; cnpj: string; nome: string; venc: string | null; usuarios: number; tolerancia: number; emitida: string; url?: string; teste?: boolean }
interface EstadoLicenca {
  situacao: 'OK' | 'AVISO' | 'TOLERANCIA' | 'SEM_CHAVE' | 'BLOQUEADA';
  mensagem: string; somenteConsulta: boolean; dados: DadosLicenca | null; diasParaVencer: number | null; usuariosAtivos: number;
}
const dataBr = (s: string) => s.split('-').reverse().join('/');
const doc = (d: string) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d);
const ROTULO: Record<EstadoLicenca['situacao'], string> = { OK: 'Válida', AVISO: 'Vencendo', TOLERANCIA: 'Vencida (em tolerância)', SEM_CHAVE: 'Sem licença', BLOQUEADA: 'Só consulta' };

// ---------- faixa no topo ----------
let timer: number | undefined;
let ehSup = false;
export function iniciarFaixaLicenca(supervisor: boolean): void {
  ehSup = supervisor;
  void atualizarFaixa();
  if (timer === undefined) timer = window.setInterval(() => void atualizarFaixa(), 30 * 60000);
}
export function pararFaixaLicenca(): void {
  if (timer !== undefined) { clearInterval(timer); timer = undefined; }
  document.getElementById('faixa-licenca')?.remove();
  document.body.classList.remove('com-faixa-licenca');
}
async function atualizarFaixa(): Promise<void> {
  let e: EstadoLicenca;
  try { e = await chamar<EstadoLicenca>('lic:estado'); } catch { return; }
  document.getElementById('faixa-licenca')?.remove();
  document.body.classList.remove('com-faixa-licenca');
  // operador só vê quando já afeta o trabalho dele; supervisor vê tudo
  const mostrar = e.situacao !== 'OK' && (ehSup || e.situacao === 'BLOQUEADA' || e.situacao === 'TOLERANCIA');
  if (!mostrar) return;
  const grave = e.situacao === 'BLOQUEADA';
  document.body.prepend(h('div', { id: 'faixa-licenca', class: grave ? 'grave' : '', role: 'status' },
    h('span', null, e.mensagem),
    ehSup ? h('button', { class: 'btn', onclick: () => void telaLicenca() }, 'Instalar licença') : null));
  document.body.classList.add('com-faixa-licenca');
}

// ---------- tela ----------
export async function telaLicenca(): Promise<void> {
  const e = await comEspera(() => chamar<EstadoLicenca>('lic:estado'));
  if (!e) return;
  const m = modal('Licença do sistema', { largura: '560px' });
  const d = e.dados;
  const linha = (rot: string, val: string | HTMLElement) => h('div', { class: 'lic-linha' }, h('span', { class: 'lic-rot' }, rot), h('span', null, val));
  m.corpo.append(
    h('div', { class: 'lic-resumo' },
      h('span', { class: `lic-selo lic-${e.situacao}` }, d?.teste && e.situacao !== 'BLOQUEADA' ? 'Teste grátis' : ROTULO[e.situacao]),
      e.mensagem ? h('p', { class: 'lic-msg' }, e.mensagem) : null,
      d ? h('div', { class: 'lic-dados' },
        linha('Licenciado para', d.nome),
        linha('CNPJ', doc(d.cnpj)),
        linha('Vale até', d.venc ? dataBr(d.venc) : 'sem vencimento'),
        linha('Usuários', `${e.usuariosAtivos} ativo(s) de ${d.usuarios} permitido(s)`),
        d.venc && !d.teste ? linha('Tolerância', `${d.tolerancia} dia(s) depois do vencimento`) : null,
        linha('Renovação', d.url ? 'automática (o sistema busca a licença nova sozinho)' : 'manual (cole a chave nova quando vencer)'),
        linha('Nº da licença', d.id)) : null));
  const txt = h('textarea', { class: 'lic-chave', rows: '5', placeholder: 'Cole aqui a chave enviada pelo fornecedor (começa com COB1.)', spellcheck: 'false' }) as HTMLTextAreaElement;
  m.corpo.append(h('label', { class: 'lic-label' }, d ? 'Instalar uma licença nova (renovação)' : 'Instalar a licença'), txt,
    h('p', { class: 'lic-ajuda' }, 'A chave fica presa ao CNPJ da empresa (Dados da empresa). Se o CNPJ ainda estiver em branco, ele passa a ser o da licença.'));
  const btn = h('button', { class: 'btn btn-primario', onclick: async () => {
    const chave = txt.value.trim();
    if (!chave) { toast('Cole a chave primeiro.', 'erro'); txt.focus(); return; }
    const r = await comEspera(() => chamar<string>('lic:instalar', chave), 'Conferindo a chave...');
    if (!r) return;
    toast(r, 'ok', 8000);
    m.fechar();
    void atualizarFaixa();
  } }, 'Instalar');
  const btRen = d?.url ? h('button', { class: 'btn', title: 'Pergunta agora ao fornecedor se já existe licença nova', onclick: async () => {
    const r = await comEspera(() => chamar<string>('lic:renovar'), 'Procurando licença nova...');
    if (!r) return;
    toast(r, 'ok', 8000);
    if (/renovada/.test(r)) { m.fechar(); void atualizarFaixa(); }
  } }, 'Procurar licença nova agora') : null;
  m.rodape.append(...(btRen ? [btRen] : []), h('button', { class: 'btn', onclick: m.fechar }, 'Fechar'), btn);
  setTimeout(() => txt.focus(), 50);
}
