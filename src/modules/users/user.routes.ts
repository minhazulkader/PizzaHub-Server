import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { uploadImage } from "../../utils/upload.js";
import * as c from "./user.controller.js";

const router = Router();

const listQuery = z.object({
  search: z.string().max(100).optional(),
  role: z.enum(["customer", "vendor", "admin"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const updateMe = z.object({
  name: z.string().min(1).max(120).optional(),
  image: z.string().url().optional(),
  businessName: z.string().max(160).optional(),
  location: z.string().max(160).optional(),
  description: z.string().max(1000).optional(),
  phone: z.string().max(40).optional(),
  restaurantLogo: z.string().url().max(2048).optional(),
  coverImage: z.string().url().max(2048).optional(),
}).strict();
const setRole = z.object({ role: z.literal("vendor") });
const blocked = z.object({ isBlocked: z.boolean() });

router.get("/me", authenticate, c.getMe);
router.patch("/me", authenticate, validate(updateMe), c.updateMe);
router.post("/me/avatar", authenticate, uploadImage.single("image"), c.uploadAvatar);
router.post("/me/restaurant-image", authenticate, uploadImage.single("image"), c.uploadRestaurantImage);
router.post("/set-intended-role", authenticate, validate(setRole), c.setIntendedRole);
router.get("/stats/customer", authenticate, authorize("customer"), c.customerStats);
router.get("/admin/stats", authenticate, authorize("admin"), c.adminStats);
router.get("/", authenticate, authorize("admin"), validate(listQuery, "query"), c.listUsers);
router.patch("/:id/block", authenticate, authorize("admin"), validate(blocked), c.setBlocked);

export default router;
