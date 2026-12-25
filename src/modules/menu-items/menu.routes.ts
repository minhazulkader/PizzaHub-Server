import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { uploadImage } from "../../utils/upload.js";
import { CATEGORIES } from "./menu.service.js";
import * as c from "./menu.controller.js";

const router = Router();

const publicQuery = z.object({
  search: z.string().max(120).optional(),
  category: z.string().max(80).optional(),
  location: z.string().max(120).optional(),
  vendorId: z.string().max(64).optional(),
  sortBy: z.enum(["price", "createdAt"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

const itemFields = {
  itemName: z.string().min(2).max(120),
  category: z.enum(CATEGORIES),
  description: z.string().min(10).max(2000),
  price: z.coerce.number().positive().max(100000),
  location: z.string().min(2).max(160),
};

router.get("/", validate(publicQuery, "query"), c.listPublic);
router.get("/featured", c.featured);
router.get("/restaurants", validate(z.object({
  search: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
}), "query"), c.listRestaurants);
router.get("/restaurants/:vendorId", c.getRestaurant);
router.get("/stats/vendor", authenticate, authorize("vendor"), c.vendorStats);
router.get("/mine", authenticate, authorize("vendor"), c.listMine);
router.post("/", authenticate, authorize("vendor"), uploadImage.single("image"), validate(z.object(itemFields)), c.createItem);
router.patch("/:id", authenticate, authorize("vendor"), uploadImage.single("image"), validate(z.object(itemFields).partial()), c.updateItem);
router.delete("/:id", authenticate, authorize("vendor"), c.deleteItem);

// Admin moderation
router.get("/admin/all", authenticate, authorize("admin"),
  validate(z.object({
    search: z.string().max(120).optional(),
    category: z.string().max(80).optional(),
    status: z.enum(["pending", "approved", "rejected", "inactive"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }), "query"), c.adminList);
router.patch("/admin/:id/status", authenticate, authorize("admin"),
  validate(z.object({ status: z.enum(["pending", "approved", "rejected", "inactive"]) })), c.adminSetStatus);
router.delete("/admin/:id", authenticate, authorize("admin"), c.adminDelete);

// Details (page is private; owners/admins may view non-approved)
router.get("/:id", authenticate, c.getById);

export default router;
