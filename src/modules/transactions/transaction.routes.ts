import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import * as c from "./transaction.controller.js";

const router = Router();
router.get("/mine", authenticate, authorize("vendor"), c.mine);
router.get("/", authenticate, authorize("admin"), c.all);
export default router;
