import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentStatus } from "../../generated/prisma/enums";
import { sendEmail } from "../../app/integrations/email";
import { prisma } from "../../app/lib/prisma";
import { bookPayLaterSerial } from "../../app/modules/appointment/appointment.service";
import { PaymentService } from "../../app/modules/payment/payment.service";
import { futureSession, makeDoctor, makePatient, resetDatabase } from "./factory";

beforeEach(async () => {
    await resetDatabase();
    vi.mocked(sendEmail).mockClear();
});

const paidCheckout = (appointmentId: string, paymentId: string) => ({
    id: "cs_test_same_checkout",
    payment_status: "paid",
    payment_intent: "pi_test_1",
    metadata: { appointmentId, paymentId },
});

describe("card payments on a real database", () => {
    it("records a payment once when Stripe and the success page confirm it at the same moment", async () => {
        const { doctor } = await makeDoctor();
        const { patient } = await makePatient();
        const { appointment, payment } = await bookPayLaterSerial(patient.id, doctor, futureSession(4), null);
        vi.mocked(sendEmail).mockClear();

        const checkout = paidCheckout(appointment.id, payment.id);
        const results = await Promise.all([
            PaymentService.fulfillCheckoutSession(checkout, "evt_test_1"),
            PaymentService.fulfillCheckoutSession(checkout, null),
        ]);

        expect(results.map((r) => r.message).sort()).toEqual(["Payment already recorded", "Payment paid"]);
        const stored = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
        expect(stored.status).toBe(PaymentStatus.PAID);
        expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).paymentStatus).toBe(PaymentStatus.PAID);
        // One invoice email, not two.
        const invoices = vi.mocked(sendEmail).mock.calls.filter(([options]) => options.templateName === "invoice");
        expect(invoices).toHaveLength(1);
    });

    it("leaves a paid visit alone when the same checkout is delivered again later", async () => {
        const { doctor } = await makeDoctor();
        const { patient } = await makePatient();
        const { appointment, payment } = await bookPayLaterSerial(patient.id, doctor, futureSession(4), null);
        const checkout = paidCheckout(appointment.id, payment.id);

        await PaymentService.fulfillCheckoutSession(checkout, "evt_test_1");
        const again = await PaymentService.fulfillCheckoutSession(checkout, "evt_test_2");

        expect(again.message).toBe("Payment already recorded");
        expect(await prisma.payment.count({ where: { status: PaymentStatus.PAID } })).toBe(1);
    });
});
