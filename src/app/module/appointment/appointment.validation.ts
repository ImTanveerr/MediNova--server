import z from "zod";
import { TIME_PATTERN } from "../../utils/clinicTime";

const bookAppointmentZodSchema = z.object({
    doctorId: z.string().min(1, "Doctor is required"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
    startTime: z.string().regex(TIME_PATTERN, "Start time must be HH:mm"),
});

const noShowZodSchema = z.object({
    noShow: z.boolean({ error: "noShow must be true or false" }),
});

export const AppointmentValidation = {
    bookAppointmentZodSchema,
    noShowZodSchema,
};
