import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../lib/prisma";
import { documentNumber } from "../../integrations/pdfDocument";
import { generatePrescriptionPDF } from "./prescription.pdf.draw";

/** Loads a prescription from the database and renders its PDF. */
interface PrescriptionOverrides {
    /** The transaction the prescription is being written in, so uncommitted changes are visible. */
    db?: Prisma.TransactionClient;
    revisedAt?: Date;
}

/** Loads a prescription with its doctor, patient, visit, medicines and tests, and renders the PDF. */
export const buildPrescriptionPdf = async (prescriptionId: string, overrides: PrescriptionOverrides = {}) => {
    const db = overrides.db ?? prisma;
    const prescription = await db.prescription.findUniqueOrThrow({
        where: { id: prescriptionId },
        include: {
            appointment: {
                select: { expectedTime: true, tokenCode: true, familyMember: { select: { name: true, gender: true, dateOfBirth: true } } },
            },
            patient: { include: { patientHealthData: true } },
            doctor: { include: { specialties: { include: { specialty: { select: { title: true } } } } } },
            medicines: { orderBy: { sortOrder: "asc" } },
            tests: { orderBy: { sortOrder: "asc" } },
        },
    });
    const { doctor, patient, appointment } = prescription;
    // A visit for a family member: print their name, age and sex, never the account holder's health data.
    const member = appointment.familyMember;
    const health = member ? null : patient.patientHealthData;

    return generatePrescriptionPDF({
        prescriptionNumber: documentNumber("RX", prescription.createdAt, prescription.id),
        issuedAt: prescription.createdAt,
        revisedAt: overrides.revisedAt ?? null,
        doctor: {
            name: doctor.name,
            qualification: doctor.qualification,
            designation: doctor.designation,
            specialties: doctor.specialties.map((s) => s.specialty.title),
            registrationNumber: doctor.registrationNumber,
            workplace: doctor.currentWorkingPlace,
        },
        patient: {
            id: patient.id,
            name: member ? member.name : patient.name,
            phone: patient.contactNumber,
            gender: member ? member.gender : health?.gender,
            dateOfBirth: member ? member.dateOfBirth : health?.dateOfBirth,
            bloodGroup: health?.bloodGroup,
            height: health?.height,
            weight: health?.weight,
            hasAllergies: health?.hasAllergies,
            hasDiabetes: health?.hasDiabetes,
            smokingStatus: health?.smokingStatus,
            pregnancyStatus: health?.pregnancyStatus,
        },
        visit: { expectedTime: appointment.expectedTime, tokenCode: appointment.tokenCode },
        medicines: prescription.medicines,
        tests: prescription.tests,
        advice: prescription.instructions,
        followUpDate: prescription.followUpDate,
    });
};
