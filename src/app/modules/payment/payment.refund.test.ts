import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppointmentStatus, PaymentMethod, PaymentStatus } from "../../../generated/prisma/enums";

// ---- fakes for everything outside the refund rules -------------------------------
const db = vi.hoisted(() => ({
    payment: { findUnique: vi.fn(), update: vi.fn() },
    appointment: { update: vi.fn() },
    $transaction: vi.fn(),
}));
const stripeRefunds = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("../../lib/prisma", () => ({ prisma: db }));
vi.mock("../../config/stripe.config", () => ({ stripe: { refunds: stripeRefunds, checkout: { sessions: { retrieve: vi.fn() } } } }));
vi.mock("../../config/env", () => ({ envVars: {} }));
vi.mock("../../config/cloudinary.config", () => ({ uploadPdfToCloudinary: vi.fn() }));
vi.mock("../../integrations/email", () => ({ sendEmail: vi.fn() }));
vi.mock("../../integrations/pdfDocument", () => ({ fmtDate: vi.fn() }));
vi.mock("../notification/notification.events", () => ({ onAppointmentCancelled: vi.fn(), onPaymentSucceeded: vi.fn(), onRefunded: vi.fn() }));
vi.mock("../appointment/appointment.notifications", () => ({ sendAppointmentCancelledEmail: vi.fn() }));
vi.mock("./payment.service", () => ({ PaymentService: {} }));
vi.mock("./payment.utils", () => ({ buildInvoicePdf: vi.fn(), INVOICE_DESIGN: "test" }));

const { PaymentAdminService } = await import("./payment.admin.service");
const admin = { userId: "u1", email: "admin@test.local", role: "ADMIN" } as never;

const paymentRow = (over: Record<string, unknown> = {}) => ({
    id: "pay-1",
    amount: 700,
    status: PaymentStatus.PAID,
    method: PaymentMethod.CASH,
    transactionId: "tx-1",
    paymentGatewayData: null,
    appointment: {
        id: "appt-1",
        status: AppointmentStatus.SCHEDULED as AppointmentStatus,
        expectedTime: new Date("2026-12-12T12:00:00Z"),
        patient: { name: "Patient", email: "p@test.local" },
        doctor: { name: "Doctor" },
    },
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db));
});

describe("refunding a payment", () => {
    it("refuses a payment that isn't paid", async () => {
        db.payment.findUnique.mockResolvedValue(paymentRow({ status: PaymentStatus.UNPAID }));
        await expect(PaymentAdminService.refundPayment("pay-1", admin, {})).rejects.toThrow("Only paid payments can be refunded.");
    });

    it("refuses to refund twice", async () => {
        db.payment.findUnique.mockResolvedValue(paymentRow({ status: PaymentStatus.REFUNDED }));
        await expect(PaymentAdminService.refundPayment("pay-1", admin, {})).rejects.toThrow("already refunded");
    });

    it("needs a reason when the visit already happened", async () => {
        const row = paymentRow();
        row.appointment.status = AppointmentStatus.COMPLETED;
        db.payment.findUnique.mockResolvedValue(row);
        await expect(PaymentAdminService.refundPayment("pay-1", admin, { reason: "  " })).rejects.toThrow("Give a reason");
    });

    it("records a cash refund without calling Stripe, and can cancel the visit", async () => {
        db.payment.findUnique.mockResolvedValue(paymentRow());
        await PaymentAdminService.refundPayment("pay-1", admin, { reason: "Doctor unavailable", cancelAppointment: true }).catch(() => undefined);
        expect(stripeRefunds.create).not.toHaveBeenCalled();
        expect(db.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: PaymentStatus.REFUNDED, refundReason: "Doctor unavailable" }) }));
        expect(db.appointment.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ paymentStatus: PaymentStatus.REFUNDED, status: AppointmentStatus.CANCELED, tokenNumber: null }) }),
        );
    });

    it("refunds a card payment through Stripe once (idempotency key)", async () => {
        db.payment.findUnique.mockResolvedValue(paymentRow({ method: PaymentMethod.CARD, paymentGatewayData: { payment_intent: "pi_123" } }));
        stripeRefunds.create.mockResolvedValue({ id: "re_1" });
        await PaymentAdminService.refundPayment("pay-1", admin, {}).catch(() => undefined);
        expect(stripeRefunds.create).toHaveBeenCalledWith(expect.objectContaining({ payment_intent: "pi_123" }), { idempotencyKey: "refund-pay-1" });
        expect(db.payment.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ stripeRefundId: "re_1" }) }));
    });
});
