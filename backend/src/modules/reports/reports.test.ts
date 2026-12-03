// Testes do relatório de vendas: regras de status, período (fuso de Brasília), valores exatos e permissões.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import type { OrderStatus } from "../../generated/prisma/client.js";
import { createTestUser, loginAs, resetDatabase } from "../../../tests/helpers.js";

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function setup() {
  const user = await createTestUser({ username: "chefe", role: "ADMIN" });
  await createTestUser({ username: "caixa1", role: "FINANCEIRO" });
  const customer = await prisma.customer.create({ data: { name: "Alfa Construções" } });
  const product = await prisma.product.create({ data: { name: "CP II 50kg", currentPrice: "38.90" } });
  return { user, customer, product, admin: await loginAs(app, "chefe"), financeiro: await loginAs(app, "caixa1") };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

/** Saída direta no banco: quantity sacos a R$ 38,90, mais frete e desconto opcionais. */
async function insertOrder(ctx: Ctx, status: OrderStatus, createdAt: string, quantity: number, extra: { freight?: string; discount?: string; sellerId?: string | null } = {}) {
  const line = (BigInt(quantity) * 3890n);
  const freight = BigInt(Math.round(Number(extra.freight ?? "0") * 100));
  const discount = BigInt(Math.round(Number(extra.discount ?? "0") * 100));
  const money = (v: bigint) => `${v / 100n}.${(v % 100n).toString().padStart(2, "0")}`;
  return prisma.order.create({
    data: {
      customerId: ctx.customer.id,
      customerNameSnapshot: ctx.customer.name,
      status,
      sellerId: extra.sellerId ?? null,
      subtotal: money(line),
      freightAmount: money(freight),
      discountAmount: money(discount),
      total: money(line + freight - discount),
      paymentTerm: "IMMEDIATE",
      deliveryMode: "PICKUP",
      createdById: ctx.user.id,
      createdAt: new Date(createdAt),
      items: {
        create: [{ productId: ctx.product.id, position: 1, productNameSnapshot: "x", unit: "SACO", quantity, catalogUnitPrice: "38.90", unitPrice: "38.90", lineTotal: money(line) }],
      },
    },
  });
}

describe("GET /api/reports/sales", () => {
  it("exige login e aceita ADM e Financeiro", async () => {
    const ctx = await setup();
    expect((await request(app).get("/api/reports/sales")).status).toBe(401);
    expect((await ctx.admin.get("/api/reports/sales")).status).toBe(200);
    expect((await ctx.financeiro.get("/api/reports/sales")).status).toBe(200);
  });

  it("soma sacos e valor só das saídas efetivadas, com decimais exatos (produtos + frete − desconto)", async () => {
    const ctx = await setup();
    await insertOrder(ctx, "CONFIRMED", "2026-11-10T15:00:00Z", 10, { freight: "50.00" }); // 389,00 + 50 = 439,00
    await insertOrder(ctx, "COMPLETED", "2026-11-11T15:00:00Z", 3, { discount: "0.01" }); // 116,70 − 0,01 = 116,69
    await insertOrder(ctx, "PICKING", "2026-11-12T15:00:00Z", 1);
    await insertOrder(ctx, "OUT_FOR_DELIVERY", "2026-11-13T15:00:00Z", 1);
    await insertOrder(ctx, "PENDING", "2026-11-14T15:00:00Z", 100); // fora
    await insertOrder(ctx, "CANCELLED", "2026-11-15T15:00:00Z", 100); // fora
    const { body } = await ctx.admin.get("/api/reports/sales?from=2026-11-01&to=2026-11-30");
    expect(body).toEqual({
      period: { from: "2026-11-01", to: "2026-11-30" },
      sellerId: null,
      ordersCount: 4,
      bagsSold: 15,
      salesTotal: "633.49", // 439,00 + 116,69 + 38,90 + 38,90
    });
  });

  it("o período usa dias inteiros de Brasília (limites inclusivos)", async () => {
    const ctx = await setup();
    await insertOrder(ctx, "CONFIRMED", "2026-11-01T02:59:59Z", 5); // 31/10 23:59 em Brasília: fora
    await insertOrder(ctx, "CONFIRMED", "2026-11-01T03:00:00Z", 2); // 01/11 00:00: dentro
    await insertOrder(ctx, "CONFIRMED", "2026-12-01T02:59:59Z", 3); // 30/11 23:59: dentro
    await insertOrder(ctx, "CONFIRMED", "2026-12-01T03:00:00Z", 7); // 01/12 00:00: fora
    const { body } = await ctx.admin.get("/api/reports/sales?from=2026-11-01&to=2026-11-30");
    expect(body.bagsSold).toBe(5);
    expect(body.ordersCount).toBe(2);
    expect(body.salesTotal).toBe("194.50");
  });

  it("mudar o período muda o resultado e período vazio dá zero", async () => {
    const ctx = await setup();
    await insertOrder(ctx, "CONFIRMED", "2026-11-10T15:00:00Z", 4);
    await insertOrder(ctx, "CONFIRMED", "2026-10-10T15:00:00Z", 6);
    expect((await ctx.admin.get("/api/reports/sales?from=2026-10-01&to=2026-10-31")).body).toMatchObject({ bagsSold: 6, salesTotal: "233.40" });
    expect((await ctx.admin.get("/api/reports/sales?from=2026-10-01&to=2026-11-30")).body).toMatchObject({ bagsSold: 10, salesTotal: "389.00" });
    expect((await ctx.admin.get("/api/reports/sales?from=2025-01-01&to=2025-01-31")).body).toMatchObject({ ordersCount: 0, bagsSold: 0, salesTotal: "0.00" });
  });

  it("recusa datas inválidas, invertidas e formato errado", async () => {
    const ctx = await setup();
    for (const query of ["from=2026-02-30&to=2026-03-01", "from=2026-12-01&to=2026-11-01", "from=01/11/2026&to=30/11/2026"]) {
      expect((await ctx.admin.get(`/api/reports/sales?${query}`)).status, query).toBe(400);
    }
  });

  it("bate com os números do painel no mesmo período", async () => {
    const ctx = await setup();
    await insertOrder(ctx, "CONFIRMED", "2026-11-10T15:00:00Z", 8, { freight: "10.00" });
    await insertOrder(ctx, "COMPLETED", "2026-11-20T15:00:00Z", 2);
    const q = "?from=2026-11-01&to=2026-11-30";
    const report = (await ctx.admin.get(`/api/reports/sales${q}`)).body;
    const dash = (await ctx.admin.get(`/api/dashboard${q}`)).body.totals;
    expect(report.bagsSold).toBe(dash.bagsSold);
    expect(report.salesTotal).toBe(dash.revenue);
    expect(report.ordersCount).toBe(dash.ordersCount);
  });

  it("filtra por vendedor, por \"sem vendedor\" e combina com o período", async () => {
    const ctx = await setup();
    const ana = await prisma.seller.create({ data: { name: "Ana" } });
    const caio = await prisma.seller.create({ data: { name: "Caio" } });
    await insertOrder(ctx, "CONFIRMED", "2026-11-10T15:00:00Z", 10, { sellerId: ana.id }); // 389,00
    await insertOrder(ctx, "COMPLETED", "2026-11-11T15:00:00Z", 3, { sellerId: ana.id }); // 116,70
    await insertOrder(ctx, "CONFIRMED", "2026-11-12T15:00:00Z", 2, { sellerId: caio.id }); // 77,80
    await insertOrder(ctx, "CANCELLED", "2026-11-13T15:00:00Z", 50, { sellerId: ana.id }); // fora
    await insertOrder(ctx, "CONFIRMED", "2026-11-14T15:00:00Z", 1); // sem vendedor, 38,90
    await insertOrder(ctx, "CONFIRMED", "2026-10-14T15:00:00Z", 9, { sellerId: ana.id }); // fora do período
    const nov = "from=2026-11-01&to=2026-11-30";
    expect((await ctx.admin.get(`/api/reports/sales?${nov}&sellerId=${ana.id}`)).body).toMatchObject({ sellerId: ana.id, bagsSold: 13, ordersCount: 2, salesTotal: "505.70" });
    expect((await ctx.admin.get(`/api/reports/sales?${nov}&sellerId=${caio.id}`)).body).toMatchObject({ bagsSold: 2, salesTotal: "77.80" });
    expect((await ctx.admin.get(`/api/reports/sales?${nov}&sellerId=none`)).body).toMatchObject({ bagsSold: 1, salesTotal: "38.90" });
    // Sem filtro: a soma dos vendedores + sem vendedor = total geral.
    expect((await ctx.admin.get(`/api/reports/sales?${nov}`)).body).toMatchObject({ bagsSold: 16, salesTotal: "622.40" });
  });
});
