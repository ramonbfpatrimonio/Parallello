// Tela "Evolução desde o início" (supervisão): como a cobrança estava antes do sistema e como ficou.

/** Um período da linha do tempo (semana ou mês). */
export interface PeriodoEvolucao {
  rotulo: string;              // "10/11" (semana) ou "nov/26" (mês)
  de: string; ate: string;     // dd/mm/aaaa (ate = último dia do período)
  fase: 'ANTES' | 'DEPOIS';    // antes ou depois do início do uso do sistema
  vencido: number;             // vencido em aberto no fim do período (ou hoje, no período atual)
  mais90: number;              // desse vencido, quanto tinha mais de 90 dias
  recebidoVencido: number;     // pagamentos de títulos já vencidos feitos no período
  recuperado: number;          // desses, os pagos depois de uma cobrança registrada (mesma regra do "Recuperado pela cobrança")
  registros: number;           // registros de cobrança feitos no período
  clientesContatados: number;  // clientes diferentes com registro no período
  acordos: number;             // acordos fechados no período
  valorAcordos: number;        // total a pagar dos acordos fechados no período
}

export interface DadosEvolucao {
  inicio: string;              // dd/mm/aaaa: dia em que a empresa começou a usar o sistema
  inicioDefinido: boolean;     // true = data definida pelo supervisor; false = primeiro registro de cobrança
  diasDeUso: number;
  granularidade: 'SEMANA' | 'MES';
  empresa: string; empresas: string[];
  janelaDias: number;          // dias para atribuir o recebimento à cobrança
  periodos: PeriodoEvolucao[];
  resumo: {
    vencidoInicio: number; vencidoHoje: number;
    mais90Inicio: number; mais90Hoje: number;
    /** média de recebimento de títulos vencidos a cada 30 dias, nos 90 dias antes do início e desde o início */
    recebidoMesAntes: number; recebidoMesDepois: number;
    recuperadoTotal: number;   // recuperado pela cobrança desde o início
    registrosTotal: number; clientesContatadosTotal: number;
    acordosTotal: number; valorAcordosTotal: number;
    clientesVencidosHoje: number; clientesVencidosSemContato: number;   // vencidos hoje sem nenhum registro desde o início
  };
}
