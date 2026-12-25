import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/authenticate.js";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { subscribe } from "./events.js";

const router = Router();

/**
 * SSE stream. Authentication mirrors REST: a Bearer JWT is verified via
 * JWKS and the user (role + blocked status) is re-read from MongoDB.
 * Requests without a token may subscribe anonymously and only ever receive
 * public menu-change notices.
 */
router.get("/", async (req: Request, res: Response) => {
  let userId: string | null = null;
  let role: string | null = null;
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    try {
      const payload = await verifyToken(header.slice(7).trim());
      if (!payload.sub) throw new ApiError(401, "Invalid token: missing subject");
      const db = await getDb();
      const oid = ObjectId.isValid(payload.sub) ? new ObjectId(payload.sub) : null;
      const user =
        (oid ? await db.collection("users").findOne({ _id: oid }) : null) ??
        (await db.collection("users").findOne({ _id: payload.sub as never }));
      if (!user) throw new ApiError(401, "User not found");
      if (user.isBlocked) throw new ApiError(403, "Your account has been blocked");
      userId = user._id.toString();
      role = user.role as string;
    } catch (err) {
      if (err instanceof ApiError) {
        res.status(err.status).json({ success: false, message: err.message });
        return;
      }
      res.status(401).json({ success: false, message: "Invalid or expired token" });
      return;
    }
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("event: connected\ndata: {}\n\n");
  const unsubscribe = subscribe(userId, role, res);
  const heartbeat = setInterval(() => {
    try { res.write(": ping\n\n"); } catch { /* socket gone */ }
  }, 25000);
  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

export default router;
