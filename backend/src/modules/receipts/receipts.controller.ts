import type { Request, Response } from "express";
import { parseQuery } from "../../middlewares/validate.js";
import { openOrdersQuerySchema, receiptListQuerySchema } from "./receipts.schemas.js";
import * as receiptsService from "./receipts.service.js";

export async function list(req: Request, res: Response) {
  res.json(await receiptsService.listReceipts(parseQuery(receiptListQuerySchema, req.query)));
}

export async function get(req: Request<{ id: string }>, res: Response) {
  res.json(await receiptsService.getReceipt(req.params.id));
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ receipt: await receiptsService.createReceipt(req.auth!.user.id, req.body) });
}

export async function update(req: Request<{ id: string }>, res: Response) {
  res.json({ receipt: await receiptsService.updateReceipt(req.auth!.user.id, req.params.id, req.body) });
}

export async function openOrders(req: Request, res: Response) {
  const { customerId } = parseQuery(openOrdersQuerySchema, req.query);
  res.json({ orders: await receiptsService.listOpenOrders(customerId) });
}
