import { vi } from "vitest";

/*
 * Tests never read the real .env (it holds secrets, and CI has none). Every setting is a harmless
 * placeholder; nested groups (CLOUDINARY, STRIPE, EMAIL_SENDER) work the same way.
 */
const placeholders = (): Record<string, unknown> =>
    new Proxy({} as Record<string, unknown>, {
        get: (_target, key) => {
            if (typeof key !== "string" || key === "then") return undefined;
            if (["CLOUDINARY", "STRIPE", "EMAIL_SENDER"].includes(key)) return placeholders();
            if (key === "NODE_ENV") return "test";
            if (key === "FRONTEND_URL" || key === "BETTER_AUTH_URL") return "http://localhost:3000";
            return `test-${key.toLowerCase()}`;
        },
    });

vi.mock("../app/config/env", () => ({ envVars: placeholders() }));
