import { beforeEach, describe, expect, it, vi } from "vitest";

/** A tiny in-memory "user" table that understands the queries the lockout makes. */
type Row = { email: string; failedLoginCount: number; lockedUntil: Date | null };
const rows = vi.hoisted(() => new Map<string, { email: string; failedLoginCount: number; lockedUntil: Date | null }>());
vi.mock("../../lib/prisma", () => ({
    prisma: {
        user: {
            findUnique: vi.fn(async ({ where }: { where: { email: string } }) => rows.get(where.email) ?? null),
            updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
                const row = rows.get(where.email as string);
                if (!row) return { count: 0 };
                const gte = (where.failedLoginCount as { gte?: number } | undefined)?.gte;
                if (gte !== undefined && row.failedLoginCount < gte) return { count: 0 };
                if (where.OR && !(row.failedLoginCount > 0 || row.lockedUntil)) return { count: 0 };
                const inc = (data.failedLoginCount as { increment?: number })?.increment;
                if (inc) row.failedLoginCount += inc;
                else if (typeof data.failedLoginCount === "number") row.failedLoginCount = data.failedLoginCount;
                if ("lockedUntil" in data) row.lockedUntil = data.lockedUntil as Date | null;
                return { count: 1 };
            }),
        },
    },
}));

const signInEmail = vi.fn();
vi.mock("../../lib/auth", () => ({ auth: { api: { signInEmail: (...a: unknown[]) => signInEmail(...a) } } }));
vi.mock("../../utils/token", () => ({ tokenUtils: { getAccessToken: () => "a", getRefreshToken: () => "r" } }));

const { loginUser } = await import("./auth.account.service");
const { MAX_FAILED_LOGINS } = await import("./auth.lockout");

const wrongPassword = () => Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
const okUser = { user: { id: "u1", role: "PATIENT", name: "R", email: "rahim@example.com", status: "ACTIVE", isDeleted: false, emailVerified: true } };
const row = (): Row => rows.get("rahim@example.com")!;

beforeEach(() => {
    rows.clear();
    rows.set("rahim@example.com", { email: "rahim@example.com", failedLoginCount: 0, lockedUntil: null });
    signInEmail.mockReset();
});

describe("sign-in lockout", () => {
    it(`locks the account after ${MAX_FAILED_LOGINS} wrong passwords in a row`, async () => {
        signInEmail.mockRejectedValue(wrongPassword());
        for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
            await expect(loginUser({ email: "rahim@example.com", password: "nope" })).rejects.toThrow("Invalid email or password");
        }
        await expect(loginUser({ email: "rahim@example.com", password: "nope" })).rejects.toMatchObject({ statusCode: 429 });
        expect(row().lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    });

    it("refuses even the right password while locked, without checking it", async () => {
        row().lockedUntil = new Date(Date.now() + 10 * 60_000);
        signInEmail.mockResolvedValue(okUser);
        await expect(loginUser({ email: "Rahim@Example.com ", password: "Right1pass" })).rejects.toThrow(/Try again in 10 minutes/);
        expect(signInEmail).not.toHaveBeenCalled();
    });

    it("lets the user in once the lock has passed, and clears the count", async () => {
        Object.assign(row(), { failedLoginCount: 3, lockedUntil: new Date(Date.now() - 1000) });
        signInEmail.mockResolvedValue(okUser);
        await expect(loginUser({ email: "rahim@example.com", password: "Right1pass" })).resolves.toMatchObject({ accessToken: "a" });
        expect(row()).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    });

    it("doesn't count 'email not verified' as a wrong password", async () => {
        signInEmail.mockRejectedValue(Object.assign(new Error("Email not verified"), { statusCode: 403 }));
        await expect(loginUser({ email: "rahim@example.com", password: "Right1pass" })).rejects.toThrow("Email not verified");
        expect(row().failedLoginCount).toBe(0);
    });

    it("gives an unknown email the usual answer and never locks it", async () => {
        signInEmail.mockRejectedValue(wrongPassword());
        for (let i = 0; i < MAX_FAILED_LOGINS + 2; i++) {
            await expect(loginUser({ email: "nobody@example.com", password: "x" })).rejects.toThrow("Invalid email or password");
        }
        expect(rows.has("nobody@example.com")).toBe(false);
    });
});

const { createAdminZodSchema, createDoctorZodSchema } = await import("../user/user.validation");

describe("staff passwords", () => {
    it.each(["short1A", "alllowercase1", "ALLUPPERCASE1", "NoNumbersHere"])("refuses a weak temporary password (%s)", (password) => {
        expect(createDoctorZodSchema.shape.password.safeParse(password).success).toBe(false);
        expect(createAdminZodSchema.shape.password.safeParse(password).success).toBe(false);
    });

    it("accepts a strong one", () => {
        expect(createDoctorZodSchema.shape.password.safeParse("Clinic2026").success).toBe(true);
        expect(createAdminZodSchema.shape.password.safeParse("Clinic2026").success).toBe(true);
    });
});
