 
import status from "http-status";
import Stripe from "stripe";
import { Prisma } from "../../../generated/prisma/client";
import { AppointmentStatus, PaymentMethod, PaymentStatus } from "../../../generated/prisma/enums";
import { uploadPdfToCloudinary } from "../../config/cloudinary.config";
import { envVars } from "../../config/env";
import { stripe } from "../../config/stripe.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { formatLocalDateTime } from "../../utils/clinicTime";
import { fmtDate } from "../../integrations/pdfDocument";
import { sendEmail } from "../../integrations/email";
import { onAppointmentCancelled, onPaymentSucceeded, onRefunded } from "../notification/notification.events";
import { sendAppointmentCancelledEmail } from "../appointment/appointment.notifications";
import { IRefundPaymentPayload } from "./payment.interface";
import { PaymentService } from "./payment.service";
import { buildInvoicePdf, INVOICE_DESIGN } from "./payment.utils";
import { ACTIVE_APPOINTMENT, gatewayOf, checkoutSessionIdOf } from "./payment.admin.service.shared";
import { getPaymentById } from "./payment.admin.query.service";
import { logger } from "../../lib/logger";

/** Admin payment actions: Stripe sync, invoices, cash payments and refunds. */
/**
 * POST /payments/:id/sync — ask Stripe for the truth and record it. Catches card payments whose
 * webhook never arrived, and refunds made directly in the Stripe dashboard.
 */
export const syncWithStripe = async (id: string) => {
    const payment = await prisma.payment.findUnique({
        where: { id },
        select: { id: true, status: true, method: true, amount: true, appointmentId: true, paymentGatewayData: true },
    });
    if (!payment) throw new AppError(status.NOT_FOUND, "Payment not found");

    const sessionId = checkoutSessionIdOf(payment);
    if (!sessionId) {
        throw new AppError(status.BAD_REQUEST, "The patient never opened a Stripe checkout for this payment, so there's nothing to check.");
    }

    const checkout = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
    let outcome: string;

    if (payment.status === PaymentStatus.UNPAID) {
        if (checkout.payment_status === "paid") {
            // Record it like the webhook would; fulfil expects payment_intent as an id.
            const intent = checkout.payment_intent as Stripe.PaymentIntent | null;
            await PaymentService.fulfillCheckoutSession({ ...checkout, payment_intent: intent?.id ?? null }, null);
            outcome = "Stripe shows this as paid. The payment is now recorded and the patient was emailed the invoice.";
        } else {
            outcome = checkout.status === "open"
                ? "Not paid yet: the patient's checkout link is still open."
                : `Not paid: the Stripe checkout is ${checkout.status}.`;
        }
    } else if (payment.status === PaymentStatus.PAID && payment.method !== PaymentMethod.CASH) {
        const charge = (checkout.payment_intent as Stripe.PaymentIntent | null)?.latest_charge as Stripe.Charge | null;
        if (charge?.refunded) {
            await prisma.$transaction([
                prisma.payment.update({
                    where: { id },
                    data: { status: PaymentStatus.REFUNDED, refundedAt: new Date(), refundReason: "Refunded in the Stripe dashboard", invoiceUrl: null },
                }),
                prisma.appointment.updateMany({ where: { payment: { id } }, data: { paymentStatus: PaymentStatus.REFUNDED } }),
            ]);
            outcome = "Stripe shows this charge as refunded. Marked as refunded.";
            await onRefunded(payment.appointmentId, payment.amount, true, null);
        } else {
            outcome = "Paid, and Stripe agrees.";
        }
    } else {
        outcome = "Nothing to update.";
    }

    return { message: outcome, payment: await getPaymentById(id) };
};

/** Stores the invoice PDF on Cloudinary and emails it. Never throws: the payment is already recorded. */
const issueInvoice = async (paymentId: string) => {
    try {
        const payment = await prisma.payment.findUniqueOrThrow({
            where: { id: paymentId },
            include: { appointment: { include: { patient: true, doctor: true } } },
        });
        const { appointment } = payment;
        const paidAt = payment.paidAt ?? new Date();
        const pdf = await buildInvoicePdf(appointment.id);

        try {
            const uploaded = await uploadPdfToCloudinary(pdf, "invoices", `invoice-${INVOICE_DESIGN}-${payment.id}`);
            await prisma.payment.update({ where: { id: payment.id }, data: { invoiceUrl: uploaded.secure_url } });
        } catch (uploadError) {
            logger.error("Invoice upload failed (it is regenerated when viewed):", uploadError);
        }

        await sendEmail({
            to: appointment.patient.email,
            subject: `Payment Confirmation & Invoice - Appointment with ${appointment.doctor.name}`,
            templateName: "invoice",
            templateData: {
                patientName: appointment.patient.name,
                invoiceId: payment.id,
                transactionId: payment.transactionId,
                paymentDate: fmtDate(paidAt),
                doctorName: appointment.doctor.name,
                appointmentDate: formatLocalDateTime(appointment.expectedTime),
                amount: payment.amount,
                invoiceUrl: `${envVars.FRONTEND_URL}/api/invoices/${appointment.id}`,
            },
            attachments: [{ filename: `Invoice-${payment.id}.pdf`, content: pdf, contentType: "application/pdf" }],
        });
        return true;
    } catch (error) {
        logger.error(`Couldn't issue invoice for payment ${paymentId}:`, error);
        return false;
    }
};

/**
 * POST /payments/:id/record-cash — the patient paid at the counter. Marks the payment paid, closes
 * any open Stripe checkout so they can't pay twice, and emails the invoice.
 */
export const recordCashPayment = async (id: string, user: IRequestUser, note?: string) => {
    const payment = await prisma.payment.findUnique({ where: { id }, include: { appointment: { select: { status: true } } } });
    if (!payment) throw new AppError(status.NOT_FOUND, "Payment not found");
    if (payment.status !== PaymentStatus.UNPAID) {
        throw new AppError(status.BAD_REQUEST, `This payment is already ${payment.status.toLowerCase()}.`);
    }
    if (payment.appointment.status === AppointmentStatus.CANCELED) {
        throw new AppError(status.BAD_REQUEST, "The appointment is cancelled; there's nothing to collect.");
    }

    // If the patient has a checkout open, close it first. If they paid by card meanwhile, record that instead.
    const sessionId = checkoutSessionIdOf(payment);
    if (sessionId) {
        const checkout = await stripe.checkout.sessions.retrieve(sessionId);
        if (checkout.payment_status === "paid") {
            await PaymentService.fulfillCheckoutSession(checkout, null);
            throw new AppError(status.CONFLICT, "The patient already paid this by card. That payment is now recorded; don't take cash.");
        }
        if (checkout.status === "open") await stripe.checkout.sessions.expire(sessionId);
    }

    const now = new Date();
    // Only flips an UNPAID row, so two admins clicking at once record it once.
    const updated = await prisma.$transaction(async (tx) => {
        const result = await tx.payment.updateMany({
            where: { id, status: PaymentStatus.UNPAID },
            data: {
                status: PaymentStatus.PAID,
                method: PaymentMethod.CASH,
                paidAt: now,
                paymentGatewayData: {
                    ...(gatewayOf(payment) ?? {}),
                    recordedBy: user.email,
                    ...(note ? { note } : {}),
                } as Prisma.InputJsonValue,
            },
        });
        if (result.count === 0) return false;
        await tx.appointment.update({ where: { id: payment.appointmentId }, data: { paymentStatus: PaymentStatus.PAID } });
        return true;
    });
    if (!updated) throw new AppError(status.CONFLICT, "Someone else just updated this payment. Refresh and try again.");

    await onPaymentSucceeded(payment.appointmentId, "CASH", false);
    const invoiceSent = await issueInvoice(id);
    return { invoiceSent, payment: await getPaymentById(id) };
};

/**
 * POST /payments/:id/refund — full refund. Card payments are refunded through Stripe (back to the
 * card); cash refunds are only recorded, since the money is handed back at the counter.
 * Optionally cancels the appointment too (freeing its serial).
 */
export const refundPayment = async (id: string, user: IRequestUser, payload: IRefundPaymentPayload) => {
    const payment = await prisma.payment.findUnique({
        where: { id },
        include: { appointment: { include: { patient: true, doctor: true } } },
    });
    if (!payment) throw new AppError(status.NOT_FOUND, "Payment not found");
    if (payment.status !== PaymentStatus.PAID) {
        throw new AppError(status.BAD_REQUEST, payment.status === PaymentStatus.REFUNDED ? "This payment was already refunded." : "Only paid payments can be refunded.");
    }

    const { appointment } = payment;
    const cancelAppointment = Boolean(payload.cancelAppointment) && ACTIVE_APPOINTMENT.includes(appointment.status);
    if (appointment.status === AppointmentStatus.COMPLETED && !payload.reason?.trim()) {
        throw new AppError(status.BAD_REQUEST, "This visit already happened. Give a reason for refunding it.");
    }

    let stripeRefundId: string | null = null;
    if (payment.method !== PaymentMethod.CASH) {
        let paymentIntentId = gatewayOf(payment)?.payment_intent ?? null;
        if (!paymentIntentId) {
            const sessionId = checkoutSessionIdOf(payment);
            if (sessionId) {
                const checkout = await stripe.checkout.sessions.retrieve(sessionId);
                paymentIntentId = typeof checkout.payment_intent === "string" ? checkout.payment_intent : checkout.payment_intent?.id ?? null;
            }
        }
        if (!paymentIntentId) {
            throw new AppError(status.BAD_REQUEST, "Couldn't find the Stripe charge for this payment. Refund it in the Stripe dashboard, then use Sync.");
        }
        try {
            // The idempotency key makes a double click (or retry) refund once.
            const refund = await stripe.refunds.create(
                {
                    payment_intent: paymentIntentId,
                    reason: "requested_by_customer",
                    metadata: { paymentId: payment.id, appointmentId: appointment.id, refundedBy: user.email },
                },
                { idempotencyKey: `refund-${payment.id}` },
            );
            stripeRefundId = refund.id;
        } catch (error) {
            const stripeError = error as Stripe.errors.StripeError;
            if (stripeError?.code === "charge_already_refunded") {
                // Refunded elsewhere already; record it below.
            } else {
                throw new AppError(status.BAD_GATEWAY, `Stripe refused the refund: ${stripeError?.message ?? "unknown error"}`);
            }
        }
    }

    await prisma.$transaction(async (tx) => {
        await tx.payment.update({
            where: { id },
            data: {
                status: PaymentStatus.REFUNDED,
                refundedAt: new Date(),
                refundReason: payload.reason?.trim() || null,
                stripeRefundId,
                // The stored invoice says PAID; it is rebuilt with a REFUNDED stamp when next opened.
                invoiceUrl: null,
            },
        });
        await tx.appointment.update({
            where: { id: appointment.id },
            data: {
                paymentStatus: PaymentStatus.REFUNDED,
                ...(cancelAppointment ? { status: AppointmentStatus.CANCELED, tokenNumber: null } : {}),
            },
        });
    });

    if (cancelAppointment) {
        await sendAppointmentCancelledEmail(appointment.id, "the clinic administration");
        await onAppointmentCancelled(appointment.id, "ADMIN");
    }
    await onRefunded(appointment.id, payment.amount, payment.method !== PaymentMethod.CASH, payload.reason?.trim() || null);

    try {
        await sendEmail({
            to: appointment.patient.email,
            subject: `Refund for your appointment with ${appointment.doctor.name}`,
            templateName: "paymentRefunded",
            templateData: {
                patientName: appointment.patient.name,
                doctorName: appointment.doctor.name,
                appointmentTime: formatLocalDateTime(appointment.expectedTime),
                amount: payment.amount,
                isCard: payment.method !== PaymentMethod.CASH,
                reason: payload.reason?.trim() || null,
                transactionId: payment.transactionId,
            },
        });
    } catch (error) {
        logger.error(`Couldn't send refund email for payment ${id}:`, error);
    }

    return { payment: await getPaymentById(id), appointmentCancelled: cancelAppointment };
};

/** POST /payments/:id/resend-invoice — email the invoice again. */
export const resendInvoice = async (id: string) => {
    const payment = await prisma.payment.findUnique({ where: { id }, select: { status: true } });
    if (!payment) throw new AppError(status.NOT_FOUND, "Payment not found");
    if (payment.status !== PaymentStatus.PAID) {
        throw new AppError(status.BAD_REQUEST, "Only paid payments have an invoice.");
    }
    const sent = await issueInvoice(id);
    if (!sent) throw new AppError(status.INTERNAL_SERVER_ERROR, "Couldn't send the invoice email. Try again later.");
    return null;
};
