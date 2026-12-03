// Rotas de vendedores: /api/sellers (decisão de 03/12/2026: ADM e Financeiro cadastram e gerenciam).
import { Router } from "express";
import { requireAuth } from "../../middlewares/authenticate.js";
import { authorize } from "../../middlewares/authorize.js";
import { validateBody } from "../../middlewares/validate.js";
import * as controller from "./sellers.controller.js";
import { createSellerSchema, updateSellerSchema } from "./sellers.schemas.js";

const CAN_MANAGE_SELLERS = ["ADMIN", "FINANCEIRO"] as const;

export const sellersRouter = Router();

sellersRouter.use(...requireAuth);

sellersRouter.get("/", controller.list);
sellersRouter.get("/:id", controller.get);
sellersRouter.post("/", authorize(...CAN_MANAGE_SELLERS), validateBody(createSellerSchema), controller.create);
sellersRouter.patch("/:id", authorize(...CAN_MANAGE_SELLERS), validateBody(updateSellerSchema), controller.update);
