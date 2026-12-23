import type { Response } from "express";

export function sendSuccess<T>(res: Response, data: T, status = 200, message?: string): void {
  res.status(status).json(message ? { success: true, message, data } : { success: true, data });
}
