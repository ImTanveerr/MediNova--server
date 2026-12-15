import { describe, expect, it, vi } from "vitest";
import { isConnectionError, TimeoutError, withRetry, withTimeout } from "./resilience";

const connErr = () => Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

describe("withRetry", () => {
    it("retries a connection failure and returns the later success", async () => {
        const fn = vi.fn().mockRejectedValueOnce(connErr()).mockResolvedValueOnce("sent");
        await expect(withRetry(fn, { attempts: 3, isRetryable: isConnectionError, label: "t", baseDelayMs: 1 })).resolves.toBe("sent");
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it("never repeats a failure that isn't safe to repeat", async () => {
        const fn = vi.fn().mockRejectedValue(new Error("550 mailbox rejected"));
        await expect(withRetry(fn, { attempts: 3, isRetryable: isConnectionError, label: "t", baseDelayMs: 1 })).rejects.toThrow("550");
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it("gives up after the allowed number of tries", async () => {
        const fn = vi.fn().mockRejectedValue(connErr());
        await expect(withRetry(fn, { attempts: 3, isRetryable: isConnectionError, label: "t", baseDelayMs: 1 })).rejects.toThrow("ECONNREFUSED");
        expect(fn).toHaveBeenCalledTimes(3);
    });

    it("recognises connection errors wrapped by fetch", () => {
        expect(isConnectionError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toBe(true);
        expect(isConnectionError(new Error("500 server error"))).toBe(false);
    });
});

describe("withTimeout", () => {
    it("rejects a call that hangs", async () => {
        await expect(withTimeout(new Promise(() => {}), 20, "Health check")).rejects.toBeInstanceOf(TimeoutError);
    });

    it("passes through a call that finishes in time", async () => {
        await expect(withTimeout(Promise.resolve(1), 1000, "x")).resolves.toBe(1);
    });
});
