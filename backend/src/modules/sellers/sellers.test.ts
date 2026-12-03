// Testes do cadastro de vendedores e do vínculo com as saídas.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { createTestUser, loginAs, resetDatabase, TEST_SELLER_ID } from "../../../tests/helpers.js";

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function setup() {
  await createTestUser({ username: "chefe", role: "ADMIN" });
  await createTestUser({ username: "caixa1", role: "FINANCEIRO" });
  const customer = await prisma.customer.create({ data: { name: "Construtora Exemplo" } });
  const product = await prisma.product.create({ data: { name: "Cimento CP II 50kg", currentPrice: "100.00" } });
  return { customer, product, admin: await loginAs(app, "chefe"), financeiro: await loginAs(app, "caixa1") };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const orderBody = (ctx: Ctx, sellerId: string | undefined, extra: object = {}) => ({
  customerId: ctx.customer.id,
  ...(sellerId !== undefined && { sellerId }),
  items: [{ productId: ctx.product.id, quantity: 10 }],
  paymentTerm: "IMMEDIATE",
  deliveryMode: "PICKUP",
  ...extra,
});

describe("cadastro de vendedores", () => {
  it("exige login; ADM e Financeiro cadastram, consultam e editam", async () => {
    const ctx = await setup();
    expect((await request(app).get("/api/sellers")).status).toBe(401);
    const created = await ctx.financeiro.post("/api/sellers").send({ name: "  Ana Souza ", phone: "(11) 98765-4321" });
    expect(created.status).toBe(201);
    expect(created.body.seller).toMatchObject({ name: "Ana Souza", phone: "11987654321", active: true });
    const id = created.body.seller.id;
    expect((await ctx.admin.get(`/api/sellers/${id}`)).body.seller.name).toBe("Ana Souza");
    const edited = await ctx.admin.patch(`/api/sellers/${id}`).send({ name: "Ana Souza Lima" });
    expect(edited.body.seller).toMatchObject({ name: "Ana Souza Lima", phone: "11987654321" }); // telefone não enviado: mantido
    expect(await prisma.auditLog.count({ where: { entityType: "seller", entityId: id } })).toBe(2);
  });

  it("valida nome, telefone e recusa nome repetido (sem diferenciar maiúsculas)", async () => {
    const ctx = await setup();
    expect((await ctx.admin.post("/api/sellers").send({ name: "A" })).status).toBe(400);
    expect((await ctx.admin.post("/api/sellers").send({ name: "Bruno", phone: "123" })).status).toBe(400);
    await ctx.admin.post("/api/sellers").send({ name: "Bruno" });
    const dup = await ctx.financeiro.post("/api/sellers").send({ name: "bruno" });
    expect(dup.status).toBe(409);
    const other = (await ctx.admin.post("/api/sellers").send({ name: "Carla" })).body.seller;
    expect((await ctx.admin.patch(`/api/sellers/${other.id}`).send({ name: "BRUNO" })).status).toBe(409);
    expect((await ctx.admin.patch(`/api/sellers/${other.id}`).send({})).status).toBe(400);
  });

  it("lista com busca e filtro de situação", async () => {
    const ctx = await setup();
    const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
    await ctx.admin.post("/api/sellers").send({ name: "Bruno" });
    await ctx.admin.patch(`/api/sellers/${ana.id}`).send({ active: false });
    const names = async (q: string) => ((await ctx.admin.get(`/api/sellers?${q}`)).body.sellers as { name: string }[]).map((s) => s.name);
    expect(await names("")).toEqual(["Bruno", "Vendedor Padrão de Teste"]); // padrão: só ativos
    expect(await names("status=inactive")).toEqual(["Ana"]);
    expect(await names("status=all&search=an")).toEqual(["Ana"]);
  });

  it("não existe rota para apagar vendedor", async () => {
    const ctx = await setup();
    expect([404, 405]).toContain((await ctx.admin.delete(`/api/sellers/${TEST_SELLER_ID}`)).status);
    expect(await prisma.seller.count()).toBe(1);
  });
});

describe("vendedor na saída", () => {
  it("é obrigatório em saída nova e precisa existir", async () => {
    const ctx = await setup();
    const missing = await ctx.financeiro.post("/api/orders").send(orderBody(ctx, undefined));
    expect(missing.status).toBe(400);
    expect(missing.body.error.details[0].field).toBe("sellerId");
    expect((await ctx.financeiro.post("/api/orders").send(orderBody(ctx, "nao-existe"))).status).toBe(400);
    const ok = await ctx.financeiro.post("/api/orders").send(orderBody(ctx, TEST_SELLER_ID));
    expect(ok.status).toBe(201);
    expect(ok.body.order).toMatchObject({ sellerId: TEST_SELLER_ID, sellerName: "Vendedor Padrão de Teste" });
  });

  it("vendedor inativo não entra em saída nova, mas o histórico continua ligado a ele", async () => {
    const ctx = await setup();
    const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
    const order = (await ctx.admin.post("/api/orders").send(orderBody(ctx, ana.id))).body.order;
    await ctx.admin.patch(`/api/sellers/${ana.id}`).send({ active: false });

    expect((await ctx.admin.post("/api/orders").send(orderBody(ctx, ana.id))).status).toBe(400);
    const stored = (await ctx.admin.get(`/api/orders/${order.id}`)).body.order;
    expect(stored).toMatchObject({ sellerId: ana.id, sellerName: "Ana" });
    // Editando a saída pendente, o mesmo vendedor (agora inativo) continua aceito; outro inativo não.
    const keep = await ctx.admin.put(`/api/orders/${order.id}`).send({ ...orderBody(ctx, ana.id), version: order.version });
    expect(keep.status).toBe(200);
    await ctx.admin.patch(`/api/sellers/${TEST_SELLER_ID}`).send({ active: false });
    expect((await ctx.admin.put(`/api/orders/${order.id}`).send({ ...orderBody(ctx, TEST_SELLER_ID), version: keep.body.order.version })).status).toBe(400);
  });

  it("saída pendente troca de vendedor pela edição normal, com histórico", async () => {
    const ctx = await setup();
    const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
    const order = (await ctx.financeiro.post("/api/orders").send(orderBody(ctx, TEST_SELLER_ID))).body.order;
    expect((await ctx.financeiro.put(`/api/orders/${order.id}`).send({ ...orderBody(ctx, ana.id), version: order.version })).status).toBe(200);
    const history = (await ctx.admin.get(`/api/orders/${order.id}/history`)).body.events as { changes: { label: string; before: string; after: string }[] }[];
    expect(history.at(-1)!.changes).toContainEqual({ field: "sellerName", label: "Vendedor", before: "Vendedor Padrão de Teste", after: "Ana" });
  });

  describe("correção depois da confirmação (só ADM)", () => {
    async function confirmed(ctx: Ctx) {
      const created = (await ctx.financeiro.post("/api/orders").send(orderBody(ctx, TEST_SELLER_ID))).body.order;
      return (await ctx.admin.post(`/api/orders/${created.id}/confirm`).send({ version: created.version })).body.order as { id: string; version: number; total: string };
    }

    it("ADM corrige o vendedor sem mexer em valores; fica na auditoria e no histórico", async () => {
      const ctx = await setup();
      const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
      const o = await confirmed(ctx);
      const response = await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: ana.id, version: o.version });
      expect(response.status).toBe(200);
      expect(response.body.order).toMatchObject({ sellerName: "Ana", status: "CONFIRMED", total: o.total, version: o.version + 1 });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "order.change_seller", entityId: o.id } });
      expect((audit.before as { sellerName: string }).sellerName).toBe("Vendedor Padrão de Teste");
      expect((audit.after as { sellerName: string }).sellerName).toBe("Ana");
      const events = (await ctx.admin.get(`/api/orders/${o.id}/history`)).body.events as { title: string }[];
      expect(events.at(-1)!.title).toBe("Vendedor corrigido");
    });

    it("Financeiro não corrige (403); sem login 401", async () => {
      const ctx = await setup();
      const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
      const o = await confirmed(ctx);
      expect((await ctx.financeiro.post(`/api/orders/${o.id}/seller`).send({ sellerId: ana.id, version: o.version })).status).toBe(403);
      expect((await request(app).post(`/api/orders/${o.id}/seller`).send({})).status).toBe(401);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).sellerId).toBe(TEST_SELLER_ID);
    });

    it("recusa pendente, cancelada, versão antiga, mesmo vendedor e vendedor inativo ou inexistente", async () => {
      const ctx = await setup();
      const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
      const pending = (await ctx.admin.post("/api/orders").send(orderBody(ctx, TEST_SELLER_ID))).body.order;
      expect((await ctx.admin.post(`/api/orders/${pending.id}/seller`).send({ sellerId: ana.id, version: pending.version })).status).toBe(409);

      const o = await confirmed(ctx);
      expect((await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: ana.id, version: o.version - 1 })).status).toBe(409);
      expect((await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: TEST_SELLER_ID, version: o.version })).status).toBe(409);
      expect((await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: "nao-existe", version: o.version })).status).toBe(400);
      await ctx.admin.patch(`/api/sellers/${ana.id}`).send({ active: false });
      expect((await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: ana.id, version: o.version })).status).toBe(400);

      const cancelled = (await ctx.admin.post(`/api/orders/${o.id}/cancel`).send({ version: o.version, reason: "Desistência" })).body.order;
      const other = (await ctx.admin.post("/api/sellers").send({ name: "Caio" })).body.seller;
      expect((await ctx.admin.post(`/api/orders/${o.id}/seller`).send({ sellerId: other.id, version: cancelled.version })).status).toBe(409);
    });
  });
});

describe("filtro de vendedor na lista de saídas (combina com período e cliente)", () => {
  it("filtra por vendedor, por \"sem vendedor\" e combina com cliente e período", async () => {
    const ctx = await setup();
    const ana = (await ctx.admin.post("/api/sellers").send({ name: "Ana" })).body.seller;
    const other = await prisma.customer.create({ data: { name: "Outro Cliente" } });
    const make = async (sellerId: string, customerId = ctx.customer.id) =>
      (await ctx.admin.post("/api/orders").send(orderBody(ctx, sellerId, { customerId }))).body.order as { id: string; code: string };
    const a1 = await make(ana.id);
    const a2 = await make(ana.id, other.id);
    const d1 = await make(TEST_SELLER_ID);
    const legacy = await prisma.order.update({ where: { id: (await make(TEST_SELLER_ID)).id }, data: { sellerId: null } }); // saída anterior ao cadastro

    const codes = async (q: string) => ((await ctx.admin.get(`/api/orders?${q}`)).body.orders as { id: string }[]).map((o) => o.id).sort();
    expect(await codes(`sellerId=${ana.id}`)).toEqual([a1.id, a2.id].sort());
    expect(await codes(`sellerId=${ana.id}&customerId=${other.id}`)).toEqual([a2.id]);
    expect(await codes(`sellerId=${TEST_SELLER_ID}`)).toEqual([d1.id]);
    expect(await codes("sellerId=none")).toEqual([legacy.id]);
    const today = new Date().toISOString().slice(0, 10);
    expect(await codes(`sellerId=${ana.id}&from=${today}&to=${today}`)).toEqual([a1.id, a2.id].sort());
    expect(await codes(`sellerId=${ana.id}&from=2020-01-01&to=2020-01-31`)).toEqual([]);
    // A saída antiga aparece sem vendedor na resposta.
    const row = ((await ctx.admin.get("/api/orders?sellerId=none")).body.orders as { sellerName: string | null }[])[0]!;
    expect(row.sellerName).toBeNull();
  });
});
