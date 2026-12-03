// Recebimentos de Pagamentos: todas as entradas financeiras, com ou sem saída e com ou sem cliente identificado.
//
// Reaproveita a tabela de pagamentos (decisão de 03/12/2026): a situação inicial por meio, a conta de destino, o
// estorno com motivo e o histórico são os mesmos dos pagamentos de uma saída. O que muda aqui:
// - o recebimento avulso não pertence a uma saída (order_id vazio) e o cliente é opcional;
// - depois de registrado só se altera o CLIENTE e as OBSERVAÇÕES; o resto exige estorno + novo lançamento;
// - nada é apagado: identificar o cliente atualiza o mesmo lançamento (sem duplicar valor) e fica na auditoria.
// Leitura provisória P-I-1: o período da lista usa a "data do recebimento" informada no lançamento
// (o painel usa a data da confirmação, por isso os dois podem diferir em Pix/cheque conferidos depois).
import type { Prisma } from "../../generated/prisma/client.js";
import { ConflictError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { Decimal, moneyToString } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { recordAudit } from "../audit/audit.service.js";
import { accountNames, createPaymentRow, resolveAccount } from "../payments/payments.service.js";
import { paymentAuditSnapshot, paymentInclude, toPublicPayment } from "../payments/payments.mapper.js";
import type { CreateReceiptInput, ReceiptListQuery, UpdateReceiptInput } from "./receipts.schemas.js";

type Tx = Prisma.TransactionClient;

const toDate = (value: string) => new Date(`${value}T00:00:00Z`);

async function assertCustomer(tx: Tx, customerId: string) {
  // Cliente inativo ainda pode receber o vínculo: o dinheiro entrou de qualquer forma.
  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new ValidationError("Cliente não encontrado.", [{ field: "customerId", message: "Cliente não encontrado." }]);
}

/** Registra um recebimento sem saída. O cliente é opcional ("não identificado"). */
export async function createReceipt(actorId: string, input: CreateReceiptInput) {
  return prisma.$transaction(async (tx) => {
    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new ValidationError("O valor deve ser maior que zero.", [{ field: "amount", message: "O valor deve ser maior que zero." }]);
    }
    if (input.customerId) await assertCustomer(tx, input.customerId);
    const account = await resolveAccount(tx, input.method, input.accountId);
    const created = await createPaymentRow(tx, actorId, { orderId: null, customerId: input.customerId ?? null }, input, amount, account.id);
    return toPublicPayment(created, await accountNames(tx));
  });
}

function buildWhere(query: ReceiptListQuery): Prisma.PaymentWhereInput {
  return {
    ...(query.status !== "all" && { status: query.status }),
    ...(query.method !== "all" && { method: query.method }),
    ...(query.accountId && { accountId: query.accountId }),
    ...(query.unidentified === "true" && { customerId: null }),
    ...(query.unidentified === "false" && { customerId: { not: null } }),
    // "Cliente" e "sem cliente identificado" juntos não fazem sentido: o cliente escolhido vale.
    ...(query.customerId && { customerId: query.customerId }),
    ...((query.from || query.to) && {
      receivedAt: { ...(query.from && { gte: toDate(query.from) }), ...(query.to && { lte: toDate(query.to) }) },
    }),
  };
}

/**
 * Lista com filtros e totais sobre TODO o filtro (não só a página).
 * Totais: Recebido = Confirmados; A confirmar = Pendentes + A compensar (ainda não é recebido);
 * Estornados ficam à parte e nunca entram nos totais; "Sem cliente" soma os não estornados sem cliente.
 */
export async function listReceipts(query: ReceiptListQuery) {
  const where = buildWhere(query);
  const [rows, total, byStatus, unidentified] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: paymentInclude,
      orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.payment.count({ where }),
    prisma.payment.groupBy({ by: ["status"], where, _sum: { amount: true }, _count: true }),
    prisma.payment.aggregate({ where: { AND: [where, { customerId: null, status: { not: "REVERSED" } }] }, _sum: { amount: true }, _count: true }),
  ]);

  const sum = (...statuses: string[]) =>
    byStatus.filter((row) => statuses.includes(row.status)).reduce((acc, row) => acc.plus(new Decimal(row._sum.amount?.toString() ?? "0")), new Decimal(0));
  const count = (...statuses: string[]) => byStatus.filter((row) => statuses.includes(row.status)).reduce((acc, row) => acc + row._count, 0);

  const names = await accountNames(prisma);
  return {
    receipts: rows.map((row) => toPublicPayment(row, names)),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totals: {
      received: { total: moneyToString(sum("CONFIRMED")), count: count("CONFIRMED") },
      toConfirm: { total: moneyToString(sum("PENDING", "TO_CLEAR")), count: count("PENDING", "TO_CLEAR") },
      reversed: { total: moneyToString(sum("REVERSED")), count: count("REVERSED") },
      unidentified: { total: moneyToString(new Decimal(unidentified._sum.amount?.toString() ?? "0")), count: unidentified._count },
    },
  };
}

const AUDIT_TITLES: Record<string, string> = {
  "payment.create": "Recebimento registrado",
  "payment.confirm": "Recebimento confirmado",
  "payment.clear": "Cheque compensado",
  "payment.reverse": "Recebimento estornado",
  "payment.identify_customer": "Cliente identificado",
  "payment.update_notes": "Observações alteradas",
};

type Snapshot = Record<string, unknown>;

/** Mudanças de cliente e observações entre dois snapshots da auditoria. */
function diffSnapshots(before: Snapshot | null, after: Snapshot | null) {
  if (!before || !after) return [];
  const changes: { field: string; label: string; before: string | null; after: string | null }[] = [];
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  if (before.customerName !== after.customerName) {
    changes.push({ field: "customer", label: "Cliente", before: text(before.customerName), after: text(after.customerName) });
  }
  if ((before.notes ?? null) !== (after.notes ?? null)) {
    changes.push({ field: "notes", label: "Observações", before: text(before.notes), after: text(after.notes) });
  }
  return changes;
}

export async function getReceipt(id: string) {
  const payment = await prisma.payment.findUnique({ where: { id }, include: paymentInclude });
  if (!payment) throw new NotFoundError("Recebimento não encontrado.");
  const logs = await prisma.auditLog.findMany({
    where: { entityType: "payment", entityId: id },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { name: true } } },
  });
  return {
    receipt: toPublicPayment(payment, await accountNames(prisma)),
    events: logs.map((log) => ({
      action: log.action,
      title: AUDIT_TITLES[log.action] ?? log.action,
      userName: log.user.name,
      at: log.createdAt.toISOString(),
      changes: diffSnapshots(log.before as Snapshot | null, log.after as Snapshot | null),
    })),
  };
}

/** Identifica o cliente e/ou corrige as observações. Estornado não muda mais. */
export async function updateReceipt(actorId: string, id: string, input: UpdateReceiptInput) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.payment.findUnique({ where: { id }, include: paymentInclude });
    if (!current) throw new NotFoundError("Recebimento não encontrado.");
    if (current.status === "REVERSED") throw new ConflictError("Recebimento estornado não pode ser alterado.");

    const customerChanges = input.customerId !== undefined && input.customerId !== current.customerId;
    if (customerChanges && current.orderId) {
      throw new ConflictError("Este pagamento pertence a uma saída: o cliente é o da saída e não pode ser trocado aqui.");
    }
    if (customerChanges && input.customerId) await assertCustomer(tx, input.customerId);

    const { count } = await tx.payment.updateMany({
      // A condição de situação protege contra um estorno simultâneo.
      where: { id, status: { not: "REVERSED" } },
      data: {
        ...(customerChanges && { customerId: input.customerId ?? null }),
        ...(input.notes !== undefined && { notes: input.notes }),
      },
    });
    if (count === 0) throw new ConflictError("Este recebimento foi alterado por outra pessoa. Recarregue e confira.");

    const updated = await tx.payment.findUniqueOrThrow({ where: { id }, include: paymentInclude });
    const before = paymentAuditSnapshot(current);
    const after = paymentAuditSnapshot(updated);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      await recordAudit(tx, {
        userId: actorId,
        action: customerChanges ? "payment.identify_customer" : "payment.update_notes",
        entityType: "payment",
        entityId: id,
        before,
        after,
      });
    }
    return toPublicPayment(updated, await accountNames(tx));
  });
}
