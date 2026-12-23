import { ObjectId, type Document } from "mongodb";

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function toObjectId(id: string): ObjectId | null {
  return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

/** Serialize a Mongo doc: stringify _id/ObjectId refs, normalize dates. */
export function serialize<T extends Document>(doc: T): Record<string, unknown> {
  const out: Record<string, unknown> = { ...doc, _id: doc._id?.toString() };
  for (const [k, v] of Object.entries(doc)) {
    if (v instanceof ObjectId) out[k] = v.toString();
    else if (v instanceof Date) out[k] = v.toISOString();
  }
  return out;
}

export type EffectivePlan = "free" | "premium";

/** Premium only counts while unexpired (null expiry = legacy/one-time until webhook sets it). */
export function effectivePlan(user: Document): EffectivePlan {
  const plan = user.subscriptionPlan === "premium" ? "premium" : "free";
  const exp = user.subscriptionExpiresAt as Date | string | null | undefined;
  if (plan === "premium" && exp) {
    const t = exp instanceof Date ? exp.getTime() : new Date(exp).getTime();
    if (!Number.isNaN(t) && t < Date.now()) return "free";
  }
  return plan;
}

export function isPremium(user: Document): boolean {
  return effectivePlan(user) === "premium";
}

export function serializeUser(user: Document): Record<string, unknown> {
  const s = serialize(user);
  s.subscriptionPlan = effectivePlan(user);
  s.isPremium = isPremium(user);
  delete s.stripeCustomerId;
  return s;
}
