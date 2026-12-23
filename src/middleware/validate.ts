import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { ApiError } from "../utils/ApiError.js";

/** Validate body (and optionally query/params merged into parsed result). */
export function validate(schema: ZodType, source: "body" | "query" = "body") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const msg = result.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
      next(new ApiError(422, msg));
      return;
    }
    if (source === "body") req.body = result.data;
    (req as Request & { validated?: unknown }).validated = result.data;
    next();
  };
}
