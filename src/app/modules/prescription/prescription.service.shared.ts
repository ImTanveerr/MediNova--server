import { IPrescriptionMedicineInput } from "./prescription.interface";

export const medicineRow = (medicine: IPrescriptionMedicineInput, index: number) => ({
    name: medicine.name,
    dosage: medicine.dosage ?? null,
    morning: medicine.morning,
    noon: medicine.noon,
    night: medicine.night,
    mealTiming: medicine.mealTiming,
    duration: medicine.duration ?? null,
    notes: medicine.notes ?? null,
    sortOrder: index,
});

/** Medicines and tests in the order the doctor wrote them. */
export const prescriptionItems = {
    medicines: { orderBy: { sortOrder: "asc" as const } },
    tests: { orderBy: { sortOrder: "asc" as const } },
};
