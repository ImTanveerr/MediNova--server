import { AppointmentStatus, NotificationType } from "../../../generated/prisma/enums";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { logger } from "../../lib/logger";
import { prisma } from "../../lib/prisma";
import { addDaysToKey, localDateKey } from "../../utils/clinicTime";
import { dr, safely, drBn, bnNum } from "../notification/notification.events.shared";
import { NotificationService } from "../notification/notification.service";

/** Remind this many days before the follow-up date. */
export const FOLLOW_UP_REMIND_DAYS = 2;
/** A follow-up date this close to the visit is just the default, not a real "come back". */
const MIN_GAP_DAYS = 2;

/** Where the reminder takes the patient: the doctor's page with the follow-up date picked. */
export const followUpLink = (doctorId: string, dateKey: string) => `/consultation/doctor/${doctorId}?date=${dateKey}`;

/** Follow-ups still to book: the date is ahead, and no later visit with that doctor exists yet. */
const pendingFollowUps = async (where: { patientId?: string; dueBy?: Date; notReminded?: boolean }) => {
    const today = new Date(`${localDateKey(new Date())}T00:00:00.000Z`);
    const candidates = await prisma.prescription.findMany({
        where: {
            ...(where.patientId ? { patientId: where.patientId } : {}),
            ...(where.notReminded ? { followUpReminderSentAt: null } : {}),
            followUpDate: { gte: today, ...(where.dueBy ? { lte: where.dueBy } : {}) },
            appointment: { status: AppointmentStatus.COMPLETED },
        },
        select: {
            id: true,
            followUpDate: true,
            createdAt: true,
            patientId: true,
            doctorId: true,
            doctor: { select: { id: true, name: true, profilePhoto: true, designation: true } },
            patient: { select: { userId: true, contactNumber: true } },
            appointment: { select: { familyMember: { select: { name: true } } } },
        },
        orderBy: { followUpDate: "asc" },
        take: 500,
    });

    const result = [];
    for (const p of candidates) {
        if (p.followUpDate.getTime() - p.createdAt.getTime() < MIN_GAP_DAYS * 24 * 3600_000) continue;
        const bookedSince = await prisma.appointment.findFirst({
            where: { patientId: p.patientId, doctorId: p.doctorId, createdAt: { gt: p.createdAt }, status: { not: AppointmentStatus.CANCELED } },
            select: { id: true },
        });
        if (!bookedSince) result.push(p);
    }
    return result;
};

/** GET /prescriptions/my-follow-ups: the patient's follow-up visits still to book. */
const myFollowUps = async (user: IRequestUser) => {
    const patient = await prisma.patient.findUniqueOrThrow({ where: { email: user.email }, select: { id: true } });
    const rows = await pendingFollowUps({ patientId: patient.id });
    return rows.map((p) => {
        const date = p.followUpDate.toISOString().slice(0, 10);
        return {
            prescriptionId: p.id,
            followUpDate: date,
            doctor: p.doctor,
            forName: p.appointment.familyMember?.name ?? null,
            bookingLink: followUpLink(p.doctorId, date),
        };
    });
};

/** Background job: remind patients a couple of days before a follow-up they haven't booked. */
const sendFollowUpReminders = async () => {
    const dueBy = new Date(`${addDaysToKey(localDateKey(new Date()), FOLLOW_UP_REMIND_DAYS)}T00:00:00.000Z`);
    const due = await pendingFollowUps({ dueBy, notReminded: true });
    for (const p of due) {
        const date = p.followUpDate.toISOString().slice(0, 10);
        const who = p.appointment.familyMember ? `${p.appointment.familyMember.name}'s` : "your";
        // Mark first, so a crash can't send it twice.
        const { count } = await prisma.prescription.updateMany({ where: { id: p.id, followUpReminderSentAt: null }, data: { followUpReminderSentAt: new Date() } });
        if (!count) continue;
        await safely("follow-up reminder", () =>
            NotificationService.notify({
                userId: p.patient.userId,
                type: NotificationType.REMINDER,
                title: "Time to book your follow-up",
                message: `${dr(p.doctor.name)} asked to see ${who === "your" ? "you" : who.replace("'s", "")} again on ${date}. Book a serial now to get an early one.`,
                link: followUpLink(p.doctorId, date),
                dedupeKey: `follow-up:${p.id}`,
                sms: { to: p.patient.contactNumber, text: `Reminder: ${who} follow-up with ${dr(p.doctor.name)} is on ${date}. Book a serial in the app.` },
                bn: {
                    title: "ফলো-আপ বুক করার সময় হয়েছে",
                    message: `${drBn(p.doctor.name)} ${p.appointment.familyMember ? `${p.appointment.familyMember.name}-কে` : "আপনাকে"} ${bnNum(date)} তারিখে আবার দেখতে চেয়েছেন। আগের সিরিয়াল পেতে এখনই বুক করুন।`,
                    sms: `মনে করিয়ে দিচ্ছি: ${drBn(p.doctor.name)}-এর কাছে ${p.appointment.familyMember ? `${p.appointment.familyMember.name}-এর` : "আপনার"} ফলো-আপ ${bnNum(date)} তারিখে। অ্যাপে সিরিয়াল বুক করুন।`,
                },
            }),
        );
    }
    if (due.length) logger.info(`Sent ${due.length} follow-up reminder(s)`);
};

export const FollowUpService = { myFollowUps, sendFollowUpReminders };
