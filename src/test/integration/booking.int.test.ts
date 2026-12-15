import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../app/lib/prisma";
import { bookPayLaterSerial } from "../../app/modules/appointment/appointment.service";
import { futureSession, makeDoctor, makePatient, resetDatabase } from "./factory";

beforeEach(resetDatabase);

describe("booking serials on a real database", () => {
    it("gives every patient a different serial when they book at the same moment", async () => {
        const { doctor } = await makeDoctor();
        const session = futureSession(10);
        const patients = await Promise.all(Array.from({ length: 8 }, (_, i) => makePatient(`Patient ${i}`)));

        const results = await Promise.allSettled(patients.map(({ patient }) => bookPayLaterSerial(patient.id, doctor, session, null)));

        const booked = results.filter((r) => r.status === "fulfilled");
        expect(results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason?.message))).toEqual([]);
        expect(booked).toHaveLength(8);
        const serials = await prisma.appointment.findMany({ where: { doctorId: doctor.id }, select: { tokenNumber: true } });
        expect(new Set(serials.map((s) => s.tokenNumber)).size).toBe(8);
        expect(await prisma.payment.count()).toBe(8);
    });

    it("never books more patients than the session holds", async () => {
        const { doctor } = await makeDoctor();
        const session = futureSession(3);
        const patients = await Promise.all(Array.from({ length: 6 }, (_, i) => makePatient(`Patient ${i}`)));

        const results = await Promise.allSettled(patients.map(({ patient }) => bookPayLaterSerial(patient.id, doctor, session, null)));

        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
        const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(refused.every((r) => /fully booked/i.test(r.reason?.message))).toBe(true);
        const serials = await prisma.appointment.findMany({ where: { doctorId: doctor.id }, select: { tokenNumber: true }, orderBy: { tokenNumber: "asc" } });
        expect(serials.map((s) => s.tokenNumber)).toEqual([1, 2, 3]);
        // A refused booking leaves nothing behind (no orphan payment).
        expect(await prisma.payment.count()).toBe(3);
    });
});
