import status from "http-status";
import { announceSerialFreed } from "../../lib/serialEvents";
import { isSessionOnLeave } from "../leave/leave.utils";
import { AppointmentStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { assignSerial, withTokenRetry } from "../../utils/appointmentToken";
import { AvailabilityService } from "../availability/availability.service";
import { onAppointmentRescheduled, onQueueAdvanced } from "../notification/notification.events";
import { QueueService } from "../queue/queue.service";
import { IRescheduleAppointmentPayload } from "./appointment.interface";
import { sendAppointmentConfirmationEmail } from "./appointment.notifications";
import { rescheduleBlockReason } from "./appointment.utils";

/**
 * PATCH /appointments/:id/reschedule: the patient moves an upcoming visit to another session of the
 * same doctor. They get the next free serial there; the payment (paid or not) moves with the visit,
 * and the old serial is freed for someone else.
 */
const rescheduleAppointment = async (appointmentId: string, payload: IRescheduleAppointmentPayload, user: IRequestUser) => {
    const patient = await prisma.patient.findUniqueOrThrow({ where: { email: user.email }, select: { id: true } });
    const appointment = await prisma.appointment.findFirst({ where: { id: appointmentId, patientId: patient.id } });
    if (!appointment) throw new AppError(status.NOT_FOUND, "Appointment not found");

    // When the doctor is away that day, moving is free: no limit, no cut-off, not counted.
    const onLeave = await isSessionOnLeave(appointment.doctorId, appointment.sessionStart);
    const blocked = rescheduleBlockReason(appointment, new Date(), onLeave);
    if (blocked) throw new AppError(status.BAD_REQUEST, blocked);

    const session = await AvailabilityService.resolveBookableSession(appointment.doctorId, payload.date, payload.startTime);
    if (session.sessionStart.getTime() === appointment.sessionStart.getTime()) {
        throw new AppError(status.BAD_REQUEST, "Your visit is already in this session. Pick a different one.");
    }

    const clash = await prisma.appointment.findFirst({
        where: {
            id: { not: appointment.id },
            patientId: patient.id,
            familyMemberId: appointment.familyMemberId,
            doctorId: appointment.doctorId,
            sessionStart: session.sessionStart,
            status: { not: AppointmentStatus.CANCELED },
        },
        select: { tokenNumber: true },
    });
    if (clash) {
        throw new AppError(status.CONFLICT, `There's already a visit with serial #${clash.tokenNumber} in that session.`);
    }

    const oldSessionStart = appointment.sessionStart;
    const updated = await withTokenRetry(() =>
        prisma.$transaction(async (tx) => {
            const serial = await assignSerial(tx, appointment.doctorId, session);
            if (!serial) throw new AppError(status.CONFLICT, "That session is fully booked. Please pick another one.");
            return tx.appointment.update({
                where: { id: appointment.id },
                data: { ...serial, ...(onLeave ? {} : { rescheduleCount: { increment: 1 } }), noShowAt: null },
            });
        }),
    );

    QueueService.notifyQueueChanged(appointment.doctorId);
    // Patients behind the freed serial in the old session move up.
    await onQueueAdvanced(appointment.doctorId, oldSessionStart);
    await onAppointmentRescheduled(updated.id, oldSessionStart);
    await announceSerialFreed(appointment.doctorId, oldSessionStart);
    await sendAppointmentConfirmationEmail(updated.id);
    return updated;
};

export const AppointmentRescheduleService = { rescheduleAppointment };
