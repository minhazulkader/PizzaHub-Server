import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import * as service from "./transaction.service.js";

export const mine = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listVendor(req.userId!));
});
export const all = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await service.listAll());
});
