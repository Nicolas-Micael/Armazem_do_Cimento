import type { Seller } from "../../generated/prisma/client.js";

export function toPublicSeller(seller: Seller) {
  return {
    id: seller.id,
    name: seller.name,
    phone: seller.phone,
    active: seller.active,
    createdAt: seller.createdAt.toISOString(),
    updatedAt: seller.updatedAt.toISOString(),
  };
}

export function sellerAuditSnapshot(seller: Seller) {
  const { createdAt: _c, updatedAt: _u, ...rest } = toPublicSeller(seller);
  return rest;
}
