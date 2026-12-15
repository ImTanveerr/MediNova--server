import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppointmentStatus, PaymentMethod, PaymentStatus, Role } from "../../../generated/prisma/enums";

/*
 * Money rules: a Stripe event or checkout is recorded once, cash and card can't both be taken for
 * the same thing (and if it happens anyway, admins are told to refund), refunds are full and once.
 */

const db = vi.hoisted(() => {
    const models: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
    const model = (name: string) =>
        (models[name] ??= new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
            get: (target, method: string) => (target[method] ??= vi.fn()),
        }));
    const transaction = vi.fn();
    return new Proxy({} as Record<string, Record<string, ReturnType<typeof vi.fn>>> & { $transaction: ReturnType<typeof vi.fn> }, {
        get: (_t, name: string) => (name === "$transaction" ? transaction : model(name)),
    });
});
const stripe = vi.hoisted(() => ({
    checkout: { sessions: { retrieve: vi.fn(), expire: vi.fn(), list: vi.fn() } },
    refunds: { create: vi.fn() },
}));
const events = vi.hoisted(() => ({
    onPaidTwice: vi.fn(),
    onPaymentSucceeded: vi.fn(),
    onPaidAfterCancellation: vi.fn(),
    onPaymentFailed: vi.fn(),
    onAppointmentCancelled: vi.fn(),
    onRefunded: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ notify: vi.fn(), notifyAdmins: vi.fn() }));
const email = vi.hoisted(() => ({ sendEmail: vi.fn() }));

vi.mock("../../lib/prisma", () => ({ prisma: db }));
vi.mock("../../config/stripe.config", () => ({ stripe }));
vi.mock("../../config/cloudinary.config", () => ({
    uploadPdfToCloudinary: vi.fn(async () => ({ secure_url: "https://res.cloudinary.com/x/image/upload/v1/invoice.pdf" })),
    deleteFileFromCloudinary: vi.fn(async () => undefined),
    parseCloudinaryUrl: vi.fn(),
    getSignedPdfViewUrl: vi.fn(),
    getStoredFileViewUrl: vi.fn(),
}));
vi.mock("../../integrations/email", () => email);
vi.mock("../notification/notification.events", () => events);
vi.mock("../notification/notification.service", () => ({ NotificationService: notifications }));
vi.mock("../appointment/appointment.notifications", () => ({ sendAppointmentConfirmationEmail: vi.fn(), sendAppointmentCancelledEmail: vi.fn() }));
vi.mock("./payment.utils", () => ({ buildInvoicePdf: vi.fn(async () => Buffer.from("%PDF-")), INVOICE_DESIGN: "test" }));
vi.mock("../diagnostic/diagnostic.utils", () => ({ emailTestInvoice: vi.fn(async () => true), buildTestInvoicePdf: vi.fn() }));

const { PaymentService } = await import("./payment.service");
const { PaymentAdminService } = await import("./payment.admin.service");
const { DiagnosticLabService } = await import("../diagnostic/diagnostic.lab.service");
const { DiagnosticService } = await import("../diagnostic/diagnostic.service");

const admin = { userId: "u-admin", email: "admin@test.local", role: Role.ADMIN };

const visitSession = (over: Record<string, unknown> = {}) => ({
    id: "cs_visit",
    payment_status: "paid",
    payment_intent: "pi_1",
    metadata: { appointmentId: "ap-1", paymentId: "pay-1" },
    ...over,
});
const visit = (payment: Record<string, unknown> | null, over: Record<string, unknown> = {}) => ({
    id: "ap-1",
    status: AppointmentStatus.SCHEDULED,
    expectedTime: new Date("2030-01-01T10:00:00Z"),
    patient: { name: "Patient", email: "p@test.local" },
    doctor: { name: "Doctor" },
    payment: payment && { id: "pay-1", amount: 700, transactionId: "tx-1", ...payment },
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (work: unknown) =>
        typeof work === "function" ? (work as (tx: typeof db) => unknown)(db) : Promise.all(work as unknown[]));
    db.payment.findFirst.mockResolvedValue(null);
    db.diagnosticPayment.findFirst.mockResolvedValue(null);
});

describe("recording card payments once", () => {
    it("skips a Stripe event it has already processed", async () => {
        db.payment.findFirst.mockResolvedValue({ id: "pay-1" });
        const result = await PaymentService.handlerStripeWebhookEvent({ id: "evt_1", type: "checkout.session.completed", data: { object: visitSession() } } as never);
        expect(result.message).toContain("already processed");
        expect(db.appointment.findUnique).not.toHaveBeenCalled();
    });

    it("records a checkout once when the webhook and the success page both deliver it", async () => {
        db.appointment.findUnique.mockResolvedValue(visit({ status: PaymentStatus.PAID, method: PaymentMethod.CARD, paymentGatewayData: { id: "cs_visit" } }));
        const result = await PaymentService.fulfillCheckoutSession(visitSession(), "evt_2");
        expect(result.message).toBe("Payment already recorded");
        expect(db.payment.updateMany).not.toHaveBeenCalled();
        expect(events.onPaidTwice).not.toHaveBeenCalled();
    });

    it("when both arrive at the same moment, only the one that flips the row sends emails", async () => {
        db.appointment.findUnique.mockResolvedValue(visit({ status: PaymentStatus.UNPAID, method: null, paymentGatewayData: null }));
        db.payment.updateMany.mockResolvedValue({ count: 0 });
        const result = await PaymentService.fulfillCheckoutSession(visitSession(), "evt_3");
        expect(result.message).toBe("Payment already recorded");
        expect(db.payment.updateMany.mock.calls[0][0].where).toEqual({ id: "pay-1", status: PaymentStatus.UNPAID });
        expect(email.sendEmail).not.toHaveBeenCalled();
        expect(events.onPaymentSucceeded).not.toHaveBeenCalled();
    });

    it("flags a card payment for a visit already paid in cash, instead of ignoring it", async () => {
        db.appointment.findUnique.mockResolvedValue(visit({ status: PaymentStatus.PAID, method: PaymentMethod.CASH, paymentGatewayData: { flow: "CASH" } }));
        const result = await PaymentService.fulfillCheckoutSession(visitSession(), "evt_4");
        expect(result.message).toContain("flagged for refund");
        expect(events.onPaidTwice).toHaveBeenCalledWith("ap-1");
        expect(db.payment.updateMany).not.toHaveBeenCalled();
    });
});

describe("cash at the counter for a visit", () => {
    const unpaid = (gateway: unknown) => ({ id: "pay-1", status: PaymentStatus.UNPAID, method: null, paymentGatewayData: gateway, appointment: { status: AppointmentStatus.SCHEDULED } });

    it("is refused once the visit is paid", async () => {
        db.payment.findUnique.mockResolvedValue({ ...unpaid(null), status: PaymentStatus.PAID });
        await expect(PaymentAdminService.recordCashPayment("pay-1", admin)).rejects.toThrow("already paid");
    });

    it("is refused when the patient already paid online, and the card payment is recorded instead", async () => {
        db.payment.findUnique.mockResolvedValue(unpaid({ checkoutSessionId: "cs_visit" }));
        stripe.checkout.sessions.retrieve.mockResolvedValue(visitSession());
        db.appointment.findUnique.mockResolvedValue(visit({ status: PaymentStatus.UNPAID, method: null, paymentGatewayData: null }));
        db.payment.updateMany.mockResolvedValue({ count: 1 });
        await expect(PaymentAdminService.recordCashPayment("pay-1", admin)).rejects.toThrow("already paid this by card");
        expect(db.payment.updateMany).toHaveBeenCalledTimes(1);
        expect(db.payment.updateMany.mock.calls[0][0].data.method).toBe(PaymentMethod.CARD);
    });
});

describe("cash at the counter for lab tests", () => {
    const testPayment = (over: Record<string, unknown> = {}) => ({
        id: "dp-1",
        prescriptionId: "rx-1",
        amount: 500,
        status: PaymentStatus.UNPAID,
        method: null,
        stripeSessionId: "cs_lab",
        patient: { userId: "u-p" },
        prescription: { _count: { tests: 2 } },
        ...over,
    });
    const labSession = { id: "cs_lab", status: "complete", payment_status: "paid", amount_total: 50000, metadata: { kind: "DIAGNOSTIC", diagnosticPaymentId: "dp-1" } };

    it("checks the online checkout first: a card payment already made is recorded, and no cash is taken", async () => {
        db.diagnosticPayment.findUnique.mockResolvedValue(testPayment());
        stripe.checkout.sessions.retrieve.mockResolvedValue(labSession);
        db.diagnosticPayment.updateMany.mockResolvedValue({ count: 1 });
        await expect(DiagnosticLabService.recordCashPayment("rx-1", admin)).rejects.toThrow("already paid for these tests by card");
        expect(db.diagnosticPayment.updateMany).toHaveBeenCalledTimes(1);
        expect(db.diagnosticPayment.updateMany.mock.calls[0][0].data.method).toBe(PaymentMethod.CARD);
    });

    it("closes an open checkout before recording the cash", async () => {
        db.diagnosticPayment.findUnique.mockResolvedValue(testPayment());
        stripe.checkout.sessions.retrieve.mockResolvedValue({ ...labSession, status: "open", payment_status: "unpaid" });
        db.diagnosticPayment.updateMany.mockResolvedValue({ count: 1 });
        await DiagnosticLabService.recordCashPayment("rx-1", admin);
        expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_lab");
        const expiredFirst = stripe.checkout.sessions.expire.mock.invocationCallOrder[0] < db.diagnosticPayment.updateMany.mock.invocationCallOrder[0];
        expect(expiredFirst).toBe(true);
        expect(db.diagnosticPayment.updateMany.mock.calls[0][0].data.method).toBe(PaymentMethod.CASH);
    });

    it("doesn't take cash if the open checkout can't be closed", async () => {
        db.diagnosticPayment.findUnique.mockResolvedValue(testPayment());
        stripe.checkout.sessions.retrieve.mockResolvedValue({ ...labSession, status: "open", payment_status: "unpaid" });
        stripe.checkout.sessions.expire.mockRejectedValue(new Error("session is completing"));
        await expect(DiagnosticLabService.recordCashPayment("rx-1", admin)).rejects.toThrow("Refresh and check again");
        expect(db.diagnosticPayment.updateMany).not.toHaveBeenCalled();
    });

    it("flags a card payment that arrives after the cash, instead of ignoring it", async () => {
        db.diagnosticPayment.updateMany.mockResolvedValue({ count: 0 });
        db.diagnosticPayment.findUnique.mockResolvedValue({ status: PaymentStatus.PAID, method: PaymentMethod.CASH, stripeSessionId: "cs_lab" });
        const result = await DiagnosticService.fulfillCheckout(labSession, "evt_9");
        expect(result.message).toContain("flagged for refund");
        expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: "Refund needed" }));
    });

    it("stays quiet when the same card checkout is simply delivered twice", async () => {
        db.diagnosticPayment.updateMany.mockResolvedValue({ count: 0 });
        db.diagnosticPayment.findUnique.mockResolvedValue({ status: PaymentStatus.PAID, method: PaymentMethod.CARD, stripeSessionId: "cs_lab" });
        const result = await DiagnosticService.fulfillCheckout(labSession, "evt_10");
        expect(result.message).toBe("Already recorded");
        expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    });
});

describe("refunds", () => {
    it("lab tests: a full refund only (never a chosen amount), once, and never twice", async () => {
        db.diagnosticPayment.findUnique.mockResolvedValue({ id: "dp-1", amount: 500, status: PaymentStatus.PAID, method: PaymentMethod.CARD, stripeSessionId: "cs_lab", paymentGatewayData: { payment_intent: "pi_lab" }, patient: { userId: "u-p" } });
        stripe.refunds.create.mockResolvedValue({ id: "re_1" });
        await DiagnosticLabService.refundPayment("rx-1", admin, "Test not needed");
        const [params, options] = stripe.refunds.create.mock.calls[0];
        expect(params).not.toHaveProperty("amount");
        expect(params.payment_intent).toBe("pi_lab");
        expect(options).toEqual({ idempotencyKey: "test-refund-dp-1" });

        db.diagnosticPayment.findUnique.mockResolvedValue({ id: "dp-1", status: PaymentStatus.REFUNDED, patient: { userId: "u-p" } });
        await expect(DiagnosticLabService.refundPayment("rx-1", admin, "again")).rejects.toThrow("already refunded");
    });

    it("visits: a full refund only (never a chosen amount)", async () => {
        db.payment.findUnique.mockResolvedValue({
            id: "pay-1", amount: 700, status: PaymentStatus.PAID, method: PaymentMethod.CARD, transactionId: "tx-1",
            paymentGatewayData: { payment_intent: "pi_visit" },
            appointment: { id: "ap-1", status: AppointmentStatus.SCHEDULED, expectedTime: new Date(), patient: { name: "P", email: "p@test.local" }, doctor: { name: "D" } },
        });
        stripe.refunds.create.mockResolvedValue({ id: "re_2" });
        db.payment.update.mockResolvedValue({ id: "pay-1" });
        await PaymentAdminService.refundPayment("pay-1", admin, { reason: "Doctor unavailable" });
        expect(stripe.refunds.create.mock.calls[0][0]).not.toHaveProperty("amount");
    });
});
