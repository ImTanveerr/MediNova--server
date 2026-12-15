import { AppointmentStatus, NotificationLevel, NotificationType, PaymentStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { clinicDateTime, localDateKey } from "../../utils/clinicTime";
import { INotificationInput, NotificationService } from "./notification.service";
import { LINKS, timeOnly, dr, timeOnlyBn, drBn, bnNum } from "./notification.events.shared";

/** Scheduled serial reminders (run by the cron job). */
/**
 * Serial reminders, run every few minutes. Each reminder has a dedupe key, so re-runs never
 * send it twice.
 *  - Patients: "today" reminder (visit later today, booked more than 2h ago) and a
 *    "leave now" reminder about an hour before their expected time.
 *  - Doctors: "session starts in an hour" with the number of patients booked.
 */
export const sendDueReminders = async () => {
    const now = Date.now();
    const inOneHour = new Date(now + 60 * 60 * 1000);
    const todayKey = localDateKey(new Date(now));
    const endOfToday = new Date(clinicDateTime(todayKey, "23:59").getTime() + 59_999);
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000);

    const upcoming = await prisma.appointment.findMany({
        where: {
            status: AppointmentStatus.SCHEDULED,
            expectedTime: { gt: new Date(now), lte: endOfToday },
            tokenNumber: { not: null },
            noShowAt: null,
        },
        select: {
            id: true,
            tokenNumber: true,
            tokenCode: true,
            expectedTime: true,
            sessionStart: true,
            createdAt: true,
            paymentStatus: true,
            patient: { select: { userId: true, contactNumber: true } },
            doctor: { select: { id: true, userId: true, name: true } },
        },
    });

    const rows: INotificationInput[] = [];
    const sessions = new Map<string, { doctorUserId: string; start: Date; count: number }>();

    for (const a of upcoming) {
        const unpaidNote = a.paymentStatus === PaymentStatus.PAID ? "" : " Payment is still due.";
        const unpaidNoteBn = a.paymentStatus === PaymentStatus.PAID ? "" : " পেমেন্ট এখনও বাকি।";
        const serialBn = `সিরিয়াল #${bnNum(a.tokenNumber ?? "")}`;
        const soon = a.expectedTime <= inOneHour;

        if (soon) {
            rows.push({
                userId: a.patient.userId,
                type: NotificationType.REMINDER,
                level: NotificationLevel.WARNING,
                title: `Your turn is near — serial #${a.tokenNumber}`,
                message: `You're expected at ${timeOnly(a.expectedTime)} with ${dr(a.doctor.name)}. Please head to the chamber now.${unpaidNote}`,
                link: LINKS.patientAppointments,
                dedupeKey: `reminder-soon:${a.id}`,
                sms: {
                    to: a.patient.contactNumber,
                    text: `Serial #${a.tokenNumber} with ${dr(a.doctor.name)} is expected at ${timeOnly(a.expectedTime)}. Please head to the chamber now.${unpaidNote}`,
                },
                bn: {
                    title: `আপনার পালা কাছে — ${serialBn}`,
                    message: `${drBn(a.doctor.name)}-এর কাছে আপনার আনুমানিক সময় ${timeOnlyBn(a.expectedTime)}। এখনই চেম্বারের দিকে রওনা দিন।${unpaidNoteBn}`,
                    sms: `${drBn(a.doctor.name)}-এর কাছে ${serialBn}, আনুমানিক ${timeOnlyBn(a.expectedTime)}। এখনই চেম্বারে আসুন।${unpaidNoteBn}`,
                },
            });
        } else if (a.createdAt <= twoHoursAgo) {
            rows.push({
                userId: a.patient.userId,
                type: NotificationType.REMINDER,
                level: NotificationLevel.INFO,
                title: `Visit today — serial #${a.tokenNumber}`,
                message: `You're expected around ${timeOnly(a.expectedTime)} with ${dr(a.doctor.name)}. Arrive about 10 minutes early.${unpaidNote}`,
                link: LINKS.patientAppointments,
                dedupeKey: `reminder-today:${a.id}`,
                sms: {
                    to: a.patient.contactNumber,
                    text: `Visit today: serial #${a.tokenNumber} with ${dr(a.doctor.name)}, expected around ${timeOnly(a.expectedTime)}. Arrive 10 minutes early.${unpaidNote}`,
                },
                bn: {
                    title: `আজ ভিজিট — ${serialBn}`,
                    message: `${drBn(a.doctor.name)}-এর কাছে আপনার আনুমানিক সময় ${timeOnlyBn(a.expectedTime)}। ১০ মিনিট আগে আসুন।${unpaidNoteBn}`,
                    sms: `আজ ভিজিট: ${drBn(a.doctor.name)}-এর কাছে ${serialBn}, আনুমানিক ${timeOnlyBn(a.expectedTime)}। ১০ মিনিট আগে আসুন।${unpaidNoteBn}`,
                },
            });
        }

        if (a.sessionStart > new Date(now) && a.sessionStart <= inOneHour) {
            const key = `${a.doctor.id}:${a.sessionStart.toISOString()}`;
            const session = sessions.get(key) ?? { doctorUserId: a.doctor.userId, start: a.sessionStart, count: 0 };
            session.count++;
            sessions.set(key, session);
        }
    }

    for (const [key, s] of sessions) {
        rows.push({
            userId: s.doctorUserId,
            type: NotificationType.REMINDER,
            level: NotificationLevel.INFO,
            title: `Session starts at ${timeOnly(s.start)}`,
            message: `${s.count} patient${s.count === 1 ? " is" : "s are"} booked. Open the patient queue to start.`,
            link: LINKS.doctorQueue,
            bn: {
                title: `সেশন শুরু ${timeOnlyBn(s.start)}`,
                message: `${bnNum(s.count)} জন রোগী বুক করেছেন। শুরু করতে রোগীর লাইন খুলুন।`,
            },
            dedupeKey: `session-soon:${key}`,
        });
    }

    return NotificationService.notify(rows);
};
