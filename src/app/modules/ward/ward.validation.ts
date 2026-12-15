import z from "zod";
import { BedStatus } from "../../../generated/prisma/enums";

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD");

export const createWardZodSchema = z.object({
    name: z.string("Ward name is required").trim().min(2, "Ward name is too short").max(60, "Ward name is too long"),
    floor: z.string().trim().max(30).optional().nullable(),
    dailyRate: z.number().min(0, "The daily rate can't be negative").max(1_000_000).optional(),
});

export const updateWardZodSchema = createWardZodSchema.partial().extend({ isActive: z.boolean().optional() });

export const addBedsZodSchema = z.object({
    labels: z.array(z.string().trim().min(1).max(20)).min(1, "Add at least one bed").max(100, "Add at most 100 beds at a time"),
});

export const updateBedZodSchema = z.object({
    label: z.string().trim().min(1).max(20).optional(),
    isActive: z.boolean().optional(),
});

export const bedStatusZodSchema = z.object({
    status: z.enum([BedStatus.AVAILABLE, BedStatus.CLEANING, BedStatus.MAINTENANCE], "Pick available, cleaning or maintenance"),
});

export const admitZodSchema = z.object({
    patientId: z.string("Patient is required").min(1, "Patient is required"),
    bedId: z.string("Bed is required").min(1, "Bed is required"),
    doctorId: z.string("Doctor in charge is required").min(1, "Doctor in charge is required"),
    reason: z.string("Reason is required").trim().min(3, "Describe the reason for admission").max(500, "Keep the reason under 500 characters"),
});

export const transferZodSchema = z.object({ bedId: z.string("Bed is required").min(1, "Bed is required") });

export const dischargeZodSchema = z.object({
    diagnosis: z.string("Diagnosis is required").trim().min(3, "Enter the diagnosis").max(2000),
    treatmentSummary: z.string().trim().max(4000).optional().nullable(),
    dischargeAdvice: z.string().trim().max(4000).optional().nullable(),
    followUpDate: dateKey.optional().nullable(),
});
