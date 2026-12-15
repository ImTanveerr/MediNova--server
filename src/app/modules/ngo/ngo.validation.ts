import { z } from "zod";

const createInquiryZodSchema = z.object({
    organization: z.string("Organisation name is required").trim().min(2, "Organisation name is required").max(120, "Organisation name must be under 120 characters"),
    contactName: z.string("Your name is required").trim().min(2, "Your name is required").max(80, "Name must be under 80 characters"),
    email: z.email("Enter a valid email address").trim().toLowerCase().max(120),
    phone: z
        .string()
        .trim()
        .max(20, "Phone number is too long")
        .regex(/^[+\d\s()-]*$/, "Phone number can only contain digits, spaces, +, - and brackets")
        .transform((v) => v || null)
        .nullable()
        .optional(),
    message: z.string("Tell us what you have in mind").trim().min(20, "Tell us a little more (at least 20 characters)").max(2000, "Keep the message under 2000 characters"),
});

const updateInquiryZodSchema = z.object({
    status: z.enum(["NEW", "CONTACTED", "PARTNERED", "DECLINED"]).optional(),
    adminNote: z.string().trim().max(1000, "Note must be under 1000 characters").nullable().optional(),
});

export const NgoValidation = { createInquiryZodSchema, updateInquiryZodSchema };
