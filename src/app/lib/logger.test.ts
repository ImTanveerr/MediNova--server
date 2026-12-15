import { afterEach, describe, expect, it, vi } from "vitest";
import { logger, maskText, requestContext } from "./logger";

const captureStderr = () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
        lines.push(String(chunk));
        return true;
    });
    return { lines, spy };
};

afterEach(() => vi.restoreAllMocks());

describe("logger", () => {
    it("never writes passwords, tokens, cookies, codes or card data", () => {
        const { lines } = captureStderr();
        logger.error("Sign-up failed", {
            password: "Hunter22!",
            accessToken: "eyJabc",
            headers: { authorization: "Bearer eyJabc", cookie: "better-auth.session_token=xyz" },
            otp: "123456",
            card: { number: "4242424242424242" },
            doctorId: "d-1",
        });
        const out = lines.join("");
        for (const secret of ["Hunter22!", "eyJabc", "xyz", "123456", "4242424242424242"]) {
            expect(out).not.toContain(secret);
        }
        expect(out).toContain("[redacted]");
        expect(out).toContain("d-1");
    });

    it("masks email addresses and phone numbers in messages and errors", () => {
        const { lines } = captureStderr();
        logger.error("Welcome email to rahim.uddin@example.com failed", new Error("Rejected +8801712345678"));
        const out = lines.join("");
        expect(out).not.toContain("rahim.uddin@example.com");
        expect(out).not.toContain("+8801712345678");
        expect(out).toContain("r***@example.com");
    });

    it("adds the current request id to every line", () => {
        const { lines } = captureStderr();
        requestContext.run({ requestId: "req-abcdef12" }, () => logger.error("Upload failed"));
        expect(lines.join("")).toContain("req-abcd");
    });

    it("doesn't touch ordinary ids or short numbers", () => {
        expect(maskText("Appointment 42 for doctor d-17")).toBe("Appointment 42 for doctor d-17");
    });
});
