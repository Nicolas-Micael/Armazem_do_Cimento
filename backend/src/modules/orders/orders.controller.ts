import type { Request, Response } from "express";
import { parseQuery } from "../../middlewares/validate.js";
import * as ordersService from "./orders.service.js";
import * as statusService from "./orders.status.service.js";
import { orderListQuerySchema } from "./orders.schemas.js";
import { getOrderHistory } from "./orders.history.js";

export async function list(req: Request, res: Response) {
  res.json(await ordersService.listOrders(parseQuery(orderListQuerySchema, req.query)));
}

export async function get(req: Request<{ id: string }>, res: Response) {
  res.json({ order: await ordersService.getOrder(req.params.id) });
}

export async function preview(req: Request, res: Response) {
  res.json({ preview: await ordersService.previewOrder(req.body) });
}

export async function create(req: Request, res: Response) {
  const order = await ordersService.createOrder(req.auth!.user.id, req.body);
  res.status(201).json({ order });
}

export async function update(req: Request<{ id: string }>, res: Response) {
  const order = await ordersService.updateOrder(req.auth!.user.id, req.params.id, req.body);
  res.json({ order });
}

export async function confirm(req: Request<{ id: string }>, res: Response) {
  const order = await ordersService.confirmOrder(req.auth!.user.id, req.params.id, req.body);
  res.json({ order });
}

export async function history(req: Request<{ id: string }>, res: Response) {
  res.json(await getOrderHistory(req.params.id));
}

export async function advance(req: Request<{ id: string }>, res: Response) {
  res.json({ order: await statusService.advanceOrder(req.auth!.user.id, req.params.id, req.body) });
}

export async function revert(req: Request<{ id: string }>, res: Response) {
  res.json({ order: await statusService.revertOrder(req.auth!.user.id, req.params.id, req.body) });
}

export async function cancel(req: Request<{ id: string }>, res: Response) {
  res.json({ order: await statusService.cancelOrder(req.auth!.user.id, req.params.id, req.body) });
}

export async function changeSeller(req: Request<{ id: string }>, res: Response) {
  res.json({ order: await ordersService.changeOrderSeller(req.auth!.user.id, req.params.id, req.body) });
}
