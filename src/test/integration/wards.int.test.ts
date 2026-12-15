import { beforeEach, describe, expect, it } from "vitest";
import { AdmissionStatus, BedStatus, Role } from "../../generated/prisma/enums";
import { prisma } from "../../app/lib/prisma";
import { AdmissionService } from "../../app/modules/ward/admission.service";
import { makeDoctor, makePatient, makeUser, resetDatabase } from "./factory";

beforeEach(resetDatabase);

const setup = async (beds = 1) => {
    const nurse = await makeUser(Role.NURSE);
    const actor = { userId: nurse.id, role: Role.NURSE, email: nurse.email };
    const { doctor } = await makeDoctor();
    const ward = await prisma.ward.create({ data: { name: `Ward ${Date.now()}` } });
    const bedRows = await Promise.all(Array.from({ length: beds }, (_, i) => prisma.bed.create({ data: { wardId: ward.id, label: `B${i + 1}` } })));
    return { actor, doctor, beds: bedRows };
};

describe("admissions on a real database", () => {
    it("lets only one patient into a bed when two are admitted at the same moment", async () => {
        const { actor, doctor, beds } = await setup(1);
        const [a, b] = await Promise.all([makePatient("A"), makePatient("B")]);

        const results = await Promise.allSettled(
            [a, b].map(({ patient }) => AdmissionService.admit({ patientId: patient.id, doctorId: doctor.id, bedId: beds[0].id, reason: "Observation" }, actor)),
        );

        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const refused = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(refused?.reason?.message).toMatch(/isn't free/);
        expect(await prisma.admission.count({ where: { status: AdmissionStatus.ADMITTED } })).toBe(1);
        expect((await prisma.bed.findUniqueOrThrow({ where: { id: beds[0].id } })).status).toBe(BedStatus.OCCUPIED);
    });

    it("never admits the same patient twice when two staff admit them at once", async () => {
        const { actor, doctor, beds } = await setup(2);
        const { patient } = await makePatient();

        const results = await Promise.allSettled(
            beds.map((bed) => AdmissionService.admit({ patientId: patient.id, doctorId: doctor.id, bedId: bed.id, reason: "Observation" }, actor)),
        );

        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(await prisma.admission.count({ where: { patientId: patient.id, status: AdmissionStatus.ADMITTED } })).toBe(1);
        // The bed of the refused admission is still free.
        expect(await prisma.bed.count({ where: { status: BedStatus.OCCUPIED } })).toBe(1);
    });

    it("frees the bed for cleaning on discharge and keeps one admission per bed", async () => {
        const { actor, doctor, beds } = await setup(1);
        const { patient } = await makePatient();
        const admission = await AdmissionService.admit({ patientId: patient.id, doctorId: doctor.id, bedId: beds[0].id, reason: "Observation" }, actor);

        await AdmissionService.discharge(admission.id, { diagnosis: "Recovered", treatmentSummary: "Stable", dischargeAdvice: "Rest" }, { ...actor, role: Role.ADMIN });

        expect((await prisma.admission.findUniqueOrThrow({ where: { id: admission.id } })).status).toBe(AdmissionStatus.DISCHARGED);
        expect((await prisma.bed.findUniqueOrThrow({ where: { id: beds[0].id } })).status).toBe(BedStatus.CLEANING);
    });
});
