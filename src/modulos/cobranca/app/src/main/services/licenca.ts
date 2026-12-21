// ============================================================
// LICENÇA: dentro do Parallello a Cobrança NÃO tem licença própria.
// Quem libera o uso é o Parallello (módulos contratados pela empresa e liberados para o usuário).
// As funções continuam aqui, sem efeito, para o resto do sistema não precisar mudar.
// ============================================================
export type SituacaoLicenca = 'OK';
export interface EstadoLicenca {
  situacao: SituacaoLicenca;
  mensagem: string;
  somenteConsulta: boolean;
  dados: null;
  diasParaVencer: number | null;
  usuariosAtivos: number;
}

const LIVRE: EstadoLicenca = { situacao: 'OK', mensagem: '', somenteConsulta: false, dados: null, diasParaVencer: null, usuariosAtivos: 0 };

export function limparCacheLicenca(): void { /* sem licença */ }
export async function estadoLicenca(): Promise<EstadoLicenca> { return LIVRE; }
export async function conferirLimiteUsuarios(): Promise<void> { /* sem limite de usuários */ }
export async function conferirCnpjEmpresa(_cnpjNovo: string): Promise<void> { /* sem licença presa ao CNPJ */ }
export function iniciarRenovacao(_versao: string): void { /* nada a renovar */ }
export async function conferirCanalLicenca(_canal: string): Promise<void> { /* tudo liberado */ }
export async function tarefaLiberada(_tarefa: string): Promise<boolean> { return true; }
