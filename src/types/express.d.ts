import type { Document } from "mongodb";

declare global {
  namespace Express {
    interface Request {
      user?: Document;
      userId?: string;
      validated?: unknown;
    }
  }
}

export {};
