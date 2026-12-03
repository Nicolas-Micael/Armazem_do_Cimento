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
import { accountNames, createPaymentRow, lockOrder, resolveAccount } from "../payments/payments.service.js";
import { summarizePayments } from "../payments/payments.calculations.js";
import { EFFECTIVE_STATUSES } from "../dashboard/dashboard.service.js";
import { formatOrderCode } from "../orders/orders.mapper.js";
import { paymentAuditSnapshot, paymentInclude, toPublicPayment } from "../payments/payments.mapper.js";
import type { CreateReceiptInput, ReceiptListQuery, UpdateReceiptInput } from "./receipts.schemas.js";

type Tx = Prisma.TransactionClient;

const toDate = (value: string) => new Date(`${value}T00:00:00Z`);

async function assertCustomer(tx: Tx, customerId: string) {
  // Cliente inativo ainda pode receber o vínculo: o dinheiro entrou de qualquer forma.
  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new ValidationError("Cliente não encontrado.", [{ field: "customerId", message: "Cliente não encontrado." }]);
}


const brl = (value: Decimal) => `R$ ${value.toFixed(2).replace(".", ",")}`;

/**
 * Confere se um recebimento pode ser vinculado à saída: saída confirmada em diante, do mesmo cliente e com valor
 * disponível (mesma regra dos pagamentos da saída). Trava a saída para duas pessoas não passarem do total juntas.
 * `ignorePaymentId`: o próprio lançamento, quando ele já existe (ainda sem saída, então não entra na soma).
 */
async function assertOrderCanReceive(tx: Tx, orderId: string, customerId: string, amount: Decimal) {
  await lockOrder(tx, orderId);
  const order = await tx.order.findUnique({ where: { id: orderId } });
  if (!order) throw new ValidationError("Saída não encontrada.", [{ field: "orderId", message: "Saída não encontrada." }]);
  if (order.customerId !== customerId) {
    const message = "Esta saída é de outro cliente.";
    throw new ValidationError(message, [{ field: "orderId", message }]);
  }
  if (!(EFFECTIVE_STATUSES as readonly string[]).includes(order.status)) {
    throw new ConflictError(
      order.status === "PENDING" ? "A saída ainda está pendente. Só saídas confirmadas recebem pagamentos." : "Saídas canceladas não recebem pagamentos.",
    );
  }
  const existing = await tx.payment.findMany({ where: { orderId }, select: { amount: true, status: true } });
  const summary = summarizePayments(
    new Decimal(order.total.toString()),
    existing.map((payment) => ({ amount: new Decimal(payment.amount.toString()), status: payment.status })),
  );
  if (amount.gt(summary.available)) {
    throw new ConflictError(
      summary.available.lte(0)
        ? "Esta saída não tem valor disponível para novos pagamentos."
        : `O valor passa do disponível para novos registros desta saída (${brl(summary.available)}).`,
    );
  }
}

/** Saídas do cliente que ainda aceitam recebimento (confirmadas em diante e com valor disponível). */
export async function listOpenOrders(customerId: string) {
  const orders = await prisma.order.findMany({
    where: { customerId, status: { in: [...EFFECTIVE_STATUSES] } },
    orderBy: { number: "desc" },
    select: { id: true, number: true, total: true, createdAt: true, payments: { select: { amount: true, status: true } } },
  });
  return orders
    .map((order) => {
      const summary = summarizePayments(
        new Decimal(order.total.toString()),
        order.payments.map((payment) => ({ amount: new Decimal(payment.amount.toString()), status: payment.status })),
      );
      return { id: order.id, code: formatOrderCode(order.number), createdAt: order.createdAt.toISOString(), total: moneyToString(summary.total), available: moneyToString(summary.available), _available: summary.available };
    })
    .filter((order) => order._available.gt(0))
    .map(({ _available, ...order }) => order);
}

/** Registra um recebimento, com ou sem saída. O cliente é opcional ("não identificado"). */
export async function createReceipt(actorId: string, input: CreateReceiptInput) {
  return prisma.$transaction(async (tx) => {
    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new ValidationError("O valor deve ser maior que zero.", [{ field: "amount", message: "O valor deve ser maior que zero." }]);
    }
    if (input.customerId) await assertCustomer(tx, input.customerId);
    if (input.orderId) await assertOrderCanReceive(tx, input.orderId, input.customerId!, amount);
    const account = await resolveAccount(tx, input.method, input.accountId);
    const created = await createPaymentRow(tx, actorId, { orderId: input.orderId ?? null, customerId: input.customerId ?? null }, input, amount, account.id);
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
  "payment.link_order": "Vinculado à saída",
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
  if ((before.orderCode ?? null) !== (after.orderCode ?? null)) {
    changes.push({ field: "order", label: "Saída", before: text(before.orderCode), after: text(after.orderCode) });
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

    // Vincular a uma saída: só uma vez, só com cliente, e com as mesmas regras de saldo dos pagamentos da saída.
    const linksOrder = input.orderId !== undefined && input.orderId !== current.orderId;
    if (linksOrder) {
      if (current.orderId) {
        throw new ConflictError("Este recebimento já pertence a uma saída. Para mudar, estorne e registre outro.");
      }
      const customerId = customerChanges ? input.customerId : current.customerId;
      if (!customerId) {
        const message = "Para indicar a saída, escolha primeiro o cliente.";
        throw new ValidationError(message, [{ field: "orderId", message }]);
      }
      await assertOrderCanReceive(tx, input.orderId!, customerId, new Decimal(current.amount.toString()));
    }

    const { count } = await tx.payment.updateMany({
      // A condição de situação protege contra um estorno simultâneo.
      where: { id, status: { not: "REVERSED" } },
      data: {
        ...(customerChanges && { customerId: input.customerId ?? null }),
        ...(linksOrder && { orderId: input.orderId }),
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
        action: linksOrder ? "payment.link_order" : customerChanges ? "payment.identify_customer" : "payment.update_notes",
        entityType: "payment",
        entityId: id,
        before,
        after,
      });
    }
    return toPublicPayment(updated, await accountNames(tx));
  });
}
