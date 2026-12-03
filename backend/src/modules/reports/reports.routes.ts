// Rotas de relatórios: /api/reports (ADM e Financeiro).
import { Router } from "express";
import type { Request, Response } from "express";
import { requireAuth } from "../../middlewares/authenticate.js";
import { parseQuery } from "../../middlewares/validate.js";
import { z } from "zod";
import { dashboardQuerySchema } from "../dashboard/dashboard.schemas.js";
import { getSalesReport } from "./reports.service.js";

/** Período + vendedor opcional ("none" = sem vendedor). */
const salesQuerySchema = dashboardQuerySchema.extend({ sellerId: z.string().trim().min(1).optional() });

export const reportsRouter = Router();

reportsRouter.use(...requireAuth);

reportsRouter.get("/sales", async (req: Request, res: Response) => {
  res.json(await getSalesReport(parseQuery(salesQuerySchema, req.query)));
});
