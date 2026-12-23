import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { getDb } from "../config/database.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

// Created ONCE at module scope (cached; supports key rotation via jose).
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
function getJwks() {
  if (!jwks) jwks = createRemoteJWKSet(new URL(env.jwksUrl), { cacheMaxAge: 600_000 });
  return jwks;
}

export async function verifyToken(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, getJwks(), {
    issuer: env.issuer,
    audience: env.audience,
    algorithms: [env.jwtAlgorithm],
  });
  return payload;
}

async function findUserBySub(sub: string) {
  const db = await getDb();
  const oid = ObjectId.isValid(sub) ? new ObjectId(sub) : null;
  // Better Auth mongo adapter stores ObjectId _id; some docs may key by string id.
  const user =
    (oid ? await db.collection("users").findOne({ _id: oid }) : null) ??
    (await db.collection("users").findOne({ _id: sub as never }));
  return user;
}

/**
 * Verify Better Auth JWT via JWKS, then load the REAL user from MongoDB.
 * Role / blocked status always come from DB, never from token claims.
 */
export const authenticate = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw new ApiError(401, "Authentication required");
  const token = header.slice(7).trim();
  if (!token) throw new ApiError(401, "Authentication required");

  let payload: JWTPayload;
  try {
    payload = await verifyToken(token);
  } catch {
    throw new ApiError(401, "Invalid or expired token");
  }
  if (!payload.sub) throw new ApiError(401, "Invalid token: missing subject");

  const user = await findUserBySub(payload.sub);
  if (!user) throw new ApiError(401, "User not found");
  if (user.isBlocked) throw new ApiError(403, "Your account has been blocked");
  req.user = user;
  req.userId = user._id.toString();
  next();
});

/** Optional auth: attaches user when a valid token is present, never rejects. */
export const optionalAuth = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      const payload = await verifyToken(header.slice(7).trim());
      if (payload.sub) {
        const user = await findUserBySub(payload.sub);
        if (user && !user.isBlocked) {
          req.user = user;
          req.userId = user._id.toString();
        }
      }
    } catch { /* treat as anonymous */ }
  }
  next();
});
