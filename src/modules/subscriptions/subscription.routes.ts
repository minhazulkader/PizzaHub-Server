import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import * as c from "./subscription.controller.js";

const router = Router();

router.get("/plans", c.plans);
router.post("/checkout", authenticate, authorize("vendor"), c.checkout);
router.get("/me", authenticate, authorize("vendor"), c.mine);
// Webhook mounted separately with raw body parser in app.ts
export const webhookRouter = Router();
webhookRouter.post("/", c.webhook);

export default router;
