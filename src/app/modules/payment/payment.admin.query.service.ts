/* eslint-disable @typescript-eslint/no-explicit-any */
import status from "http-status";
import { Prisma } from "../../../generated/prisma/client";
import { AppointmentStatus, PaymentMethod, PaymentStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { prisma } from "../../lib/prisma";
import { IAdminPaymentQuery } from "./payment.interface";
import { ACTIVE_APPOINTMENT, NEEDS_REFUND, listInclude, SORTABLE, checkoutSessionIdOf } from "./payment.admin.service.shared";

/** Admin payment lists, summary and details. */
/** GET /payments — every payment with its appointment, patient and doctor. */
export const getAllPayments = async (query: IAdminPaymentQuery) => {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 10, 1), 100);
    const sortBy = SORTABLE.includes(query.sortBy as any) ? (query.sortBy as (typeof SORTABLE)[number]) : "createdAt";
    const sortOrder = query.sortOrder === "asc" ? "asc" : "desc";

    const and: Prisma.PaymentWhereInput[] = [];

    const term = query.searchTerm?.trim();
    if (term) {
        const or: Prisma.PaymentWhereInput[] = [
            { appointment: { patient: { name: { contains: term, mode: "insensitive" } } } },
            { appointment: { patient: { email: { contains: term, mode: "insensitive" } } } },
            { appointment: { doctor: { name: { contains: term, mode: "insensitive" } } } },
            { appointment: { tokenCode: { contains: term, mode: "insensitive" } } },
        ];
        // Ids are UUID columns: Postgres can only match them exactly.
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term)) {
            or.push({ id: term }, { transactionId: term }, { appointmentId: term });
        }
        and.push({ OR: or });
    }

    if (query.status && Object.values(PaymentStatus).includes(query.status as PaymentStatus)) {
        and.push({ status: query.status as PaymentStatus });
    }
    if (query.method && Object.values(PaymentMethod).includes(query.method as PaymentMethod)) {
        and.push({ method: query.method as PaymentMethod });
    }
    const appointmentStatus = query["appointment.status"];
    if (appointmentStatus && Object.values(AppointmentStatus).includes(appointmentStatus as AppointmentStatus)) {
        and.push({ appointment: { status: appointmentStatus as AppointmentStatus } });
    }
    if (query.needsAttention === "true") {
        and.push(NEEDS_REFUND);
    }

    const where: Prisma.PaymentWhereInput = and.length ? { AND: and } : {};

    const [data, total] = await Promise.all([
        prisma.payment.findMany({
            where,
            include: listInclude,
            omit: { paymentGatewayData: true },
            orderBy: [
                sortBy === "paidAt" || sortBy === "refundedAt"
                    ? { [sortBy]: { sort: sortOrder, nulls: "last" } }
                    : { [sortBy]: sortOrder },
                { id: "desc" },
            ],
            skip: (page - 1) * limit,
            take: limit,
        }),
        prisma.payment.count({ where }),
    ]);

    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
};

/** GET /payments/summary — money in, money out, money due, and what needs an admin. */
export const getPaymentSummary = async () => {
    const [paid, refunded, due, needsRefund, cash] = await Promise.all([
        prisma.payment.aggregate({ where: { status: PaymentStatus.PAID }, _sum: { amount: true }, _count: true }),
        prisma.payment.aggregate({ where: { status: PaymentStatus.REFUNDED }, _sum: { amount: true }, _count: true }),
        prisma.payment.aggregate({
            where: { status: PaymentStatus.UNPAID, appointment: { status: { in: ACTIVE_APPOINTMENT } } },
            _sum: { amount: true },
            _count: true,
        }),
        prisma.payment.aggregate({ where: NEEDS_REFUND, _sum: { amount: true }, _count: true }),
        prisma.payment.aggregate({ where: { status: PaymentStatus.PAID, method: PaymentMethod.CASH }, _sum: { amount: true }, _count: true }),
    ]);

    const pick = (a: { _sum: { amount: number | null }; _count: number }) => ({ amount: a._sum.amount ?? 0, count: a._count });
    return {
        collected: pick(paid),
        refunded: pick(refunded),
        due: pick(due),
        needsRefund: pick(needsRefund),
        cash: pick(cash),
    };
};

/** GET /payments/:id — one payment with what Stripe holds for it. */
export const getPaymentById = async (id: string) => {
    const payment = await prisma.payment.findUnique({
        where: { id },
        include: {
            appointment: {
                select: {
                    ...listInclude.appointment.select,
                    sessionEnd: true,
                    tokenNumber: true,
                    createdAt: true,
                    patient: { select: { id: true, name: true, email: true, profilePhoto: true, contactNumber: true } },
                    doctor: { select: { id: true, name: true, email: true, profilePhoto: true, appointmentFee: true } },
                },
            },
        },
    });
    if (!payment) throw new AppError(status.NOT_FOUND, "Payment not found");

    const { paymentGatewayData, ...rest } = payment;
    const data = paymentGatewayData as any;
    // Keep the gateway blob out of the response; show admins only what helps them.
    const stripeInfo = data
        ? {
            flow: data.flow ?? null,
            checkoutSessionId: checkoutSessionIdOf(payment) ?? null,
            paymentIntentId: typeof data.payment_intent === "string" ? data.payment_intent : null,
            customerEmail: data.customer_details?.email ?? null,
            currency: data.currency ?? null,
            amountTotal: typeof data.amount_total === "number" ? data.amount_total / 100 : null,
            recordedBy: data.recordedBy ?? null,
            note: data.note ?? null,
        }
        : null;

    return { ...rest, stripe: stripeInfo, needsRefund: payment.status === PaymentStatus.PAID && payment.appointment.status === AppointmentStatus.CANCELED };
};
