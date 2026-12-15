 
import { Prisma } from "../../../generated/prisma/client";
import { PaymentStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { orderInclude, toOrder } from "./diagnostic.orders.service";

/** Admin: every prescription with tests (orders). */
/** GET /diagnostics/orders — every prescription with tests, newest first. ?status=PAID|UNPAID, ?searchTerm= patient/doctor/test. */
export const getOrders = async (query: { status?: string; searchTerm?: string }) => {
    const searchTerm = query.searchTerm?.trim();
    const statusFilter: Prisma.PrescriptionWhereInput =
        query.status === "PAID" ? { diagnosticPayment: { status: PaymentStatus.PAID } }
            : query.status === "UNPAID" ? { diagnosticPayment: { status: PaymentStatus.UNPAID } }
                : query.status === "REFUNDED" ? { diagnosticPayment: { status: PaymentStatus.REFUNDED } }
                    // The lab's to-do list: paid tests still waiting for a report.
                    : query.status === "AWAITING_REPORT"
                        ? { diagnosticPayment: { status: PaymentStatus.PAID }, tests: { some: { status: { not: "REPORT_READY" } } } }
                        : {};

    const prescriptions = await prisma.prescription.findMany({
        where: {
            tests: { some: {} },
            ...statusFilter,
            ...(searchTerm
                ? {
                    OR: [
                        { patient: { name: { contains: searchTerm, mode: "insensitive" } } },
                        { patient: { email: { contains: searchTerm, mode: "insensitive" } } },
                        { doctor: { name: { contains: searchTerm, mode: "insensitive" } } },
                        { tests: { some: { name: { contains: searchTerm, mode: "insensitive" } } } },
                    ],
                }
                : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { ...orderInclude, patient: { select: { name: true, email: true, contactNumber: true } } },
    });

    const orders = prescriptions.map((p) => ({ ...toOrder(p), patient: p.patient }));
    const sum = (list: typeof orders) => Math.round(list.reduce((total, o) => total + o.total, 0) * 100) / 100;
    const paid = orders.filter((o) => o.status === PaymentStatus.PAID);
    const unpaid = orders.filter((o) => o.status === PaymentStatus.UNPAID);

    return {
        orders,
        summary: {
            paid: { count: paid.length, amount: Math.round(paid.reduce((t, o) => t + (o.payment?.amount ?? o.total), 0) * 100) / 100 },
            unpaid: { count: unpaid.length, amount: sum(unpaid) },
        },
    };
};
