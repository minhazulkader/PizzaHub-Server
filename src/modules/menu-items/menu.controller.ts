import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import * as service from "./menu.service.js";

export const listPublic = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listPublic(req.validated as service.PublicQuery));
});

export const listRestaurants = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listRestaurants(req.validated as { search?: string; page: number; limit: number }));
});

export const getRestaurant = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.getRestaurant(req.params.vendorId as string));
});

export const featured = asyncHandler(async (_req: Request, res: Response) => {
  const data = await service.listPublic({ sortBy: "createdAt", sortOrder: "desc", page: 1, limit: 6 });
  sendSuccess(res, data.items);
});

export const getById = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.getById(req.params.id as string, req.user));
});

export const createItem = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) throw new ApiError(422, "A menu item image is required");
  const body = req.body as service.CreateInput;
  const item = await service.createItem(req.user!, { ...body, price: Number(body.price) }, req.file);
  sendSuccess(res, item, 201, "Menu item submitted for approval");
});

export const listMine = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listMine(req.userId!));
});

export const updateItem = asyncHandler(async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Partial<service.CreateInput>;
  if (body.price !== undefined) body.price = Number(body.price);
  const item = await service.updateItem(req.userId!, req.params.id as string, body, req.file);
  sendSuccess(res, item, 200, "Menu item updated");
});

export const deleteItem = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.deleteItem(req.userId!, req.params.id as string), 200, "Menu item deleted");
});

export const vendorStats = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.vendorStats(req.user!));
});

export const adminList = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.listAll(req.validated as never));
});

export const adminSetStatus = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.setStatus(req.params.id as string, req.body.status), 200, "Menu item status updated");
});

export const adminDelete = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.deleteAny(req.params.id as string), 200, "Menu item deleted");
});
