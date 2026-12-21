// ============================================================
// LEITURAS PESADAS DO ERP EM MEMÓRIA, POR POUCO TEMPO
// A supervisão e o painel pedem várias coisas ao mesmo tempo e quase todas leem a carteira inteira
// do ERP. Aqui a mesma leitura é feita UMA vez: quem pedir junto espera a mesma consulta, e o resultado
// vale por alguns segundos. Qualquer gravação no sistema apaga tudo (esquecerMemo), então depois de
// registrar, baixar, distribuir... a próxima leitura vem fresca do banco.
// ============================================================
const mapa = new Map<string, { em: number; v: Promise<unknown> }>();

export function memo<T>(chave: string, validadeMs: number, fn: () => Promise<T>): Promise<T> {
  const x = mapa.get(chave);
  if (x && Date.now() - x.em < validadeMs) return x.v as Promise<T>;
  const v = fn();
  mapa.set(chave, { em: Date.now(), v });
  v.catch(() => { if (mapa.get(chave)?.v === v) mapa.delete(chave); });   // erro não fica guardado
  return v;
}

export function esquecerMemo(): void { mapa.clear(); }

/** Canais que só leem: não apagam o que está em memória. Os outros (gravações) apagam. */
const SO_LEITURA = /^(inicio:|app:|auth:(login|sair)$|sup:(painel|desempenho|ritmo|naoAtendidos|recuperados|conferenciaRegra)$|agenda:(painel|lembretes|lembreteDia|historicoDocs|alteracoesOperador)$|neg:pendencias$|acordo:contarPendentes$|erp:(ultimaCarga|integracao)$|comp:(semBaixa|paraConfirmar|paraAprovar|pendencias|opsSemBaixa)$|retorno:pendente$|dist:cobertura$|terc:listar$|painel:carregar$|op:resumo$|cli:|detalhe|rel:|bi:|lic:estado$|empresa:dados$|banco:(dados|parallello)$|bases:listar$|metas:ler$|cfg:ler|perm:)/;
/**
 * Telas de consulta (menu da supervisão, relatórios, painéis): a resposta fica guardada por 30 segundos
 * para quem pedir de novo (voltar para uma opção do menu abre na hora) e quem pede junto espera a mesma.
 * Qualquer gravação apaga, e o botão Atualizar das telas também.
 */
const CANAIS_GUARDADOS = /^(sup:(painel|desempenho|ritmo|naoAtendidos|recuperados|conferenciaRegra|bi|previsao|detalhe)|agenda:(painel|alteracoesOperador|clientesOperador|acordos|naoExecutados)|neg:(pendencias|funil)|acordo:(contarPendentes|lista|pendentes)|erp:ultimaCarga|comp:(semBaixa|paraConfirmar|paraAprovar|pendencias|opsSemBaixa|listar|creditos)|retorno:(pendente|listar)|dist:cobertura|terc:(listar|repasses)|semcont:listar|qual:(painel|pendentes)|op:meuDia|painel:(carteira|resultados|carregar)|op:resumo|resumo:(ligacoes|agendamentos|ligacoesOperador)|hist:geral|dono:resultado|evol:dados|metas:historico|vend:tela|rel:(gerencial|foto|comissao)|tarefas:(listar|painel|operadores)|doc:(clientesPagos|titulosPagos)|aud:listar)$/;
export const canalGuardado = (nome: string): boolean => CANAIS_GUARDADOS.test(nome);
export function canalGrava(nome: string): boolean { return !SO_LEITURA.test(nome) && !CANAIS_GUARDADOS.test(nome); }

/** Lê a carteira em segundo plano (ao conectar e ao entrar), para a supervisão já abrir com ela em memória. */
let aquecer: (() => Promise<unknown>) | null = null;
export function definirAquecimento(fn: () => Promise<unknown>): void { aquecer = fn; }
export function aquecerMemo(): void { if (aquecer) void aquecer().catch(() => undefined); }
