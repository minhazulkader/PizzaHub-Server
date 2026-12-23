import { ObjectId, type Document } from "mongodb";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { escapeRegex, isPremium, serialize, toObjectId } from "../../utils/helpers.js";
import { uploadToImgBB } from "../../utils/imgbb.js";

export const CATEGORIES = [
  "Classic Pizzas",
  "Vegetarian Pizzas",
  "Meat Lovers",
  "Specialty / Gourmet Pizzas",
  "Sides & Appetizers",
  "Beverages & Desserts",
] as const;

export type MenuStatus = "pending" | "approved" | "rejected" | "inactive";

async function enrich(items: Document[]): Promise<Record<string, unknown>[]> {
  if (items.length === 0) return [];
  const db = await getDb();
  const vendorIds = [...new Set(items.map((i) => String(i.vendorId)))];
  const vendors = await db.collection("users")
    .find({ _id: { $in: vendorIds.flatMap((id) => (ObjectId.isValid(id) ? [new ObjectId(id)] : [])) } })
    .toArray();
  const byId = new Map(vendors.map((v) => [v._id.toString(), v]));
  // fallback for string-keyed user docs
  const missing = vendorIds.filter((id) => !byId.has(id));
  if (missing.length) {
    const extra = await db.collection("users").find({ _id: { $in: missing as never } }).toArray();
    for (const v of extra) byId.set(v._id.toString(), v);
  }
  return items.map((item) => {
    const v = byId.get(String(item.vendorId));
    return {
      ...serialize(item),
      vendorName: v?.businessName || v?.name || "PizzaHub Vendor",
      vendorImage: v?.image ?? null,
      vendorLocation: v?.location ?? item.location ?? null,
      isPremium: v ? isPremium(v) : false,
    };
  });
}

export interface PublicQuery {
  search?: string; category?: string; location?: string;
  sortBy: "price" | "createdAt"; sortOrder: "asc" | "desc";
  page: number; limit: number;
}

/** Challenge 1: backend search/filter/sort/pagination over approved items only. */
export async function listPublic(q: PublicQuery) {
  const db = await getDb();
  const filter: Record<string, unknown> = { status: "approved" };
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), "i");
    filter.$or = [{ itemName: rx }, { description: rx }, { category: rx }, { location: rx }];
  }
  if (q.category) filter.category = new RegExp(`^${escapeRegex(q.category)}$`, "i");
  if (q.location) filter.location = new RegExp(escapeRegex(q.location), "i");
  const sort: Record<string, 1 | -1> = { [q.sortBy]: q.sortOrder === "asc" ? 1 : -1 };
  const total = await db.collection("menuItems").countDocuments(filter);
  const items = await db.collection("menuItems")
    .find(filter).sort(sort)
    .skip((q.page - 1) * q.limit).limit(q.limit).toArray();
  return { items: await enrich(items), total, page: q.page, limit: q.limit, totalPages: Math.max(1, Math.ceil(total / q.limit)) };
}

export async function getById(id: string, viewer?: Document): Promise<Record<string, unknown>> {
  const oid = toObjectId(id);
  if (!oid) throw new ApiError(404, "Menu item not found");
  const db = await getDb();
  const item = await db.collection("menuItems").findOne({ _id: oid });
  if (!item) throw new ApiError(404, "Menu item not found");
  const isOwner = viewer && String(item.vendorId) === viewer._id.toString();
  const isAdmin = viewer?.role === "admin";
  if (item.status !== "approved" && !isOwner && !isAdmin) throw new ApiError(404, "Menu item not found");
  const [enriched] = await enrich([item]);
  return enriched;
}

export async function countActive(vendorId: string): Promise<number> {
  const db = await getDb();
  return db.collection("menuItems").countDocuments({ vendorId, status: "approved" });
}

export interface CreateInput {
  itemName: string; category: string; description: string;
  price: number; location: string;
}

export async function createItem(vendor: Document, input: CreateInput, file: Express.Multer.File) {
  // Free-plan gate checked against the DB (never frontend count).
  if (!isPremium(vendor) && (await countActive(vendor._id.toString())) >= 3) {
    throw new ApiError(403, "Free plan allows a maximum of 3 active menu items. Upgrade to Premium for unlimited items.");
  }
  const url = await uploadToImgBB(file.buffer, file.originalname || "menu.jpg");
  const db = await getDb();
  const doc = {
    vendorId: vendor._id.toString(),
    itemName: input.itemName.trim(),
    category: input.category,
    description: input.description.trim(),
    price: input.price,
    location: input.location.trim(),
    images: [url],
    status: "pending" as MenuStatus,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const result = await db.collection("menuItems").insertOne(doc);
  const [created] = await enrich([{ ...doc, _id: result.insertedId }]);
  return created;
}

export async function listMine(vendorId: string) {
  const db = await getDb();
  const items = await db.collection("menuItems").find({ vendorId }).sort({ createdAt: -1 }).toArray();
  return enrich(items);
}

async function getOwned(id: string, vendorId: string): Promise<Document> {
  const oid = toObjectId(id);
  if (!oid) throw new ApiError(422, "Invalid menu item id");
  const db = await getDb();
  const item = await db.collection("menuItems").findOne({ _id: oid });
  if (!item) throw new ApiError(404, "Menu item not found");
  if (String(item.vendorId) !== vendorId) throw new ApiError(403, "You can only manage your own menu items");
  return item;
}

export async function updateItem(vendorId: string, id: string, patch: Partial<CreateInput>, file?: Express.Multer.File) {
  const item = await getOwned(id, vendorId);
  const db = await getDb();
  const update: Record<string, unknown> = { updatedAt: new Date() };
  let changed = false;
  for (const key of ["itemName", "category", "description", "price", "location"] as const) {
    if (patch[key] !== undefined && patch[key] !== item[key]) {
      update[key] = typeof patch[key] === "string" ? (patch[key] as string).trim() : patch[key];
      changed = true;
    }
  }
  if (file) {
    update.images = [await uploadToImgBB(file.buffer, file.originalname || "menu.jpg")];
    changed = true;
  }
  if (Object.keys(update).length <= 1) throw new ApiError(422, "No changes provided");
  // Editing an approved item sends it back for re-moderation.
  if (changed && item.status === "approved") update.status = "pending";
  await db.collection("menuItems").updateOne({ _id: item._id }, { $set: update });
  const fresh = await db.collection("menuItems").findOne({ _id: item._id });
  const [updated] = await enrich(fresh ? [fresh] : []);
  return updated;
}

export async function deleteItem(vendorId: string, id: string) {
  const item = await getOwned(id, vendorId);
  const db = await getDb();
  await db.collection("menuItems").deleteOne({ _id: item._id });
  return { deletedId: id };
}

/* ---------------- Admin ---------------- */

export async function listAll(query: { search?: string; category?: string; status?: string; page: number; limit: number }) {
  const db = await getDb();
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.category) filter.category = new RegExp(`^${escapeRegex(query.category)}$`, "i");
  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ itemName: rx }, { description: rx }, { location: rx }];
  }
  const total = await db.collection("menuItems").countDocuments(filter);
  const items = await db.collection("menuItems").find(filter).sort({ createdAt: -1 })
    .skip((query.page - 1) * query.limit).limit(query.limit).toArray();
  return { items: await enrich(items), total, page: query.page, limit: query.limit };
}

export async function setStatus(id: string, status: MenuStatus) {
  const oid = toObjectId(id);
  if (!oid) throw new ApiError(422, "Invalid menu item id");
  const db = await getDb();
  const item = await db.collection("menuItems").findOne({ _id: oid });
  if (!item) throw new ApiError(404, "Menu item not found");
  if (status === "approved") {
    // Re-check free-plan limit at activation time so pending items cannot bypass it.
    const vendor = await db.collection("users").findOne({ _id: toObjectId(String(item.vendorId)) as never });
    if (vendor && !isPremium(vendor) && item.status !== "approved" && (await countActive(String(item.vendorId))) >= 3) {
      throw new ApiError(403, "Vendor is on the Free plan and already has 3 active items");
    }
  }
  await db.collection("menuItems").updateOne({ _id: oid }, { $set: { status, updatedAt: new Date() } });
  return getById(id, { role: "admin" } as Document);
}

export async function deleteAny(id: string) {
  const oid = toObjectId(id);
  if (!oid) throw new ApiError(422, "Invalid menu item id");
  const db = await getDb();
  const result = await db.collection("menuItems").deleteOne({ _id: oid });
  if (result.deletedCount === 0) throw new ApiError(404, "Menu item not found");
  return { deletedId: id };
}

export async function vendorStats(vendor: Document) {
  const db = await getDb();
  const vendorId = vendor._id.toString();
  const [totalItems, activeItems, pendingItems, pendingOrders, acceptedOrders] = await Promise.all([
    db.collection("menuItems").countDocuments({ vendorId }),
    db.collection("menuItems").countDocuments({ vendorId, status: "approved" }),
    db.collection("menuItems").countDocuments({ vendorId, status: "pending" }),
    db.collection("orders").countDocuments({ vendorId, status: "pending" }),
    db.collection("orders").countDocuments({ vendorId, status: "accepted" }),
  ]);
  return {
    totalMenuItems: totalItems, activeMenuItems: activeItems, pendingMenuItems: pendingItems,
    pendingOrders, acceptedOrders,
    subscriptionPlan: isPremium(vendor) ? "premium" : "free",
    subscriptionExpiresAt: vendor.subscriptionExpiresAt ?? null,
  };
}
