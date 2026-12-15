import z from "zod";
import { AppointmentStatus } from "../../../generated/prisma/enums";
import { TIME_PATTERN } from "../../utils/clinicTime";

const bookAppointmentZodSchema = z.object({
    doctorId: z.string().min(1, "Doctor is required"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
    startTime: z.string().regex(TIME_PATTERN, "Start time must be HH:mm"),
    familyMemberId: z.string().min(1).nullable().optional(),
});

const rescheduleZodSchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
    startTime: z.string().regex(TIME_PATTERN, "Start time must be HH:mm"),
});

const noShowZodSchema = z.object({
    noShow: z.boolean({ error: "noShow must be true or false" }),
});

const changeStatusZodSchema = z.object({
    status: z.enum(AppointmentStatus, "Status must be SCHEDULED, INPROGRESS, COMPLETED or CANCELED"),
});

export const AppointmentValidation = {
    changeStatusZodSchema,
    bookAppointmentZodSchema,
    noShowZodSchema,
    rescheduleZodSchema,
};
