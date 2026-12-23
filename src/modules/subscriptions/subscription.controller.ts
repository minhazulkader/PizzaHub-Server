import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { env } from "../../config/env.js";
import { getStripe } from "../../config/stripe.js";
import * as service from "./subscription.service.js";

export const plans = asyncHandler(async (_req: Request, res: Response) => {
  sendSuccess(res, service.plansInfo());
});

export const checkout = asyncHandler(async (req: Request, res: Response) => {
  const { url } = await service.createCheckout(req.user!);
  sendSuccess(res, { url }, 201, "Checkout session created");
});

export const mine = asyncHandler(async (req: Request, res: Response) => {
  sendSuccess(res, service.mySubscription(req.user!));
});

/** Stripe webhook: raw-body signature verification happens here (route is raw). */
export const webhook = asyncHandler(async (req: Request, res: Response) => {
  const stripe = getStripe();
  if (!stripe || !env.stripeWebhookSecret) throw new ApiError(503, "Stripe webhook is not configured");
  const sig = req.headers["stripe-signature"];
  if (!sig) throw new ApiError(400, "Missing stripe-signature header");
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, env.stripeWebhookSecret);
  } catch {
    throw new ApiError(400, "Webhook signature verification failed");
  }
  await service.applyStripeEvent(event);
  res.status(200).json({ received: true });
});
