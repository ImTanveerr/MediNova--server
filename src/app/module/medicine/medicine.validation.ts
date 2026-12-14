import { z } from "zod";
import { MedicineForm, MedicineOrderStatus } from "../../../generated/prisma/enums";

const optionalText = (max: number, what: string) =>
    z.string(`${what} must be text`).trim().max(max, `${what} must be under ${max} characters`)
        .transform((value) => value || null).nullable().optional();

const createMedicineZodSchema = z.object({
    name: z.string("Brand name is required").trim().min(2, "Brand name is required").max(80, "Brand name must be under 80 characters"),
    genericName: z.string("Generic name is required").trim().min(2, "Generic name is required").max(120, "Generic name must be under 120 characters"),
    strength: optionalText(40, "Strength"),
    form: z.enum(MedicineForm, "Pick a form"),
    manufacturer: optionalText(80, "Manufacturer"),
    unitPrice: z.number("Price must be a number").positive("Price must be more than 0").max(100_000, "Price is too high")
        .transform((value) => Math.round(value * 100) / 100),
    requiresPrescription: z.boolean().optional(),
    isActive: z.boolean().optional(),
});

const updateMedicineZodSchema = createMedicineZodSchema.partial();

const createOrderZodSchema = z.object({
    items: z.array(z.object({
        medicineId: z.string().min(1),
        quantity: z.number().int("Quantity must be a whole number").min(1, "Quantity must be at least 1").max(500, "At most 500 of one medicine"),
    })).min(1, "Add at least one medicine").max(30, "At most 30 different medicines per order"),
    prescriptionId: z.string().min(1).optional().nullable(),
    deliveryAddress: z.string("Delivery address is required").trim().min(8, "Enter the full delivery address").max(300, "Address is too long"),
    phone: z.string("Phone number is required").trim().min(6, "Enter a phone number").max(20, "Phone number is too long"),
    note: optionalText(300, "Note"),
});

const updateOrderZodSchema = z.object({
    status: z.enum(MedicineOrderStatus, "Pick a valid status"),
    cancelReason: optionalText(200, "Reason"),
});

const cancelMyOrderZodSchema = z.object({ reason: optionalText(200, "Reason") });

export const MedicineValidation = { createMedicineZodSchema, updateMedicineZodSchema, createOrderZodSchema, updateOrderZodSchema, cancelMyOrderZodSchema };
