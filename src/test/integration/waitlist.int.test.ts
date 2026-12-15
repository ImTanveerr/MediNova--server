import { beforeEach, describe, expect, it } from "vitest";
import { WaitlistStatus } from "../../generated/prisma/enums";
import { prisma } from "../../app/lib/prisma";
import { bookPayLaterSerial } from "../../app/modules/appointment/appointment.service";
import { AvailabilityService } from "../../app/modules/availability/availability.service";
import { WaitlistService } from "../../app/modules/waitlist/waitlist.service";
import { addDaysToKey, localDateKey, weekdayOfKey } from "../../app/utils/clinicTime";
import { makeDoctor, makePatient, resetDatabase } from "./factory";

beforeEach(resetDatabase);

/** A doctor with one real weekly session (18:00–19:00, three serials) three days from now, fully booked. */
const fullSession = async () => {
    const { doctor } = await makeDoctor();
    const date = addDaysToKey(localDateKey(new Date()), 3);
    await prisma.doctorAvailability.create({ data: { doctorId: doctor.id, dayOfWeek: weekdayOfKey(date), startTime: "18:00", endTime: "19:00" } });
    const session = await AvailabilityService.resolveBookableSession(doctor.id, date, "18:00");
    const booked = [];
    for (let i = 0; i < session.capacity; i++) {
        const { patient } = await makePatient(`Booked ${i}`);
        booked.push((await bookPayLaterSerial(patient.id, doctor, session, null)).appointment);
    }
    return { doctor, date, session, booked };
};

const joinWaitlist = async (doctorId: string, date: string, session: { sessionStart: Date; startTime: string }, name: string) => {
    const { patient } = await makePatient(name);
    return prisma.waitlistEntry.create({ data: { patientId: patient.id, doctorId, sessionDate: date, startTime: session.startTime, sessionStart: session.sessionStart } });
};

/** What cancelling does to the serial: the visit stops holding it. */
const freeSerial = (appointmentId: string) =>
    prisma.appointment.update({ where: { id: appointmentId }, data: { status: "CANCELED", tokenNumber: null } });

describe("waitlist on a real database", () => {
    it("gives two freed serials to the first two people waiting, even when both free up at once", async () => {
        const { doctor, date, session, booked } = await fullSession();
        const first = await joinWaitlist(doctor.id, date, session, "First");
        const second = await joinWaitlist(doctor.id, date, session, "Second");
        const third = await joinWaitlist(doctor.id, date, session, "Third");

        await Promise.all([freeSerial(booked[0].id), freeSerial(booked[1].id)]);
        await Promise.all([WaitlistService.promote(doctor.id, session.sessionStart), WaitlistService.promote(doctor.id, session.sessionStart)]);

        const entries = await prisma.waitlistEntry.findMany({ where: { id: { in: [first.id, second.id, third.id] } } });
        const statusOf = (id: string) => entries.find((e) => e.id === id)?.status;
        expect([statusOf(first.id), statusOf(second.id), statusOf(third.id)]).toEqual([WaitlistStatus.BOOKED, WaitlistStatus.BOOKED, WaitlistStatus.WAITING]);
        expect(entries.filter((e) => e.appointmentId).length).toBe(2);

        const holding = await prisma.appointment.findMany({ where: { doctorId: doctor.id, tokenNumber: { not: null } }, select: { tokenNumber: true } });
        expect(holding).toHaveLength(session.capacity);
        expect(new Set(holding.map((a) => a.tokenNumber)).size).toBe(session.capacity);
    });

    it("keeps the patient first in line when someone else takes the freed serial", async () => {
        const { doctor, date, session, booked } = await fullSession();
        const waiting = await joinWaitlist(doctor.id, date, session, "Waiting");

        await freeSerial(booked[0].id);
        // Someone books the free serial directly before the waitlist gets to it.
        const { patient: walkIn } = await makePatient("Walk-in");
        await bookPayLaterSerial(walkIn.id, doctor, session, null);
        await WaitlistService.promote(doctor.id, session.sessionStart);

        const entry = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: waiting.id } });
        expect(entry.status).toBe(WaitlistStatus.WAITING);
        expect(entry.appointmentId).toBeNull();
        expect(await prisma.appointment.count({ where: { doctorId: doctor.id, tokenNumber: { not: null } } })).toBe(session.capacity);
    });
});
