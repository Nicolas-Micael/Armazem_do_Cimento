import { apiRequest, jsonBody } from "./client";
import type { Payment, PaymentInput, PaymentMethod, PaymentStatus } from "./payments";
import type { Page } from "./types";

/** Um recebimento é um pagamento (com ou sem saída, com ou sem cliente identificado). */
export type Receipt = Payment;

export interface ReceiptTotals {
  /** Só Confirmados. */
  received: { total: string; count: number };
  /** Pendentes + A compensar: ainda não é dinheiro recebido. */
  toConfirm: { total: string; count: number };
  reversed: { total: string; count: number };
  /** Não estornados e sem cliente identificado (entram nos totais acima). */
  unidentified: { total: string; count: number };
}

export interface ReceiptEvent {
  action: string;
  title: string;
  userName: string;
  at: string;
  changes: { field: string; label: string; before: string | null; after: string | null }[];
}

export interface ReceiptListParams {
  from?: string;
  to?: string;
  customerId?: string;
  /** "true" = só sem cliente identificado; "false" = só identificados. */
  unidentified?: "true" | "false" | "";
  method?: PaymentMethod | "all";
  accountId?: string;
  status?: PaymentStatus | "all";
  page?: number;
}

export function listReceipts(params: ReceiptListParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "" && value !== "all") query.set(key, String(value));
  }
  return apiRequest<Page & { receipts: Receipt[]; totals: ReceiptTotals }>(`/receipts?${query.toString()}`);
}

export const getReceipt = (id: string) => apiRequest<{ receipt: Receipt; events: ReceiptEvent[] }>(`/receipts/${id}`);

export const createReceipt = (data: PaymentInput & { customerId?: string | null }) =>
  apiRequest<{ receipt: Receipt }>("/receipts", jsonBody("POST", data));

/** Depois de registrado, só o cliente e as observações mudam. */
export const updateReceipt = (id: string, data: { customerId?: string | null; notes?: string | null }) =>
  apiRequest<{ receipt: Receipt }>(`/receipts/${id}`, jsonBody("PATCH", data));
