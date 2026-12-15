import { describe, expect, it } from "vitest";
import { AppointmentStatus } from "../../../generated/prisma/enums";
import { clinicDateTime } from "../../utils/clinicTime";
import { buildQueueSessions, IQueueAppointment, pickCurrentSession } from "./queue.utils";

const day = "2026-12-12";
const at = (time: string) => clinicDateTime(day, time);
const evening = { sessionStart: at("18:00"), sessionEnd: at("20:00") };

/** Serial n in the 18:00 session, expected 15 minutes apart. */
const appt = (serial: number, status: AppointmentStatus, extra: Partial<IQueueAppointment> = {}): IQueueAppointment => ({
    tokenNumber: serial,
    status,
    ...evening,
    expectedTime: new Date(at("18:00").getTime() + (serial - 1) * 15 * 60_000),
    startedAt: null,
    noShowAt: null,
    ...extra,
});

describe("live queue", () => {
    it("tracks who is being seen, who is done and who is waiting", () => {
        const [s] = buildQueueSessions(
            [appt(1, AppointmentStatus.COMPLETED), appt(2, AppointmentStatus.INPROGRESS, { startedAt: at("18:15") }), appt(3, AppointmentStatus.SCHEDULED), appt(4, AppointmentStatus.SCHEDULED)],
            at("18:16"),
        );
        expect(s).toMatchObject({ nowServing: 2, lastCompleted: 1, waiting: [3, 4], missed: [], completedCount: 1, total: 4, delayMinutes: 0 });
    });

    it("leaves absent patients out of the waiting line", () => {
        const [s] = buildQueueSessions([appt(1, AppointmentStatus.SCHEDULED, { noShowAt: at("18:05") }), appt(2, AppointmentStatus.INPROGRESS, { startedAt: at("18:15") }), appt(3, AppointmentStatus.SCHEDULED)], at("18:16"));
        expect(s.missed).toEqual([1]);
        expect(s.waiting).toEqual([3]);
    });

    it("reports a delay when the doctor started a patient late, rounded to 5 minutes", () => {
        const [s] = buildQueueSessions([appt(1, AppointmentStatus.INPROGRESS, { startedAt: at("18:22") }), appt(2, AppointmentStatus.SCHEDULED)], at("18:23"));
        expect(s.delayMinutes).toBe(20);
    });

    it("reports a delay when the next patient is overdue and nobody was called", () => {
        const [s] = buildQueueSessions([appt(1, AppointmentStatus.SCHEDULED), appt(2, AppointmentStatus.SCHEDULED)], at("18:31"));
        expect(s.delayMinutes).toBe(30);
    });

    it("has no delay once nobody is waiting", () => {
        const [s] = buildQueueSessions([appt(1, AppointmentStatus.COMPLETED)], at("19:30"));
        expect(s.delayMinutes).toBe(0);
    });

    it("splits appointments into sessions and picks the right one to show", () => {
        const morning = { sessionStart: at("09:00"), sessionEnd: at("11:00") };
        const sessions = buildQueueSessions(
            [
                { ...appt(1, AppointmentStatus.COMPLETED), ...morning, expectedTime: at("09:00") },
                appt(1, AppointmentStatus.SCHEDULED),
            ],
            at("12:00"),
        );
        expect(sessions).toHaveLength(2);
        // between sessions: the next one today
        expect(pickCurrentSession(sessions, at("12:00"))?.start).toBe(at("18:00").toISOString());
        // after all sessions: the last one
        expect(pickCurrentSession(sessions, at("21:00"))?.start).toBe(at("18:00").toISOString());
        // during the morning session
        expect(pickCurrentSession(sessions, at("10:00"))?.start).toBe(at("09:00").toISOString());
    });

    it("has nothing to show on a day without appointments", () => {
        expect(pickCurrentSession(buildQueueSessions([], at("12:00")), at("12:00"))).toBeNull();
    });
});
