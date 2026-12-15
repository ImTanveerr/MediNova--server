import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentStatus, Role } from "../../generated/prisma/enums";

/*
 * Medical records and payments must only reach the people they belong to. Each test asks for
 * someone else's record and expects a refusal (shown as "not found", so it doesn't even confirm
 * the record exists). The database is a fake: every model method is a mock set per test.
 */

/** Anything that isn't set up returns a mock function, so services can import freely. */
const anything = (): Record<string | symbol, unknown> => {
    const made: Record<string | symbol, unknown> = {};
    return new Proxy(made, {
        get: (target, key) => (key === "then" ? undefined : (target[key] ??= vi.fn())),
        has: () => true,
    });
};

const db = vi.hoisted(() => {
    const models: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
    const model = (name: string) =>
        (models[name] ??= new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
            get: (target, method: string) => (target[method] ??= vi.fn()),
        }));
    return new Proxy({} as Record<string, Record<string, ReturnType<typeof vi.fn>>>, { get: (_t, name: string) => model(name) });
});
vi.mock("../lib/prisma", () => ({ prisma: db }));
vi.mock("../config/stripe.config", () => ({ stripe: anything() }));
vi.mock("../config/cloudinary.config", () => ({
    deleteFileFromCloudinary: vi.fn(),
    uploadPdfToCloudinary: vi.fn(),
    parseCloudinaryUrl: () => ({ resourceType: "image", format: "pdf" }),
    getSignedPdfViewUrl: () => "https://signed.example/view",
    getStoredFileViewUrl: () => "https://signed.example/view",
}));
vi.mock("./notification/notification.events", () => anything());
vi.mock("../integrations/email", () => anything());
vi.mock("../integrations/sms", () => ({ isTextingEnabled: () => false, sendText: vi.fn() }));
vi.mock("../integrations/webPush", () => ({ isPushEnabled: () => false, sendPushToUsers: vi.fn() }));

const { getPrescriptionViewUrl } = await import("./prescription/prescription.pdf.service");
const { updatePrescription, deletePrescription } = await import("./prescription/prescription.edit.service");
const { PRESCRIPTION_DESIGN } = await import("./prescription/prescription.pdf.model");
const { PatientService } = await import("./patient/patient.service");
const { DiagnosticLabService } = await import("./diagnostic/diagnostic.lab.service");
const { PaymentService } = await import("./payment/payment.service");
const { AppointmentService } = await import("./appointment/appointment.service");
const { AppointmentRescheduleService } = await import("./appointment/appointment.reschedule.service");
const { ReviewService } = await import("./review/review.service");
const { FamilyService } = await import("./family/family.service");
const { NotificationService } = await import("./notification/notification.service");
const { MedicineService } = await import("./medicine/medicine.service");
const { HealthPlanService } = await import("./healthPlan/healthPlan.service");

const person = (key: string, role: Role) => ({ userId: `u-${key}`, email: `${key}@test.local`, role });
const patientA = person("patient-a", Role.PATIENT);
const patientB = person("patient-b", Role.PATIENT);
const doctorA = person("doctor-a", Role.DOCTOR);
const doctorB = person("doctor-b", Role.DOCTOR);
const admin = person("admin", Role.ADMIN);

/** Patient and doctor rows, found by email like the real database. */
const PATIENTS: Record<string, { id: string; email: string }> = {
    [patientA.email]: { id: "pat-a", email: patientA.email },
    [patientB.email]: { id: "pat-b", email: patientB.email },
};
const DOCTORS: Record<string, { id: string; email: string }> = {
    [doctorA.email]: { id: "doc-a", email: doctorA.email },
    [doctorB.email]: { id: "doc-b", email: doctorB.email },
};
const byEmail = (table: Record<string, object>, orThrow: boolean) => async ({ where }: { where: { email?: string } }) => {
    const row = where.email ? table[where.email] : undefined;
    if (!row && orThrow) throw new Error("No record found");
    return row ?? null;
};

beforeEach(() => {
    db.patient.findUnique.mockImplementation(byEmail(PATIENTS, false));
    db.patient.findUniqueOrThrow.mockImplementation(byEmail(PATIENTS, true));
    db.doctor.findUnique.mockImplementation(byEmail(DOCTORS, false));
    db.doctor.findUniqueOrThrow.mockImplementation(byEmail(DOCTORS, true));
    db.user.findUnique.mockResolvedValue({ id: "any-user" });
    db.appointment.count.mockResolvedValue(0);
});

describe("prescriptions", () => {
    const prescriptionOfB = { id: "rx-1", pdfUrl: `https://res.cloudinary.com/x/image/upload/v1/prescription-${PRESCRIPTION_DESIGN}-rx-1.pdf`, patient: { email: patientB.email }, doctor: { email: doctorB.email } };

    it("only the patient, their doctor and admins can open the PDF", async () => {
        db.prescription.findUnique.mockResolvedValue(prescriptionOfB);
        await expect(getPrescriptionViewUrl(patientA, "rx-1")).rejects.toThrow("Prescription not found");
        await expect(getPrescriptionViewUrl(doctorA, "rx-1")).rejects.toThrow("Prescription not found");
        await expect(getPrescriptionViewUrl(patientB, "rx-1")).resolves.toEqual({ url: "https://signed.example/view" });
        await expect(getPrescriptionViewUrl(doctorB, "rx-1")).resolves.toBeTruthy();
        await expect(getPrescriptionViewUrl(admin, "rx-1")).resolves.toBeTruthy();
    });

    it("another doctor can't change or delete it", async () => {
        db.prescription.findUniqueOrThrow.mockResolvedValue({ ...prescriptionOfB, doctor: { email: doctorB.email }, tests: [], diagnosticPayment: null });
        await expect(updatePrescription(doctorA, "rx-1", { instructions: "x" } as never)).rejects.toThrow("not your prescription");
        await expect(deletePrescription(doctorA, "rx-1")).rejects.toThrow("not your prescription");
        expect(db.prescription.update).not.toHaveBeenCalled();
        expect(db.prescription.delete).not.toHaveBeenCalled();
    });
});

describe("medical and lab reports", () => {
    it("a patient's uploaded report: only them, admins, and doctors who have seen them", async () => {
        db.medicalReport.findUnique.mockResolvedValue({ id: "rep-1", reportLink: "https://res.cloudinary.com/x/image/upload/v1/r.pdf", patient: { id: "pat-b", email: patientB.email } });
        await expect(PatientService.getMedicalReportViewUrl(patientA, "rep-1")).rejects.toThrow("Report not found");
        await expect(PatientService.getMedicalReportViewUrl(doctorA, "rep-1")).rejects.toThrow("Report not found");
        expect(db.appointment.count).toHaveBeenLastCalledWith({ where: { patientId: "pat-b", doctor: { email: doctorA.email } } });

        db.appointment.count.mockResolvedValue(1);
        await expect(PatientService.getMedicalReportViewUrl(doctorA, "rep-1")).resolves.toBeTruthy();
        await expect(PatientService.getMedicalReportViewUrl(patientB, "rep-1")).resolves.toBeTruthy();
        await expect(PatientService.getMedicalReportViewUrl(admin, "rep-1")).resolves.toBeTruthy();
    });

    it("a lab report: same rule", async () => {
        db.prescriptionTest.findUnique.mockResolvedValue({ id: "t-1", reportUrl: "https://res.cloudinary.com/x/image/upload/v1/lab.pdf", prescription: { id: "rx-1", patientId: "pat-b", doctorId: "doc-b", patient: { userId: "u-patient-b", email: patientB.email }, diagnosticPayment: null } });
        await expect(DiagnosticLabService.getReportViewUrl("t-1", patientA)).rejects.toThrow("Report not found");
        await expect(DiagnosticLabService.getReportViewUrl("t-1", doctorA)).rejects.toThrow("Report not found");
        await expect(DiagnosticLabService.getReportViewUrl("t-1", patientB)).resolves.toBeTruthy();
    });
});

describe("invoices", () => {
    it("someone else's lab-test invoice is not found", async () => {
        db.prescription.findUnique.mockResolvedValue({ patient: { email: patientB.email } });
        await expect(DiagnosticLabService.getInvoicePdf("rx-1", patientA)).rejects.toThrow("Invoice not found");
    });

    it("someone else's visit invoice is not found", async () => {
        db.appointment.findUnique.mockResolvedValue({ id: "ap-1", patient: { email: patientB.email }, doctor: {}, payment: { id: "pay-1", status: PaymentStatus.PAID, invoiceUrl: null } });
        await expect(PaymentService.getInvoiceViewUrl("ap-1", patientA)).rejects.toThrow("Invoice not found");
    });
});

describe("appointments", () => {
    it("looking up one visit is limited to the asker's own visits", async () => {
        db.appointment.findFirst.mockResolvedValue(null);
        await expect(AppointmentService.getMySingleAppointment("ap-1", patientA)).rejects.toThrow("Appointment not found");
        expect(db.appointment.findFirst.mock.calls[0][0].where).toEqual({ id: "ap-1", patientId: "pat-a" });

        await expect(AppointmentService.getMySingleAppointment("ap-1", doctorA)).rejects.toThrow("Appointment not found");
        expect(db.appointment.findFirst.mock.calls[1][0].where).toEqual({ id: "ap-1", doctorId: "doc-a" });
    });

    it("a patient can't reschedule someone else's visit", async () => {
        db.appointment.findFirst.mockResolvedValue(null);
        await expect(AppointmentRescheduleService.rescheduleAppointment("ap-1", { sessionStart: "2030-01-01T10:00:00.000Z" } as never, patientA)).rejects.toThrow("Appointment not found");
        expect(db.appointment.findFirst.mock.calls[0][0].where).toEqual({ id: "ap-1", patientId: "pat-a" });
        expect(db.appointment.update).not.toHaveBeenCalled();
    });
});

describe("reviews", () => {
    it("a patient can't edit or delete another patient's review", async () => {
        db.review.findUniqueOrThrow.mockResolvedValue({ id: "rv-1", patientId: "pat-b", doctorId: "doc-b" });
        await expect(ReviewService.updateReview(patientA, "rv-1", { rating: 1 })).rejects.toThrow("not your review");
        await expect(ReviewService.deleteReview(patientA, "rv-1")).rejects.toThrow("not your review");
    });

    it("a doctor can only reply to reviews about them", async () => {
        db.review.findUniqueOrThrow.mockResolvedValue({ id: "rv-1", patientId: "pat-b", doctorId: "doc-b" });
        await expect(ReviewService.replyToReview(doctorA, "rv-1", { reply: "Thanks" })).rejects.toThrow("reviews about you");
        await expect(ReviewService.deleteReply(doctorA, "rv-1")).rejects.toThrow("reviews about you");
        expect(db.review.update).not.toHaveBeenCalled();
    });
});

describe("family, notifications, orders and plan requests", () => {
    it("a family member is only found within the asker's own family", async () => {
        db.familyMember.findFirst.mockResolvedValue(null);
        await expect(FamilyService.updateMember(patientA, "fm-1", { name: "x" })).rejects.toThrow("Family member not found");
        expect(db.familyMember.findFirst.mock.calls[0][0].where).toMatchObject({ id: "fm-1", patientId: "pat-a" });
        await expect(FamilyService.removeMember(patientA, "fm-1")).rejects.toThrow("Family member not found");
        expect(db.familyMember.update).not.toHaveBeenCalled();
    });

    it("notifications are matched to the asker's user id", async () => {
        db.notification.updateMany.mockResolvedValue({ count: 0 });
        db.notification.count.mockResolvedValue(0);
        db.notification.deleteMany.mockResolvedValue({ count: 0 });
        await expect(NotificationService.markAsRead("n-1", patientA)).rejects.toThrow("Notification not found");
        expect(db.notification.updateMany.mock.calls[0][0].where).toMatchObject({ id: "n-1", userId: patientA.userId });
        await expect(NotificationService.deleteNotification("n-1", patientA)).rejects.toThrow("Notification not found");
        expect(db.notification.deleteMany.mock.calls[0][0].where).toEqual({ id: "n-1", userId: patientA.userId });
    });

    it("medicine orders and plan requests can only be cancelled by their owner", async () => {
        db.medicineOrder.findFirst.mockResolvedValue(null);
        await expect(MedicineService.cancelMyOrder(patientA, "o-1")).rejects.toThrow("Order not found");
        expect(db.medicineOrder.findFirst.mock.calls[0][0].where).toEqual({ id: "o-1", patient: { email: patientA.email } });

        db.healthPlanRequest.findFirst.mockResolvedValue(null);
        await expect(HealthPlanService.cancelMyRequest(patientA, "r-1")).rejects.toThrow("Request not found");
        expect(db.healthPlanRequest.findFirst.mock.calls[0][0].where).toEqual({ id: "r-1", patient: { email: patientA.email } });
    });
});
