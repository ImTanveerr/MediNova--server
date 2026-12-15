import z from "zod";

const dateKey = z.string("Date is required").regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD");

const leaveFields = {
    startDate: dateKey,
    endDate: dateKey,
    reason: z.string().trim().max(200, "Keep the reason under 200 characters").optional().nullable(),
};

export const createMyLeaveZodSchema = z.object(leaveFields);
export const createLeaveZodSchema = z.object({ ...leaveFields, doctorId: z.string("Doctor is required").min(1, "Doctor is required") });
