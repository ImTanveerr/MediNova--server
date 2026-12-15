import { PAGE } from "../../integrations/pdfDocument";

/** Prescription PDF data shapes, layout constants and the plain-text summary. */
/** Bumped when the layout changes; stored PDFs from an older design are rebuilt when opened. */
export const PRESCRIPTION_DESIGN = "v4";

export interface PrescriptionMedicineLine {
    name: string;
    dosage?: string | null;
    morning: boolean;
    noon: boolean;
    night: boolean;
    mealTiming: "BEFORE_MEAL" | "AFTER_MEAL";
    duration?: string | null;
    notes?: string | null;
}

export interface PrescriptionTestLine {
    name: string;
    notes?: string | null;
}

export interface PrescriptionPdfData {
    prescriptionNumber: string;
    issuedAt: Date;
    /** Set when the doctor revised the prescription after issuing it. */
    revisedAt?: Date | null;
    doctor: {
        name: string;
        qualification?: string | null;
        designation?: string | null;
        specialties: string[];
        registrationNumber?: string | null;
        workplace?: string | null;
    };
    patient: {
        id: string;
        name: string;
        phone?: string | null;
        gender?: string | null;
        dateOfBirth?: Date | null;
        bloodGroup?: string | null;
        height?: string | null;
        weight?: string | null;
        hasAllergies?: boolean;
        hasDiabetes?: boolean;
        smokingStatus?: boolean;
        pregnancyStatus?: boolean;
    };
    visit: { expectedTime: Date; tokenCode?: string | null };
    medicines: PrescriptionMedicineLine[];
    tests: PrescriptionTestLine[];
    advice?: string | null;
    followUpDate?: Date | null;
}

export const M = PAGE.margin;
export const RIGHT = PAGE.width - M;
export const BOTTOM_LIMIT = PAGE.height - M - 40;

export const SOFT = {
    card: "#f8fafc",
    border: "#e2e8f0",
    amberBg: "#fef3c7",
    amberText: "#92400e",
    redBg: "#fee2e2",
    redText: "#991b1b",
    violetBg: "#ede9fe",
    violetText: "#5b21b6",
    greenBg: "#dcfce7",
    greenText: "#166534",
};

export const BLOOD_GROUP: Record<string, string> = {
    A_POSITIVE: "A+", A_NEGATIVE: "A-", B_POSITIVE: "B+", B_NEGATIVE: "B-",
    AB_POSITIVE: "AB+", AB_NEGATIVE: "AB-", O_POSITIVE: "O+", O_NEGATIVE: "O-",
};

export const withTitle = (name: string) => (/^dr\.?\s/i.test(name.trim()) ? name.trim() : `Dr. ${name.trim()}`);
const doseCode = (m: PrescriptionMedicineLine) => [m.morning, m.noon, m.night].map((on) => (on ? "1" : "0")).join(" + ");

/** Plain-text version for emails and notifications. */
export const prescriptionSummaryText = (data: { medicines: PrescriptionMedicineLine[]; tests: PrescriptionTestLine[]; advice?: string | null }) => {
    const parts: string[] = [];
    if (data.medicines.length) {
        parts.push("Medicines:\n" + data.medicines.map((m, i) =>
            `${i + 1}. ${m.name} (${doseCode(m)})\n   ${medicineSentence(m)}${m.notes ? ` ${m.notes}` : ""}`).join("\n"));
    }
    if (data.tests.length) {
        parts.push("Tests:\n" + data.tests.map((t) => `• ${t.name}${t.notes ? ` (${t.notes})` : ""}`).join("\n"));
    }
    if (data.advice) parts.push(`Advice:\n${data.advice}`);
    return parts.join("\n\n");
};

/** "Take 1 tablet in the morning and at night, after meals, for 30 days." */
export const medicineSentence = (m: PrescriptionMedicineLine) => {
    const times = [m.morning && "in the morning", m.noon && "at noon", m.night && "at night"].filter(Boolean) as string[];
    const when = times.length === 0
        ? "only when needed"
        : times.length === 1 ? times[0] : `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}`;
    const meal = m.mealTiming === "BEFORE_MEAL" ? "before meals" : "after meals";
    const duration = !m.duration
        ? ""
        : /^continu/i.test(m.duration) ? ", and keep taking it until your doctor says otherwise"
            : /^\d/.test(m.duration) ? `, for ${m.duration}` : `, ${m.duration}`;
    return `Take ${m.dosage || "it"} ${when}, ${meal}${duration}.`;
};
