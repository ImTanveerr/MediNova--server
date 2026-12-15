import { describe, expect, it, vi } from "vitest";
import { Prisma } from "../../generated/prisma/client";
import { assignSerial, expectedTimeFor, freeSerials, ISessionWindow, withTokenRetry } from "./appointmentToken";
import { clinicDateTime } from "./clinicTime";

/** Saturday 12 Dec 2026, 18:00–20:00, 15-minute slots → 8 patients. */
const session: ISessionWindow = {
    dateKey: "2026-12-12",
    startTime: "18:00",
    endTime: "20:00",
    sessionStart: clinicDateTime("2026-12-12", "18:00"),
    sessionEnd: clinicDateTime("2026-12-12", "20:00"),
    slotDurationMinutes: 15,
    capacity: 8,
};
const beforeSession = clinicDateTime("2026-12-12", "09:00");

describe("expected time", () => {
    it("gives serial 1 the session start and each next serial one slot later", () => {
        expect(expectedTimeFor(session, 1).toISOString()).toBe(session.sessionStart.toISOString());
        expect(expectedTimeFor(session, 3).toISOString()).toBe(clinicDateTime("2026-12-12", "18:30").toISOString());
    });
});

describe("free serials", () => {
    it("lists every serial when nothing is booked", () => {
        expect(freeSerials(session, [], beforeSession)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it("skips taken serials, so a cancelled booking's gap is reused first", () => {
        expect(freeSerials(session, [1, 2, 4], beforeSession)).toEqual([3, 5, 6, 7, 8]);
    });

    it("never offers a serial whose time has already passed", () => {
        expect(freeSerials(session, [], clinicDateTime("2026-12-12", "19:10"))).toEqual([6, 7, 8]);
    });

    it("is empty when the session is full", () => {
        expect(freeSerials(session, [1, 2, 3, 4, 5, 6, 7, 8], beforeSession)).toEqual([]);
    });
});

describe("assignSerial", () => {
    const txWith = (taken: number[]) =>
        ({ $queryRaw: vi.fn().mockResolvedValue([{ locked: "" }]), appointment: { findMany: vi.fn().mockResolvedValue(taken.map((tokenNumber) => ({ tokenNumber }))) } }) as unknown as Prisma.TransactionClient;

    it("gives the lowest free serial with its expected time and a readable code", async () => {
        vi.useFakeTimers({ now: beforeSession });
        const result = await assignSerial(txWith([1]), "aaaa-bbbb-cccc-1234", session);
        vi.useRealTimers();
        expect(result).toMatchObject({ tokenNumber: 2, tokenCode: "QL-261212-1800-1234-02" });
        expect(result?.expectedTime.toISOString()).toBe(clinicDateTime("2026-12-12", "18:15").toISOString());
        expect(result?.tokenDate.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    });

    it("returns null when the session is full", async () => {
        vi.useFakeTimers({ now: beforeSession });
        const result = await assignSerial(txWith([1, 2, 3, 4, 5, 6, 7, 8]), "doctor-1", session);
        vi.useRealTimers();
        expect(result).toBeNull();
    });
});

describe("withTokenRetry", () => {
    const conflict = () => new Prisma.PrismaClientKnownRequestError("Unique constraint failed on tokenNumber", { code: "P2002", clientVersion: "test", meta: { target: ["tokenNumber"] } });

    it("retries when two bookings race for the same serial", async () => {
        const run = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValue("booked");
        await expect(withTokenRetry(run)).resolves.toBe("booked");
        expect(run).toHaveBeenCalledTimes(2);
    });

    it("gives up after the last attempt", async () => {
        const run = vi.fn().mockRejectedValue(conflict());
        await expect(withTokenRetry(run, 3)).rejects.toThrow();
        expect(run).toHaveBeenCalledTimes(3);
    });

    it("does not retry other errors", async () => {
        const run = vi.fn().mockRejectedValue(new Error("database down"));
        await expect(withTokenRetry(run)).rejects.toThrow("database down");
        expect(run).toHaveBeenCalledTimes(1);
    });
});
