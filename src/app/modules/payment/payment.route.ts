import { Router } from "express";
import { FRONT_DESK } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { PaymentValidation } from "./payment.validation";
import { idempotent } from "../../middleware/idempotent";
import { PaymentController } from "./payment.controller";

const router = Router();

// The Stripe webhook itself is mounted in app.ts (it needs the raw request body).

// Success page fallback: confirm a Checkout session with Stripe and record the payment.
router.get("/verify-session/:sessionId", checkAuth(Role.PATIENT), PaymentController.verifyCheckoutSession);

// Short-lived link to view the invoice PDF stored on Cloudinary (patients: their own; admins: any).
router.get("/invoice/:appointmentId", checkAuth(Role.PATIENT, ...FRONT_DESK), PaymentController.getInvoiceViewUrl);

// ---- Admin only: monitor payments and act on them ----
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const frontDesk = checkAuth(...FRONT_DESK);
router.get("/", frontDesk, PaymentController.getAllPayments);
router.get("/summary", frontDesk, PaymentController.getPaymentSummary);
router.get("/:id", frontDesk, PaymentController.getPaymentById);
router.post("/:id/sync", admin, audit("payment.sync", "payment"), PaymentController.syncWithStripe);
router.post("/:id/record-cash", frontDesk, audit("payment.cash", "payment"), validateRequest(PaymentValidation.recordCashPaymentZodSchema), idempotent, PaymentController.recordCashPayment);
router.post("/:id/refund", admin, audit("payment.refund", "payment"), validateRequest(PaymentValidation.refundPaymentZodSchema), PaymentController.refundPayment);
router.post("/:id/resend-invoice", admin, audit("payment.resendInvoice", "payment"), PaymentController.resendInvoice);

export const PaymentRoutes = router;
