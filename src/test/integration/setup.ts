import { vi } from "vitest";

/*
 * Every integration test file runs with:
 * - settings that point only at the throwaway test database (anything else stops the run);
 * - email, texts, browser push and file uploads replaced by stand-ins, so nothing leaves the machine.
 */

export const TEST_DATABASE = /^postgresql:\/\/medinova_test:medinova_test@127\.0\.0\.1:\d+\/medinova_test$/;

vi.mock("../../app/config/env", async () => {
    const { inject } = await import("vitest");
    const databaseUrl = inject("databaseUrl");
    if (!TEST_DATABASE.test(databaseUrl)) {
        throw new Error("Integration tests only run against the throwaway local test database.");
    }
    const placeholders = (): Record<string, unknown> =>
        new Proxy({} as Record<string, unknown>, {
            get: (_target, key) => {
                if (typeof key !== "string" || key === "then") return undefined;
                if (key === "DATABASE_URL") return databaseUrl;
                if (["CLOUDINARY", "STRIPE", "EMAIL_SENDER"].includes(key)) return placeholders();
                if (key === "NODE_ENV") return "test";
                if (key === "SMS_PROVIDER") return "off";
                if (key === "FRONTEND_URL" || key === "BETTER_AUTH_URL") return "http://localhost:3000";
                return `test-${key.toLowerCase()}`;
            },
        });
    return { envVars: placeholders() };
});

vi.mock("../../app/integrations/email", () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock("../../app/integrations/sms", async (original) => ({
    ...(await original<typeof import("../../app/integrations/sms")>()),
    isTextingEnabled: () => false,
    sendText: vi.fn(async () => true),
}));
vi.mock("../../app/integrations/webPush", async (original) => ({
    ...(await original<typeof import("../../app/integrations/webPush")>()),
    isPushEnabled: () => false,
    sendPushToUsers: vi.fn(async () => undefined),
}));
vi.mock("../../app/config/cloudinary.config", async (original) => ({
    ...(await original<typeof import("../../app/config/cloudinary.config")>()),
    uploadPdfToCloudinary: vi.fn(async () => ({ secure_url: "https://res.cloudinary.com/test/raw/upload/v1/test.pdf" })),
    deleteFileFromCloudinary: vi.fn(async () => undefined),
}));
