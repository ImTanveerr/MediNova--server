import status from "http-status";
import { AdmissionStatus, BedStatus, NotificationLevel, NotificationType, Role } from "../../../generated/prisma/enums";
import { getSignedPdfViewUrl, uploadPdfToCloudinary } from "../../config/cloudinary.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { logger } from "../../lib/logger";
import { prisma } from "../../lib/prisma";
import { dateKeyToDbDate } from "../../utils/clinicTime";
import { isHospitalStaff } from "../../utils/roles";
import { dr, safely, drBn } from "../notification/notification.events.shared";
import { NotificationService } from "../notification/notification.service";
import { buildDischargeSummaryPdf } from "./admission.pdf";

const PATIENT_PAGE = "/dashboard/my-admissions";
const DOCTOR_PAGE = "/doctor/dashboard/inpatients";

const DETAIL_INCLUDE = {
    patient: { select: { id: true, name: true, email: true, contactNumber: true, userId: true } },
    doctor: { select: { id: true, name: true, email: true, designation: true, qualification: true, userId: true } },
    bed: { select: { id: true, label: true, ward: { select: { id: true, name: true, dailyRate: true } } } },
} as const;

interface IAdmitInput {
    patientId: string;
    bedId: string;
    doctorId: string;
    reason: string;
}

interface IDischargeInput {
    diagnosis: string;
    treatmentSummary?: string | null;
    dischargeAdvice?: string | null;
    followUpDate?: string | null;
}

/** Admit a patient to a free bed. The bed is claimed first, so two admissions can't take one bed. */
const admit = async (input: IAdmitInput, actor: IRequestUser) => {
    const [patient, doctor] = await Promise.all([
        prisma.patient.findFirst({ where: { id: input.patientId, isDeleted: false }, select: { id: true, name: true, userId: true } }),
        prisma.doctor.findFirst({ where: { id: input.doctorId, isDeleted: false }, select: { id: true, name: true, userId: true } }),
    ]);
    if (!patient) throw new AppError(status.NOT_FOUND, "Patient not found");
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor not found");

    const admission = await prisma.$transaction(async (tx) => {
        // One admission at a time per patient: otherwise two staff admitting them at the same
        // moment both see "not admitted" and the patient ends up in two beds.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`medinova:admit:${patient.id}`}))::text AS locked`;
        const current = await tx.admission.findFirst({ where: { patientId: patient.id, status: AdmissionStatus.ADMITTED }, select: { id: true } });
        if (current) throw new AppError(status.CONFLICT, "This patient is already admitted.");
        const claimed = await tx.bed.updateMany({
            where: { id: input.bedId, status: BedStatus.AVAILABLE, isActive: true, ward: { isActive: true } },
            data: { status: BedStatus.OCCUPIED },
        });
        if (!claimed.count) throw new AppError(status.CONFLICT, "That bed isn't free any more. Pick another one.");
        return tx.admission.create({
            data: { patientId: patient.id, doctorId: doctor.id, bedId: input.bedId, reason: input.reason.trim(), admittedById: actor.userId },
            include: DETAIL_INCLUDE,
        });
    });

    const where = `${admission.bed.ward.name}, bed ${admission.bed.label}`;
    const whereBn = `${admission.bed.ward.name}, বেড ${admission.bed.label}`;
    await safely("admission: notify", () =>
        NotificationService.notify([
            {
                userId: patient.userId,
                type: NotificationType.VISIT,
                title: "You've been admitted",
                message: `You're in ${where}, under ${dr(doctor.name)}.`,
                link: PATIENT_PAGE,
                bn: { title: "আপনি ভর্তি হয়েছেন", message: `আপনি ${whereBn}-এ, ${drBn(doctor.name)}-এর তত্ত্বাবধানে আছেন।` },
            },
            {
                userId: doctor.userId,
                type: NotificationType.VISIT,
                level: NotificationLevel.INFO,
                title: "New inpatient",
                message: `${patient.name} was admitted to ${where} under your care.`,
                link: DOCTOR_PAGE,
                bn: { title: "নতুন ভর্তি রোগী", message: `${patient.name} আপনার তত্ত্বাবধানে ${whereBn}-এ ভর্তি হয়েছেন।` },
            },
        ]),
    );
    return admission;
};

const list = async (query: { status?: string; page?: string; limit?: string; doctorId?: string; patientId?: string }) => {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const where = {
        ...(query.status === AdmissionStatus.ADMITTED || query.status === AdmissionStatus.DISCHARGED ? { status: query.status } : {}),
        ...(query.doctorId ? { doctorId: query.doctorId } : {}),
        ...(query.patientId ? { patientId: query.patientId } : {}),
    };
    const [data, total] = await Promise.all([
        prisma.admission.findMany({ where, include: DETAIL_INCLUDE, orderBy: { admittedAt: "desc" }, skip: (page - 1) * limit, take: limit }),
        prisma.admission.count({ where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
};

const doctorIdOf = async (user: IRequestUser) => {
    const doctor = await prisma.doctor.findFirst({ where: { userId: user.userId }, select: { id: true } });
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor profile not found");
    return doctor.id;
};

const patientIdOf = async (user: IRequestUser) => {
    const patient = await prisma.patient.findFirst({ where: { userId: user.userId }, select: { id: true } });
    if (!patient) throw new AppError(status.NOT_FOUND, "Patient profile not found");
    return patient.id;
};

const listForDoctor = async (user: IRequestUser, query: { status?: string; page?: string }) => list({ ...query, doctorId: await doctorIdOf(user) });
const listForPatient = async (user: IRequestUser) => (await list({ patientId: await patientIdOf(user), limit: "50" })).data;

/** Who may see one admission: hospital staff, the doctor in charge, and the patient. */
const getVisible = async (id: string, user: IRequestUser) => {
    const admission = await prisma.admission.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    const allowed =
        admission &&
        (isHospitalStaff(user.role) ||
            (user.role === Role.DOCTOR && admission.doctor.userId === user.userId) ||
            (user.role === Role.PATIENT && admission.patient.userId === user.userId));
    if (!allowed) throw new AppError(status.NOT_FOUND, "Admission not found");
    return admission;
};

/** Move an admitted patient to another free bed; the old bed goes for cleaning. */
const transfer = async (id: string, bedId: string) =>
    prisma.$transaction(async (tx) => {
        const admission = await tx.admission.findUnique({ where: { id } });
        if (!admission || admission.status !== AdmissionStatus.ADMITTED) throw new AppError(status.NOT_FOUND, "Current admission not found");
        if (admission.bedId === bedId) throw new AppError(status.BAD_REQUEST, "The patient is already in this bed.");
        const claimed = await tx.bed.updateMany({
            where: { id: bedId, status: BedStatus.AVAILABLE, isActive: true, ward: { isActive: true } },
            data: { status: BedStatus.OCCUPIED },
        });
        if (!claimed.count) throw new AppError(status.CONFLICT, "That bed isn't free any more. Pick another one.");
        await tx.bed.update({ where: { id: admission.bedId }, data: { status: BedStatus.CLEANING } });
        return tx.admission.update({ where: { id }, data: { bedId }, include: DETAIL_INCLUDE });
    });

/** Creates the discharge summary PDF and stores it. Failure is logged; it is built again on first view. */
const storeSummary = async (admissionId: string) => {
    try {
        const a = await prisma.admission.findUniqueOrThrow({ where: { id: admissionId }, include: DETAIL_INCLUDE });
        if (!a.dischargedAt) return null;
        const pdf = await buildDischargeSummaryPdf({
            id: a.id,
            patient: a.patient,
            doctor: a.doctor,
            ward: a.bed.ward.name,
            bed: a.bed.label,
            reason: a.reason,
            admittedAt: a.admittedAt,
            dischargedAt: a.dischargedAt,
            diagnosis: a.diagnosis,
            treatmentSummary: a.treatmentSummary,
            dischargeAdvice: a.dischargeAdvice,
            followUpDate: a.followUpDate,
        });
        const uploaded = await uploadPdfToCloudinary(pdf, "discharge-summaries", `discharge-${a.id}`);
        await prisma.admission.update({ where: { id: a.id }, data: { summaryPdfUrl: uploaded.secure_url } });
        return uploaded.secure_url;
    } catch (error) {
        logger.error(`Couldn't create the discharge summary for admission ${admissionId}`, error);
        return null;
    }
};

/** The doctor in charge (or an admin) discharges the patient with a summary; the bed goes for cleaning. */
const discharge = async (id: string, input: IDischargeInput, user: IRequestUser) => {
    const admission = await prisma.admission.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!admission || admission.status !== AdmissionStatus.ADMITTED) throw new AppError(status.NOT_FOUND, "Current admission not found");
    if (user.role === Role.DOCTOR && admission.doctor.userId !== user.userId) {
        throw new AppError(status.FORBIDDEN, "Only the doctor in charge can discharge this patient.");
    }

    const done = await prisma.$transaction(async (tx) => {
        const { count } = await tx.admission.updateMany({
            where: { id, status: AdmissionStatus.ADMITTED },
            data: {
                status: AdmissionStatus.DISCHARGED,
                dischargedAt: new Date(),
                dischargedById: user.userId,
                diagnosis: input.diagnosis.trim(),
                treatmentSummary: input.treatmentSummary?.trim() || null,
                dischargeAdvice: input.dischargeAdvice?.trim() || null,
                followUpDate: input.followUpDate ? dateKeyToDbDate(input.followUpDate) : null,
            },
        });
        if (!count) throw new AppError(status.CONFLICT, "This patient was already discharged.");
        await tx.bed.update({ where: { id: admission.bedId }, data: { status: BedStatus.CLEANING } });
        return tx.admission.findUniqueOrThrow({ where: { id }, include: DETAIL_INCLUDE });
    });

    await storeSummary(id);
    await safely("discharge: notify", () =>
        NotificationService.notify({
            userId: admission.patient.userId,
            type: NotificationType.VISIT,
            level: NotificationLevel.SUCCESS,
            title: "You've been discharged",
            message: `${dr(admission.doctor.name)} discharged you. Your discharge summary is ready to view and download.`,
            link: PATIENT_PAGE,
            bn: { title: "আপনার ডিসচার্জ হয়েছে", message: `${drBn(admission.doctor.name)} আপনাকে ডিসচার্জ করেছেন। ডিসচার্জ সারাংশ দেখা ও ডাউনলোডের জন্য তৈরি।` },
        }),
    );
    return done;
};

/** A short-lived link to the discharge summary PDF. */
const summaryUrl = async (id: string, user: IRequestUser) => {
    const admission = await getVisible(id, user);
    if (admission.status !== AdmissionStatus.DISCHARGED) throw new AppError(status.BAD_REQUEST, "The summary is ready once the patient is discharged.");
    const stored = admission.summaryPdfUrl ?? (await storeSummary(admission.id));
    const url = stored ? getSignedPdfViewUrl(stored) : null;
    if (!url) throw new AppError(status.SERVICE_UNAVAILABLE, "The discharge summary isn't available right now. Please try again shortly.");
    return { url };
};

export const AdmissionService = { admit, list, listForDoctor, listForPatient, getVisible, transfer, discharge, summaryUrl };
