// ============================================================
// INTEGRAÇÃO COM O ERP (Supervisão → Integrações)
// De onde vêm clientes e títulos: direto das tabelas do ERP (SQL Server, como sempre) ou das
// tabelas padrão do sistema, alimentadas pela carga a partir de qualquer banco (SQL Server, Oracle,
// PostgreSQL, MySQL, Firebird). Aqui ficam a conexão de cada base, o de-para e a carga.
// ============================================================
import { chamar } from '../api.js';
import { alerta, comEspera, confirmar, h, inteiro, limpar, modal, toast } from '../ui.js';

type Entidade = 'clientes' | 'tipos' | 'receber' | 'recebidas';
type TipoBanco = 'SQLSERVER_MESMO' | 'SQLSERVER' | 'ORACLE' | 'POSTGRES' | 'MYSQL' | 'FIREBIRD';
interface MapaEntidade { tabela: string; colunas: Record<string, string>; filtro?: string; consulta?: string }
interface ColunaPadrao { nome: string; tipo: string; obrigatoria?: boolean; rotulo: string; ajuda?: string }
interface Origem { base: string; tipo: TipoBanco; host?: string; porta?: number; banco?: string; usuario?: string; mapa?: Partial<Record<Entidade, MapaEntidade>>; temSenha: boolean; nomeBase: string; ativa: boolean; senha?: string }
interface Status {
  config: { modo: 'DIRETO' | 'PADRAO'; intervaloMin: number; diasRecebidas: number; mesesInicial: number; horasClientes: number; vigiaSeg: number };
  origens: Origem[];
  esquema: Record<Entidade, { tabela: string; rotulo: string; colunas: ColunaPadrao[] }>;
  mapaPadrao: Record<Entidade, MapaEntidade>; mapaEmBranco: Record<Entidade, MapaEntidade>;
  tipos: { tipo: TipoBanco; nome: string; porta?: number }[];
  ultimas: { base: string; tabela: string; inicio: string; fim: string | null; linhas: number | null; ok: boolean; erro: string | null; completa: boolean }[];
  contagem: { base: string; clientes: number; tipos: number; receber: number; recebidas: number }[];
  rodando: boolean; ultimaOk: string | null;
}
interface Resultado { base: string; tabela: Entidade; linhas: number; ok: boolean; erro?: string; segundos: number }

const ENTS: Entidade[] = ['tipos', 'clientes', 'receber', 'recebidas'];
const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-');
const ROT_BANCO: Partial<Record<TipoBanco, string>> = { ORACLE: 'Serviço (service name)', FIREBIRD: 'Arquivo do banco (.fdb) ou apelido' };

export async function telaIntegracaoErp(): Promise<void> {
  let st = await comEspera(() => chamar<Status>('erp:integracao'), 'Lendo a integração...');
  if (!st) return;
  const m = modal('Integração com o ERP', { largura: 'min(1180px, 97vw)' });
  let aba: 'carga' | 'conexao' | 'depara' = 'carga';
  let origens: Origem[] = JSON.parse(JSON.stringify(st.origens));
  let cfg = { ...st.config };
  let alterado = false;
  const area = h('div');
  const marcar = () => { alterado = true; btSalvar.classList.add('pendente'); };
  const chips = (['carga', 'conexao', 'depara'] as const).map((a) => h('button', { class: `chip${a === aba ? ' ativo' : ''}`, onclick: () => { aba = a; chips.forEach((c, i) => c.classList.toggle('ativo', ['carga', 'conexao', 'depara'][i] === a)); desenhar(); } },
    a === 'carga' ? 'Situação e carga' : a === 'conexao' ? 'Bases e conexão' : 'De-para das tabelas'));

  const recarregar = async () => {
    const n = await comEspera(() => chamar<Status>('erp:integracao'), 'Atualizando...');
    if (n) { st = n; if (!alterado) { origens = JSON.parse(JSON.stringify(n.origens)); cfg = { ...n.config }; } desenhar(); }
  };

  // ---------- aba: situação e carga ----------
  const telaCarga = () => {
    const s = st!;
    const num = (v: number, min: number, f: (n: number) => void) => { const i = h('input', { class: 'campo ie-num', type: 'number', min: String(min), value: String(v) }) as HTMLInputElement; i.addEventListener('input', () => { f(Number(i.value)); marcar(); }); return i; };
    const modo = (valor: 'DIRETO' | 'PADRAO', titulo: string, texto: string) => {
      const r = h('input', { type: 'radio', name: 'ie-modo', checked: cfg.modo === valor }) as HTMLInputElement;
      r.addEventListener('change', () => { cfg.modo = valor; marcar(); desenhar(); });
      return h('label', { class: `ie-modo${cfg.modo === valor ? ' ativo' : ''}` }, r, h('div', null, h('strong', null, titulo), h('div', { class: 'cinza' }, texto)));
    };
    const rodar = async (completa: boolean) => {
      if (alterado) { await alerta('Salve as mudanças antes de rodar a carga.'); return; }
      if (completa && !(await confirmar(`A carga completa relê tudo e traz as baixas dos últimos ${s.config.mesesInicial} meses. Pode levar alguns minutos. Rodar agora?`))) return;
      const r = await comEspera(() => chamar<Resultado[]>('erp:carga', completa), completa ? 'Carga completa: lendo o ERP...' : 'Carga: lendo o ERP...');
      if (!r) return;
      const erros = r.filter((x) => !x.ok);
      toast(erros.length ? `Carga com ${erros.length} erro(s). Veja a tabela.` : `Carga feita: ${inteiro(r.reduce((a, x) => a + x.linhas, 0))} linha(s).`, erros.length ? 'erro' : 'ok', 8000);
      await recarregar();
    };
    const nomeBase = (b: string) => origens.find((o) => o.base === b)?.nomeBase ?? b;
    const linhas = s.origens.flatMap((o) => ENTS.map((e) => {
      const u = s.ultimas.find((x) => x.base.toUpperCase() === o.base.toUpperCase() && x.tabela === e);
      const c = s.contagem.find((x) => x.base.toUpperCase() === o.base.toUpperCase());
      const seg = u?.fim ? (new Date(u.fim).getTime() - new Date(u.inicio).getTime()) / 1000 : null;
      return h('tr', null, h('td', null, h('strong', null, nomeBase(o.base))), h('td', null, s.esquema[e].rotulo),
        h('td', null, u ? dataHora(u.inicio) + (u.completa ? ' (completa)' : '') : h('span', { class: 'cinza' }, 'nunca')),
        h('td', { class: 'd' }, u?.linhas !== null && u?.linhas !== undefined ? inteiro(u.linhas) : '-'),
        h('td', { class: 'd' }, seg !== null ? `${seg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : '-'),
        h('td', null, !u ? '-' : u.ok ? h('span', { class: 'mt-selo mt-batida' }, 'ok') : h('span', { class: 'mt-selo mt-abaixo', title: u.erro ?? '' }, 'erro'), u && !u.ok ? h('div', { class: 'ie-erro' }, u.erro ?? '') : ''),
        h('td', { class: 'd' }, c ? inteiro(c[e]) : '0'));
    }));
    return h('div', null,
      h('div', { class: 'ie-modos' },
        modo('DIRETO', 'Ler direto do ERP (como hoje)', 'O sistema lê as tabelas Clientes, Contas a Receber, Contas Recebidas e Tipos de Documentos a Receber no SQL Server do ERP. Sem carga.'),
        modo('PADRAO', 'Usar as tabelas padrão do sistema', 'A carga copia os dados do banco do ERP (SQL Server, Oracle, PostgreSQL, MySQL ou Firebird) para as tabelas padrão, e o sistema lê só delas.')),
      cfg.modo === 'PADRAO' && s.config.modo !== 'PADRAO' ? h('div', { class: 'ie-aviso' }, 'Antes de salvar neste modo, rode a carga completa (com o modo atual) e confira se não deu erro. O sistema não deixa mudar sem uma carga certa.') : '',
      h('div', { class: 'ie-params' },
        h('label', { title: 'Consulta bem leve no ERP (quantidade e soma dos títulos e das baixas). Se algo mudou, roda a carga na hora. 0 = desligado' }, 'Conferir mudanças no ERP a cada (segundos)', num(cfg.vigiaSeg ?? 20, 0, (v) => { cfg.vigiaSeg = v; })),
        h('label', null, 'Carga geral a cada (minutos)', num(cfg.intervaloMin, 1, (v) => { cfg.intervaloMin = v; })),
        h('label', null, 'Baixas: reler os últimos (dias)', num(cfg.diasRecebidas, 1, (v) => { cfg.diasRecebidas = v; })),
        h('label', { title: 'A carga completa roda sozinha uma vez por dia, a partir das 19h' }, 'Carga completa: baixas dos últimos (meses)', num(cfg.mesesInicial, 1, (v) => { cfg.mesesInicial = v; }))),
      h('div', { class: 'ie-acoes' },
        h('button', { class: 'btn', onclick: () => void rodar(false), disabled: s.rodando }, s.rodando ? 'Carga rodando...' : 'Rodar carga agora'),
        h('button', { class: 'btn', onclick: () => void rodar(true), disabled: s.rodando }, 'Carga completa'),
        h('span', { class: 'cinza' }, s.config.modo === 'PADRAO'
          ? `Mudanças no ERP conferidas ${s.config.vigiaSeg ? `a cada ${s.config.vigiaSeg} s` : '(desligado)'} · carga geral a cada ${s.config.intervaloMin} min (clientes, tipos, títulos e baixas) · completa todo dia às 19h · dados do ERP de ${dataHora(s.ultimaOk)}`
          : 'A carga automática só roda no modo "tabelas padrão". Dá para rodar à mão para testar.')),
      h('div', { class: 'rolagem ie-tabela' }, h('table', { class: 'tabela mt-grade' },
        h('thead', null, h('tr', null, h('th', null, 'Base'), h('th', null, 'Tabela'), h('th', null, 'Última carga'), h('th', { class: 'd' }, 'Linhas lidas'), h('th', { class: 'd' }, 'Tempo'), h('th', null, 'Situação'), h('th', { class: 'd' }, 'Na tabela padrão'))),
        h('tbody', null, ...linhas))));
  };

  // ---------- aba: bases e conexão ----------
  const telaConexao = () => h('div', { class: 'ie-bases' }, ...origens.map((o) => {
    const sel = h('select', { class: 'campo' }, ...st!.tipos.map((t) => h('option', { value: t.tipo }, t.nome))) as HTMLSelectElement;
    sel.value = o.tipo;
    sel.addEventListener('change', async () => {
      const novo = sel.value as TipoBanco;
      const mudaFamilia = (novo.startsWith('SQLSERVER')) !== (o.tipo.startsWith('SQLSERVER'));
      if (mudaFamilia && Object.keys(o.mapa ?? {}).length && !(await confirmar('Mudar o tipo de banco apaga o de-para desta base (cada banco tem suas tabelas). Continuar?'))) { sel.value = o.tipo; return; }
      o.tipo = novo;
      if (mudaFamilia) o.mapa = JSON.parse(JSON.stringify(novo.startsWith('SQLSERVER') ? st!.mapaPadrao : st!.mapaEmBranco));
      o.porta = st!.tipos.find((t) => t.tipo === novo)?.porta;
      marcar(); desenhar();
    });
    const inp = (k: 'host' | 'banco' | 'usuario', ph: string) => { const i = h('input', { class: 'campo', value: String(o[k] ?? ''), placeholder: ph }) as HTMLInputElement; i.addEventListener('input', () => { o[k] = i.value; marcar(); }); return i; };
    const porta = h('input', { class: 'campo ie-num', type: 'number', value: o.porta ? String(o.porta) : '' }) as HTMLInputElement;
    porta.addEventListener('input', () => { o.porta = Number(porta.value) || undefined; marcar(); });
    const senha = h('input', { class: 'campo', type: 'password', autocomplete: 'new-password', placeholder: o.temSenha ? 'guardada (digite para trocar)' : 'senha' }) as HTMLInputElement;
    senha.addEventListener('input', () => { o.senha = senha.value; marcar(); });
    const mesmo = o.tipo === 'SQLSERVER_MESMO';
    return h('div', { class: 'ie-base' },
      h('div', { class: 'ie-base-cab' }, h('strong', null, o.nomeBase), h('span', { class: 'cinza' }, ` banco ${o.base}`), o.ativa ? '' : h('span', { class: 'mt-selo mt-sem' }, 'fora da carteira')),
      h('div', { class: 'ie-campos' },
        h('label', null, 'Tipo de banco do ERP', sel),
        mesmo ? h('div', { class: 'cinza ie-mesmo' }, `Lê o banco "${o.base}" no mesmo SQL Server do sistema, com o usuário do sistema.`) : '',
        mesmo ? '' : h('label', null, 'Servidor (endereço)', inp('host', 'ex.: 192.168.0.10')),
        mesmo ? '' : h('label', null, 'Porta', porta),
        mesmo ? '' : h('label', null, ROT_BANCO[o.tipo] ?? 'Banco (database)', inp('banco', o.tipo === 'ORACLE' ? 'ex.: ORCL' : 'nome do banco')),
        mesmo ? '' : h('label', null, 'Usuário (só leitura)', inp('usuario', 'usuário')),
        mesmo ? '' : h('label', null, 'Senha', senha)),
      h('div', { class: 'ie-acoes' }, h('button', { class: 'btn', onclick: async () => {
        const r = await comEspera(() => chamar<string>('erp:testarOrigem', o), 'Testando a conexão...');
        if (r) toast(r, 'ok', 6000);
      } }, 'Testar conexão'), h('button', { class: 'btn', onclick: () => { aba = 'depara'; baseDp = o.base; chips.forEach((c, i) => c.classList.toggle('ativo', i === 2)); desenhar(); } }, 'De-para desta base')));
  }));

  // ---------- aba: de-para ----------
  let baseDp = origens[0]?.base ?? '';
  let entDp: Entidade = 'receber';
  let colunasErp: string[] = [];
  const comConsulta = new Set<string>();   // base|tabela que usam consulta pronta
  const previa = h('div');
  const telaDepara = () => {
    const o = origens.find((x) => x.base === baseDp) ?? origens[0];
    if (!o) return h('div', { class: 'vazio' }, 'Nenhuma base cadastrada (Integrações → Servidor do banco).');
    o.mapa ??= {};
    const inicial = o.tipo.startsWith('SQLSERVER') ? st!.mapaPadrao[entDp] : st!.mapaEmBranco[entDp];
    const mp = (o.mapa[entDp] ??= JSON.parse(JSON.stringify(inicial)) as MapaEntidade);
    const esq = st!.esquema[entDp];
    const selBase = h('select', { class: 'campo' }, ...origens.map((x) => h('option', { value: x.base }, x.nomeBase))) as HTMLSelectElement;
    selBase.value = o.base;
    selBase.addEventListener('change', () => { baseDp = selBase.value; colunasErp = []; limpar(previa); desenhar(); });
    const tabs = h('div', { class: 'ie-ents' }, ...ENTS.map((e) => h('button', { class: `chip${e === entDp ? ' ativo' : ''}`, onclick: () => { entDp = e; colunasErp = []; limpar(previa); desenhar(); } }, st!.esquema[e].rotulo)));
    const chaveC = `${o.base}|${entDp}`;
    if (mp.consulta?.trim()) comConsulta.add(chaveC);
    const usaConsulta = comConsulta.has(chaveC);
    const tabela = h('input', { class: 'campo', value: mp.tabela ?? '', placeholder: 'ex.: Contas a Receber, FIN.TITULOS' }) as HTMLInputElement;
    tabela.addEventListener('input', () => { mp.tabela = tabela.value; marcar(); });
    const filtro = h('input', { class: 'campo', value: mp.filtro ?? '', placeholder: "opcional, ex.: SITUACAO = 'A'" }) as HTMLInputElement;
    filtro.addEventListener('input', () => { mp.filtro = filtro.value; marcar(); });
    const consulta = h('textarea', { class: 'campo ie-sql', rows: '6', placeholder: 'SELECT ... AS "Documento", ... FROM ...  (as colunas com os nomes padrão)' }) as HTMLTextAreaElement;
    consulta.value = mp.consulta ?? '';
    consulta.addEventListener('input', () => { mp.consulta = consulta.value; marcar(); });
    const modoCk = h('input', { type: 'checkbox', checked: usaConsulta }) as HTMLInputElement;
    modoCk.addEventListener('change', () => { if (modoCk.checked) comConsulta.add(chaveC); else { comConsulta.delete(chaveC); mp.consulta = ''; } marcar(); desenhar(); });
    const lista = h('datalist', { id: 'ie-cols' }, ...colunasErp.map((c) => h('option', { value: c })));
    const linhasCol = esq.colunas.map((c) => {
      const i = h('input', { class: 'campo', list: 'ie-cols', value: mp.colunas[c.nome] ?? '', placeholder: c.obrigatoria ? 'obrigatório' : 'deixe vazio se não tiver', disabled: usaConsulta }) as HTMLInputElement;
      i.addEventListener('input', () => { mp.colunas[c.nome] = i.value; marcar(); });
      return h('tr', null, h('td', null, h('strong', null, c.rotulo), c.obrigatoria ? h('span', { class: 'ie-obrig' }, ' *') : '', c.ajuda ? h('div', { class: 'cinza mt-sub' }, c.ajuda) : ''),
        h('td', null, h('code', null, c.nome)), h('td', null, i));
    });
    const preVisualizar = async () => {
      const r = await comEspera(() => chamar<{ sql: string; colunas: string[]; linhas: Record<string, unknown>[]; colunasErp: string[] }>('erp:previsualizar', o, entDp), 'Lendo o ERP...');
      if (!r) return;
      colunasErp = r.colunasErp;
      const fmt = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v).toLocaleDateString('pt-BR') : String(v));
      desenhar();
      limpar(previa).append(
        h('div', { class: 'mt-sub-tit' }, `Prévia: ${r.linhas.length} linha(s) (até 20)`),
        r.linhas.length ? h('div', { class: 'rolagem ie-previa' }, h('table', { class: 'tabela mt-grade' },
          h('thead', null, h('tr', null, ...r.colunas.map((c) => h('th', null, c)))),
          h('tbody', null, ...r.linhas.map((l) => h('tr', null, ...r.colunas.map((c) => h('td', null, fmt(l[c])))))))) : h('div', { class: 'cinza' }, 'A consulta não trouxe nenhuma linha.'),
        h('details', { class: 'ie-det' }, h('summary', null, 'Ver o SQL montado'), h('pre', { class: 'ie-pre' }, r.sql)),
        colunasErp.length ? h('div', { class: 'cinza mt-sub' }, `Colunas da tabela no ERP: ${colunasErp.join(', ')}`) : '');
    };
    return h('div', null,
      h('div', { class: 'ie-dp-topo' }, h('label', null, 'Base', selBase), tabs),
      h('label', { class: 'ie-liga' }, modoCk, h('span', null, 'Usar uma consulta pronta (SQL) em vez de tabela e colunas')),
      usaConsulta
        ? h('div', { class: 'ie-campos' }, h('label', { class: 'ie-largo' }, 'Consulta (cada coluna com o nome padrão da tabela abaixo)', consulta), h('label', null, 'Filtro (opcional)', filtro))
        : h('div', { class: 'ie-campos' }, h('label', { class: 'ie-largo' }, 'Tabela do ERP', tabela), h('label', { class: 'ie-largo' }, 'Filtro (opcional)', filtro)),
      lista,
      h('table', { class: 'tabela mt-grade ie-dp' },
        h('thead', null, h('tr', null, h('th', null, 'No sistema'), h('th', null, 'Coluna padrão'), h('th', null, usaConsulta ? 'Vem da consulta' : 'Coluna do ERP (ou expressão)'))),
        h('tbody', null, ...linhasCol)),
      h('div', { class: 'ie-acoes' },
        h('button', { class: 'btn', onclick: () => void preVisualizar() }, 'Pré-visualizar'),
        h('button', { class: 'btn', onclick: () => { o.mapa![entDp] = JSON.parse(JSON.stringify(inicial)); marcar(); desenhar(); } }, o.tipo.startsWith('SQLSERVER') ? 'Voltar ao padrão do ERP atual' : 'Limpar'),
        h('button', { class: 'btn', title: 'Baixa o de-para desta base num arquivo, para usar em outro cliente com o mesmo ERP', onclick: () => {
          const blob = new Blob([JSON.stringify({ tipo: o.tipo, mapa: o.mapa }, null, 2)], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `de-para-${o.base}.json` }) as HTMLAnchorElement; a.click();
        } }, 'Exportar de-para'),
        h('button', { class: 'btn', onclick: () => {
          const f = h('input', { type: 'file', accept: '.json,application/json' }) as HTMLInputElement;
          f.addEventListener('change', async () => {
            try {
              const j = JSON.parse(await f.files![0].text()) as { tipo?: TipoBanco; mapa?: Origem['mapa'] };
              if (!j.mapa) throw new Error('arquivo sem de-para');
              o.mapa = j.mapa; if (j.tipo) o.tipo = j.tipo; marcar(); desenhar(); toast('De-para importado. Confira e salve.', 'ok');
            } catch (e) { toast(`Não consegui ler o arquivo: ${(e as Error).message}`, 'erro'); }
          });
          f.click();
        } }, 'Importar de-para'),
        h('span', { class: 'cinza' }, 'Em "Coluna do ERP" vale o nome da coluna ou uma expressão do próprio banco (ex.: NR_TITULO || \'-\' || NR_PARCELA).')),
      previa);
  };

  const desenhar = () => {
    limpar(area).append(aba === 'carga' ? telaCarga() : aba === 'conexao' ? telaConexao() : telaDepara());
  };
  const btSalvar = h('button', { class: 'btn btn-primario', onclick: async () => {
    const r = await comEspera(() => chamar<string>('erp:salvarIntegracao', { config: cfg, origens }), 'Salvando...');
    if (!r) return;
    alterado = false; btSalvar.classList.remove('pendente');
    toast(r, 'ok', 6000);
    for (const o of origens) delete o.senha;
    await recarregar();
  } }, 'Salvar');
  m.corpo.append(h('div', { class: 'mt-abas' }, ...chips), area);
  m.rodape.append(h('button', { class: 'btn', onclick: () => void recarregar() }, 'Atualizar'), btSalvar, h('button', { class: 'btn', onclick: () => m.fechar() }, 'Fechar'));
  desenhar();
}
