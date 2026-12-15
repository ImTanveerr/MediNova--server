import status from "http-status";
import { Role } from "../../../generated/prisma/enums";
import { deleteFileFromCloudinary, getSignedPdfViewUrl, parseCloudinaryUrl, uploadPdfToCloudinary } from "../../config/cloudinary.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { buildPrescriptionPdf, PRESCRIPTION_DESIGN } from "./prescription.utils";

/** Signed link to view a prescription PDF. */
/**
 * A short-lived link that opens the prescription PDF (stored on Cloudinary) in the browser.
 * Allowed: the patient it was written for, the doctor who wrote it, and admins.
 */
export const getPrescriptionViewUrl = async (user: IRequestUser, prescriptionId: string) => {
    const prescription = await prisma.prescription.findUnique({
        where: { id: prescriptionId },
        include: { patient: { select: { email: true } }, doctor: { select: { email: true } } },
    });

    const isAdmin = user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN;
    const isOwner = prescription && (prescription.patient.email === user.email || prescription.doctor.email === user.email);
    if (!prescription || (!isAdmin && !isOwner)) {
        throw new AppError(status.NOT_FOUND, "Prescription not found");
    }

    // Rebuild PDFs made with an older design (or missing) before showing them.
    let pdfUrl = prescription.pdfUrl;
    if (!pdfUrl || !parseCloudinaryUrl(pdfUrl) || !pdfUrl.includes(`/prescription-${PRESCRIPTION_DESIGN}-`)) {
        const pdf = await buildPrescriptionPdf(prescription.id);
        const uploaded = await uploadPdfToCloudinary(pdf, "prescriptions", `prescription-${PRESCRIPTION_DESIGN}-${prescription.id}`);
        await prisma.prescription.update({ where: { id: prescription.id }, data: { pdfUrl: uploaded.secure_url } });
        if (pdfUrl && parseCloudinaryUrl(pdfUrl)) await deleteFileFromCloudinary(pdfUrl).catch(() => undefined);
        pdfUrl = uploaded.secure_url;
    }

    const url = getSignedPdfViewUrl(pdfUrl);
    if (!url) {
        throw new AppError(status.NOT_FOUND, "This prescription has no PDF");
    }
    return { url };
};
