// Regras de negócio dos vendedores. Vendedor não é usuário: não faz login.
// Nunca é apagado; desativar tira o vendedor das listas de novas saídas e mantém o histórico.
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { ConflictError, NotFoundError } from "../../lib/errors.js";
import type { ListQuery } from "../../lib/schemas.js";
import { onlyDigits } from "../../lib/document.js";
import { recordAudit } from "../audit/audit.service.js";
import { sellerAuditSnapshot, toPublicSeller } from "./sellers.mapper.js";
import type { CreateSellerInput, UpdateSellerInput } from "./sellers.schemas.js";

type Tx = Prisma.TransactionClient;

/** Evita dois vendedores com o mesmo nome, sem diferenciar maiúsculas de minúsculas. */
async function assertNameAvailable(tx: Tx, name: string, exceptId?: string) {
  const same = await tx.seller.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId && { id: { not: exceptId } }) },
  });
  if (same) throw new ConflictError(`Já existe um vendedor com o nome "${same.name}".`);
}

export async function listSellers(query: ListQuery) {
  const digits = onlyDigits(query.search);
  const where: Prisma.SellerWhereInput = {
    ...(query.status === "active" && { active: true }),
    ...(query.status === "inactive" && { active: false }),
    ...(query.search && {
      OR: [{ name: { contains: query.search, mode: "insensitive" } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])],
    }),
  };
  const [sellers, total] = await prisma.$transaction([
    prisma.seller.findMany({ where, orderBy: { name: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.seller.count({ where }),
  ]);
  return { sellers: sellers.map(toPublicSeller), total, page: query.page, pageSize: query.pageSize };
}

export async function getSeller(id: string) {
  const seller = await prisma.seller.findUnique({ where: { id } });
  if (!seller) throw new NotFoundError("Vendedor não encontrado.");
  return toPublicSeller(seller);
}

export async function createSeller(actorId: string, input: CreateSellerInput) {
  const seller = await prisma.$transaction(async (tx) => {
    await assertNameAvailable(tx, input.name);
    const created = await tx.seller.create({ data: { name: input.name, phone: input.phone ?? null } });
    await recordAudit(tx, { userId: actorId, action: "seller.create", entityType: "seller", entityId: created.id, after: sellerAuditSnapshot(created) });
    return created;
  });
  return toPublicSeller(seller);
}

export async function updateSeller(actorId: string, id: string, input: UpdateSellerInput) {
  const seller = await prisma.$transaction(async (tx) => {
    const current = await tx.seller.findUnique({ where: { id } });
    if (!current) throw new NotFoundError("Vendedor não encontrado.");
    if (input.name !== undefined) await assertNameAvailable(tx, input.name, id);
    const updated = await tx.seller.update({ where: { id }, data: input });
    await recordAudit(tx, {
      userId: actorId,
      action: "seller.update",
      entityType: "seller",
      entityId: id,
      before: sellerAuditSnapshot(current),
      after: sellerAuditSnapshot(updated),
    });
    return updated;
  });
  return toPublicSeller(seller);
}
