import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import * as c from "./order.controller.js";

const router = Router();

const createSchema = z.object({
  itemId: z.string().min(1),
  deliveryDate: z.string().min(1),
  deliveryAddress: z.string().min(5).max(500),
  message: z.string().max(1000).optional(),
}).strict();

router.post("/", authenticate, authorize("customer"), validate(createSchema), c.createOrder);
router.get("/mine", authenticate, authorize("customer"), c.myOrders);
router.get("/vendor", authenticate, authorize("vendor"), c.vendorOrders);
router.get("/admin/all", authenticate, authorize("admin"), c.adminOrders);
router.get("/:id", authenticate, c.getOne);
router.patch("/:id/cancel", authenticate, authorize("customer"), c.cancelOrder);
router.patch("/:id/decision", authenticate, authorize("vendor"),
  validate(z.object({ decision: z.enum(["accepted", "rejected"]) })), c.decide);

export default router;
