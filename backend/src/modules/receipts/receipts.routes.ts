// Rotas de Recebimentos de Pagamentos: /api/receipts (ADM e Financeiro).
// Confirmar, compensar cheque e estornar usam as rotas de pagamentos já existentes (/api/payments/:id/...).
import { Router } from "express";
import { requireAuth } from "../../middlewares/authenticate.js";
import { authorize } from "../../middlewares/authorize.js";
import { validateBody } from "../../middlewares/validate.js";
import * as controller from "./receipts.controller.js";
import { createReceiptSchema, updateReceiptSchema } from "./receipts.schemas.js";

export const receiptsRouter = Router();

receiptsRouter.use(...requireAuth, authorize("ADMIN", "FINANCEIRO"));

receiptsRouter.get("/", controller.list);
receiptsRouter.get("/open-orders", controller.openOrders);
receiptsRouter.get("/:id", controller.get);
receiptsRouter.post("/", validateBody(createReceiptSchema), controller.create);
receiptsRouter.patch("/:id", validateBody(updateReceiptSchema), controller.update);
