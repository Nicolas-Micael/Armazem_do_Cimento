-- Recebimentos de pagamentos: pagamento pode existir sem saída e sem cliente identificado.
-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "customer_id" TEXT,
ALTER COLUMN "order_id" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "payments_customer_id_idx" ON "payments"("customer_id");

-- CreateIndex
CREATE INDEX "payments_received_at_idx" ON "payments"("received_at");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Pagamentos já existentes ficam com o cliente da sua saída (nada é apagado nem duplicado).
UPDATE "payments" p SET "customer_id" = o."customer_id" FROM "orders" o WHERE o."id" = p."order_id" AND p."customer_id" IS NULL;
