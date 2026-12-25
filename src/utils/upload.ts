import multer, { type FileFilterCallback } from "multer";
import type { Request } from "express";
import { ApiError } from "./ApiError.js";

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export const uploadImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
    if (!ALLOWED.includes(file.mimetype)) {
      cb(new ApiError(422, "Only JPG, PNG, WebP or GIF images are allowed"));
    } else {
      cb(null, true);
    }
  },
});
