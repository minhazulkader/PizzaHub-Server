import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { serializeUser } from "../../utils/helpers.js";
import * as service from "./user.service.js";

export const getMe = asyncHandler(async (req: Request, res: Response) => {
  const user = await service.getMe(req.userId!);
  sendSuccess(res, serializeUser(user));
});

export const updateMe = asyncHandler(async (req: Request, res: Response) => {
  const user = await service.updateMe(req.userId!, req.body ?? {});
  sendSuccess(res, serializeUser(user), 200, "Profile updated");
});

export const setIntendedRole = asyncHandler(async (req: Request, res: Response) => {
  const user = await service.setIntendedRole(req.userId!, String(req.body?.role ?? ""));
  sendSuccess(res, serializeUser(user), 200, "Role updated");
});

export const listUsers = asyncHandler(async (req: Request, res: Response) => {
  const q = req.validated as { search?: string; role?: string; page: number; limit: number };
  sendSuccess(res, await service.listUsers(q));
});

export const setBlocked = asyncHandler(async (req: Request, res: Response) => {
  const user = await service.setBlocked(req.user!, req.params.id as string, Boolean(req.body?.isBlocked));
  sendSuccess(res, serializeUser(user), 200, req.body?.isBlocked ? "User blocked" : "User unblocked");
});

export const customerStats = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, await service.customerStats(req.userId!));
});

export const adminStats = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, await service.adminStats());
});
