import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppointmentStatus } from "../../../generated/prisma/enums";

const leaves = vi.hoisted(() => [] as { startDate: Date; endDate: Date }[]);
vi.mock("../../lib/prisma", () => ({
    prisma: { doctorLeave: { findMany: vi.fn(async () => leaves) } },
}));

const { leaveDaysFor, isOnLeave } = await import("./leave.utils");
const { rescheduleBlockReason } = await import("../appointment/appointment.utils");

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

beforeEach(() => {
    leaves.length = 0;
});

describe("doctor leave days", () => {
    it("lists every day of a leave, clipped to the range asked for", async () => {
        leaves.push({ startDate: day("2026-12-20"), endDate: day("2026-12-24") });
        const days = await leaveDaysFor("doc-1", "2026-12-22", "2026-12-30");
        expect([...days]).toEqual(["2026-12-22", "2026-12-23", "2026-12-24"]);
    });

    it("knows a single day is on leave", async () => {
        leaves.push({ startDate: day("2026-12-25"), endDate: day("2026-12-25") });
        expect(await isOnLeave("doc-1", "2026-12-25")).toBe(true);
    });
});

describe("moving a visit when the doctor is away", () => {
    const visit = { status: AppointmentStatus.SCHEDULED, noShowAt: null, rescheduleCount: 2, expectedTime: new Date(Date.now() + 10 * 60_000) };

    it("is normally refused after two moves or close to the visit", () => {
        expect(rescheduleBlockReason(visit)).toMatch(/already moved/);
    });

    it("is always allowed when the doctor is on leave that day", () => {
        expect(rescheduleBlockReason(visit, new Date(), true)).toBeNull();
    });

    it("still refuses visits that already happened", () => {
        expect(rescheduleBlockReason({ ...visit, status: AppointmentStatus.COMPLETED }, new Date(), true)).toMatch(/upcoming/);
    });
});
