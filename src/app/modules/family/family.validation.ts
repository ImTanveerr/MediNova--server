import { z } from "zod";

const relation = z.enum(["CHILD", "PARENT", "SPOUSE", "SIBLING", "OTHER"], "Choose how this person is related to you");

const createFamilyMemberZodSchema = z.object({
    name: z.string("Name is required").trim().min(2, "Name is required").max(80, "Name must be under 80 characters"),
    relation,
    dateOfBirth: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Date of birth must be YYYY-MM-DD")
        .refine((d) => new Date(`${d}T00:00:00Z`).getTime() <= Date.now(), "Date of birth can't be in the future")
        .nullable()
        .optional(),
    gender: z.enum(["MALE", "FEMALE", "OTHER"]).nullable().optional(),
});

export const FamilyValidation = {
    createFamilyMemberZodSchema,
    updateFamilyMemberZodSchema: createFamilyMemberZodSchema.partial(),
};
