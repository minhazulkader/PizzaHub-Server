import type Stripe from "stripe";
import { ObjectId, type Document } from "mongodb";
import { env, stripeConfigured } from "../../config/env.js";
import { getStripe } from "../../config/stripe.js";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { isPremium, serializeUser } from "../../utils/helpers.js";
import { publishToRole, publishToUsers } from "../realtime/events.js";

/** The one configured Premium price: $70 USD, one-time payment (7000 cents). */
export const PREMIUM_EXPECTED = { amountTotal: 7000, currency: "usd", priceLabel: "$70 USD", billingLabel: "One-time payment" } as const;

export const PLANS = {
  free: { id: "free", name: "Free", price: null, features: ["Up to 3 active menu items", "Basic vendor dashboard", "Order management"] },
  premium: {
    id: "premium", name: "Premium",
    price: PREMIUM_EXPECTED.priceLabel, amount: PREMIUM_EXPECTED.amountTotal, currency: "USD", billing: PREMIUM_EXPECTED.billingLabel,
    features: ["Unlimited active menu items", "Premium vendor badge", "Featured menu placement", "All Free features"],
  },
};

export function plansInfo() {
  return { plans: PLANS, premiumConfigured: stripeConfigured };
}

// Serialize checkout creation per vendor within this process so concurrent
// requests cannot create multiple active sessions for the same vendor.
const checkoutChains = new Map<string, Promise<unknown>>();
function withVendorCheckoutLock<T>(vendorId: string, fn: () => Promise<T>): Promise<T> {
  const prev = checkoutChains.get(vendorId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  checkoutChains.set(vendorId, run);
  run.catch(() => undefined).finally(() => {
    if (checkoutChains.get(vendorId) === run) checkoutChains.delete(vendorId);
  });
  return run;
}

export async function createCheckout(vendor: Document): Promise<{ url: string }> {
  return withVendorCheckoutLock(vendor._id.toString(), () => createCheckoutLocked(vendor));
}

async function createCheckoutLocked(vendor: Document): Promise<{ url: string }> {
  const stripe = getStripe();
  if (!stripe || !env.stripePriceId) {
    throw new ApiError(503, "Stripe is not configured yet. Set STRIPE_SECRET_KEY and STRIPE_PRICE_ID (see server README) to enable Premium checkout.");
  }
  if (isPremium(vendor)) throw new ApiError(409, "Your account is already Premium");

  const db = await getDb();
  const fresh = await db.collection("users").findOne({ _id: vendor._id });
  if (fresh && isPremium(fresh)) throw new ApiError(409, "Your account is already Premium");

  // Resolve any existing pending session before creating a replacement:
  // expire it if still open, refuse if it cannot be safely resolved.
  const pending = await db.collection("transactions").findOne(
    { vendorId: vendor._id.toString(), status: "pending" },
    { sort: { createdAt: -1 } }
  );
  if (pending?.stripeSessionId) {
    let existing: Stripe.Checkout.Session;
    try {
      existing = await stripe.checkout.sessions.retrieve(pending.stripeSessionId);
    } catch {
      throw new ApiError(502, "Could not verify your existing checkout session. Please try again shortly.");
    }
    if (existing.status === "open") {
      try {
        await stripe.checkout.sessions.expire(existing.id);
      } catch {
        throw new ApiError(502, "Could not expire your previous checkout session. Please try again shortly.");
      }
    } else if (existing.status === "complete") {
      throw new ApiError(
        409,
        existing.payment_status === "paid"
          ? "Your Premium payment is being confirmed. Please refresh in a moment."
          : "Your previous checkout is still processing. Please try again shortly."
      );
    }
    // status "expired" falls through: safe to create a replacement session.
  }

  let price: Stripe.Price;
  try {
    price = await stripe.prices.retrieve(env.stripePriceId);
  } catch {
    throw new ApiError(503, "Configured Stripe Price ID is invalid");
  }
  // The configured Price must be exactly the expected $70 USD one-time price;
  // anything else (recurring, wrong amount/currency) is a configuration error,
  // never silently charged. Mode/amount/currency are never client-supplied.
  if (
    price.type !== "one_time" ||
    price.unit_amount !== PREMIUM_EXPECTED.amountTotal ||
    (price.currency ?? "").toLowerCase() !== PREMIUM_EXPECTED.currency
  ) {
    throw new ApiError(503, "Configured Stripe Price does not match the expected $70 USD one-time Premium price");
  }
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{ price: env.stripePriceId, quantity: 1 }],
    customer_email: (vendor.email as string) || undefined,
    success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.clientUrl}/payment/cancel`,
    metadata: { vendorId: vendor._id.toString(), plan: "premium" },
  });
  if (!session.url) throw new ApiError(502, "Stripe did not return a checkout URL");

  // Pending record; the verified webhook flips it to paid (idempotent upsert).
  await db.collection("transactions").updateOne(
    { stripeSessionId: session.id },
    {
      $setOnInsert: {
        vendorId: vendor._id.toString(), plan: "premium",
        amount: price.unit_amount ?? session.amount_total ?? 0,
        currency: (price.currency ?? session.currency ?? "usd").toLowerCase(),
        stripeSessionId: session.id, stripeSubscriptionId: null,
        status: "pending", createdAt: new Date(),
      },
    },
    { upsert: true }
  );
  return { url: session.url };
}

export function mySubscription(vendor: Document) {
  return {
    subscriptionPlan: isPremium(vendor) ? "premium" : "free",
    subscriptionExpiresAt: vendor.subscriptionExpiresAt ?? null,
    isPremium: isPremium(vendor),
    premiumConfigured: stripeConfigured,
  };
}

export function serializeVendor(doc: Document) {
  return serializeUser(doc);
}

/**
 * Apply a VERIFIED Stripe event. Idempotent: transaction upserts keyed by
 * stripeSessionId (unique index); subscription state only moves forward to
 * states proven by Stripe events.
 */
export async function applyStripeEvent(event: Stripe.Event): Promise<void> {
  const db = await getDb();
  const custIdOf = (c: unknown): string | undefined =>
    typeof c === "string" ? c : (c as { id?: string } | null)?.id;
  const findByCustomer = async (c: unknown) => {
    const id = custIdOf(c);
    return id ? db.collection("users").findOne({ stripeCustomerId: id }) : null;
  };
  const obj = event.data.object as Stripe.Checkout.Session & Stripe.Subscription & Stripe.Invoice;

  const activatePremium = async (vendorId: string, patch: Record<string, unknown>) => {
    const oid = ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : null;
    const filter = oid ? { _id: oid } : { _id: vendorId as never };
    // Premium is a vendor-only benefit: never activate it on a missing user
    // or a customer/admin account, whatever the event metadata claims.
    const target = await db.collection("users").findOne(filter);
    if (!target || target.role !== "vendor") return;
    await db.collection("users").updateOne(filter, {
      $set: { subscriptionPlan: "premium", ...patch, updatedAt: new Date() },
    });
    publishToUsers([vendorId], "subscription.updated", { plan: "premium" });
  };
  const downgrade = async (vendorId: string) => {
    const oid = ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : null;
    const filter = oid ? { _id: oid } : { _id: vendorId as never };
    await db.collection("users").updateOne(filter, {
      $set: { subscriptionPlan: "free", updatedAt: new Date() },
    });
    publishToUsers([vendorId], "subscription.updated", { plan: "free" });
  };

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = obj as Stripe.Checkout.Session;
      const vendorId = session.metadata?.vendorId;
      if (!vendorId || !session.id) return;
      // One-time $70 USD only: wrong mode/amount/currency never activates,
      // even with a valid signature and vendor metadata.
      const validPrice =
        session.mode === "payment" &&
        session.amount_total === PREMIUM_EXPECTED.amountTotal &&
        (session.currency ?? "").toLowerCase() === PREMIUM_EXPECTED.currency;
      const paid =
        validPrice &&
        (session.payment_status === "paid" || event.type === "checkout.session.async_payment_succeeded");
      await db.collection("transactions").updateOne(
        { stripeSessionId: session.id },
        {
          $set: {
            vendorId, plan: "premium",
            amount: session.amount_total ?? 0,
            currency: (session.currency ?? "usd").toLowerCase(),
            stripeSubscriptionId: typeof session.subscription === "string" ? session.subscription : (session.subscription?.id ?? null),
            stripeCustomerId: typeof session.customer === "string" ? session.customer : (session.customer?.id ?? null),
            status: paid ? "paid" : "pending",
            lastStripeEventId: event.id,
            updatedAt: new Date(),
          },
          $setOnInsert: { createdAt: new Date() },
        },
        { upsert: true }
      );
      if (paid) {
        publishToRole("admin", "transaction.created", { vendorId, sessionId: session.id });
        let expiresAt: Date | null = null;
        const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
        const stripe = getStripe();
        if (subId && stripe) {
          try {
            const sub = await stripe.subscriptions.retrieve(subId);
            const end = (sub as Stripe.Subscription & { current_period_end?: number }).current_period_end;
            if (end) expiresAt = new Date(end * 1000);
          } catch { /* keep null; subscription.updated will sync */ }
        }
        await activatePremium(vendorId, {
          subscriptionExpiresAt: expiresAt,
          ...(session.customer ? { stripeCustomerId: typeof session.customer === "string" ? session.customer : session.customer.id } : {}),
        });
      }
      break;
    }
    case "checkout.session.expired": {
      const session = obj as Stripe.Checkout.Session;
      if (session.id) {
        // Only an unpaid pending transaction expires; paid records and the
        // vendor's plan are never touched by an expired old session.
        await db.collection("transactions").updateOne(
          { stripeSessionId: session.id, status: "pending" },
          { $set: { status: "expired", lastStripeEventId: event.id, updatedAt: new Date() } }
        );
      }
      break;
    }
    case "customer.subscription.updated": {
      const sub = obj as Stripe.Subscription;
      const vendorId = sub.metadata?.vendorId ??
        (await findByCustomer(sub.customer))?._id?.toString();
      if (!vendorId) return;
      // Apply the authoritative current state from Stripe, not the event
      // payload, so stale/out-of-order events cannot reactivate a canceled
      // subscription. Verification failure throws (webhook 503 -> Stripe
      // retries) rather than applying possibly-stale state.
      const stripe = getStripe();
      if (!stripe) throw new ApiError(503, "Stripe configuration unavailable");
      let fresh: Stripe.Subscription;
      try {
        fresh = await stripe.subscriptions.retrieve(sub.id);
      } catch {
        throw new ApiError(503, "Could not verify subscription state with Stripe");
      }
      const active = fresh.status === "active" || fresh.status === "trialing";
      const end = (fresh as Stripe.Subscription & { current_period_end?: number }).current_period_end;
      if (active) {
        await activatePremium(vendorId, { subscriptionExpiresAt: end ? new Date(end * 1000) : null });
      } else if (["canceled", "unpaid", "incomplete_expired", "past_due"].includes(fresh.status)) {
        await downgrade(vendorId);
      }
      break;
    }
    case "customer.subscription.deleted": {
      const sub = obj as Stripe.Subscription;
      const vendorId = sub.metadata?.vendorId ??
        (await findByCustomer(sub.customer))?._id?.toString();
      if (!vendorId) return;
      const stripe = getStripe();
      if (!stripe) throw new ApiError(503, "Stripe configuration unavailable");
      try {
        const fresh = await stripe.subscriptions.retrieve(sub.id);
        if (fresh.status === "active" || fresh.status === "trialing") {
          const end = (fresh as Stripe.Subscription & { current_period_end?: number }).current_period_end;
          await activatePremium(vendorId, { subscriptionExpiresAt: end ? new Date(end * 1000) : null });
        } else {
          await downgrade(vendorId);
        }
      } catch (err) {
        const code = (err as { code?: string; raw?: { code?: string } }).code ?? (err as { raw?: { code?: string } }).raw?.code;
        if (code === "resource_missing") {
          await downgrade(vendorId);
        } else {
          throw new ApiError(503, "Could not verify subscription state with Stripe");
        }
      }
      break;
    }
    case "invoice.payment_failed": {
      const invoice = obj as unknown as { customer?: string | { id: string }; subscription_details?: { metadata?: Record<string, string> } | null; subscription?: string | { id: string } };
      const vendorId = invoice.subscription_details?.metadata?.vendorId ??
        (await findByCustomer(invoice.customer))?._id?.toString();
      if (vendorId) {
        // Record failure but do not activate anything; subscription.updated governs plan state.
        await db.collection("transactions").updateOne(
          { vendorId, status: "paid" },
          { $set: { lastPaymentError: "invoice.payment_failed", lastStripeEventId: event.id, updatedAt: new Date() } }
        );
      }
      break;
    }
    case "invoice.paid": {
      const invoice = obj as unknown as { customer?: string | { id: string }; subscription_details?: { metadata?: Record<string, string> } | null; subscription?: string | { id: string } };
      const vendorId = invoice.subscription_details?.metadata?.vendorId ??
        (await findByCustomer(invoice.customer))?._id?.toString();
      const subId = typeof invoice.subscription === "string" ? invoice.subscription : invoice.subscription?.id;
      const stripe = getStripe();
      if (vendorId && subId && stripe) {
        try {
          const sub = await stripe.subscriptions.retrieve(subId);
          const end = (sub as Stripe.Subscription & { current_period_end?: number }).current_period_end;
          if (sub.status === "active" || sub.status === "trialing") {
            await activatePremium(vendorId, { subscriptionExpiresAt: end ? new Date(end * 1000) : null });
          }
        } catch { /* subscription.updated will sync */ }
      }
      break;
    }
    default:
      break;
  }
}
