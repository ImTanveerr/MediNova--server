import { beforeEach, describe, expect, it, vi } from "vitest";
import { WaitlistStatus } from "../../../generated/prisma/enums";

type Entry = { id: string; status: WaitlistStatus; patientId: string; familyMemberId: string | null; sessionDate: string; startTime: string; createdAt: Date; appointmentId?: string };
const db = vi.hoisted(() => ({ entries: [] as Entry[], booked: new Set<string>() }));

vi.mock("../../lib/prisma", () => ({
    prisma: {
        waitlistEntry: {
            findFirst: vi.fn(async ({ where }: { where: { status: WaitlistStatus } }) => {
                const next = db.entries.filter((e) => e.status === where.status).sort((a, b) => +a.createdAt - +b.createdAt)[0];
                return next ? { ...next, patient: { userId: `u-${next.patientId}`, contactNumber: null }, doctor: { name: "Karim", appointmentFee: 500 } } : null;
            }),
            updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: WaitlistStatus }; data: { status: WaitlistStatus } }) => {
                const e = db.entries.find((x) => x.id === where.id && x.status === where.status);
                if (!e) return { count: 0 };
                e.status = data.status;
                return { count: 1 };
            }),
            update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Entry> }) => Object.assign(db.entries.find((x) => x.id === where.id)!, data)),
        },
        appointment: {
            findFirst: vi.fn(async ({ where }: { where: { patientId: string } }) => (db.booked.has(where.patientId) ? { id: "existing" } : null)),
        },
    },
}));

const resolveBookableSession = vi.fn();
vi.mock("../availability/availability.service", () => ({ AvailabilityService: { resolveBookableSession: (...a: unknown[]) => resolveBookableSession(...a) } }));
const bookPayLaterSerial = vi.fn();
vi.mock("../appointment/appointment.service", () => ({ bookPayLaterSerial: (...a: unknown[]) => bookPayLaterSerial(...a) }));
vi.mock("../family/family.service", () => ({ FamilyService: {} }));
const notify = vi.fn();
vi.mock("../notification/notification.service", () => ({ NotificationService: { notify: (...a: unknown[]) => notify(...a) } }));

const { WaitlistService } = await import("./waitlist.service");

const sessionStart = new Date("2026-12-20T12:00:00.000Z");
const entry = (id: string, patientId: string, minutes: number): Entry => ({
    id, patientId, status: WaitlistStatus.WAITING, familyMemberId: null, sessionDate: "2026-12-20", startTime: "18:00", createdAt: new Date(Date.UTC(2026, 11, 1, 0, minutes)),
});
const fullyBooked = () => Object.assign(new Error("This session is fully booked. Please pick another session."), { statusCode: 409 });

beforeEach(() => {
    db.entries = [entry("w1", "p1", 1), entry("w2", "p2", 2)];
    db.booked.clear();
    resolveBookableSession.mockReset().mockResolvedValue({ sessionStart });
    bookPayLaterSerial.mockReset();
    notify.mockReset();
});

describe("waitlist when a serial frees up", () => {
    it("books the first patient waiting, then stops when the session is full again", async () => {
        bookPayLaterSerial
            .mockResolvedValueOnce({ appointment: { id: "ap-1", tokenNumber: 7, expectedTime: sessionStart } })
            .mockRejectedValueOnce(fullyBooked());
        await WaitlistService.promote("doc-1", sessionStart);
        expect(db.entries.find((e) => e.id === "w1")).toMatchObject({ status: WaitlistStatus.BOOKED, appointmentId: "ap-1" });
        // The second patient keeps their place.
        expect(db.entries.find((e) => e.id === "w2")!.status).toBe(WaitlistStatus.WAITING);
        expect(bookPayLaterSerial.mock.calls[0][0]).toBe("p1");
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it("skips a patient who already booked that session themselves", async () => {
        db.booked.add("p1");
        bookPayLaterSerial.mockResolvedValueOnce({ appointment: { id: "ap-2", tokenNumber: 8, expectedTime: sessionStart } }).mockRejectedValueOnce(fullyBooked());
        await WaitlistService.promote("doc-1", sessionStart);
        expect(db.entries.find((e) => e.id === "w1")!.status).toBe(WaitlistStatus.CANCELLED);
        expect(db.entries.find((e) => e.id === "w2")).toMatchObject({ status: WaitlistStatus.BOOKED, appointmentId: "ap-2" });
    });

    it("closes entries for a session that can't be booked any more", async () => {
        resolveBookableSession.mockRejectedValue(Object.assign(new Error("The doctor is on leave that day."), { statusCode: 400 }));
        await WaitlistService.promote("doc-1", sessionStart);
        expect(db.entries.map((e) => e.status)).toEqual([WaitlistStatus.EXPIRED, WaitlistStatus.EXPIRED]);
        expect(bookPayLaterSerial).not.toHaveBeenCalled();
    });
});
