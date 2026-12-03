// Testes de Recebimentos de Pagamentos: registro sem cliente, identificação posterior sem duplicar valores,
// filtros, totais, permissões, auditoria e integração com o painel e com os pagamentos das saídas.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { createTestUser, loginAs, resetDatabase, TEST_SELLER_ID } from "../../../tests/helpers.js";
import { todayInBusinessZone } from "../dashboard/dashboard.period.js";

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function setup() {
  await createTestUser({ username: "chefe", role: "ADMIN" });
  await createTestUser({ username: "caixa1", role: "FINANCEIRO" });
  const alpha = await prisma.customer.create({ data: { name: "Alfa Construções", document: "11222333000181" } });
  const beta = await prisma.customer.create({ data: { name: "Beta Materiais" } });
  const product = await prisma.product.create({ data: { name: "Cimento CP II 50kg", currentPrice: "100.00" } });
  const admin = await loginAs(app, "chefe");
  const financeiro = await loginAs(app, "caixa1");
  const accounts = (await admin.get("/api/receiving-accounts")).body.accounts as { id: string; code: string }[];
  const account = (code: string) => accounts.find((item) => item.code === code)!.id;
  return { admin, financeiro, alpha, beta, product, account };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const pix = (ctx: Ctx, amount: string, extra: object = {}) => ({ method: "PIX", amount, accountId: ctx.account("BRADESCO"), ...extra });
const check = (amount = "300.00") => ({ method: "CHECK", amount, check: { number: "123", bank: "Itaú", expectedClearingDate: "2026-12-20" } });
const today = todayInBusinessZone();

async function create(ctx: Ctx, body: object) {
  const response = await ctx.financeiro.post("/api/receipts").send(body);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.receipt as { id: string; status: string; customerId: string | null; customerName: string | null; amount: string };
}

describe("registrar recebimento sem cliente identificado", () => {
  it("Pix sem cliente: salva valor, data, meio e conta; fica Pendente e 'não identificado'", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "250.50", { receivedAt: "2026-11-29", notes: "Pix sem nome no extrato" }));
    expect(receipt).toMatchObject({ amount: "250.50", status: "PENDING", customerId: null, customerName: null, orderId: null, receivedAt: "2026-11-29", notes: "Pix sem nome no extrato" });
    expect((receipt as unknown as { account: { code: string } }).account.code).toBe("BRADESCO");
  });

  it("a situação inicial segue o meio: dinheiro Confirmado (Caixa físico), cheque A compensar (Carteira)", async () => {
    const ctx = await setup();
    const cash = await create(ctx, { method: "CASH", amount: "100.00" });
    expect(cash.status).toBe("CONFIRMED");
    expect((cash as unknown as { account: { code: string } }).account.code).toBe("CASH_BOX");
    const cheque = await create(ctx, check());
    expect(cheque.status).toBe("TO_CLEAR");
    expect((cheque as unknown as { account: { code: string }; check: { number: string } }).account.code).toBe("CHECK_WALLET");
    // Data padrão: hoje.
    expect((cash as unknown as { receivedAt: string }).receivedAt).toBe(today);
  });

  it("com cliente já identificado também funciona; valida valor, conta, cheque e cliente", async () => {
    const ctx = await setup();
    expect(await create(ctx, pix(ctx, "10.00", { customerId: ctx.alpha.id }))).toMatchObject({ customerName: "Alfa Construções" });
    for (const [label, body] of [
      ["valor zero", pix(ctx, "0.00")],
      ["sem conta no Pix", { method: "PIX", amount: "10.00" }],
      ["cheque sem dados", { method: "CHECK", amount: "10.00" }],
      ["cliente inexistente", pix(ctx, "10.00", { customerId: "nao-existe" })],
      ["valor com 3 casas", pix(ctx, "10.005")],
    ] as const) {
      const response = await ctx.admin.post("/api/receipts").send(body);
      expect(response.status, label).toBe(400);
    }
    expect(await prisma.payment.count()).toBe(1);
  });

  it("ADM e Financeiro usam; sem login 401", async () => {
    const ctx = await setup();
    expect((await request(app).get("/api/receipts")).status).toBe(401);
    expect((await request(app).post("/api/receipts").send(pix(ctx, "10.00"))).status).toBe(401);
    expect((await ctx.admin.post("/api/receipts").send(pix(ctx, "10.00"))).status).toBe(201);
    expect((await ctx.financeiro.get("/api/receipts")).status).toBe(200);
  });
});

describe("identificar o cliente depois (sem criar outro recebimento nem duplicar valor)", () => {
  it("vincula o cliente ao MESMO lançamento: mesmo id, mesmo valor, mesma quantidade de linhas; fica na auditoria", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "250.50"));
    const response = await ctx.financeiro.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.alpha.id });
    expect(response.status).toBe(200);
    expect(response.body.receipt).toMatchObject({ id: receipt.id, amount: "250.50", status: "PENDING", customerId: ctx.alpha.id, customerName: "Alfa Construções" });
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.paymentStatusHistory.count({ where: { paymentId: receipt.id } })).toBe(1); // histórico de situação intacto

    const detail = (await ctx.admin.get(`/api/receipts/${receipt.id}`)).body;
    const identify = detail.events.find((e: { action: string }) => e.action === "payment.identify_customer");
    expect(identify).toMatchObject({ title: "Cliente identificado", userName: "Teste caixa1" });
    expect(identify.changes).toEqual([{ field: "customer", label: "Cliente", before: null, after: "Alfa Construções" }]);
    expect(detail.events[0].title).toBe("Recebimento registrado");
  });

  it("pode corrigir o cliente identificado errado e só mudar observações", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "50.00", { customerId: ctx.alpha.id }));
    const fixed = await ctx.admin.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.beta.id });
    expect(fixed.body.receipt.customerName).toBe("Beta Materiais");
    const notes = await ctx.admin.patch(`/api/receipts/${receipt.id}`).send({ notes: "Conferido no extrato" });
    expect(notes.body.receipt).toMatchObject({ customerName: "Beta Materiais", notes: "Conferido no extrato" });
    const events = (await ctx.admin.get(`/api/receipts/${receipt.id}`)).body.events as { title: string }[];
    expect(events.map((e) => e.title)).toEqual(["Recebimento registrado", "Cliente identificado", "Observações alteradas"]);
  });

  it("só cliente e observações mudam: valor, data, meio e conta são recusados (400) e nada muda", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "50.00"));
    for (const body of [{ amount: "1.00" }, { receivedAt: "2020-01-01" }, { method: "CASH" }, { accountId: ctx.account("CAIXA_ECONOMICA") }, { status: "CONFIRMED" }, { customerId: ctx.alpha.id, amount: "9.00" }, {}]) {
      expect((await ctx.admin.patch(`/api/receipts/${receipt.id}`).send(body)).status, JSON.stringify(body)).toBe(400);
    }
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: receipt.id } });
    expect(stored.amount.toFixed(2)).toBe("50.00");
    expect(stored.customerId).toBeNull();
  });

  it("recusa cliente inexistente; recebimento estornado não muda mais; nada é duplicado", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "50.00"));
    expect((await ctx.admin.patch(`/api/receipts/${receipt.id}`).send({ customerId: "nao-existe" })).status).toBe(400);
    expect((await ctx.admin.patch("/api/receipts/nao-existe").send({ notes: "x" })).status).toBe(404);
    await ctx.admin.post(`/api/payments/${receipt.id}/reverse`).send({ reason: "Lançado em duplicidade" });
    expect((await ctx.admin.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.alpha.id })).status).toBe(409);
    expect(await prisma.payment.count()).toBe(1);
  });

  it("duas identificações ao mesmo tempo não criam lançamentos novos", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "50.00"));
    const results = await Promise.all([
      ctx.admin.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.alpha.id }),
      ctx.financeiro.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.beta.id }),
    ]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await prisma.payment.count()).toBe(1);
    const stored = await prisma.payment.findUniqueOrThrow({ where: { id: receipt.id } });
    expect([ctx.alpha.id, ctx.beta.id]).toContain(stored.customerId);
  });

  it("pagamento de uma saída: o cliente é o da saída (não se troca aqui), mas as observações podem mudar", async () => {
    const ctx = await setup();
    const created = (await ctx.financeiro.post("/api/orders").send({
      customerId: ctx.alpha.id, sellerId: TEST_SELLER_ID, items: [{ productId: ctx.product.id, quantity: 10 }], paymentTerm: "IMMEDIATE", deliveryMode: "PICKUP",
    })).body.order;
    const order = (await ctx.admin.post(`/api/orders/${created.id}/confirm`).send({ version: created.version })).body.order;
    const paid = (await ctx.admin.post(`/api/orders/${order.id}/payments`).send(pix(ctx, "100.00"))).body.payment;
    expect(paid).toMatchObject({ customerId: ctx.alpha.id, customerName: "Alfa Construções", orderCode: "PED-000001" });
    expect((await ctx.admin.patch(`/api/receipts/${paid.id}`).send({ customerId: ctx.beta.id })).status).toBe(409);
    expect((await ctx.admin.patch(`/api/receipts/${paid.id}`).send({ notes: "ok" })).status).toBe(200);
  });
});

describe("não permite apagar e preserva a situação", () => {
  it("não existe rota de exclusão; confirmar e estornar usam as rotas de pagamentos e preservam o histórico", async () => {
    const ctx = await setup();
    const receipt = await create(ctx, pix(ctx, "80.00"));
    expect([404, 405]).toContain((await ctx.admin.delete(`/api/receipts/${receipt.id}`)).status);
    expect((await ctx.admin.post(`/api/payments/${receipt.id}/confirm`).send({})).status).toBe(200);
    expect((await ctx.admin.post(`/api/payments/${receipt.id}/reverse`).send({ reason: "Erro de lançamento" })).status).toBe(200);
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.paymentStatusHistory.count({ where: { paymentId: receipt.id } })).toBe(3);
  });

  it("cheque avulso: compensa pela rota existente e conta como recebido", async () => {
    const ctx = await setup();
    const cheque = await create(ctx, check("300.00"));
    const cleared = await ctx.admin.post(`/api/payments/${cheque.id}/clear`).send({ accountId: ctx.account("BRADESCO") });
    expect(cleared.status).toBe(200);
    expect(cleared.body.payment.status).toBe("CONFIRMED");
  });
});

describe("consulta, filtros e totais", () => {
  async function seed(ctx: Ctx) {
    const a = await create(ctx, pix(ctx, "100.00", { receivedAt: "2026-11-10", customerId: ctx.alpha.id })); // PENDING, alfa
    const b = await create(ctx, pix(ctx, "50.00", { receivedAt: "2026-11-12" })); // PENDING, sem cliente
    const c = await create(ctx, { method: "CASH", amount: "30.00", receivedAt: "2026-11-15" }); // CONFIRMED, sem cliente
    const d = await create(ctx, { ...check("300.00"), receivedAt: "2026-11-20", customerId: ctx.beta.id }); // TO_CLEAR, beta
    const e = await create(ctx, { method: "DEPOSIT", amount: "20.00", accountId: ctx.account("CAIXA_ECONOMICA"), receivedAt: "2026-12-01" }); // PENDING, sem cliente, Caixa
    await ctx.admin.post(`/api/payments/${a.id}/confirm`).send({}); // alfa CONFIRMED
    const f = await create(ctx, { method: "CASH", amount: "999.00", receivedAt: "2026-11-18" });
    await ctx.admin.post(`/api/payments/${f.id}/reverse`).send({ reason: "Engano" }); // REVERSED
    return { a, b, c, d, e, f };
  }
  const ids = (body: { receipts: { id: string }[] }) => body.receipts.map((r) => r.id).sort();

  it("lista tudo e filtra por período, cliente, meio, conta, situação e 'sem cliente'", async () => {
    const ctx = await setup();
    const { a, b, c, d, e, f } = await seed(ctx);
    const get = async (q: string) => (await ctx.admin.get(`/api/receipts?${q}`)).body;
    expect(ids(await get(""))).toEqual([a, b, c, d, e, f].map((r) => r.id).sort());
    expect(ids(await get("from=2026-11-01&to=2026-11-30"))).toEqual([a, b, c, d, f].map((r) => r.id).sort());
    expect(ids(await get("from=2026-11-12&to=2026-11-12"))).toEqual([b.id]); // dia inclusivo
    expect(ids(await get(`customerId=${ctx.alpha.id}`))).toEqual([a.id]);
    expect(ids(await get("unidentified=true"))).toEqual([b, c, e, f].map((r) => r.id).sort());
    expect(ids(await get("unidentified=false"))).toEqual([a, d].map((r) => r.id).sort());
    expect(ids(await get("method=PIX"))).toEqual([a, b].map((r) => r.id).sort());
    expect(ids(await get(`accountId=${ctx.account("CAIXA_ECONOMICA")}`))).toEqual([e.id]);
    expect(ids(await get("status=CONFIRMED"))).toEqual([a, c].map((r) => r.id).sort());
    // Combinados.
    expect(ids(await get("unidentified=true&method=PIX&from=2026-11-01&to=2026-11-30"))).toEqual([b.id]);
    // Mais recentes primeiro.
    expect((await get("")).receipts[0].id).toBe(e.id);
  });

  it("totais: Recebido = Confirmados; A confirmar à parte; sem cliente entra nos totais; estornado fora", async () => {
    const ctx = await setup();
    await seed(ctx);
    const { totals } = (await ctx.admin.get("/api/receipts")).body;
    expect(totals.received).toEqual({ total: "130.00", count: 2 }); // a (100, confirmado) + c (30)
    expect(totals.toConfirm).toEqual({ total: "370.00", count: 3 }); // b 50 + d 300 + e 20
    expect(totals.reversed).toEqual({ total: "999.00", count: 1 });
    expect(totals.unidentified).toEqual({ total: "100.00", count: 3 }); // b 50 + c 30 + e 20 (estornado f fora)
    // Total do período muda com o filtro.
    const nov = (await ctx.admin.get("/api/receipts?from=2026-11-01&to=2026-11-30")).body.totals;
    expect(nov.received.total).toBe("130.00");
    expect(nov.unidentified.total).toBe("80.00");
    // Identificar tira do "sem cliente" sem mudar os totais de dinheiro.
    const withoutCustomer = (await ctx.admin.get("/api/receipts?unidentified=true&status=PENDING")).body.receipts[0] as { id: string };
    await ctx.admin.patch(`/api/receipts/${withoutCustomer.id}`).send({ customerId: ctx.alpha.id });
    const after = (await ctx.admin.get("/api/receipts")).body.totals;
    expect(after.received).toEqual(totals.received);
    expect(after.toConfirm).toEqual(totals.toConfirm);
    expect(after.unidentified.count).toBe(2);
  });

  it("pagina e valida filtros", async () => {
    const ctx = await setup();
    for (let i = 0; i < 3; i++) await create(ctx, pix(ctx, "10.00"));
    const page = (await ctx.admin.get("/api/receipts?pageSize=2&page=2")).body;
    expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.receipts).toHaveLength(1);
    expect((await ctx.admin.get("/api/receipts?from=2026-12-01&to=2026-11-01")).status).toBe(400);
    expect((await ctx.admin.get("/api/receipts?method=XYZ")).status).toBe(400);
    expect((await ctx.admin.get("/api/receipts/nao-existe")).status).toBe(404);
  });
});

describe("integração com o painel", () => {
  it("recebimento avulso Confirmado entra no 'recebido' (com ou sem cliente); Pendente/A compensar aparecem à parte; 'a receber' não muda", async () => {
    const ctx = await setup();
    const q = `?from=${today}&to=${today}`;
    const before = (await ctx.admin.get(`/api/dashboard${q}`)).body.financial;
    await create(ctx, { method: "CASH", amount: "70.00" }); // sem cliente, Confirmado
    await create(ctx, { method: "CASH", amount: "30.00", customerId: ctx.alpha.id }); // com cliente
    await create(ctx, pix(ctx, "40.00")); // Pendente
    await create(ctx, check("500.00")); // A compensar
    const after = (await ctx.admin.get(`/api/dashboard${q}`)).body.financial;
    expect(after.received.total).toBe("100.00");
    expect(after.pendingConference).toMatchObject({ total: "40.00", paymentsCount: 1 });
    expect(after.toClear).toMatchObject({ total: "500.00", paymentsCount: 1 });
    expect(after.receivable).toBe(before.receivable);
    // Identificar o cliente depois não altera nenhum valor do painel.
    const pending = (await ctx.admin.get("/api/receipts?status=PENDING")).body.receipts[0] as { id: string };
    await ctx.admin.patch(`/api/receipts/${pending.id}`).send({ customerId: ctx.beta.id });
    expect((await ctx.admin.get(`/api/dashboard${q}`)).body.financial).toEqual(after);
  });
});

describe("indicar a saída a que o recebimento se refere", () => {
  async function confirmedOrder(ctx: Ctx, customerId: string, quantity = 10) {
    const created = (await ctx.financeiro.post("/api/orders").send({
      customerId, sellerId: TEST_SELLER_ID, items: [{ productId: ctx.product.id, quantity }], paymentTerm: "IMMEDIATE", deliveryMode: "PICKUP",
    })).body.order;
    return (await ctx.admin.post(`/api/orders/${created.id}/confirm`).send({ version: created.version })).body.order as { id: string; total: string };
  }

  it("registra já com cliente e saída: mesmo valor entra no pagamento da saída e no saldo", async () => {
    const ctx = await setup();
    const order = await confirmedOrder(ctx, ctx.alpha.id); // total 1000,00
    const receipt = await create(ctx, pix(ctx, "400.00", { customerId: ctx.alpha.id, orderId: order.id }));
    expect(receipt).toMatchObject({ orderId: order.id, orderCode: "PED-000001", customerName: "Alfa Construções" });
    const summary = (await ctx.admin.get(`/api/orders/${order.id}/payments`)).body.summary;
    expect(summary).toMatchObject({ pending: "400.00", available: "600.00" });
    expect(await prisma.payment.count()).toBe(1);
  });

  it("lista só as saídas abertas do cliente (confirmadas e com valor disponível)", async () => {
    const ctx = await setup();
    const open = await confirmedOrder(ctx, ctx.alpha.id);
    const full = await confirmedOrder(ctx, ctx.alpha.id);
    await confirmedOrder(ctx, ctx.beta.id);
    await ctx.admin.post(`/api/orders/${full.id}/payments`).send({ method: "CASH", amount: full.total });
    await ctx.financeiro.post("/api/orders").send({ customerId: ctx.alpha.id, sellerId: TEST_SELLER_ID, items: [{ productId: ctx.product.id, quantity: 1 }], paymentTerm: "IMMEDIATE", deliveryMode: "PICKUP" }); // pendente
    const response = await ctx.financeiro.get(`/api/receipts/open-orders?customerId=${ctx.alpha.id}`);
    expect(response.status).toBe(200);
    expect(response.body.orders.map((o: { id: string }) => o.id)).toEqual([open.id]);
    expect(response.body.orders[0]).toMatchObject({ total: "1000.00", available: "1000.00" });
    expect((await ctx.financeiro.get("/api/receipts/open-orders")).status).toBe(400);
  });

  it("vincula depois, no mesmo lançamento, com auditoria; cliente e saída juntos também", async () => {
    const ctx = await setup();
    const order = await confirmedOrder(ctx, ctx.alpha.id);
    const receipt = await create(ctx, pix(ctx, "250.50"));
    const response = await ctx.financeiro.patch(`/api/receipts/${receipt.id}`).send({ customerId: ctx.alpha.id, orderId: order.id });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.receipt).toMatchObject({ id: receipt.id, amount: "250.50", orderId: order.id, orderCode: "PED-000001", customerName: "Alfa Construções" });
    expect(await prisma.payment.count()).toBe(1);
    const events = (await ctx.admin.get(`/api/receipts/${receipt.id}`)).body.events;
    const link = events.find((e: { action: string }) => e.action === "payment.link_order");
    expect(link.title).toBe("Vinculado à saída");
    expect(link.changes).toContainEqual({ field: "order", label: "Saída", before: null, after: "PED-000001" });
  });

  it("recusa: saída sem cliente, de outro cliente, pendente, cancelada, acima do disponível e já vinculada", async () => {
    const ctx = await setup();
    const order = await confirmedOrder(ctx, ctx.alpha.id, 2); // 200,00
    const other = await confirmedOrder(ctx, ctx.beta.id);
    const pending = (await ctx.financeiro.post("/api/orders").send({ customerId: ctx.alpha.id, sellerId: TEST_SELLER_ID, items: [{ productId: ctx.product.id, quantity: 1 }], paymentTerm: "IMMEDIATE", deliveryMode: "PICKUP" })).body.order;
    const receipt = await create(ctx, pix(ctx, "150.00"));
    const link = (body: object) => ctx.financeiro.patch(`/api/receipts/${receipt.id}`).send(body);

    expect((await link({ orderId: order.id })).status).toBe(400); // sem cliente
    expect((await link({ customerId: ctx.alpha.id, orderId: other.id })).status).toBe(400); // saída de outro cliente
    expect((await link({ customerId: ctx.alpha.id, orderId: pending.id })).status).toBe(409); // pendente
    expect((await ctx.financeiro.post("/api/receipts").send(pix(ctx, "10.00", { orderId: order.id }))).status).toBe(400); // sem cliente no registro

    const big = await create(ctx, pix(ctx, "250.00", { customerId: ctx.alpha.id }));
    const tooMuch = await ctx.financeiro.patch(`/api/receipts/${big.id}`).send({ orderId: order.id });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.message).toMatch(/200,00/);

    expect((await link({ customerId: ctx.alpha.id, orderId: order.id })).status).toBe(200); // 150 de 200: ok
    expect((await link({ orderId: other.id })).status).toBe(409); // já vinculado
    // Pelo saldo restante (50,00), outro de 100,00 já não cabe.
    const second = await create(ctx, pix(ctx, "100.00", { customerId: ctx.alpha.id }));
    expect((await ctx.financeiro.patch(`/api/receipts/${second.id}`).send({ orderId: order.id })).status).toBe(409);

    const cancelled = await confirmedOrder(ctx, ctx.alpha.id);
    await ctx.admin.post(`/api/orders/${cancelled.id}/cancel`).send({ version: 2, reason: "Teste de cancelamento" });
    expect((await ctx.financeiro.post("/api/receipts").send(pix(ctx, "10.00", { customerId: ctx.alpha.id, orderId: cancelled.id }))).status).toBe(409);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("estornado não vincula; confirmado vinculado reduz o saldo da saída", async () => {
    const ctx = await setup();
    const order = await confirmedOrder(ctx, ctx.alpha.id);
    const cash = await create(ctx, { method: "CASH", amount: "300.00", customerId: ctx.alpha.id });
    await ctx.financeiro.patch(`/api/receipts/${cash.id}`).send({ orderId: order.id });
    expect((await ctx.admin.get(`/api/orders/${order.id}/payments`)).body.summary).toMatchObject({ received: "300.00", balance: "700.00" });
    const gone = await create(ctx, pix(ctx, "10.00", { customerId: ctx.alpha.id }));
    await ctx.admin.post(`/api/payments/${gone.id}/reverse`).send({ reason: "Lançado errado" });
    expect((await ctx.admin.patch(`/api/receipts/${gone.id}`).send({ orderId: order.id })).status).toBe(409);
  });
});
