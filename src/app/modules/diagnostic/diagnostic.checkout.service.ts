/* eslint-disable @typescript-eslint/no-explicit-any */
import status from "http-status";
import { NotificationLevel, NotificationType, PaymentMethod, PaymentStatus } from "../../../generated/prisma/enums";
import { envVars } from "../../config/env";
import { stripe } from "../../config/stripe.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { NotificationService } from "../notification/notification.service";
import { emailTestInvoice } from "./diagnostic.utils";
import { toStripeAmount, PATIENT_PAGE } from "./diagnostic.service.shared";
import { syncTestPayment, expireCheckout } from "./diagnostic.prescribing";
import { logger } from "../../lib/logger";
import { bnNum, moneyBn } from "../notification/notification.events.shared";

/** Paying for tests with Stripe: checkout, webhook fulfilment, success-page check. */
/** POST /diagnostics/my-tests/:prescriptionId/checkout — a Stripe Checkout link for this prescription's tests. */
export const createCheckout = async (user: IRequestUser, prescriptionId: string) => {
    const prescription = await prisma.prescription.findFirst({
        where: { id: prescriptionId, patient: { email: user.email } },
        include: { doctor: { select: { name: true } }, tests: { orderBy: { sortOrder: "asc" } } },
    });
    if (!prescription) {
        throw new AppError(status.NOT_FOUND, "Prescription not found");
    }

    // Recalculate from the tests right now, then read the payment that matches.
    const staleSession = await syncTestPayment(prisma, prescriptionId);
    await expireCheckout(staleSession);
    const payment = await prisma.diagnosticPayment.findUnique({ where: { prescriptionId } });

    if (!payment) {
        throw new AppError(status.BAD_REQUEST, "There's nothing to pay online for these tests");
    }
    if (payment.status === PaymentStatus.PAID) {
        throw new AppError(status.BAD_REQUEST, "These tests are already paid");
    }
    if (payment.status === PaymentStatus.REFUNDED) {
        throw new AppError(status.BAD_REQUEST, "This payment was refunded. Please contact the clinic.");
    }

    // Reuse an open checkout for the same amount instead of creating a new one each click.
    if (payment.stripeSessionId) {
        try {
            const open = await stripe.checkout.sessions.retrieve(payment.stripeSessionId);
            if (open.status === "open" && open.url && open.amount_total === toStripeAmount(payment.amount)) {
                return { paymentUrl: open.url };
            }
        } catch {
            // Fall through and create a fresh session.
        }
    }

    const doctorName = /^dr\.?\s/i.test(prescription.doctor.name) ? prescription.doctor.name : `Dr. ${prescription.doctor.name}`;
    const payable = prescription.tests.filter((t) => t.price !== null && t.price > 0);

    let session;
    try {
        session = await stripe.checkout.sessions.create({
            payment_method_types: ["card"],
            mode: "payment",
            customer_email: user.email,
            line_items: payable.map((test) => ({
                price_data: {
                    currency: "bdt",
                    product_data: { name: test.name, description: `Prescribed by ${doctorName}` },
                    unit_amount: toStripeAmount(test.price!),
                },
                quantity: 1,
            })),
            metadata: {
                kind: "DIAGNOSTIC",
                diagnosticPaymentId: payment.id,
                prescriptionId,
            },
            success_url: `${envVars.FRONTEND_URL}${PATIENT_PAGE}?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${envVars.FRONTEND_URL}${PATIENT_PAGE}?payment=cancelled`,
        });
    } catch (error) {
        const message = (error as { message?: string }).message ?? "";
        throw new AppError(status.BAD_GATEWAY, /amount/i.test(message)
            ? "Stripe can't take a payment this small. Please pay at the lab instead."
            : "Couldn't start the payment right now. Please try again.");
    }

    await prisma.diagnosticPayment.update({
        where: { id: payment.id },
        data: { stripeSessionId: session.id, paymentGatewayData: { flow: "PAY_NOW", checkoutSessionId: session.id } },
    });

    return { paymentUrl: session.url };
};

/**
 * Records a paid diagnostic checkout. Shared by the Stripe webhook and the success-page check; only
 * the first call records it, so it's safe to run twice.
 */
export const fulfillCheckout = async (session: any, eventId: string | null) => {
    const paymentId = session.metadata?.diagnosticPaymentId;
    if (!paymentId) {
        logger.error("Diagnostic checkout without a payment id");
        return { message: "Missing metadata" };
    }
    if (session.payment_status !== "paid") {
        return { message: `Payment ${session.payment_status}` };
    }

    const paidAt = new Date();
    const result = await prisma.diagnosticPayment.updateMany({
        where: { id: paymentId, status: PaymentStatus.UNPAID },
        data: {
            status: PaymentStatus.PAID,
            method: PaymentMethod.CARD,
            paidAt,
            // Record what Stripe actually charged.
            amount: typeof session.amount_total === "number" ? session.amount_total / 100 : undefined,
            stripeSessionId: session.id,
            paymentGatewayData: session,
            ...(eventId ? { stripeEventId: eventId } : {}),
        },
    });
    if (result.count === 0) {
        // Normal when the webhook and the success page both deliver the same checkout. But if the
        // tests were already settled some other way (cash, another checkout, or refunded), this card
        // payment is extra money: tell the admins so it gets refunded.
        const existing = await prisma.diagnosticPayment.findUnique({
            where: { id: paymentId },
            select: { status: true, method: true, stripeSessionId: true },
        });
        if (existing && (existing.status === PaymentStatus.REFUNDED || existing.method !== PaymentMethod.CARD || existing.stripeSessionId !== session.id)) {
            logger.error(`NEEDS REFUND: test checkout ${session.id} was paid, but payment ${paymentId} was already ${existing.status.toLowerCase()} (${existing.method ?? "no method"}).`);
            await NotificationService.notifyAdmins({
                type: NotificationType.REFUND,
                level: NotificationLevel.WARNING,
                title: "Refund needed",
                message: "A patient paid for lab tests by card that were already paid or refunded. Refund the card payment in Stripe.",
                link: "/admin/dashboard/diagnostics-management",
                bn: { title: "রিফান্ড দরকার", message: "একজন রোগী আগেই পরিশোধিত বা রিফান্ড হওয়া ল্যাব পরীক্ষার জন্য কার্ডে টাকা দিয়েছেন। Stripe-এ কার্ড পেমেন্টটি রিফান্ড করুন।" },
            });
            return { message: "Paid twice — flagged for refund" };
        }
        return { message: "Already recorded" };
    }

    const payment = await prisma.diagnosticPayment.findUnique({
        where: { id: paymentId },
        include: { patient: { select: { userId: true } }, prescription: { select: { _count: { select: { tests: true } } } } },
    });
    if (payment) {
        await NotificationService.notify({
            userId: payment.patient.userId,
            type: NotificationType.PAYMENT,
            level: NotificationLevel.SUCCESS,
            title: "Test payment received",
            message: `We received BDT ${payment.amount.toLocaleString("en-US")} for ${payment.prescription._count.tests} test(s). Show your prescription at the lab.`,
            link: PATIENT_PAGE,
            bn: {
                title: "পরীক্ষার পেমেন্ট পাওয়া গেছে",
                message: `${bnNum(payment.prescription._count.tests)}টি পরীক্ষার জন্য ${moneyBn(payment.amount)} পাওয়া গেছে। ল্যাবে প্রেসক্রিপশন দেখান।`,
            },
        });
    }
    logger.info(`Diagnostic payment ${paymentId} recorded`);
    if (payment) await emailTestInvoice(payment.prescriptionId);
    return { message: "Payment paid" };
};

/** GET /diagnostics/verify-session/:sessionId — success page fallback when the webhook is slow or not set up. */
export const verifySession = async (sessionId: string, user: IRequestUser) => {
    if (!sessionId?.startsWith("cs_")) {
        throw new AppError(status.BAD_REQUEST, "Invalid checkout session");
    }
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata?.kind !== "DIAGNOSTIC" || !session.metadata.prescriptionId) {
        throw new AppError(status.BAD_REQUEST, "This checkout isn't for diagnostic tests");
    }
    const prescription = await prisma.prescription.findFirst({
        where: { id: session.metadata.prescriptionId, patient: { email: user.email } },
        select: { id: true },
    });
    if (!prescription) {
        throw new AppError(status.NOT_FOUND, "Prescription not found");
    }

    if (session.payment_status === "paid") {
        await fulfillCheckout(session, null);
    }
    const payment = await prisma.diagnosticPayment.findUnique({
        where: { prescriptionId: prescription.id },
        select: { status: true, amount: true, paidAt: true },
    });
    return { prescriptionId: prescription.id, checkoutStatus: session.payment_status, payment };
};
