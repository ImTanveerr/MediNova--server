import status from "http-status";
import { deleteFileFromCloudinary, uploadPdfToCloudinary } from "../../config/cloudinary.config";
import { envVars } from "../../config/env";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { formatLocalDateTime } from "../../utils/clinicTime";
import { sendEmail } from "../../integrations/email";
import { fmtDate } from "../../integrations/pdfDocument";
import { onPrescriptionIssued } from "../notification/notification.events";
import { IUpdatePrescriptionPayload } from "./prescription.interface";
import { DiagnosticService } from "../diagnostic/diagnostic.service";
import { buildPrescriptionPdf, PRESCRIPTION_DESIGN, prescriptionSummaryText } from "./prescription.utils";
import { medicineRow } from "./prescription.service.shared";
import { logger } from "../../lib/logger";

/** Editing and deleting a prescription. */
export const updatePrescription = async (user: IRequestUser, prescriptionId: string, payload: IUpdatePrescriptionPayload) => {
    // Verify user exists
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    // Fetch current prescription data
    const prescriptionData = await prisma.prescription.findUniqueOrThrow({
        where: {
            id: prescriptionId
        },
        include: {
            doctor: true,
            patient: true,
            appointment: true,
            tests: true,
            diagnosticPayment: { select: { status: true } },
        }
    });

    // Verify the user is the doctor for this prescription
    if (!(user?.email === prescriptionData.doctor.email)) {
        throw new AppError(status.BAD_REQUEST, "This is not your prescription!")
    }

    let testRows: ReturnType<typeof DiagnosticService.diffTestRows>["nested"] | undefined;
    let orphanedReports: string[] = [];
    if (payload.tests) {
        const keptIds = prescriptionData.tests.map((t) => t.diagnosticTestId).filter((id): id is string => !!id);
        const tests = await DiagnosticService.resolvePrescribedTests(payload.tests, keptIds);

        if (prescriptionData.diagnosticPayment && prescriptionData.diagnosticPayment.status !== "UNPAID") {
            // Paid tests can't be swapped, and keep the price the patient paid (notes may still change).
            if (!DiagnosticService.sameTests(prescriptionData.tests, tests)) {
                throw new AppError(status.BAD_REQUEST, "The patient has already paid for these tests, so the test list can't be changed. You can still edit the notes.");
            }
            const paidPrice = new Map(prescriptionData.tests.map((t) => [t.diagnosticTestId, t.price]));
            for (const test of tests) test.price = paidPrice.get(test.diagnosticTestId) ?? test.price;
        }
        // Tests that stay are updated in place, keeping their lab progress and report.
        ({ nested: testRows, orphanedReports } = DiagnosticService.diffTestRows(DiagnosticService.prescribedTestRows(tests), prescriptionData.tests));
    }

    const followUpDate = payload.followUpDate ? new Date(payload.followUpDate) : prescriptionData.followUpDate;

    // Save the changes, rebuild the PDF from what was saved, and store it, all or nothing.
    const { result, pdfBuffer, staleCheckout } = await prisma.$transaction(async (tx) => {
        await tx.prescription.update({
            where: { id: prescriptionId },
            data: {
                followUpDate,
                ...(payload.instructions !== undefined ? { instructions: payload.instructions } : {}),
                ...(payload.medicines ? { medicines: { deleteMany: {}, create: payload.medicines.map(medicineRow) } } : {}),
                ...(testRows ? { tests: testRows } : {}),
            },
        });

        // Unpaid test totals follow the new list (a paid payment is never changed).
        const staleCheckout = testRows ? await DiagnosticService.syncTestPayment(tx, prescriptionId) : null;

        const remaining = await tx.prescription.findUniqueOrThrow({
            where: { id: prescriptionId },
            select: { instructions: true, _count: { select: { medicines: true, tests: true } } },
        });
        if (!remaining.instructions && remaining._count.medicines === 0 && remaining._count.tests === 0) {
            throw new AppError(status.BAD_REQUEST, "Add at least one medicine, test or advice");
        }

        const pdfBuffer = await buildPrescriptionPdf(prescriptionId, { db: tx, revisedAt: new Date() });
        const uploadedFile = await uploadPdfToCloudinary(pdfBuffer, "prescriptions", `prescription-${PRESCRIPTION_DESIGN}-${prescriptionId}`);

        const result = await tx.prescription.update({
            where: { id: prescriptionId },
            data: { pdfUrl: uploadedFile.secure_url },
            include: {
                patient: true,
                doctor: true,
                appointment: true,
                medicines: { orderBy: { sortOrder: "asc" } },
                tests: { orderBy: { sortOrder: "asc" } },
            },
        });
        return { result, pdfBuffer, staleCheckout };
    }, { maxWait: 15000, timeout: 20000 });

    // The total changed while the patient had a checkout open: close it so they pay the new amount.
    await DiagnosticService.expireCheckout(staleCheckout);

    // Reports of tests the doctor removed.
    for (const reportUrl of orphanedReports) {
        await deleteFileFromCloudinary(reportUrl).catch(() => undefined);
    }

    // The old PDF is no longer referenced.
    if (prescriptionData.pdfUrl && prescriptionData.pdfUrl !== result.pdfUrl) {
        await deleteFileFromCloudinary(prescriptionData.pdfUrl).catch((deleteError) =>
            logger.error("Failed to delete old PDF from Cloudinary:", deleteError));
    }

    // Step 5: Send updated prescription email to patient
    try {
        await sendEmail({
            to: result.patient.email,
            subject: `Your Prescription has been Updated by ${result.doctor.name}`,
            templateName: "prescription",
            templateData: {
                patientName: result.patient.name,
                doctorName: result.doctor.name,
                specialization: result.doctor.designation,
                prescriptionId: result.id,
                appointmentDate: formatLocalDateTime(result.appointment.expectedTime),
                issuedDate: fmtDate(result.createdAt),
                followUpDate: fmtDate(result.followUpDate),
                instructions: prescriptionSummaryText({ medicines: result.medicines, tests: result.tests, advice: result.instructions }),
                pdfUrl: `${envVars.FRONTEND_URL}/api/prescriptions/${result.id}`
            },
            attachments: [
                {
                    filename: `Prescription-${result.id}.pdf`,
                    content: pdfBuffer,
                    contentType: "application/pdf"
                }
            ]
        });
    } catch (emailError) {
        // Log email error but don't fail the prescription update
        logger.error("Failed to send updated prescription email:", emailError);
    }

    await onPrescriptionIssued(result.id, true);
    return result;
};

export const deletePrescription = async (user: IRequestUser, prescriptionId: string): Promise<void> => {
    // Verify user exists
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    // Fetch prescription data
    const prescriptionData = await prisma.prescription.findUniqueOrThrow({
        where: {
            id: prescriptionId
        },
        include: {
            doctor: true
        }
    });

    // Verify the user is the doctor for this prescription
    if (!(user?.email === prescriptionData.doctor.email)) {
        throw new AppError(status.BAD_REQUEST, "This is not your prescription!")
    }

    // Delete PDF from Cloudinary if it exists
    if (prescriptionData.pdfUrl) {
        try {
            await deleteFileFromCloudinary(prescriptionData.pdfUrl);
        } catch (deleteError) {
            // Log but don't fail - still delete from database
            logger.error("Failed to delete PDF from Cloudinary:", deleteError);
        }
    }

    // Delete prescription from database
    await prisma.prescription.delete({
        where: {
            id: prescriptionId
        }
    });
}
