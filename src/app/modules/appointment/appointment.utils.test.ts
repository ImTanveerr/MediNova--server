import { describe, expect, it } from "vitest";
import { AppointmentStatus } from "../../../generated/prisma/enums";
import { DOCTOR_TRANSITIONS, MAX_RESCHEDULES, rescheduleBlockReason, toStripeAmount } from "./appointment.utils";

const now = new Date("2026-12-15T10:00:00Z");
const visit = (over: Partial<Parameters<typeof rescheduleBlockReason>[0]> = {}) => ({
    status: AppointmentStatus.SCHEDULED as AppointmentStatus,
    noShowAt: null,
    rescheduleCount: 0,
    expectedTime: new Date("2026-12-16T12:00:00Z"),
    ...over,
});

describe("moving a visit", () => {
    it("is allowed for an upcoming visit", () => {
        expect(rescheduleBlockReason(visit(), now)).toBeNull();
    });

    it("is refused once the visit started, finished or was cancelled", () => {
        for (const status of [AppointmentStatus.INPROGRESS, AppointmentStatus.COMPLETED, AppointmentStatus.CANCELED]) {
            expect(rescheduleBlockReason(visit({ status }), now)).toMatch(/upcoming/);
        }
    });

    it("is refused for a missed visit", () => {
        expect(rescheduleBlockReason(visit({ noShowAt: now }), now)).toMatch(/missed/);
    });

    it("is limited per visit", () => {
        expect(rescheduleBlockReason(visit({ rescheduleCount: MAX_RESCHEDULES - 1 }), now)).toBeNull();
        expect(rescheduleBlockReason(visit({ rescheduleCount: MAX_RESCHEDULES }), now)).toMatch(/already moved/);
    });

    it("closes an hour before the expected time", () => {
        expect(rescheduleBlockReason(visit({ expectedTime: new Date("2026-12-15T11:00:00Z") }), now)).toBeNull();
        expect(rescheduleBlockReason(visit({ expectedTime: new Date("2026-12-15T10:59:00Z") }), now)).toMatch(/60 minutes/);
    });
});

describe("visit status rules", () => {
    it("lets doctors move visits only forward", () => {
        expect(DOCTOR_TRANSITIONS.SCHEDULED).toEqual([AppointmentStatus.INPROGRESS, AppointmentStatus.CANCELED]);
        expect(DOCTOR_TRANSITIONS.INPROGRESS).toEqual([AppointmentStatus.COMPLETED]);
        expect(DOCTOR_TRANSITIONS.COMPLETED).toBeUndefined();
    });

    it("sends Stripe amounts in poisha", () => {
        expect(toStripeAmount(700)).toBe(70000);
        expect(toStripeAmount(12.345)).toBe(1235);
    });
});
