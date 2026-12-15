 
import { Prisma } from "../../../generated/prisma/client";
import { AppointmentStatus, PaymentStatus } from "../../../generated/prisma/enums";

export const ACTIVE_APPOINTMENT: AppointmentStatus[] = [AppointmentStatus.SCHEDULED, AppointmentStatus.INPROGRESS];

/** Paid, not refunded, but the appointment was cancelled: the patient is owed money. */
export const NEEDS_REFUND: Prisma.PaymentWhereInput = {
    status: PaymentStatus.PAID,
    appointment: { status: AppointmentStatus.CANCELED },
};

export const listInclude = {
    appointment: {
        select: {
            id: true,
            status: true,
            paymentStatus: true,
            expectedTime: true,
            sessionStart: true,
            tokenCode: true,
            patient: { select: { id: true, name: true, email: true, profilePhoto: true } },
            doctor: { select: { id: true, name: true, email: true, profilePhoto: true } },
        },
    },
} satisfies Prisma.PaymentInclude;

export const SORTABLE = ["createdAt", "paidAt", "amount", "refundedAt"] as const;

export type Gateway = { flow?: string; checkoutSessionId?: string; id?: string; payment_intent?: string | null } | null;
export const gatewayOf = (payment: { paymentGatewayData: unknown }) => payment.paymentGatewayData as Gateway;

/** The Checkout session id: stored when checkout starts, or the session object itself once paid. */
export const checkoutSessionIdOf = (payment: { paymentGatewayData: unknown }) => {
    const data = gatewayOf(payment);
    return data?.checkoutSessionId ?? (data?.id?.startsWith("cs_") ? data.id : undefined);
};
