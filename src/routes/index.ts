import { Router } from "express";
import userRoutes from "../modules/users/user.routes.js";
import menuRoutes from "../modules/menu-items/menu.routes.js";
import orderRoutes from "../modules/orders/order.routes.js";
import subscriptionRoutes from "../modules/subscriptions/subscription.routes.js";
import transactionRoutes from "../modules/transactions/transaction.routes.js";
import realtimeRoutes from "../modules/realtime/realtime.routes.js";

const router = Router();
router.use("/users", userRoutes);
router.use("/menu", menuRoutes);
router.use("/orders", orderRoutes);
router.use("/subscriptions", subscriptionRoutes);
router.use("/transactions", transactionRoutes);
router.use("/events", realtimeRoutes);
export default router;
