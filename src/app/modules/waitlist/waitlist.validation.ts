import z from "zod";

export const joinWaitlistZodSchema = z.object({
    doctorId: z.string("Doctor is required").min(1, "Doctor is required"),
    date: z.string("Date is required").regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD"),
    startTime: z.string("Session is required").regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a session"),
    familyMemberId: z.string().min(1).optional().nullable(),
});
