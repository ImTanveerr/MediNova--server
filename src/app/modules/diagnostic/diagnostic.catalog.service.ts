 
import status from "http-status";
import { Prisma } from "../../../generated/prisma/client";
import { PaymentStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { IDiagnosticTestPayload } from "./diagnostic.interface";
import { syncTestPayment } from "./diagnostic.prescribing";

/** The test catalog (admin): list, create, update, delete. */
/**
 * GET /diagnostics/tests — the catalog. Doctors and patients only see active tests; admins see all,
 * with how many prescriptions use each one. Optional ?searchTerm= and ?category=.
 */
export const getTests = async (user: IRequestUser, query: { searchTerm?: string; category?: string; isActive?: string }) => {
    const isAdmin = user.role === "ADMIN" || user.role === "SUPER_ADMIN";
    const searchTerm = query.searchTerm?.trim();

    const where: Prisma.DiagnosticTestWhereInput = {
        ...(isAdmin
            ? query.isActive === "true" ? { isActive: true } : query.isActive === "false" ? { isActive: false } : {}
            : { isActive: true }),
        ...(query.category ? { category: { equals: query.category, mode: "insensitive" } } : {}),
        ...(searchTerm
            ? {
                OR: [
                    { name: { contains: searchTerm, mode: "insensitive" } },
                    { category: { contains: searchTerm, mode: "insensitive" } },
                ],
            }
            : {}),
    };

    return prisma.diagnosticTest.findMany({
        where,
        orderBy: [{ category: "asc" }, { name: "asc" }],
        ...(isAdmin ? { include: { _count: { select: { prescriptionTests: true } } } } : {}),
    });
};

/** Test names are unique regardless of case ("cbc" and "CBC" are the same test). */
export const assertNameFree = async (name: string, exceptId?: string) => {
    const clash = await prisma.diagnosticTest.findFirst({
        where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
        select: { id: true },
    });
    if (clash) {
        throw new AppError(status.CONFLICT, `A test named "${name}" already exists`);
    }
};

/** Json columns need Prisma.DbNull (not null) to be cleared. */
const toTestData = <T extends Partial<IDiagnosticTestPayload>>({ parameters, ...rest }: T) => ({
    ...rest,
    ...(parameters === undefined ? {} : { parameters: parameters?.length ? (parameters as unknown as Prisma.InputJsonValue) : Prisma.DbNull }),
});

export const createTest = async (payload: IDiagnosticTestPayload) => {
    await assertNameFree(payload.name);
    return prisma.diagnosticTest.create({ data: toTestData(payload) });
};

/**
 * Price changes apply to new prescriptions and to tests not paid for yet (unpaid totals are
 * recalculated), never to what a patient has already paid.
 */
export const updateTest = async (id: string, payload: Partial<IDiagnosticTestPayload>) => {
    const existing = await prisma.diagnosticTest.findUnique({ where: { id } });
    if (!existing) {
        throw new AppError(status.NOT_FOUND, "Test not found");
    }
    if (payload.name && payload.name.toLowerCase() !== existing.name.toLowerCase()) {
        await assertNameFree(payload.name, id);
    }

    return prisma.$transaction(async (tx) => {
        const updated = await tx.diagnosticTest.update({ where: { id }, data: toTestData(payload) });

        if (payload.price !== undefined && payload.price !== existing.price) {
            // Unpaid prescriptions that include this test now charge the new price.
            const unpaid = await tx.prescriptionTest.findMany({
                where: {
                    diagnosticTestId: id,
                    prescription: { OR: [{ diagnosticPayment: null }, { diagnosticPayment: { status: PaymentStatus.UNPAID } }] },
                },
                select: { id: true, prescriptionId: true },
            });
            if (unpaid.length) {
                await tx.prescriptionTest.updateMany({ where: { id: { in: unpaid.map((t) => t.id) } }, data: { price: payload.price } });
                for (const prescriptionId of new Set(unpaid.map((t) => t.prescriptionId))) {
                    await syncTestPayment(tx, prescriptionId);
                }
            }
        }
        return updated;
    });
};

/** Tests already on prescriptions can't be deleted (that would rewrite medical records); deactivate them instead. */
export const deleteTest = async (id: string) => {
    const test = await prisma.diagnosticTest.findUnique({
        where: { id },
        include: { _count: { select: { prescriptionTests: true } } },
    });
    if (!test) {
        throw new AppError(status.NOT_FOUND, "Test not found");
    }
    if (test._count.prescriptionTests > 0) {
        throw new AppError(
            status.CONFLICT,
            `"${test.name}" is on ${test._count.prescriptionTests} prescription(s), so it can't be deleted. Deactivate it instead.`,
        );
    }
    await prisma.diagnosticTest.delete({ where: { id } });
    return null;
};
