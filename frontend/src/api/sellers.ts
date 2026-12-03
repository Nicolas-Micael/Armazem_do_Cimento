import { apiRequest, jsonBody } from "./client";
import { toQueryString, type ListParams } from "./listParams";
import type { Page } from "./types";

export interface Seller {
  id: string;
  name: string;
  /** Só números. */
  phone: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export function listSellers(params: ListParams) {
  return apiRequest<Page & { sellers: Seller[] }>(`/sellers${toQueryString(params)}`);
}

export function createSeller(data: { name: string; phone: string }) {
  return apiRequest<{ seller: Seller }>("/sellers", jsonBody("POST", data));
}

export function updateSeller(id: string, data: { name?: string; phone?: string; active?: boolean }) {
  return apiRequest<{ seller: Seller }>(`/sellers/${id}`, jsonBody("PATCH", data));
}
