import { describe, expect, it, vi } from "vitest";
import { announceSerialFreed, onSerialFreed } from "./serialEvents";

describe("serial events", () => {
    it("calls every listener and never throws", async () => {
        const good = vi.fn().mockResolvedValue(undefined);
        onSerialFreed(() => Promise.reject(new Error("boom")));
        onSerialFreed(good);
        const at = new Date();
        await expect(announceSerialFreed("doc-1", at)).resolves.toBeUndefined();
        expect(good).toHaveBeenCalledWith("doc-1", at);
    });
});
