import { getDb } from "../../config/database.js";
import { serialize, toObjectId } from "../../utils/helpers.js";
import type { Document } from "mongodb";

async function enrich(txns: Document[]) {
  if (txns.length === 0) return [];
  const db = await getDb();
  const ids = [...new Set(txns.flatMap((t) => { const oid = toObjectId(String(t.vendorId)); return oid ? [oid] : []; }))];
  const vendors = ids.length ? await db.collection("users").find({ _id: { $in: ids } }).toArray() : [];
  const byId = new Map(vendors.map((v) => [v._id.toString(), v]));
  return txns.map((t) => {
    const v = byId.get(String(t.vendorId));
    const s = serialize(t);
    delete s.lastStripeEventId;
    delete s.stripeCustomerId;
    return {
      ...s,
      vendor: v ? { _id: v._id.toString(), name: v.name, email: v.email, businessName: v.businessName ?? null } : null,
    };
  });
}

export async function listVendor(vendorId: string) {
  const db = await getDb();
  return enrich(await db.collection("transactions").find({ vendorId }).sort({ createdAt: -1 }).toArray());
}

export async function listAll() {
  const db = await getDb();
  return enrich(await db.collection("transactions").find({}).sort({ createdAt: -1 }).limit(200).toArray());
}
