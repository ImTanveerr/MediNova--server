import { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

/*
 * Limits for the endpoints attackers try to brute force (passwords, 6-digit codes).
 *
 * Most requests reach the API from the Next.js server, so every user shares that server's IP.
 * The auth limits are therefore counted per email address (plus IP), so one person hammering an
 * account is stopped without locking out everyone else. Requests without an email fall back to IP.
 */

const emailOf = (req: Request) => {
    // Signed-in requests (e.g. change password) use the account's email.
    const email = req.user?.email ?? (req.body as { email?: unknown } | undefined)?.email;
    return typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null;
};

const emailKey = (req: Request) => {
    const ip = ipKeyGenerator(req.ip ?? "unknown");
    const email = emailOf(req);
    return email ? `${email}|${ip}` : ip;
};

const limiter = (windowMinutes: number, limit: number, message: string, keyGenerator = emailKey) =>
    rateLimit({
        windowMs: windowMinutes * 60 * 1000,
        limit,
        keyGenerator,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        // Same shape as every other API error, so the frontend shows the message.
        handler: (_req, res, _next, options) => {
            res.status(options.statusCode).json({ success: false, message, errorSources: [{ path: "", message }] });
        },
    });

/** Sign-in: 10 attempts per 15 minutes for one account. */
export const loginLimiter = limiter(15, 10, "Too many sign-in attempts. Please wait 15 minutes and try again.");

/** Codes and password resets: 5 per 15 minutes for one account (a 6-digit code must not be guessable). */
export const codeLimiter = limiter(15, 5, "Too many attempts. Please wait 15 minutes and try again.");

/** New accounts: 5 per hour for one email address. */
export const registerLimiter = limiter(60, 5, "Too many sign-up attempts. Please try again later.");

/** Everything else: a generous per-IP ceiling that only stops floods. */
export const apiLimiter = limiter(1, 600, "Too many requests. Please slow down.", (req) => ipKeyGenerator(req.ip ?? "unknown"));

/** Public contact forms (e.g. NGO partnership): 5 per hour per email address. */
export const contactFormLimiter = limiter(60, 5, "You've sent several messages already. Please wait an hour and try again.");

/*
 * Per-account limits for actions that create things (bookings, Stripe checkouts, uploads, orders).
 * Counted per signed-in user, so they must come right after checkAuth (and before file uploads,
 * so a blocked request never stores a file). Set well above what a real person does.
 */
const accountKey = (req: Request) => (req.user?.userId ? `user:${req.user.userId}` : ipKeyGenerator(req.ip ?? "unknown"));

/** Booking and rescheduling: 15 per hour (each one takes a serial in a session). */
export const bookingLimiter = limiter(60, 15, "You've made a lot of bookings in a short time. Please wait a while and try again.", accountKey);

/** Starting a card payment: 20 per 15 minutes (each one opens a Stripe Checkout session). */
export const checkoutLimiter = limiter(15, 20, "Too many payment attempts. Please wait a few minutes and try again.", accountKey);

/** File uploads (profile photo, medical reports, lab reports): 30 per hour. */
export const uploadLimiter = limiter(60, 30, "Too many uploads. Please wait a while and try again.", accountKey);

/** Orders, plan requests, reviews and new family members: 10 per hour. */
export const submissionLimiter = limiter(60, 10, "You've sent several requests already. Please wait a while and try again.", accountKey);
