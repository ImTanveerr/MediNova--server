 
import { readResults } from "./diagnostic.results";
import { Prisma } from "../../../generated/prisma/client";
import { PaymentStatus } from "../../../generated/prisma/enums";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";

/** Patient view of their prescribed tests, grouped by prescription. */
export const orderInclude = {
    doctor: { select: { name: true, designation: true, profilePhoto: true } },
    appointment: { select: { expectedTime: true, tokenCode: true } },
    tests: {
        orderBy: { sortOrder: "asc" as const },
        select: {
            id: true, name: true, notes: true, price: true,
            status: true, sampleCollectedAt: true, reportReadyAt: true, reportName: true, reportUrl: true,
            results: true, resultsEnteredAt: true,
            diagnosticTest: { select: { category: true, description: true, preparation: true, parameters: true } },
        },
    },
    diagnosticPayment: {
        select: {
            id: true, amount: true, status: true, method: true, paidAt: true, transactionId: true, updatedAt: true,
            createdAt: true, refundedAt: true, refundReason: true,
        },
    },
} satisfies Prisma.PrescriptionInclude;

type OrderRow = Prisma.PrescriptionGetPayload<{ include: typeof orderInclude }>;

export const toOrder = (p: OrderRow) => {
    const priced = p.tests.filter((t) => t.price !== null);
    const total = Math.round(priced.reduce((sum, t) => sum + (t.price ?? 0), 0) * 100) / 100;
    return {
        prescriptionId: p.id,
        prescribedAt: p.createdAt,
        doctor: p.doctor,
        appointment: p.appointment,
        tests: p.tests.map((t) => ({
            id: t.id,
            name: t.name,
            notes: t.notes,
            price: t.price,
            category: t.diagnosticTest?.category ?? null,
            description: t.diagnosticTest?.description ?? null,
            status: t.status,
            sampleCollectedAt: t.sampleCollectedAt,
            reportReadyAt: t.reportReadyAt,
            // The report itself is opened through a short-lived link (see getReportViewUrl).
            hasReport: !!t.reportUrl,
            reportName: t.reportName,
            // Values entered by the lab, each with its normal range and LOW / NORMAL / HIGH flag.
            results: readResults(t.results),
            // What the lab measures for this test (from the catalog), to pre-fill result entry.
            parameters: Array.isArray(t.diagnosticTest?.parameters) ? t.diagnosticTest.parameters : null,
            resultsEnteredAt: t.resultsEnteredAt,
        })),
        total,
        // Older prescriptions may contain free-text tests without a price: those are paid at the lab.
        unpricedCount: p.tests.length - priced.length,
        payment: p.diagnosticPayment,
        status: p.diagnosticPayment?.status ?? (total > 0 ? PaymentStatus.UNPAID : null),
    };
};

/** GET /diagnostics/my-tests — the patient's prescribed tests, grouped by prescription, newest first. */
export const getMyTests = async (user: IRequestUser) => {
    const prescriptions = await prisma.prescription.findMany({
        where: { patient: { email: user.email }, tests: { some: {} } },
        orderBy: { createdAt: "desc" },
        include: orderInclude,
    });
    return prescriptions.map(toOrder);
};
