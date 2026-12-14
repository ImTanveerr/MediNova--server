import z from "zod";

const subscribeZodSchema = z.object({
    endpoint: z.url("A valid push endpoint is required"),
    keys: z.object({
        p256dh: z.string().min(1),
        auth: z.string().min(1),
    }),
});

const unsubscribeZodSchema = z.object({
    endpoint: z.url(),
});

export const PushValidation = { subscribeZodSchema, unsubscribeZodSchema };
