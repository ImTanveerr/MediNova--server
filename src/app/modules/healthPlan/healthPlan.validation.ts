import { z } from "zod";
import { PlanRequestStatus } from "../../../generated/prisma/enums";

const optionalText = (max: number, what: string) =>
    z.string(`${what} must be text`).trim().max(max, `${what} must be under ${max} characters`)
        .transform((value) => value || null).nullable().optional();

const createPlanZodSchema = z.object({
    name: z.string("Plan name is required").trim().min(3, "Plan name is required").max(80, "Plan name must be under 80 characters"),
    summary: z.string("A one-line summary is required").trim().min(5, "A one-line summary is required").max(160, "Summary must be under 160 characters"),
    description: optionalText(2000, "Description"),
    audience: optionalText(120, "Who it's for"),
    price: z.number("Price must be a number").positive("Price must be more than 0").max(1_000_000, "Price is too high")
        .transform((value) => Math.round(value * 100) / 100),
    includesConsultation: z.boolean().optional(),
    features: z.array(z.string().trim().min(1).max(120, "Each benefit must be under 120 characters")).max(10, "At most 10 benefits").optional(),
    testIds: z.array(z.string().min(1)).max(30, "At most 30 tests").optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
});

const updatePlanZodSchema = createPlanZodSchema.partial();

const requestPlanZodSchema = z.object({
    phone: z.string("Phone number is required").trim().min(6, "Enter a phone number we can call").max(20, "Phone number is too long"),
    preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD").optional().nullable(),
    note: optionalText(500, "Note"),
});

const updateRequestZodSchema = z.object({
    status: z.enum(PlanRequestStatus, "Pick a valid status"),
    adminNote: optionalText(300, "Note to the patient"),
});

export const HealthPlanValidation = { createPlanZodSchema, updatePlanZodSchema, requestPlanZodSchema, updateRequestZodSchema };
