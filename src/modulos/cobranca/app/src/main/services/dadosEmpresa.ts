// ============================================================
// DADOS DA EMPRESA: nome que aparece no topo do sistema, no login,
// nos e-mails e no portal do cliente, mais o logotipo.
// Fica no grupo EMPRESA da Cob_Config.
// ============================================================
import { lerConfiguracao, salvarGrupo } from './configuracoes';
import type { DadosEmpresa } from '../../shared/types';

const CAMPOS: Record<keyof Omit<DadosEmpresa, 'logo'>, string> = {
  nome: 'Nome no sistema', razaoSocial: 'Razão social', cnpj: 'CNPJ', telefone: 'Telefone',
  whatsapp: 'WhatsApp', email: 'E-mail', site: 'Site', endereco: 'Endereço',
};
const MAX_LOGO = 400 * 1024;   // ~300 KB de imagem
let cache: { em: number; d: DadosEmpresa } | null = null;

export async function lerDadosEmpresa(): Promise<DadosEmpresa> {
  if (cache && Date.now() - cache.em < 60_000) return cache.d;
  const m = await lerConfiguracao('EMPRESA');
  const d = { logo: m['Logo'] ?? '' } as DadosEmpresa;
  for (const [k, rot] of Object.entries(CAMPOS)) (d as unknown as Record<string, string>)[k] = (m[rot] ?? '').trim();
  cache = { em: Date.now(), d };
  return d;
}

/** Nome e logo para o topo e o login (sem os demais dados). */
export async function marcaEmpresa(): Promise<{ nome: string; logo: string }> {
  try { const d = await lerDadosEmpresa(); return { nome: d.nome, logo: d.logo }; } catch { return { nome: '', logo: '' }; }
}

export async function salvarDadosEmpresa(d: DadosEmpresa, usuario: string): Promise<string> {
  const nome = String(d.nome ?? '').trim();
  if (!nome) throw new Error('Informe o nome da empresa (é o que aparece no topo do sistema).');
  if (nome.length > 60) throw new Error('O nome no sistema pode ter no máximo 60 letras. Use a razão social para o nome completo.');
  const logo = String(d.logo ?? '');
  if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo)) throw new Error('O logotipo precisa ser uma imagem PNG, JPG ou WEBP.');
  if (logo.length > MAX_LOGO) throw new Error('O logotipo está muito grande. Use uma imagem de até 300 KB.');
  const email = String(d.email ?? '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('O e-mail da empresa não parece válido.');
  const valores: Record<string, string> = { Logo: logo };
  for (const [k, rot] of Object.entries(CAMPOS)) valores[rot] = String((d as unknown as Record<string, string>)[k] ?? '').trim().slice(0, 200);
  valores['Nome no sistema'] = nome;
  await salvarGrupo('EMPRESA', valores, usuario);
  cache = null;
  return 'Dados da empresa salvos.';
}
