// Tela/caixa de configuração do servidor do banco (antigo "Servidor do Banco").
import type { ConfigBanco, EstadoInicial } from '../../shared/types.js';
import { chamar } from '../api.js';
import { campo, comEspera, confirmar, h, limpar, modal, tabela, toast } from '../ui.js';
import { iniciar, raiz } from '../app.js';

function formulario(dados: ConfigBanco | null, aoSalvar: () => void, rodape: HTMLElement, corpo: HTMLElement): void {
  const inst = h('input', { class: 'campo', value: dados?.instancia ?? '', placeholder: 'ex.: SERVIDOR ou SERVIDOR\\SQLEXPRESS' });
  const banco = h('input', { class: 'campo', value: dados?.banco ?? '', placeholder: 'ex.: ERP.0001' });
  const usuario = h('input', { class: 'campo', value: dados?.usuario ?? '' });
  const senha = h('input', { class: 'campo', type: 'password', autocomplete: 'new-password', placeholder: dados ? '(deixe em branco para manter)' : '' });
  const msg = h('div', { class: 'ajuda' });
  // "localhost" ou "." só funciona no computador do SQL Server: avisa, porque os outros computadores não acham o banco
  const avisoInst = h('div', { class: 'aviso-app', style: 'margin:6px 0 0' });
  const conferirInst = () => {
    const local = /^(localhost|\.|\(local\)|127\.0\.0\.1)(\\|,|$)/i.test(inst.value.trim());
    avisoInst.hidden = !local;
    avisoInst.textContent = local ? 'Ao salvar, o sistema troca pelo nome deste computador (ex.: SERVIDOR-PC\\SQLEXPRESS), para os outros computadores também acharem o banco. Se o SQL Server estiver em outro computador, digite o nome ou o IP dele.' : '';
  };
  inst.addEventListener('input', conferirInst);
  conferirInst();
  const ler = (): ConfigBanco => ({ instancia: inst.value.trim(), banco: banco.value.trim(), usuario: usuario.value.trim(), senha: senha.value });
  corpo.append(
    campo('Instância do SQL Server', h('div', null, inst, avisoInst), 'Nome ou IP do computador onde está o SQL Server (ex.: SERVIDOR\\SQLEXPRESS ou 192.168.0.5\\SQLEXPRESS).'),
    campo('Banco de dados', banco),
    campo('Usuário do banco', usuario),
    campo('Senha', senha, 'A senha fica guardada criptografada no servidor do sistema.'),
    msg,
  );
  rodape.append(
    h('button', { class: 'btn', onclick: async () => {
      const r = await comEspera(() => chamar<string>('banco:testar', ler()), 'Testando conexão...');
      if (r) { msg.textContent = r; msg.className = 'ajuda ok'; }
    } }, 'Testar conexão'),
    h('button', { class: 'btn btn-primario', onclick: async () => {
      const r = await comEspera(() => chamar<string>('banco:salvar', ler()), 'Conectando...');
      if (r) { toast(r, 'ok'); aoSalvar(); }
    } }, 'Salvar e conectar'),
  );
}

// ---------- dentro do Parallello: a conexão é a do Parallello ----------
interface ConexaoPl { id: string; nome: string; instancia: string; banco: string; usuario: string; windows: boolean }
interface EstadoPl { conexoes: ConexaoPl[]; escolhida: string; erro: string; mensagem: string }

/** Seletor das conexões do Parallello (qual é a base principal da Cobrança). */
function seletorParallello(pl: EstadoPl, aoConectar: () => void, rodape: HTMLElement, corpo: HTMLElement): void {
  if (!pl.conexoes.length) {
    corpo.append(h('div', { class: 'aviso-app' }, 'Nenhuma conexão com o banco cadastrada no Parallello. ', pl.mensagem,
      ' Depois de cadastrar, feche a aba da Cobrança e abra de novo.'));
    return;
  }
  const sel = h('select', { class: 'campo' }, ...pl.conexoes.map((c) =>
    h('option', { value: c.id, selected: c.id === pl.escolhida }, `${c.nome} — ${c.banco} (${c.instancia})${c.windows ? ' · autenticação do Windows' : ''}`))) as HTMLSelectElement;
  corpo.append(
    campo('Conexão do Parallello (base principal)', sel, 'É nesse banco que ficam as tabelas da Cobrança (Cob_*). As outras empresas do mesmo servidor entram em "Empresas na carteira".'),
    h('p', { class: 'ajuda', style: 'margin:0' }, pl.mensagem),
  );
  rodape.append(h('button', { class: 'btn btn-primario', onclick: async () => {
    const r = await comEspera(() => chamar<string>('banco:usarParallello', sel.value), 'Conectando...');
    if (r) { toast(r, 'ok'); aoConectar(); }
  } }, pl.conexoes.length > 1 ? 'Usar esta conexão' : 'Conectar'));
}

/** Tela inteira (primeiro uso ou sem conexão). */
export async function telaBanco(e: EstadoInicial): Promise<void> {
  const pl = await chamar<EstadoPl | null>('banco:parallello').catch(() => null);
  if (pl) {
    const corpo = h('div', { class: 'form' });
    const rodape = h('div', { class: 'acoes' });
    limpar(raiz()).appendChild(h('div', { class: 'tela-centro' },
      h('div', { class: 'painel-login', style: 'width:560px' },
        h('h1', null, 'Cobrança'),
        h('p', { class: 'sub' }, pl.conexoes.length ? 'Não foi possível conectar ao banco do ERP.' : 'Falta a conexão com o banco do ERP.'),
        e.erroBanco ? h('div', { class: 'erro-box' }, e.erroBanco) : null,
        corpo, rodape,
        h('div', { class: 'versao' }, `versão ${e.versao}`))));
    seletorParallello(pl, () => void iniciar(), rodape, corpo);
    return;
  }
  const dados = await chamar<ConfigBanco | null>('banco:dados').catch(() => null);
  const corpo = h('div', { class: 'form' });
  const rodape = h('div', { class: 'acoes' });
  limpar(raiz()).appendChild(h('div', { class: 'tela-centro' },
    h('div', { class: 'painel-login', style: 'width:520px' },
      h('h1', null, 'Cobrança'),
      h('p', { class: 'sub' }, e.bancoConfigurado ? 'Não foi possível conectar ao banco de dados.' : 'Primeiro uso: informe o servidor do banco do ERP.'),
      e.erroBanco ? h('div', { class: 'erro-box' }, e.erroBanco) : null,
      corpo, rodape,
      h('div', { class: 'versao' }, `versão ${e.versao}`))));
  formulario(dados, () => void iniciar(), rodape, corpo);
}

interface BaseLista { banco: string; prefixo: string; nome: string; principal: boolean; ativa: boolean }

/** Caixa aberta pela supervisão: conexão + bases das empresas que entram na carteira. */
export async function dialogoBanco(): Promise<void> {
  const dados = await chamar<ConfigBanco | null>('banco:dados').catch(() => null);
  const pl = await chamar<EstadoPl | null>('banco:parallello').catch(() => null);
  const m = modal('Servidor do banco', { largura: '760px' });
  const conexao = h('div', { class: 'form' });
  const botoesConexao = h('div', { class: 'acoes', style: 'margin-top:4px' });
  if (pl) seletorParallello(pl, () => void carregarBases(), botoesConexao, conexao);
  else formulario(dados, () => void carregarBases(), botoesConexao, conexao);

  // ---------- bases das empresas ----------
  const area = h('div', { class: 'rolagem' });
  const novo = h('input', { class: 'campo', placeholder: 'Banco no servidor (ex.: ERP.0002)' });
  const novoNome = h('input', { class: 'campo', placeholder: 'Nome reduzido (ex.: FILIAL)', maxlength: 30, style: 'max-width:200px' });
  const carregarBases = async () => {
    const lista = await comEspera(() => chamar<BaseLista[]>('bases:listar'), 'Lendo as bases...');
    if (!lista) return;
    limpar(area).appendChild(tabela<BaseLista>([
      { titulo: 'Nome reduzido (aparece no painel)', valor: (b) => {
        const inp = h('input', { class: 'campo', value: b.nome === b.banco ? '' : b.nome, placeholder: 'ex.: MATRIZ', maxlength: 30, style: 'max-width:220px' });
        const salvar = h('button', { class: 'btn-mini', onclick: async () => {
          const r = await comEspera(() => chamar<string>('bases:renomear', b.banco, inp.value, b.principal));
          if (r) { toast(r, 'ok'); await carregarBases(); }
        } }, 'Salvar');
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') salvar.click(); });
        return h('span', { class: 'barra-acoes', style: 'flex-wrap:nowrap' }, inp, salvar);
      } },
      { titulo: 'Banco', valor: (b) => b.banco },
      { titulo: 'Sigla', valor: (b) => (b.principal ? h('span', { class: 'status st-ok' }, 'principal') : b.prefixo), classe: 'c' },
      { titulo: 'Na carteira', valor: (b) => h('span', { class: `status ${b.ativa ? 'st-ok' : 'st-cancelada'}` }, b.ativa ? 'Sim' : 'Fora'), classe: 'c' },
      { titulo: '', valor: (b) => b.ativa
        ? h('button', { class: 'btn-mini', onclick: async () => {
            const aviso = b.principal
              ? `Tirar os títulos de ${b.nome} da carteira?\n\nA conexão e os dados do sistema de cobrança (histórico, tarefas, usuários) continuam nesse banco.`
              : `Tirar a base ${b.banco} (${b.nome}) da carteira?\n\nOs títulos dela deixam de aparecer. O histórico já gravado não é apagado.`;
            if (!(await confirmar(aviso, 'Remover base'))) return;
            const r = await comEspera(() => chamar<string>('bases:remover', b.banco));
            if (r) { toast(r, 'ok', 6000); await carregarBases(); }
          } }, 'Remover')
        : h('button', { class: 'btn-mini', onclick: async () => {
            const r = await comEspera(() => chamar<string>('bases:incluir', b.banco, b.nome === b.banco ? '' : b.nome), 'Conferindo a base...');
            if (r) { toast(r, 'ok', 6000); await carregarBases(); }
          } }, 'Incluir de novo'), classe: 'c' },
    ], lista, { classeLinha: (b) => (b.ativa ? '' : 'inativa') }));
  };
  const incluir = async () => {
    if (!novo.value.trim()) return void toast('Informe o nome do banco no servidor.', 'erro');
    const r = await comEspera(() => chamar<string>('bases:incluir', novo.value, novoNome.value), 'Conferindo a base...');
    if (r) { toast(r, 'ok', 7000); novo.value = ''; novoNome.value = ''; await carregarBases(); }
  };
  novo.addEventListener('keydown', (e) => { if (e.key === 'Enter') novoNome.focus(); });
  novoNome.addEventListener('keydown', (e) => { if (e.key === 'Enter') void incluir(); });

  m.corpo.append(
    h('div', { class: 'det-rot', style: 'margin-bottom:6px' }, 'Conexão (base principal)'),
    conexao, botoesConexao,
    h('div', { class: 'agenda-lista' },
      h('div', { class: 'det-rot' }, 'Empresas na carteira'),
      h('p', { class: 'ajuda', style: 'margin:0 0 6px' },
        'Inclua os bancos das outras empresas que ficam neste mesmo servidor. Os títulos de todas aparecem juntos no painel. ' +
        'Clientes com o mesmo CPF/CNPJ viram um só, e cada título mostra o nome reduzido da empresa, definido aqui.'),
      area,
      h('div', { class: 'barra-acoes', style: 'margin-top:8px' }, novo, novoNome,
        h('button', { class: 'btn btn-verde', onclick: () => void incluir() }, 'Incluir base'))));
  m.rodape.append(h('button', { class: 'btn btn-primario', onclick: () => m.fechar() }, 'Fechar'));
  await carregarBases();
}
