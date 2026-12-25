import { ObjectId, type Document } from "mongodb";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { escapeRegex, serializeUser, toObjectId } from "../../utils/helpers.js";
import { closeUserConnections, publishPublic, publishToRole, publishToUsers } from "../realtime/events.js";

const EDITABLE = ["name", "image", "businessName", "location", "description", "phone", "restaurantLogo", "coverImage"] as const;

export async function getMe(userId: string): Promise<Document> {
  const db = await getDb();
  const user = await db.collection("users").findOne({ _id: new ObjectId(userId) });
  if (!user) throw new ApiError(404, "User not found");
  return user;
}

export async function updateMe(userId: string, patch: Record<string, unknown>): Promise<Document> {
  const db = await getMe(userId);
  const update: Record<string, unknown> = {};
  for (const key of EDITABLE) {
    if (typeof patch[key] === "string" && (patch[key] as string).trim() !== "") {
      update[key] = (patch[key] as string).trim();
    }
  }
  if (Object.keys(update).length === 0) throw new ApiError(422, "No editable fields provided");
  const database = await getDb();
  await database.collection("users").updateOne({ _id: db._id }, { $set: { ...update, updatedAt: new Date() } });
  publishToUsers([userId], "user.updated", {});
  publishToRole("admin", "user.updated", {});
  if (["businessName", "location", "description", "restaurantLogo", "coverImage"].some((k) => update[k] !== undefined)) {
    publishPublic("menu.changed", {});
  }
  return getMe(userId);
}

/** Persist a server-uploaded (ImgBB) profile image URL for the user. */
export async function setUserImage(userId: string, imageUrl: string): Promise<Document> {
  const user = await getMe(userId);
  const database = await getDb();
  await database.collection("users").updateOne(
    { _id: user._id },
    { $set: { image: imageUrl, updatedAt: new Date() } }
  );
  publishToUsers([userId], "user.updated", {});
  return getMe(userId);
}

/** Persist a server-uploaded (ImgBB) restaurant logo or cover URL. */
export async function setRestaurantImage(userId: string, kind: "logo" | "cover", imageUrl: string): Promise<Document> {
  const user = await getMe(userId);
  const database = await getDb();
  const field = kind === "logo" ? "restaurantLogo" : "coverImage";
  await database.collection("users").updateOne(
    { _id: user._id },
    { $set: { [field]: imageUrl, updatedAt: new Date() } }
  );
  publishToUsers([userId], "user.updated", {});
  publishToRole("admin", "user.updated", {});
  publishPublic("menu.changed", {});
  return getMe(userId);
}

/**
 * One-time promotion customer->vendor for Google OAuth signups, where the
 * role chosen on the sign-up screen cannot be passed through the OAuth callback.
 * Guarded: only within 10 minutes of account creation, only customer->vendor, once.
 */
export async function setIntendedRole(userId: string, role: string): Promise<Document> {
  if (role !== "vendor") throw new ApiError(422, "Only vendor selection is allowed here");
  const user = await getMe(userId);
  if (user.role !== "customer") throw new ApiError(409, "Role cannot be changed");
  const created = user.createdAt instanceof Date ? user.createdAt.getTime() : new Date(user.createdAt).getTime();
  if (Number.isNaN(created) || Date.now() - created > 10 * 60 * 1000) {
    throw new ApiError(403, "Role selection window has expired");
  }
  const db = await getDb();
  await db.collection("users").updateOne({ _id: user._id }, { $set: { role: "vendor", updatedAt: new Date() } });
  return getMe(userId);
}

export async function listUsers(query: { search?: string; role?: string; page: number; limit: number }) {
  const db = await getDb();
  const filter: Record<string, unknown> = {};
  if (query.role) filter.role = query.role;
  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: rx }, { email: rx }];
  }
  const total = await db.collection("users").countDocuments(filter);
  const users = await db.collection("users")
    .find(filter)
    .sort({ createdAt: -1 })
    .skip((query.page - 1) * query.limit)
    .limit(query.limit)
    .toArray();
  return { users: users.map(serializeUser), total, page: query.page, limit: query.limit };
}

export async function setBlocked(actor: Document, targetId: string, blocked: boolean): Promise<Document> {
  if (actor._id.toString() === targetId) throw new ApiError(422, "You cannot block/unblock your own account");
  const oid = toObjectId(targetId);
  if (!oid) throw new ApiError(422, "Invalid user id");
  const db = await getDb();
  const target = await db.collection("users").findOne({ _id: oid });
  if (!target) throw new ApiError(404, "User not found");
  if (target.role === "admin") throw new ApiError(403, "Admin accounts cannot be blocked");
  await db.collection("users").updateOne({ _id: oid }, { $set: { isBlocked: blocked, updatedAt: new Date() } });
  publishToUsers([targetId], blocked ? "user.blocked" : "user.unblocked", {});
  publishToRole("admin", "user.updated", {});
  if (blocked) closeUserConnections(targetId);
  return getMe(targetId);
}

export async function customerStats(userId: string) {
  const db = await getDb();
  const orders = db.collection("orders");
  const [total, pending, accepted, rejected, cancelled] = await Promise.all([
    orders.countDocuments({ customerId: userId }),
    orders.countDocuments({ customerId: userId, status: "pending" }),
    orders.countDocuments({ customerId: userId, status: "accepted" }),
    orders.countDocuments({ customerId: userId, status: "rejected" }),
    orders.countDocuments({ customerId: userId, status: "cancelled" }),
  ]);
  return { totalOrders: total, pendingOrders: pending, acceptedOrders: accepted, rejectedOrders: rejected, cancelledOrders: cancelled };
}

export async function adminStats() {
  const db = await getDb();
  const [users, vendors, customers, admins, items, pendingItems, transactions, orders] = await Promise.all([
    db.collection("users").countDocuments({}),
    db.collection("users").countDocuments({ role: "vendor" }),
    db.collection("users").countDocuments({ role: "customer" }),
    db.collection("users").countDocuments({ role: "admin" }),
    db.collection("menuItems").countDocuments({}),
    db.collection("menuItems").countDocuments({ status: "pending" }),
    db.collection("transactions").countDocuments({}),
    db.collection("orders").countDocuments({}),
  ]);
  return { totalUsers: users, totalVendors: vendors, totalCustomers: customers, totalAdmins: admins, totalMenuItems: items, pendingMenuItems: pendingItems, totalTransactions: transactions, totalOrders: orders };
}
