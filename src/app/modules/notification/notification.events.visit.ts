import { AppointmentStatus, NotificationLevel, NotificationType, PaymentStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { INotificationInput, NotificationService } from "./notification.service";
import { LINKS, when, dr, serialLabel, loadAppointment, safely } from "./notification.events.shared";

/** Cancellations, rescheduling, visit status, no-shows and the live queue → notifications. */
type CancelledBy = "PATIENT" | "DOCTOR" | "ADMIN";

export const onAppointmentCancelled = (appointmentId: string, by: CancelledBy) =>
    safely("appointment cancelled", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        const wasPaid = a.paymentStatus === PaymentStatus.PAID;
        const byText = by === "PATIENT" ? "the patient" : by === "DOCTOR" ? "the doctor" : "the clinic";
        const rows: INotificationInput[] = [];

        if (by !== "PATIENT") {
            rows.push({
                userId: a.patient.userId,
                type: NotificationType.CANCELLATION,
                level: NotificationLevel.WARNING,
                title: `Appointment cancelled by ${byText}`,
                message:
                    `Your ${serialLabel(a)} with ${dr(a.doctor.name)} on ${when(a.expectedTime)} was cancelled.` +
                    (wasPaid ? " Your payment will be refunded." : " You can book another session any time."),
                link: LINKS.patientAppointments,
            });
        } else {
            rows.push({
                userId: a.patient.userId,
                type: NotificationType.CANCELLATION,
                level: NotificationLevel.INFO,
                title: "You cancelled an appointment",
                message: `Your ${serialLabel(a)} with ${dr(a.doctor.name)} on ${when(a.expectedTime)} is cancelled.${wasPaid ? " The clinic will refund your payment." : ""}`,
                link: LINKS.patientAppointments,
            });
        }
        if (by !== "DOCTOR") {
            rows.push({
                userId: a.doctor.userId,
                type: NotificationType.CANCELLATION,
                level: NotificationLevel.INFO,
                title: `Cancelled — ${serialLabel(a)}`,
                message: `${a.patient.name}'s visit on ${when(a.expectedTime)} was cancelled by ${by === "PATIENT" ? "the patient" : "the clinic"}.`,
                link: LINKS.doctorAppointments,
            });
        }
        await NotificationService.notify(rows);

        if (wasPaid) {
            await NotificationService.notifyAdmins({
                type: NotificationType.REFUND,
                level: NotificationLevel.WARNING,
                title: "Refund needed",
                message: `A paid appointment (${a.patient.name} with ${dr(a.doctor.name)}, ${when(a.expectedTime)}) was cancelled by ${byText}.`,
                link: LINKS.adminPayments,
            });
        }
    });

/** The unpaid-booking cleanup job released these appointments. */
export const onUnpaidAppointmentsReleased = (appointmentIds: string[], payNowIds: Set<string>) =>
    safely("unpaid released", async () => {
        if (!appointmentIds.length) return;
        const appointments = await prisma.appointment.findMany({
            where: { id: { in: appointmentIds } },
            select: {
                id: true,
                tokenNumber: true,
                tokenCode: true,
                expectedTime: true,
                patient: { select: { userId: true, name: true } },
                doctor: { select: { userId: true, name: true } },
            },
        });
        const rows: INotificationInput[] = [];
        for (const a of appointments) {
            const payNow = payNowIds.has(a.id);
            rows.push({
                userId: a.patient.userId,
                type: NotificationType.CANCELLATION,
                level: NotificationLevel.ERROR,
                title: payNow ? "Payment not completed — serial released" : "Unpaid appointment cancelled",
                message: payNow
                    ? `We didn't receive payment within 30 minutes, so ${serialLabel(a)} with ${dr(a.doctor.name)} was released. You can book again.`
                    : `Your ${serialLabel(a)} with ${dr(a.doctor.name)} (${when(a.expectedTime)}) wasn't paid before the visit time and was cancelled.`,
                link: LINKS.patientBook,
            });
            // Doctors never heard about abandoned pay-now checkouts, so only pay-later releases concern them.
            if (!payNow) {
                rows.push({
                    userId: a.doctor.userId,
                    type: NotificationType.CANCELLATION,
                    level: NotificationLevel.INFO,
                    title: `Cancelled (unpaid) — ${serialLabel(a)}`,
                    message: `${a.patient.name}'s visit on ${when(a.expectedTime)} was cancelled because it wasn't paid.`,
                    link: LINKS.doctorAppointments,
                });
            }
        }
        await NotificationService.notify(rows);
    });

/** The patient moved their visit to another session. */
export const onAppointmentRescheduled = (appointmentId: string, oldSessionStart: Date) =>
    safely("rescheduled", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notify([
            {
                userId: a.patient.userId,
                type: NotificationType.BOOKING,
                level: NotificationLevel.SUCCESS,
                title: `Visit moved — ${serialLabel(a)}`,
                message: `Your visit with ${dr(a.doctor.name)} is now ${serialLabel(a)}, expected at ${when(a.expectedTime)}.`,
                link: LINKS.patientAppointments,
            },
            {
                userId: a.doctor.userId,
                type: NotificationType.BOOKING,
                level: NotificationLevel.INFO,
                title: "A patient moved their visit",
                message: `${a.patient.name} moved from the ${when(oldSessionStart)} session to ${serialLabel(a)} at ${when(a.expectedTime)}.`,
                link: LINKS.doctorQueue,
            },
        ]);
    });

export const onVisitStatusChanged = (appointmentId: string, newStatus: AppointmentStatus) =>
    safely("visit status", async () => {
        if (newStatus !== AppointmentStatus.INPROGRESS && newStatus !== AppointmentStatus.COMPLETED) return;
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notify(
            newStatus === AppointmentStatus.INPROGRESS
                ? {
                      userId: a.patient.userId,
                      type: NotificationType.VISIT,
                      level: NotificationLevel.SUCCESS,
                      title: `It's your turn — ${serialLabel(a)}`,
                      message: `${dr(a.doctor.name)} is ready to see you now. Please go in.`,
                      link: LINKS.patientAppointments,
                      sms: {
                          to: a.patient.contactNumber,
                          text: `It's your turn (${serialLabel(a)}). ${dr(a.doctor.name)} is ready to see you now.`,
                      },
                  }
                : {
                      userId: a.patient.userId,
                      type: NotificationType.VISIT,
                      level: NotificationLevel.SUCCESS,
                      title: "Visit completed",
                      message: `Thanks for visiting ${dr(a.doctor.name)}. Your prescription will appear here when it's ready — you can also rate your visit.`,
                      link: LINKS.patientAppointments,
                  },
        );
    });

/** The doctor called the patient's serial and they weren't there. */
export const onMarkedNoShow = (appointmentId: string) =>
    safely("marked no-show", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notify({
            userId: a.patient.userId,
            type: NotificationType.VISIT,
            level: NotificationLevel.WARNING,
            title: `You missed your turn — ${serialLabel(a)}`,
            message: `${dr(a.doctor.name)} called your serial but you weren't there. If you're on your way, tell the chamber when you arrive and the doctor will see you as soon as possible.`,
            link: LINKS.patientAppointments,
            dedupeKey: `no-show:${a.id}:${new Date().toISOString().slice(0, 13)}`,
            sms: {
                to: a.patient.contactNumber,
                text: `You missed your turn (${serialLabel(a)}) with ${dr(a.doctor.name)}. If you're on your way, tell the chamber when you arrive.`,
            },
        });
    });

/** Patients with this many people (or fewer) ahead of them get one "almost your turn" alert. */
const QUEUE_ALERT_AHEAD = 2;

/**
 * The doctor called or finished a patient: tell those now near the front of that session's queue
 * ("2 patients ahead of you"), in the app and by text. Each appointment is alerted once.
 */
export const onQueueAdvanced = (doctorId: string, sessionStart: Date) =>
    safely("queue advanced", async () => {
        const waiting = await prisma.appointment.findMany({
            where: { doctorId, sessionStart, status: AppointmentStatus.SCHEDULED, tokenNumber: { not: null }, noShowAt: null },
            orderBy: { tokenNumber: "asc" },
            take: QUEUE_ALERT_AHEAD + 1,
            select: {
                id: true,
                tokenNumber: true,
                patient: { select: { userId: true, contactNumber: true } },
                doctor: { select: { name: true } },
            },
        });

        await NotificationService.notify(
            waiting.map((a, ahead) => {
                const position = ahead === 0 ? "You're next" : `${ahead} patient${ahead === 1 ? "" : "s"} ahead of you`;
                return {
                    userId: a.patient.userId,
                    type: NotificationType.REMINDER,
                    level: NotificationLevel.WARNING,
                    title: `${position} — serial #${a.tokenNumber}`,
                    message: `${dr(a.doctor.name)}'s queue is moving. Please be at the chamber so you don't miss your turn.`,
                    link: LINKS.patientAppointments,
                    dedupeKey: `queue-near:${a.id}`,
                    sms: {
                        to: a.patient.contactNumber,
                        text: `${position} (serial #${a.tokenNumber}) with ${dr(a.doctor.name)}. Please be at the chamber.`,
                    },
                };
            }),
        );
    });
