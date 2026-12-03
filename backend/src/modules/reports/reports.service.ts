// Relatório de vendas por período.
//
// Reaproveita as MESMAS regras do painel (dashboard.service): só saídas efetivadas
// (Confirmado, Em separação, Saiu para entrega e Concluído) e o período vale pela
// data de registro da saída, em dias inteiros no horário de Brasília (decisão de 03/12/2026).
// "Valor vendido" = soma do TOTAL das saídas (produtos + frete − descontos); não é valor recebido.
import { totalsFor } from "../dashboard/dashboard.service.js";
import { defaultPeriod, validatePeriod } from "../dashboard/dashboard.period.js";

export interface SalesReportQuery {
  from?: string;
  to?: string;
  /** Id do vendedor, ou "none" para saídas sem vendedor. Sem o filtro: todas. */
  sellerId?: string;
}

export async function getSalesReport(query: SalesReportQuery) {
  const fallback = defaultPeriod();
  const period = validatePeriod({ from: query.from ?? fallback.from, to: query.to ?? fallback.to });
  const totals = await totalsFor(period, query.sellerId);
  return {
    period,
    sellerId: query.sellerId ?? null,
    ordersCount: totals.ordersCount,
    bagsSold: totals.bagsSold,
    salesTotal: totals.revenue,
  };
}
