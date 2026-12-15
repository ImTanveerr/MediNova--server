import { z } from "zod";

const optionalText = (max: number, what: string) =>
    z.string(`${what} must be text`).trim().max(max, `${what} must be under ${max} characters`)
        .transform((value) => value || null).nullable().optional();

const price = z.number("Price must be a number")
    .positive("Price must be more than 0")
    .max(1_000_000, "Price is too high")
    .transform((value) => Math.round(value * 100) / 100);

const rangeEnd = z.number("Range must be a number").finite().nullable().optional();

/** One value the lab measures for a test, with its normal range. */
const parameterSchema = z
    .object({
        name: z.string("Value name is required").trim().min(1, "Value name is required").max(80, "Value name must be under 80 characters"),
        unit: optionalText(20, "Unit"),
        low: rangeEnd,
        high: rangeEnd,
    })
    .refine((p) => p.low == null || p.high == null || p.low <= p.high, "The low end of a range must be below the high end");

const createDiagnosticTestZodSchema = z.object({
    name: z.string("Test name is required").trim().min(2, "Test name is required").max(120, "Test name must be under 120 characters"),
    category: optionalText(60, "Category"),
    description: optionalText(1000, "Description"),
    preparation: optionalText(200, "Preparation"),
    price,
    isActive: z.boolean().optional(),
    parameters: z.array(parameterSchema).max(40, "A test can have up to 40 values").nullable().optional(),
});

const updateDiagnosticTestZodSchema = createDiagnosticTestZodSchema.partial();

const recordCashZodSchema = z.object({
    note: z.string("Note must be text").trim().max(200, "Note must be under 200 characters").optional(),
});

const refundZodSchema = z.object({
    reason: z.string("Give a reason for the refund").trim().min(3, "Give a reason for the refund").max(300, "Reason must be under 300 characters"),
});

const testStatusZodSchema = z.object({
    status: z.enum(["ORDERED", "SAMPLE_COLLECTED"], "Status must be ORDERED or SAMPLE_COLLECTED (upload a report to mark it ready)"),
});

/** The lab's results for one ordered test. */
const resultsZodSchema = z.object({
    results: z
        .array(
            z
                .object({
                    name: z.string("Value name is required").trim().min(1, "Value name is required").max(80),
                    value: z.string("Enter a value").trim().min(1, "Enter a value for every row").max(60, "Value must be under 60 characters"),
                    unit: optionalText(20, "Unit"),
                    low: rangeEnd,
                    high: rangeEnd,
                    note: optionalText(200, "Note"),
                })
                .refine((r) => r.low == null || r.high == null || r.low <= r.high, "The low end of a range must be below the high end"),
        )
        .min(1, "Enter at least one value")
        .max(40, "Up to 40 values"),
});

export const DiagnosticValidation = {
    resultsZodSchema,
    createDiagnosticTestZodSchema,
    updateDiagnosticTestZodSchema,
    recordCashZodSchema,
    refundZodSchema,
    testStatusZodSchema,
};
