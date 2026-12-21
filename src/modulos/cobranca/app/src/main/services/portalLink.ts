// Link de autoatendimento do cliente ({link} nas mensagens). Vazio enquanto o portal estiver desligado.
// (A geração de verdade fica em portal.ts; este arquivo evita dependência circular com e-mail/WhatsApp.)
let gerador: ((codigo: string) => Promise<string>) | null = null;

export function definirGeradorDeLink(fn: (codigo: string) => Promise<string>): void { gerador = fn; }

export async function linkCliente(codigo: string): Promise<string> {
  if (!gerador) return '';
  try { return await gerador(codigo); } catch { return ''; }
}
