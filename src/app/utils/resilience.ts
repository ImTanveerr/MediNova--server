import { logger } from "../lib/logger";

/**
 * Helpers for calls to outside services (Cloudinary, email, SMS, ...), so one slow or flaky
 * service can't freeze a request.
 */

export class TimeoutError extends Error {
    constructor(label: string, ms: number) {
        super(`${label} took longer than ${ms / 1000}s`);
        this.name = "TimeoutError";
    }
}

/** Rejects with TimeoutError if the promise hasn't settled within `ms`. */
export const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface RetryOptions {
    /** Total tries, including the first. */
    attempts: number;
    /** Only errors this returns true for are retried. Retry only what is safe to repeat. */
    isRetryable: (error: unknown) => boolean;
    label: string;
    /** First wait; doubles each time, with a little jitter. */
    baseDelayMs?: number;
}

/** Runs `fn`, retrying failures that `isRetryable` approves, with growing waits between tries. */
export const withRetry = async <T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> => {
    const { attempts, isRetryable, label, baseDelayMs = 300 } = options;
    for (let attempt = 1; ; attempt++) {
        try {
            return await fn();
        } catch (error) {
            if (attempt >= attempts || !isRetryable(error)) throw error;
            const wait = baseDelayMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
            logger.warn(`${label} failed (try ${attempt} of ${attempts}); retrying in ${wait}ms`, error);
            await sleep(wait);
        }
    }
};

/** Network failures where the request never reached the other side, so repeating it is safe. */
const CONNECT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ECONNECTION", "EDNS"]);
export const isConnectionError = (error: unknown): boolean => {
    const e = error as { code?: string; cause?: { code?: string } } | null;
    return !!e && (CONNECT_CODES.has(e.code ?? "") || CONNECT_CODES.has(e.cause?.code ?? ""));
};
