import status from "http-status";
import { uploadPdfToCloudinary } from "../../config/cloudinary.config";
import { envVars } from "../../config/env";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { formatLocalDateTime } from "../../utils/clinicTime";
import { sendEmail } from "../../integrations/email";
import { fmtDate } from "../../integrations/pdfDocument";
import { onPrescriptionIssued } from "../notification/notification.events";
import { ICreatePrescriptionPayload } from "./prescription.interface";
import { DiagnosticService } from "../diagnostic/diagnostic.service";
import { buildPrescriptionPdf, PRESCRIPTION_DESIGN, prescriptionSummaryText } from "./prescription.utils";
import { medicineRow } from "./prescription.service.shared";
import { logger } from "../../lib/logger";

/** Writing a prescription (doctor). */
export const givePrescription = async (user : IRequestUser, payload : ICreatePrescriptionPayload) => {
    const doctorData = await prisma.doctor.findUniqueOrThrow({
        where: {
            email: user?.email
        },
    });

    const appointmentData = await prisma.appointment.findUniqueOrThrow({
        where: {
            id: payload.appointmentId
        },
        include: {
            patient: true,
            doctor: {
                include: {
                    specialties: { include: { specialty: { select: { title: true } } } },
                },
            },
        }
    });

    if(appointmentData.doctorId !== doctorData.id){
        throw new AppError(status.BAD_REQUEST, "You can only give prescription for your own appointments");
    }

    const isAlreadyPrescribed = await prisma.prescription.findFirst({
        where: {
            appointmentId : payload.appointmentId
        }
    });

    if (isAlreadyPrescribed) {
        throw new AppError(status.BAD_REQUEST, "You have already given prescription for this appointment. You can update the prescription instead.");
    }

    const followUpDate = new Date(payload.followUpDate);

    // Tests come from the catalog: copy in each test's name and current price.
    const tests = await DiagnosticService.resolvePrescribedTests(payload.tests);
   

   const result = await prisma.$transaction(async (tx) => {
       const result = await tx.prescription.create({
           data: {
               appointmentId: payload.appointmentId,
               instructions: payload.instructions ?? null,
               followUpDate,
               doctorId: appointmentData.doctorId,
               patientId: appointmentData.patientId,
               medicines: { create: payload.medicines.map(medicineRow) },
               tests: { create: DiagnosticService.prescribedTestRows(tests) },
           }
       });

       // The patient pays for the tests from their Diagnostic tests page.
       await DiagnosticService.syncTestPayment(tx, result.id);

       const pdfBuffer = await buildPrescriptionPdf(result.id, { db: tx });

       const fileName = `Prescription-${result.id}.pdf`;
       const uploadedFile = await uploadPdfToCloudinary(pdfBuffer, "prescriptions", `prescription-${PRESCRIPTION_DESIGN}-${result.id}`);
       const pdfUrl = uploadedFile.secure_url;

       const updatedPrescription = await tx.prescription.update({
           where: {
               id: result.id
           },
           data: {
               pdfUrl
           }
       });

       return { updatedPrescription, pdfBuffer, fileName };
   }, {
    maxWait : 15000,
    timeout: 20000,
   });

   // Email only after the prescription is committed, so a slow mail server can't roll it back.
   {
       const { pdfBuffer, fileName } = result;
       try {
        const patient = appointmentData.patient;
        const doctor = appointmentData.doctor;

           await sendEmail({
               to: patient.email,
               subject: `You have received a new prescription from Dr. ${doctor.name}`,
               templateName: "prescription",
               templateData: {
                    doctorName: doctor.name,
                    patientName: patient.name,
                    specialization: doctor.specialties.map((s) => s.specialty.title).join(", ") || doctor.designation,
                    appointmentDate: formatLocalDateTime(appointmentData.expectedTime),
                    issuedDate: fmtDate(new Date()),
                    prescriptionId: result.updatedPrescription.id,
                    instructions: prescriptionSummaryText({ medicines: payload.medicines, tests, advice: payload.instructions }),
                    followUpDate: fmtDate(followUpDate),
                    // Cloudinary blocks direct PDF links on this account, so link to the app's viewer.
                    pdfUrl: `${envVars.FRONTEND_URL}/api/prescriptions/${result.updatedPrescription.id}`
               },
               attachments:[
                {
                    filename: fileName,
                    content: pdfBuffer,
                    contentType: 'application/pdf'
                }
               ]
           })
       } catch (error) {
            logger.error("Failed to send the prescription email", error);
       }
   }

    await onPrescriptionIssued(result.updatedPrescription.id, false);
    return result.updatedPrescription;
  
};
