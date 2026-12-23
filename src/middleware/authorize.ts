import type { NextFunction, Request, Response } from "express";
import { ApiError } from "../utils/ApiError.js";

export type Role = "customer" | "vendor" | "admin";

export function authorize(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw new ApiError(401, "Authentication required");
    if (!roles.includes(req.user.role as Role)) {
      throw new ApiError(403, "You do not have permission to perform this action");
    }
    next();
  };
}
