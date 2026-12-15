import z from "zod";

const date = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date");

export const auditQueryZodSchema = z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    action: z.string().max(60).regex(/^[a-zA-Z.]+$/, "Unknown action").optional(),
    entityType: z.string().max(40).regex(/^[a-zA-Z]+$/, "Unknown record type").optional(),
    entityId: z.string().max(64).optional(),
    actorId: z.string().max(64).optional(),
    from: date.optional(),
    to: date.optional(),
});
