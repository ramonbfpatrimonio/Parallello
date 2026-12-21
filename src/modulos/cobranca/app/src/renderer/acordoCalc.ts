// ============================================================
// CÁLCULO DO ACORDO (simulador)
// Cópia de main/core/acordo.ts para a tela (o servidor refaz a conta antes de gravar).
// ============================================================

export interface EntradaCalculo {
  original: number; juros: number; multa: number;   // soma dos títulos escolhidos
  descPrincipal: number; descJuros: number; descMulta: number; // %
  entrada: number;                                     // R$
  parcelas: number;                                    // 0 = só a entrada (à vista)
  taxaMes: number;                                     // % ao mês do parcelamento
}

export interface ResultadoCalculo {
  atualizado: number; desconto: number; valorAcordo: number; saldo: number;
  valorParcela: number; parcelas: number[]; totalPagar: number;
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function calcularAcordo(e: EntradaCalculo): ResultadoCalculo {
  const atualizado = r2(e.original + e.juros + e.multa);
  const desconto = r2(e.original * e.descPrincipal / 100 + e.juros * e.descJuros / 100 + e.multa * e.descMulta / 100);
  const valorAcordo = r2(atualizado - desconto);
  const entrada = Math.min(Math.max(0, r2(e.entrada)), valorAcordo);
  const saldo = r2(valorAcordo - entrada);
  const n = Math.max(0, Math.floor(e.parcelas));
  if (n === 0 || saldo <= 0) {
    return { atualizado, desconto, valorAcordo, saldo, valorParcela: 0, parcelas: [], totalPagar: r2(entrada + (n === 0 ? saldo : 0)) };
  }
  const i = e.taxaMes / 100;
  const pmt = i > 0 ? (saldo * i) / (1 - Math.pow(1 + i, -n)) : saldo / n;
  const p = r2(pmt);
  const parcelas = Array.from({ length: n }, () => p);
  // sem juros, a última parcela acerta os centavos para fechar o saldo exato
  if (i === 0) parcelas[n - 1] = r2(saldo - p * (n - 1));
  const totalPagar = r2(entrada + parcelas.reduce((s, x) => s + x, 0));
  return { atualizado, desconto, valorAcordo, saldo, valorParcela: p, parcelas, totalPagar };
}

/** Soma meses mantendo o dia (31/01 + 1 mês = 28/02 ou 29/02). */
export function somarMeses(d: Date, n: number): Date {
  const alvo = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  return new Date(alvo.getFullYear(), alvo.getMonth(), Math.min(d.getDate(), ultimo));
}

export function datasParcelas(primeira: Date, n: number, intervaloDias: number): Date[] {
  return Array.from({ length: n }, (_, k) => intervaloDias > 0
    ? new Date(primeira.getFullYear(), primeira.getMonth(), primeira.getDate() + k * intervaloDias)
    : somarMeses(primeira, k));
}
