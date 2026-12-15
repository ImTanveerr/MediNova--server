import { AppointmentStatus, PaymentStatus } from "../../../generated/prisma/enums";
import { announceSerialFreed } from "../../lib/serialEvents";
import { stripe } from "../../config/stripe.config";
import { prisma } from "../../lib/prisma";
import { onUnpaidAppointmentsReleased } from "../notification/notification.events";
import { PaymentService } from "../payment/payment.service";
import { logger } from "../../lib/logger";

/** Cron job: releases serials held by unpaid bookings (abandoned pay-now checkouts, or visits that passed unpaid). */
const cancelUnpaidAppointments = async () => {
    const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);

    // Only still-scheduled, unpaid appointments, and only when either:
    //  - a "pay now" checkout was abandoned for 30+ minutes, or
    //  - the appointment time has passed without payment (covers "pay later" bookings).
    // Pay-later bookings are otherwise kept so the patient can pay any time before the visit.
    const unpaidAppointments = await prisma.appointment.findMany({
        where: {
            status: AppointmentStatus.SCHEDULED,
            paymentStatus: PaymentStatus.UNPAID,
            OR: [
                {
                    createdAt: { lte: thirtyMinutesAgo },
                    payment: { paymentGatewayData: { path: ["flow"], equals: "PAY_NOW" } },
                },
                {
                    expectedTime: { lte: new Date() },
                },
            ],
        },
        include: { payment: { select: { paymentGatewayData: true } } },
    });

    if (unpaidAppointments.length === 0) {
        return;
    }

    // Before cancelling, settle any Stripe checkout the patient opened. Checkout links stay payable
    // for 24h, so without this a patient could be charged for an appointment we just cancelled.
    const appointmentToCancel: string[] = [];
    const payNowIds = new Set(
        unpaidAppointments
            .filter((a) => (a.payment?.paymentGatewayData as { flow?: string } | null)?.flow === "PAY_NOW")
            .map((a) => a.id),
    );
    for (const appointment of unpaidAppointments) {
        const checkoutSessionId = (appointment.payment?.paymentGatewayData as { checkoutSessionId?: string } | null)?.checkoutSessionId;
        if (!checkoutSessionId) {
            appointmentToCancel.push(appointment.id);
            continue;
        }
        try {
            const checkout = await stripe.checkout.sessions.retrieve(checkoutSessionId);
            if (checkout.payment_status === "paid") {
                // Paid but not recorded yet (webhook delayed/missing): record it instead of cancelling.
                await PaymentService.fulfillCheckoutSession(checkout, null);
                continue;
            }
            if (checkout.status === "open") {
                await stripe.checkout.sessions.expire(checkoutSessionId);
            }
            appointmentToCancel.push(appointment.id);
        } catch (error) {
            // Stripe unreachable or the checkout just completed: leave it for the next run.
            logger.error(`Skipping cancellation of ${appointment.id} this run:`, (error as Error).message);
        }
    }

    if (appointmentToCancel.length === 0) {
        return;
    }

    await prisma.$transaction(async (tx) => {

        await tx.appointment.updateMany({
            where: {
                id: {
                    in: appointmentToCancel,
                },
            },
            data: {
                status: AppointmentStatus.CANCELED,
                tokenNumber: null,
            },
        });

        await tx.payment.deleteMany({
            where: {
                appointmentId: {
                    in: appointmentToCancel,
                },
            },
        });

    });

    await onUnpaidAppointmentsReleased(appointmentToCancel, payNowIds);

    // Released serials in sessions that haven't started yet go to the waitlist.
    const released = new Map<string, { doctorId: string; sessionStart: Date }>();
    for (const a of unpaidAppointments) {
        if (appointmentToCancel.includes(a.id) && a.sessionStart > new Date()) {
            released.set(`${a.doctorId}|${a.sessionStart.getTime()}`, { doctorId: a.doctorId, sessionStart: a.sessionStart });
        }
    }
    for (const { doctorId, sessionStart } of released.values()) await announceSerialFreed(doctorId, sessionStart);
}

export const AppointmentCleanupService = { cancelUnpaidAppointments };
