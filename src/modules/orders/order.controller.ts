import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import * as service from "./order.service.js";

export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.createOrder(req.user!, req.body), 201, "Order placed successfully");
});
export const createOrders = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.createOrders(req.user!, req.body), 201, "Orders placed successfully");
});
export const myOrders = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listForCustomer(req.userId!));
});
export const vendorOrders = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listForVendor(req.userId!));
});
export const adminOrders = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await service.listAll());
});
export const getOne = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.getOneFor(req.params.id as string, req.user!));
});
export const cancelOrder = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.cancelOrder(req.userId!, req.params.id as string), 200, "Order cancelled");
});
export const decide = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.vendorDecide(req.userId!, req.params.id as string, req.body.decision), 200, `Order ${req.body.decision}`);
});
