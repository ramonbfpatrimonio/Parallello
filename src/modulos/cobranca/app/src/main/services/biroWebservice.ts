// ============================================================
// WEBSERVICE DO BIRÔ — ponto de encaixe
// Cada birô (Serasa, SPC, Boa Vista) tem o seu webservice, com endereço, autenticação e
// formato próprios, descritos no manual técnico que vem com o contrato. Quando o manual
// chegar, basta escrever o provedor dele aqui (incluir / excluir) e registrar em PROVEDORES:
// a tela, a validação dos dados, o controle de lotes e a atualização do funil já usam
// este caminho e não mudam.
// ============================================================
import type { ConfigBiro } from '../../shared/types';

/** Um título pronto para ir ao birô (os mesmos dados que vão no arquivo). */
export interface ItemBiro {
  idNegativacao: number; documento: string; contrato: string; valor: number; vencimento: string;
  devedorDocumento: string; tipoPessoa: 'J' | 'F'; devedorNome: string;
  endereco: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; cep: string;
  codigoCliente: string; empresa: string;
  dados: Record<string, unknown>;   // todos os campos (os mesmos nomes do layout do arquivo)
}
export interface RespostaBiro { documento: string; ok: boolean; codigo: string; mensagem: string; protocolo?: string }
export interface AcessoWs { url: string; usuario: string; senha: string; ambiente: 'HOMOLOGACAO' | 'PRODUCAO'; codigoAssociado: string }

export interface ProvedorBiro {
  nome: string;
  incluir(itens: ItemBiro[], acesso: AcessoWs, cfg: ConfigBiro): Promise<RespostaBiro[]>;
  excluir(itens: ItemBiro[], acesso: AcessoWs, cfg: ConfigBiro): Promise<RespostaBiro[]>;
}

/** Provedores prontos. Vazio até termos o manual técnico de cada birô contratado. */
const PROVEDORES: Partial<Record<ConfigBiro['biro'], ProvedorBiro>> = {};

export const NOME_BIRO: Record<ConfigBiro['biro'], string> = { SERASA: 'Serasa Experian', SPC: 'SPC Brasil (CDL)', BOAVISTA: 'Boa Vista / Equifax' };

export function provedorWs(biro: ConfigBiro['biro']): ProvedorBiro | null {
  return PROVEDORES[biro] ?? null;
}

/** Só confere se o endereço responde (rede, certificado, firewall). Não envia dado nenhum. */
export async function testarEndereco(url: string): Promise<string> {
  const u = String(url ?? '').trim();
  if (!/^https:\/\/[^/\s]+/i.test(u)) throw new Error('Informe o endereço do webservice começando com https://');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(u, { method: 'GET', signal: ctl.signal });
    return `O endereço respondeu (HTTP ${r.status}). A conexão chega até o birô; o envio de verdade depende do usuário, da senha e do provedor configurado.`;
  } catch (e) {
    const m = (e as Error).name === 'AbortError' ? 'não respondeu em 15 segundos' : (e as Error).message;
    throw new Error(`Não consegui chegar ao endereço: ${m}. Confira o endereço, a internet e o firewall.`);
  } finally { clearTimeout(t); }
}
