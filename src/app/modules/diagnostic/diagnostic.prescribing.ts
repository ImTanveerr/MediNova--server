 
import status from "http-status";
import { v7 as uuidv7 } from "uuid";
import { PaymentStatus } from "../../../generated/prisma/enums";
import { stripe } from "../../config/stripe.config";
import AppError from "../../errors/AppError";
import { prisma } from "../../lib/prisma";
import { IPrescribedTestInput, IResolvedPrescribedTest } from "./diagnostic.interface";
import { Db } from "./diagnostic.service.shared";
import { logger } from "../../lib/logger";

/** Tests on prescriptions (doctor): resolve picks, diff rows, keep the test payment in step. */
/**
 * Turns the doctor's picks into rows for the prescription: each test must be in the catalog and
 * active. A test that was already on this prescription may stay even if it was deactivated since.
 * When the doctor adds no note, the test's preparation (e.g. "Fasting 10–12 hours") is used.
 */
export const resolvePrescribedTests = async (
    inputs: IPrescribedTestInput[],
    keepInactiveIds: string[] = [],
): Promise<IResolvedPrescribedTest[]> => {
    if (!inputs.length) return [];

    const ids = [...new Set(inputs.map((t) => t.diagnosticTestId))];
    if (ids.length !== inputs.length) {
        throw new AppError(status.BAD_REQUEST, "Each test can only be added once");
    }

    const catalog = await prisma.diagnosticTest.findMany({ where: { id: { in: ids } } });
    const byId = new Map(catalog.map((t) => [t.id, t]));

    return inputs.map((input) => {
        const test = byId.get(input.diagnosticTestId);
        if (!test) {
            throw new AppError(status.BAD_REQUEST, "One of the selected tests no longer exists. Please pick it again.");
        }
        if (!test.isActive && !keepInactiveIds.includes(test.id)) {
            throw new AppError(status.BAD_REQUEST, `"${test.name}" is no longer offered. Please choose another test.`);
        }
        return {
            diagnosticTestId: test.id,
            name: test.name,
            price: test.price,
            notes: input.notes?.trim() || test.preparation || null,
        };
    });
};

/** Prescription rows for resolved tests, in the doctor's order. */
export const prescribedTestRows = (tests: IResolvedPrescribedTest[]) =>
    tests.map((test, index) => ({
        diagnosticTestId: test.diagnosticTestId,
        name: test.name,
        price: test.price,
        notes: test.notes,
        sortOrder: index,
    }));

type ExistingTest = { id: string; diagnosticTestId: string | null; reportUrl: string | null };

/**
 * Editing a prescription's tests: tests that stay are updated in place (keeping their id, lab
 * progress and report), new ones are created and removed ones deleted. Also returns the report
 * files of removed tests, to delete once the change is saved.
 */
export const diffTestRows = (rows: ReturnType<typeof prescribedTestRows>, previous: ExistingTest[]) => {
    const byTest = new Map(previous.filter((p) => p.diagnosticTestId).map((p) => [p.diagnosticTestId, p]));
    const update: { where: { id: string }; data: { name: string; price: number; notes: string | null; sortOrder: number } }[] = [];
    const create: typeof rows = [];
    const keptRowIds = new Set<string>();

    for (const row of rows) {
        const old = byTest.get(row.diagnosticTestId);
        if (old) {
            keptRowIds.add(old.id);
            update.push({ where: { id: old.id }, data: { name: row.name, price: row.price, notes: row.notes, sortOrder: row.sortOrder } });
        } else {
            create.push(row);
        }
    }
    const removed = previous.filter((p) => !keptRowIds.has(p.id));
    return {
        nested: { deleteMany: { id: { in: removed.map((r) => r.id) } }, update, create },
        orphanedReports: removed.map((r) => r.reportUrl).filter((url): url is string => !!url),
    };
};

/**
 * Keeps the prescription's test payment in step with its tests: creates or updates the unpaid
 * amount, or removes the unpaid payment when no payable tests are left. Never touches a paid one.
 * Returns the Stripe session to close if the amount changed while a checkout was open.
 */
export const syncTestPayment = async (db: Db, prescriptionId: string): Promise<string | null> => {
    const prescription = await db.prescription.findUniqueOrThrow({
        where: { id: prescriptionId },
        select: { patientId: true, tests: { select: { price: true } }, diagnosticPayment: true },
    });
    const payment = prescription.diagnosticPayment;
    if (payment && payment.status !== PaymentStatus.UNPAID) return null;

    const amount = Math.round(prescription.tests.reduce((sum, t) => sum + (t.price ?? 0), 0) * 100) / 100;

    if (amount <= 0) {
        if (payment) await db.diagnosticPayment.delete({ where: { id: payment.id } });
        return payment?.stripeSessionId ?? null;
    }
    if (!payment) {
        await db.diagnosticPayment.create({
            data: { prescriptionId, patientId: prescription.patientId, amount, transactionId: uuidv7() },
        });
        return null;
    }
    if (payment.amount !== amount) {
        await db.diagnosticPayment.update({ where: { id: payment.id }, data: { amount, stripeSessionId: null } });
        return payment.stripeSessionId;
    }
    return null;
};

/** Best effort: closes an outdated checkout so the patient can't pay an old total. */
export const expireCheckout = async (sessionId: string | null) => {
    if (!sessionId) return;
    try {
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        if (session.status === "open") await stripe.checkout.sessions.expire(sessionId);
    } catch (error) {
        logger.error(`Couldn't close checkout ${sessionId}:`, (error as Error).message);
    }
};

/** True when the doctor's new list is the same set of tests as before. */
export const sameTests = (before: { diagnosticTestId: string | null; name: string }[], after: IResolvedPrescribedTest[]) => {
    const keyOf = (t: { diagnosticTestId: string | null; name: string }) => t.diagnosticTestId ?? `name:${t.name.toLowerCase()}`;
    const a = before.map(keyOf).sort().join("|");
    const b = after.map(keyOf).sort().join("|");
    return a === b;
};
