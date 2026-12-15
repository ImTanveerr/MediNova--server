import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
const transaction = vi.fn(async (...args: [fn: (tx: unknown) => Promise<unknown>, options?: unknown]) => args[0]({ $queryRaw: queryRaw }));
vi.mock("../lib/prisma", () => ({ prisma: { $transaction: (...a: unknown[]) => transaction(...(a as [never])) } }));
vi.mock("../modules/appointment/appointment.service", () => ({ AppointmentService: {} }));
vi.mock("../modules/notification/notification.events", () => ({ sendDueReminders: vi.fn() }));
vi.mock("../modules/notification/notification.service", () => ({ NotificationService: {} }));

const { runExclusive } = await import("./index");

beforeEach(() => vi.clearAllMocks());

describe("runExclusive", () => {
    it("runs the job when it gets the lock", async () => {
        queryRaw.mockResolvedValue([{ locked: true }]);
        const work = vi.fn().mockResolvedValue(undefined);
        await expect(runExclusive("send-reminders", work)).resolves.toBe(true);
        expect(work).toHaveBeenCalledOnce();
    });

    it("skips the job when another server holds the lock", async () => {
        queryRaw.mockResolvedValue([{ locked: false }]);
        const work = vi.fn();
        await expect(runExclusive("send-reminders", work)).resolves.toBe(false);
        expect(work).not.toHaveBeenCalled();
    });

    it("uses a separate lock per job and a time limit", async () => {
        queryRaw.mockResolvedValue([{ locked: true }]);
        await runExclusive("purge-old-notifications", async () => {});
        const sqlValues = queryRaw.mock.calls[0].slice(1);
        expect(sqlValues).toContain("medinova:job:purge-old-notifications");
        expect(transaction.mock.calls[0][1]).toMatchObject({ timeout: expect.any(Number) });
    });
});
