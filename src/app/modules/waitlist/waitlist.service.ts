import status from "http-status";
import { AppointmentStatus, NotificationLevel, NotificationType, WaitlistStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { logger } from "../../lib/logger";
import { prisma } from "../../lib/prisma";
import { onSerialFreed } from "../../lib/serialEvents";
import { bookPayLaterSerial } from "../appointment/appointment.service";
import { AvailabilityService } from "../availability/availability.service";
import { FamilyService } from "../family/family.service";
import { dr, LINKS, safely, when, whenBn, drBn, bnNum } from "../notification/notification.events.shared";
import { NotificationService } from "../notification/notification.service";

/** How many sessions one account can wait for at the same time. */
export const MAX_ACTIVE_WAITLIST = 5;

interface IJoinInput {
    doctorId: string;
    date: string;
    startTime: string;
    familyMemberId?: string | null;
}

const patientOf = async (user: IRequestUser) =>
    prisma.patient.findUniqueOrThrow({ where: { email: user.email }, select: { id: true } });

/** POST /waitlist: wait for a serial in a session that is full. */
const join = async (user: IRequestUser, input: IJoinInput) => {
    const patient = await patientOf(user);
    const session = await AvailabilityService.resolveBookableSession(input.doctorId, input.date, input.startTime);
    const familyMember = input.familyMemberId ? await FamilyService.getOwnMember(patient.id, input.familyMemberId) : null;
    const familyMemberId = familyMember?.id ?? null;

    // Only full sessions have a waitlist: otherwise the patient can simply book.
    const { sessions } = await AvailabilityService.getDoctorSessions(input.doctorId);
    const listed = sessions.find((s) => s.sessionStart.getTime() === session.sessionStart.getTime());
    if (listed && listed.available > 0) {
        throw new AppError(status.BAD_REQUEST, "This session still has free serials. Book one instead.");
    }

    const [booked, waiting, active] = await Promise.all([
        prisma.appointment.findFirst({
            where: { patientId: patient.id, familyMemberId, doctorId: input.doctorId, sessionStart: session.sessionStart, status: { not: AppointmentStatus.CANCELED } },
            select: { id: true },
        }),
        prisma.waitlistEntry.findFirst({
            where: { patientId: patient.id, familyMemberId, doctorId: input.doctorId, sessionStart: session.sessionStart, status: WaitlistStatus.WAITING },
            select: { id: true },
        }),
        prisma.waitlistEntry.count({ where: { patientId: patient.id, status: WaitlistStatus.WAITING } }),
    ]);
    if (booked) throw new AppError(status.CONFLICT, "There's already a booked visit in this session.");
    if (waiting) throw new AppError(status.CONFLICT, "You're already on the waitlist for this session.");
    if (active >= MAX_ACTIVE_WAITLIST) {
        throw new AppError(status.BAD_REQUEST, `You can wait for up to ${MAX_ACTIVE_WAITLIST} sessions at a time. Leave one first.`);
    }

    const entry = await prisma.waitlistEntry.create({
        data: {
            patientId: patient.id,
            familyMemberId,
            doctorId: input.doctorId,
            sessionDate: input.date,
            startTime: input.startTime,
            sessionStart: session.sessionStart,
        },
    });
    const position = await prisma.waitlistEntry.count({
        where: { doctorId: input.doctorId, sessionStart: session.sessionStart, status: WaitlistStatus.WAITING, createdAt: { lte: entry.createdAt } },
    });
    return { ...entry, position };
};

/** The patient's entries, with their place in the queue for ones still waiting. */
const listMine = async (user: IRequestUser) => {
    const patient = await patientOf(user);
    const entries = await prisma.waitlistEntry.findMany({
        where: { patientId: patient.id, sessionStart: { gte: new Date(Date.now() - 7 * 24 * 3600_000) } },
        include: {
            doctor: { select: { id: true, name: true, profilePhoto: true } },
            familyMember: { select: { id: true, name: true, relation: true } },
        },
        orderBy: { sessionStart: "asc" },
    });
    return Promise.all(
        entries.map(async (e) => ({
            ...e,
            position:
                e.status === WaitlistStatus.WAITING
                    ? await prisma.waitlistEntry.count({
                          where: { doctorId: e.doctorId, sessionStart: e.sessionStart, status: WaitlistStatus.WAITING, createdAt: { lte: e.createdAt } },
                      })
                    : null,
        })),
    );
};

const leave = async (user: IRequestUser, id: string) => {
    const patient = await patientOf(user);
    const { count } = await prisma.waitlistEntry.updateMany({
        where: { id, patientId: patient.id, status: WaitlistStatus.WAITING },
        data: { status: WaitlistStatus.CANCELLED },
    });
    if (!count) throw new AppError(status.NOT_FOUND, "Waitlist entry not found");
    return { id };
};

/** Staff: who is waiting, per session. */
const listWaiting = async (doctorId?: string) =>
    prisma.waitlistEntry.findMany({
        where: { status: WaitlistStatus.WAITING, sessionStart: { gt: new Date() }, ...(doctorId ? { doctorId } : {}) },
        include: {
            doctor: { select: { id: true, name: true } },
            patient: { select: { id: true, name: true, contactNumber: true } },
            familyMember: { select: { name: true, relation: true } },
        },
        orderBy: [{ sessionStart: "asc" }, { createdAt: "asc" }],
    });

/**
 * A serial in this session freed up: book it for the first patient waiting (pay at the clinic) and
 * tell them. Repeats while serials stay free. Each entry is claimed first (WAITING → BOOKED), so two
 * servers or two cancellations at once can't book the same patient twice.
 */
const promote = async (doctorId: string, sessionStart: Date) => {
    for (;;) {
        const next = await prisma.waitlistEntry.findFirst({
            where: { doctorId, sessionStart, status: WaitlistStatus.WAITING },
            orderBy: { createdAt: "asc" },
            include: { patient: { select: { userId: true, contactNumber: true } }, doctor: { select: { name: true, appointmentFee: true } } },
        });
        if (!next) return;

        const claimed = await prisma.waitlistEntry.updateMany({ where: { id: next.id, status: WaitlistStatus.WAITING }, data: { status: WaitlistStatus.BOOKED } });
        if (!claimed.count) continue;

        try {
            // They may have booked this session themselves meanwhile.
            const alreadyBooked = await prisma.appointment.findFirst({
                where: { patientId: next.patientId, familyMemberId: next.familyMemberId, doctorId, sessionStart, status: { not: AppointmentStatus.CANCELED } },
                select: { id: true },
            });
            if (alreadyBooked) {
                await prisma.waitlistEntry.update({ where: { id: next.id }, data: { status: WaitlistStatus.CANCELLED } });
                continue;
            }
            const session = await AvailabilityService.resolveBookableSession(doctorId, next.sessionDate, next.startTime);
            const { appointment } = await bookPayLaterSerial(next.patientId, { id: doctorId, appointmentFee: next.doctor.appointmentFee }, session, next.familyMemberId);
            await prisma.waitlistEntry.update({ where: { id: next.id }, data: { appointmentId: appointment.id } });
            await safely("waitlist: booked", () =>
                NotificationService.notify({
                    userId: next.patient.userId,
                    type: NotificationType.BOOKING,
                    level: NotificationLevel.SUCCESS,
                    title: "A serial opened up — you're booked",
                    message: `You got serial #${appointment.tokenNumber} with ${dr(next.doctor.name)} on ${when(appointment.expectedTime)}. Pay at the clinic or online. If you can't come, please cancel so the next person gets it.`,
                    link: LINKS.patientAppointments,
                    sms: { to: next.patient.contactNumber, text: `You got serial #${appointment.tokenNumber} with ${dr(next.doctor.name)} on ${when(appointment.expectedTime)}. Cancel in the app if you can't come.` },
                    bn: {
                        title: "একটি সিরিয়াল খালি হয়েছে — আপনার বুকিং হয়ে গেছে",
                        message: `${whenBn(appointment.expectedTime)}-এ ${drBn(next.doctor.name)}-এর কাছে আপনি সিরিয়াল #${bnNum(appointment.tokenNumber ?? "")} পেয়েছেন। ক্লিনিকে বা অনলাইনে পরিশোধ করুন। আসতে না পারলে বাতিল করুন, যাতে পরের জন পান।`,
                        sms: `${whenBn(appointment.expectedTime)}-এ ${drBn(next.doctor.name)}-এর কাছে সিরিয়াল #${bnNum(appointment.tokenNumber ?? "")} পেয়েছেন। আসতে না পারলে অ্যাপে বাতিল করুন।`,
                    },
                }),
            );
        } catch (error) {
            const message = (error as Error).message ?? "";
            const full = (error as { statusCode?: number }).statusCode === status.CONFLICT && /fully booked/i.test(message);
            if (full) {
                // Someone booked the serial first: put the patient back at the front and stop.
                await prisma.waitlistEntry.update({ where: { id: next.id }, data: { status: WaitlistStatus.WAITING } });
                return;
            }
            // The session can't be booked any more (ended, leave, doctor removed): this entry is over.
            await prisma.waitlistEntry.update({ where: { id: next.id }, data: { status: WaitlistStatus.EXPIRED } });
            logger.warn(`Waitlist entry ${next.id} couldn't be booked: ${message}`);
        }
    }
};

/** Background job: entries for sessions that have started can no longer be booked. */
const expirePast = async () => {
    const { count } = await prisma.waitlistEntry.updateMany({
        where: { status: WaitlistStatus.WAITING, sessionStart: { lte: new Date() } },
        data: { status: WaitlistStatus.EXPIRED },
    });
    if (count) logger.info(`Closed ${count} waitlist entr${count === 1 ? "y" : "ies"} for past sessions`);
};

onSerialFreed(promote);

export const WaitlistService = { join, listMine, leave, listWaiting, promote, expirePast };
