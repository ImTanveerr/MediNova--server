import Stripe from "stripe";
import { envVars } from "./env";

// 20s per request; network failures and Stripe 5xx/409s are retried twice. Stripe attaches an
// idempotency key to every write, so a retried payment or refund is never made twice.
export const stripe = new Stripe(envVars.STRIPE.STRIPE_SECRET_KEY, {
    timeout: 20_000,
    maxNetworkRetries: 2,
})