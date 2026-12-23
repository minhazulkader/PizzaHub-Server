import type { Document } from "mongodb";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { serialize, toObjectId } from "../../utils/helpers.js";

async function enrichOrders(orders: Document[]): Promise<Record<string, unknown>[]> {
  if (orders.length === 0) return [];
  const db = await getDb();
  const itemIds = [...new Set(orders.flatMap((o) => { const oid = toObjectId(String(o.itemId)); return oid ? [oid] : []; }))];
  const items = itemIds.length ? await db.collection("menuItems").find({ _id: { $in: itemIds } }).toArray() : [];
  const itemById = new Map(items.map((i) => [i._id.toString(), i]));
  const userIds = [...new Set(orders.flatMap((o) => [String(o.customerId), String(o.vendorId)]))];
  const users = await db.collection("users").find({
    _id: { $in: userIds.flatMap((id) => (toObjectId(id) ? [toObjectId(id)!] : [])) },
  }).toArray();
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const brief = (id: unknown) => {
    const u = userById.get(String(id));
    return u ? { _id: String(id), name: u.name, businessName: u.businessName ?? null, image: u.image ?? null, email: u.email } : { _id: String(id) };
  };
  return orders.map((o) => {
    const item = itemById.get(String(o.itemId));
    return {
      ...serialize(o),
      item: item ? { _id: item._id.toString(), itemName: item.itemName, images: item.images, price: item.price, category: item.category } : null,
      customer: brief(o.customerId),
      vendor: brief(o.vendorId),
    };
  });
}

export interface CreateOrderInput {
  itemId: string; deliveryDate: string; deliveryAddress: string; message?: string;
}

export async function createOrder(customer: Document, input: CreateOrderInput) {
  const oid = toObjectId(input.itemId);
  if (!oid) throw new ApiError(422, "Invalid menu item id");
  const db = await getDb();
  const item = await db.collection("menuItems").findOne({ _id: oid });
  if (!item || item.status !== "approved") throw new ApiError(404, "Menu item is not available for ordering");
  const customerId = customer._id.toString();
  const vendorId = String(item.vendorId);
  if (vendorId === customerId) throw new ApiError(403, "You cannot order your own menu item");

  const deliveryDate = new Date(input.deliveryDate);
  if (Number.isNaN(deliveryDate.getTime())) throw new ApiError(422, "Invalid delivery date");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(deliveryDate); day.setHours(0, 0, 0, 0);
  if (day < today) throw new ApiError(422, "Delivery date must be today or in the future");
  const dateKey = day.toISOString().slice(0, 10);

  const duplicate = await db.collection("orders").findOne({
    customerId, itemId: input.itemId, deliveryDate: dateKey,
    status: { $in: ["pending", "accepted"] },
  });
  if (duplicate) throw new ApiError(409, "You already have an active order for this item on that date");

  const now = new Date();
  const doc = {
    itemId: input.itemId,
    vendorId,
    customerId,
    deliveryDate: dateKey,
    deliveryAddress: input.deliveryAddress.trim(),
    message: input.message?.trim() ?? "",
    status: "pending",
    statusHistory: [{ status: "pending", at: now }],
    createdAt: now,
    updatedAt: now,
  };
  const result = await db.collection("orders").insertOne(doc);
  const [created] = await enrichOrders([{ ...doc, _id: result.insertedId }]);
  return created;
}

async function getOrder(id: string): Promise<Document> {
  const oid = toObjectId(id);
  if (!oid) throw new ApiError(422, "Invalid order id");
  const db = await getDb();
  const order = await db.collection("orders").findOne({ _id: oid });
  if (!order) throw new ApiError(404, "Order not found");
  return order;
}

export async function listForCustomer(customerId: string) {
  const db = await getDb();
  return enrichOrders(await db.collection("orders").find({ customerId }).sort({ createdAt: -1 }).toArray());
}

export async function listForVendor(vendorId: string) {
  const db = await getDb();
  return enrichOrders(await db.collection("orders").find({ vendorId }).sort({ createdAt: -1 }).toArray());
}

export async function listAll() {
  const db = await getDb();
  return enrichOrders(await db.collection("orders").find({}).sort({ createdAt: -1 }).limit(200).toArray());
}

export async function getOneFor(id: string, viewer: Document) {
  const order = await getOrder(id);
  const uid = viewer._id.toString();
  const allowed = viewer.role === "admin" || String(order.customerId) === uid || String(order.vendorId) === uid;
  if (!allowed) throw new ApiError(403, "You do not have access to this order");
  const [enriched] = await enrichOrders([order]);
  return enriched;
}

export async function cancelOrder(customerId: string, id: string) {
  const order = await getOrder(id);
  if (String(order.customerId) !== customerId) throw new ApiError(403, "You can only cancel your own orders");
  const db = await getDb();
  const now = new Date();
  const updateDoc: Document = { $set: { status: "cancelled", updatedAt: now }, $push: { statusHistory: { status: "cancelled", at: now } } };
  const result = await db.collection("orders").findOneAndUpdate(
    { _id: order._id, status: "pending" },
    updateDoc,
    { returnDocument: "after" }
  );
  if (!result) throw new ApiError(409, "Only pending orders can be cancelled");
  const [enriched] = await enrichOrders([result]);
  return enriched;
}

export async function vendorDecide(vendorId: string, id: string, decision: "accepted" | "rejected") {
  const order = await getOrder(id);
  if (String(order.vendorId) !== vendorId) throw new ApiError(403, "You can only manage orders for your own items");
  const db = await getDb();
  const now = new Date();
  // Atomic conditional transition: only pending -> decision, exactly once.
  const updateDoc: Document = { $set: { status: decision, updatedAt: now }, $push: { statusHistory: { status: decision, at: now } } };
  const result = await db.collection("orders").findOneAndUpdate(
    { _id: order._id, status: "pending" },
    updateDoc,
    { returnDocument: "after" }
  );
  if (!result) throw new ApiError(409, "This order has already been processed");
  const [enriched] = await enrichOrders([result]);
  return enriched;
}
