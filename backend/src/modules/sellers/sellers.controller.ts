import type { Request, Response } from "express";
import { parseQuery } from "../../middlewares/validate.js";
import { listQuerySchema } from "../../lib/schemas.js";
import * as sellersService from "./sellers.service.js";

export async function list(req: Request, res: Response) {
  res.json(await sellersService.listSellers(parseQuery(listQuerySchema, req.query)));
}

export async function get(req: Request<{ id: string }>, res: Response) {
  res.json({ seller: await sellersService.getSeller(req.params.id) });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ seller: await sellersService.createSeller(req.auth!.user.id, req.body) });
}

export async function update(req: Request<{ id: string }>, res: Response) {
  res.json({ seller: await sellersService.updateSeller(req.auth!.user.id, req.params.id, req.body) });
}
