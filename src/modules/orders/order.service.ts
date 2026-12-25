import type { Document } from "mongodb";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { serialize, toObjectId } from "../../utils/helpers.js";
import { publishToUsers } from "../realtime/events.js";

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
    const quantity = (o.quantity as number) ?? 1;
    const unitPrice = (o.unitPrice as number) ?? item?.price ?? 0;
    return {
      ...serialize(o),
      quantity,
      unitPrice,
      subtotal: (o.subtotal as number) ?? Math.round(unitPrice * quantity * 100) / 100,
      item: item ? { _id: item._id.toString(), itemName: item.itemName, images: item.images, price: item.price, category: item.category } : null,
      customer: brief(o.customerId),
      vendor: brief(o.vendorId),
    };
  });
}

export interface CreateOrderInput {
  itemId: string; quantity?: number; deliveryDate: string; deliveryAddress: string; message?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Validate a required date-only delivery date (YYYY-MM-DD) in UTC terms to
 * avoid timezone shifts. Returns the normalized date key or throws 422.
 */
function deliveryDateKey(input: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input ?? "");
  if (!m) throw new ApiError(422, "A valid delivery date (YYYY-MM-DD) is required");
  const [, y, mo, d] = m.map(Number) as unknown as [string, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw new ApiError(422, "Invalid delivery date");
  }
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (date.getTime() < todayUtc) throw new ApiError(422, "Delivery date cannot be in the past");
  return input;
}

// Serialize order creation per customer in-process so concurrent duplicate
// requests cannot both pass the duplicate check before either inserts.
const orderChains = new Map<string, Promise<unknown>>();
function withCustomerOrderLock<T>(customerId: string, fn: () => Promise<T>): Promise<T> {
  const key = `customer:${customerId}`;
  const prev = orderChains.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  orderChains.set(key, run);
  run.catch(() => undefined).finally(() => {
    if (orderChains.get(key) === run) orderChains.delete(key);
  });
  return run;
}

/** Validate one line against authoritative DB state and build its order doc. */
async function buildOrderDoc(customerId: string, itemId: string, quantity: number, deliveryDate: string, deliveryAddress: string, message?: string) {
  if (!Number.isInteger(quantity) || quantity < 1) throw new ApiError(422, "Quantity must be a positive whole number");
  const dateKey = deliveryDateKey(deliveryDate);
  const oid = toObjectId(itemId);
  if (!oid) throw new ApiError(422, "Invalid menu item id");
  const db = await getDb();
  const item = await db.collection("menuItems").findOne({ _id: oid });
  if (!item || item.status !== "approved") throw new ApiError(404, "Menu item is not available for ordering");
  const vendorId = String(item.vendorId);
  if (vendorId === customerId) throw new ApiError(403, "You cannot order your own menu item");
  const duplicate = await db.collection("orders").findOne({
    customerId, itemId, deliveryDate: dateKey,
    status: { $in: ["pending", "accepted"] },
  });
  if (duplicate) throw new ApiError(409, "You already have an active order for this item on that delivery date");
  const now = new Date();
  const unitPrice = item.price as number;
  return {
    itemId,
    vendorId,
    customerId,
    quantity,
    unitPrice,
    subtotal: round2(unitPrice * quantity),
    deliveryDate: dateKey,
    deliveryAddress: deliveryAddress.trim(),
    message: message?.trim() ?? "",
    status: "pending",
    statusHistory: [{ status: "pending", at: now }],
    createdAt: now,
    updatedAt: now,
  };
}

export async function createOrder(customer: Document, input: CreateOrderInput) {
  return withCustomerOrderLock(customer._id.toString(), () => createOrderLocked(customer, input));
}

async function createOrderLocked(customer: Document, input: CreateOrderInput) {
  const db = await getDb();
  const doc = await buildOrderDoc(customer._id.toString(), input.itemId, input.quantity ?? 1, input.deliveryDate, input.deliveryAddress, input.message);
  const result = await db.collection("orders").insertOne(doc);
  publishToUsers([doc.vendorId], "order.created", { orderId: String(result.insertedId) });
  const [created] = await enrichOrders([{ ...doc, _id: result.insertedId }]);
  return created;
}

export interface BatchOrderInput {
  items: { itemId: string; quantity: number }[];
  deliveryDate: string;
  deliveryAddress: string;
  message?: string;
}

/** Cart checkout: validate every line first, then insert one order per item. */
export async function createOrders(customer: Document, input: BatchOrderInput) {
  return withCustomerOrderLock(customer._id.toString(), () => createOrdersLocked(customer, input));
}

async function createOrdersLocked(customer: Document, input: BatchOrderInput) {
  const customerId = customer._id.toString();
  const merged = new Map<string, number>();
  for (const line of input.items) {
    merged.set(line.itemId, (merged.get(line.itemId) ?? 0) + line.quantity);
  }
  const docs = [];
  for (const [itemId, quantity] of merged) {
    docs.push(await buildOrderDoc(customerId, itemId, quantity, input.deliveryDate, input.deliveryAddress, input.message));
  }
  const db = await getDb();
  const inserted = [];
  for (const doc of docs) {
    const result = await db.collection("orders").insertOne(doc);
    inserted.push({ ...doc, _id: result.insertedId });
    publishToUsers([doc.vendorId], "order.created", { orderId: String(result.insertedId) });
  }
  const orders = await enrichOrders(inserted);
  const total = round2(docs.reduce((sum, d) => sum + d.subtotal, 0));
  return { orders, total };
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
  publishToUsers([String(order.vendorId), customerId], "order.updated", { orderId: String(order._id), status: "cancelled" });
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
  publishToUsers([String(order.customerId), vendorId], "order.updated", { orderId: String(order._id), status: decision });
  const [enriched] = await enrichOrders([result]);
  return enriched;
}
