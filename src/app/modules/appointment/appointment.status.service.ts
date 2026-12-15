import status from "http-status";
import { announceSerialFreed } from "../../lib/serialEvents";
import { AppointmentStatus, Role } from "../../../generated/prisma/enums";
import { stripe } from "../../config/stripe.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { onAppointmentCancelled, onMarkedNoShow, onQueueAdvanced, onVisitStatusChanged } from "../notification/notification.events";
import { QueueService } from "../queue/queue.service";
import { sendAppointmentCancelledEmail } from "./appointment.notifications";
import { DOCTOR_TRANSITIONS, FINAL_STATUSES } from "./appointment.utils";
import { logger } from "../../lib/logger";

/*
 * Visit status changes and no-shows.
 *  1. Completed or cancelled appointments can't change.
 *  2. Doctors move their own visits: scheduled → in progress → completed, or scheduled → cancelled.
 *  3. Patients may only cancel their own visit while it is still scheduled.
 *  4. Admins and super admins may set any status (except reopening final ones).
 */

const changeAppointmentStatus = async (appointmentId: string, appointmentStatus: AppointmentStatus, user: IRequestUser) => {
    if (!Object.values(AppointmentStatus).includes(appointmentStatus)) {
        throw new AppError(status.BAD_REQUEST, `Status must be one of: ${Object.values(AppointmentStatus).join(", ")}`);
    }

    const appointmentData = await prisma.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
        include: { doctor: true, patient: true },
    });

    const current = appointmentData.status;

    // Rule 1: completed or cancelled appointments are final (slot/token history stays consistent).
    if (FINAL_STATUSES.includes(current)) {
        throw new AppError(status.BAD_REQUEST, `This appointment is already ${current.toLowerCase()} and can't be changed.`);
    }
    if (current === appointmentStatus) {
        throw new AppError(status.BAD_REQUEST, `The appointment is already ${current.toLowerCase()}.`);
    }

    if (user?.role === Role.DOCTOR) {
        // Rule 2: doctors manage only their own appointments, along the allowed path.
        if (user.email !== appointmentData.doctor.email) {
            throw new AppError(status.FORBIDDEN, "This is not your appointment");
        }
        if (!DOCTOR_TRANSITIONS[current]?.includes(appointmentStatus)) {
            throw new AppError(status.BAD_REQUEST, `Doctors can't move an appointment from ${current} to ${appointmentStatus}.`);
        }
    } else if (user?.role === Role.PATIENT) {
        // Rule 3: patients may only cancel their own appointment while it is still scheduled.
        if (user.email !== appointmentData.patient.email) {
            throw new AppError(status.FORBIDDEN, "This is not your appointment");
        }
        if (current !== AppointmentStatus.SCHEDULED || appointmentStatus !== AppointmentStatus.CANCELED) {
            throw new AppError(status.BAD_REQUEST, "You can only cancel an appointment that hasn't started yet.");
        }
    }
    // Rule 4: admins and super admins may set any status (except reopening final ones, see rule 1).

    const isCancelling = appointmentStatus === AppointmentStatus.CANCELED;

    const updated = await prisma.$transaction(async (tx) => {
        // Cancelling frees the serial so the next booking in that session can take it
        // (the token code keeps the original serial for the record).
        const now = new Date();
        return tx.appointment.update({
            where: { id: appointmentId },
            data: {
                status: appointmentStatus,
                ...(isCancelling ? { tokenNumber: null } : {}),
                // Real visit times, for "running late" estimates and wait statistics. A patient
                // marked absent who turns up after all is simply started: the mark is cleared.
                ...(appointmentStatus === AppointmentStatus.INPROGRESS ? { startedAt: now, noShowAt: null } : {}),
                ...(appointmentStatus === AppointmentStatus.COMPLETED ? { completedAt: now, startedAt: appointmentData.startedAt ?? now } : {}),
            },
        });
    });

    // A cancelled appointment must not be payable: expire any checkout link still open (best effort).
    if (isCancelling) {
        const payment = await prisma.payment.findUnique({ where: { appointmentId }, select: { paymentGatewayData: true } });
        const checkoutSessionId = (payment?.paymentGatewayData as { checkoutSessionId?: string } | null)?.checkoutSessionId;
        if (checkoutSessionId) {
            try {
                const checkout = await stripe.checkout.sessions.retrieve(checkoutSessionId);
                if (checkout.status === "open") await stripe.checkout.sessions.expire(checkoutSessionId);
            } catch (error) {
                logger.error(`Couldn't expire checkout for cancelled appointment ${appointmentId}:`, (error as Error).message);
            }
        }
    }

    // Tell the patient when someone else cancelled their appointment.
    if (isCancelling && user?.role !== Role.PATIENT) {
        const cancelledBy = user?.role === Role.DOCTOR ? "your doctor" : "the clinic administration";
        await sendAppointmentCancelledEmail(appointmentId, cancelledBy);
    }

    // In-app notifications (bell icon).
    if (isCancelling) {
        await onAppointmentCancelled(
            appointmentId,
            user?.role === Role.PATIENT ? "PATIENT" : user?.role === Role.DOCTOR ? "DOCTOR" : "ADMIN",
        );
    } else {
        await onVisitStatusChanged(appointmentId, appointmentStatus);
    }

    // Live queue: refresh open waiting-room screens now, and alert patients near the front.
    QueueService.notifyQueueChanged(appointmentData.doctorId);
    await onQueueAdvanced(appointmentData.doctorId, appointmentData.sessionStart);
    // A cancelled upcoming visit frees its serial for the first patient on the waitlist.
    if (isCancelling && appointmentData.sessionStart > new Date()) {
        await announceSerialFreed(appointmentData.doctorId, appointmentData.sessionStart);
    }

    return updated;
}

/**
 * PATCH /appointments/:id/no-show — the doctor called this serial and the patient wasn't there
 * (or undoes that). The visit stays SCHEDULED, so the doctor can still start it if they turn up;
 * meanwhile the queue skips them and the patients behind move up.
 */
const setNoShow = async (appointmentId: string, noShow: boolean, user: IRequestUser) => {
    const appointment = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: { doctor: { select: { email: true } } },
    });
    if (!appointment) throw new AppError(status.NOT_FOUND, "Appointment not found");

    if (user?.role === Role.DOCTOR && user.email !== appointment.doctor.email) {
        throw new AppError(status.FORBIDDEN, "This is not your appointment");
    }
    if (appointment.status !== AppointmentStatus.SCHEDULED) {
        throw new AppError(status.BAD_REQUEST, "Only a waiting patient can be marked absent.");
    }
    if (noShow && appointment.sessionStart > new Date()) {
        throw new AppError(status.BAD_REQUEST, "This session hasn't started yet.");
    }
    if (noShow === Boolean(appointment.noShowAt)) return appointment;

    const updated = await prisma.appointment.update({
        where: { id: appointmentId },
        data: { noShowAt: noShow ? new Date() : null },
    });

    QueueService.notifyQueueChanged(appointment.doctorId);
    if (noShow) {
        await onMarkedNoShow(appointmentId);
        await onQueueAdvanced(appointment.doctorId, appointment.sessionStart);
    }
    return updated;
};

export const AppointmentStatusService = { changeAppointmentStatus, setNoShow };
