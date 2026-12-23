import type Stripe from "stripe";
import { ObjectId, type Document } from "mongodb";
import { env, stripeConfigured } from "../../config/env.js";
import { getStripe } from "../../config/stripe.js";
import { getDb } from "../../config/database.js";
import { ApiError } from "../../utils/ApiError.js";
import { isPremium, serializeUser } from "../../utils/helpers.js";

export const PLANS = {
  free: { id: "free", name: "Free", price: null, features: ["Up to 3 active menu items", "Basic vendor dashboard", "Order management"] },
  premium: { id: "premium", name: "Premium", features: ["Unlimited active menu items", "Premium vendor badge", "Featured menu placement", "All Free features"] },
};

export function plansInfo() {
  return { plans: PLANS, premiumConfigured: stripeConfigured };
}

export async function createCheckout(vendor: Document): Promise<{ url: string }> {
  const stripe = getStripe();
  if (!stripe || !env.stripePriceId) {
    throw new ApiError(503, "Stripe is not configured yet. Set STRIPE_SECRET_KEY and STRIPE_PRICE_ID (see server README) to enable Premium checkout.");
  }
  if (isPremium(vendor)) throw new ApiError(409, "Your account is already Premium");

  let price: Stripe.Price;
  try {
    price = await stripe.prices.retrieve(env.stripePriceId);
  } catch {
    throw new ApiError(503, "Configured Stripe Price ID is invalid");
  }
  const isRecurring = price.type === "recurring";
  const session = await stripe.checkout.sessions.create({
    mode: isRecurring ? "subscription" : "payment",
    line_items: [{ price: env.stripePriceId, quantity: 1 }],
    customer_email: (vendor.email as string) || undefined,
    success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.clientUrl}/payment/cancel`,
    metadata: { vendorId: vendor._id.toString(), plan: "premium" },
    ...(isRecurring
      ? { subscription_data: { metadata: { vendorId: vendor._id.toString(), plan: "premium" } } }
      : {}),
  });
  if (!session.url) throw new ApiError(502, "Stripe did not return a checkout URL");

  // Pending record; the verified webhook flips it to paid (idempotent upsert).
  const db = await getDb();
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
  const obj = event.data.object as Stripe.Checkout.Session & Stripe.Subscription & Stripe.Invoice;

  const activatePremium = async (vendorId: string, patch: Record<string, unknown>) => {
    const oid = ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : null;
    const filter = oid ? { _id: oid } : { _id: vendorId as never };
    await db.collection("users").updateOne(filter, {
      $set: { subscriptionPlan: "premium", ...patch, updatedAt: new Date() },
    });
  };
  const downgrade = async (vendorId: string) => {
    const oid = ObjectId.isValid(vendorId) ? new ObjectId(vendorId) : null;
    const filter = oid ? { _id: oid } : { _id: vendorId as never };
    await db.collection("users").updateOne(filter, {
      $set: { subscriptionPlan: "free", updatedAt: new Date() },
    });
  };

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = obj as Stripe.Checkout.Session;
      const vendorId = session.metadata?.vendorId;
      if (!vendorId || !session.id) return;
      const paid = session.payment_status === "paid" || event.type === "checkout.session.async_payment_succeeded";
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
    case "customer.subscription.updated": {
      const sub = obj as Stripe.Subscription;
      const vendorId = sub.metadata?.vendorId ??
        (await db.collection("users").findOne({ stripeCustomerId: sub.customer as string }))?._id?.toString();
      if (!vendorId) return;
      const active = sub.status === "active" || sub.status === "trialing";
      const end = (sub as Stripe.Subscription & { current_period_end?: number }).current_period_end;
      if (active) {
        await activatePremium(vendorId, { subscriptionExpiresAt: end ? new Date(end * 1000) : null });
      } else if (["canceled", "unpaid", "incomplete_expired", "past_due"].includes(sub.status)) {
        await downgrade(vendorId);
      }
      break;
    }
    case "customer.subscription.deleted": {
      const sub = obj as Stripe.Subscription;
      const vendorId = sub.metadata?.vendorId ??
        (await db.collection("users").findOne({ stripeCustomerId: sub.customer as string }))?._id?.toString();
      if (vendorId) await downgrade(vendorId);
      break;
    }
    case "invoice.payment_failed": {
      const invoice = obj as unknown as { customer?: string | { id: string }; subscription_details?: { metadata?: Record<string, string> } | null; subscription?: string | { id: string } };
      const vendorId = invoice.subscription_details?.metadata?.vendorId ??
        (await db.collection("users").findOne({ stripeCustomerId: invoice.customer as string }))?._id?.toString();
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
        (await db.collection("users").findOne({ stripeCustomerId: invoice.customer as string }))?._id?.toString();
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
