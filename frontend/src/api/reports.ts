import { apiRequest } from "./client";
import type { Period } from "./dashboard";

/** Relatório de vendas: só saídas efetivadas, período pela data de registro. */
export interface SalesReport {
  period: Period;
  sellerId: string | null;
  ordersCount: number;
  bagsSold: number;
  /** Valor vendido (total das saídas) como texto, ex.: "633.49". Não é valor recebido. */
  salesTotal: string;
}

export function getSalesReport(period: Period, sellerId = "") {
  const query = new URLSearchParams({ from: period.from, to: period.to });
  if (sellerId) query.set("sellerId", sellerId);
  return apiRequest<SalesReport>(`/reports/sales?${query.toString()}`);
}
