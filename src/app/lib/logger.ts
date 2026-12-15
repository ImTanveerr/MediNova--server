import { AsyncLocalStorage } from "async_hooks";

/**
 * Small structured logger.
 *
 * - Production: one JSON object per line (easy to search in any log service).
 * - Development: a short readable line.
 * - Every line written while handling a request carries that request's id (see requestContext).
 * - Sensitive fields are never written: passwords, tokens, secrets, cookies, codes and card data
 *   are replaced with "[redacted]", and email addresses / phone numbers in text are masked.
 */

type Level = "debug" | "info" | "warn" | "error";
const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const isProduction = process.env.NODE_ENV === "production";
const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
const minLevel: Level =
    (process.env.LOG_LEVEL as Level | undefined) && LEVELS[process.env.LOG_LEVEL as Level]
        ? (process.env.LOG_LEVEL as Level)
        : isTest ? "error" : isProduction ? "info" : "debug";

interface RequestContext {
    requestId: string;
    userId?: string;
}
export const requestContext = new AsyncLocalStorage<RequestContext>();

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|cookie|otp|^code$|api[-_]?key|card|cvc|signature|p256dh|^auth$/i;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const PHONE = /\+?\d[\d\s-]{8,}\d/g;

/** Masks email addresses and long phone-like numbers inside free text. */
export const maskText = (text: string) =>
    text
        .replace(EMAIL, (_m, first: string, domain: string) => `${first}***@${domain}`)
        .replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 10 ? `${m.slice(0, 4)}…${m.slice(-2)}` : m));

const MAX_DEPTH = 4;
const clean = (value: unknown, depth = 0, seen = new WeakSet<object>()): unknown => {
    if (value == null || typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "string") return maskText(value.length > 2000 ? `${value.slice(0, 2000)}…` : value);
    if (typeof value === "bigint") return value.toString();
    if (value instanceof Error) {
        const err = value as Error & { code?: unknown; statusCode?: unknown };
        return {
            name: err.name,
            message: maskText(err.message),
            ...(err.code !== undefined ? { code: err.code } : {}),
            ...(err.statusCode !== undefined ? { statusCode: err.statusCode } : {}),
            ...(isProduction ? {} : { stack: maskText(err.stack?.split("\n").slice(0, 6).join("\n") ?? "") }),
        };
    }
    if (typeof value !== "object") return String(value);
    if (seen.has(value)) return "[circular]";
    if (depth >= MAX_DEPTH) return "[…]";
    seen.add(value);
    if (Array.isArray(value)) return value.slice(0, 20).map((v) => clean(v, depth + 1, seen));
    if (Buffer.isBuffer(value)) return `[buffer ${value.length} bytes]`;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
        out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : clean(v, depth + 1, seen);
    }
    return out;
};

const write = (level: Level, message: string, detail?: unknown) => {
    if (LEVELS[level] < LEVELS[minLevel]) return;
    const ctx = requestContext.getStore();
    const cleaned = detail === undefined ? undefined : clean(detail);
    const stream = level === "error" || level === "warn" ? process.stderr : process.stdout;

    if (isProduction) {
        const entry: Record<string, unknown> = {
            time: new Date().toISOString(),
            level,
            msg: maskText(message),
            ...(ctx ? { requestId: ctx.requestId, ...(ctx.userId ? { userId: ctx.userId } : {}) } : {}),
        };
        if (cleaned !== undefined) {
            if (cleaned && typeof cleaned === "object" && !Array.isArray(cleaned)) Object.assign(entry, { detail: cleaned });
            else entry.detail = cleaned;
        }
        stream.write(`${JSON.stringify(entry)}\n`);
        return;
    }

    const time = new Date().toTimeString().slice(0, 8);
    const id = ctx ? ` [${ctx.requestId.slice(0, 8)}]` : "";
    const extra =
        cleaned === undefined ? "" : ` ${typeof cleaned === "string" ? cleaned : JSON.stringify(cleaned, null, 0)}`;
    stream.write(`${time} ${level.toUpperCase().padEnd(5)}${id} ${maskText(message)}${extra}\n`);
};

export const logger = {
    debug: (message: string, detail?: unknown) => write("debug", message, detail),
    info: (message: string, detail?: unknown) => write("info", message, detail),
    warn: (message: string, detail?: unknown) => write("warn", message, detail),
    error: (message: string, detail?: unknown) => write("error", message, detail),
};
