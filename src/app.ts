import express from "express";
import helmet from "helmet";
import { corsMiddleware } from "./config/cors.js";
import { pingDb } from "./config/database.js";
import apiRoutes from "./routes/index.js";
import { webhookRouter } from "./modules/subscriptions/subscription.routes.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { asyncHandler } from "./utils/asyncHandler.js";

const app = express();

app.use(helmet());
app.use(corsMiddleware);

// Stripe webhook MUST receive the raw body for signature verification,
// so it is mounted BEFORE the JSON parser.
app.use("/api/subscriptions/webhook", express.raw({ type: "application/json" }), webhookRouter);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

app.get("/api/health", asyncHandler(async (_req, res) => {
  const dbOk = await pingDb();
  res.status(dbOk ? 200 : 503).json({
    success: dbOk,
    message: dbOk ? "PizzaHub server healthy" : "Database unavailable",
    db: dbOk ? "connected" : "disconnected",
  });
}));

app.use("/api", apiRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
