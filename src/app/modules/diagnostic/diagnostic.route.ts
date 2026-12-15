import { Router } from "express";
import { FRONT_DESK, LAB } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { uploadLabReport } from "../../middleware/upload/uploadLabReport";
import { validateRequest } from "../../middleware/validateRequest";
import { DiagnosticController } from "./diagnostic.controller";
import { DiagnosticValidation } from "./diagnostic.validation";
import { idempotent } from "../../middleware/idempotent";
import { checkoutLimiter, uploadLimiter } from "../../middleware/rateLimiter";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const lab = checkAuth(...LAB);
const frontDesk = checkAuth(...FRONT_DESK);
const labOrDesk = checkAuth(Role.ADMIN, Role.SUPER_ADMIN, Role.LAB_TECHNICIAN, Role.RECEPTIONIST);

// Public price list (no sign-in): active tests only.
router.get("/catalog", DiagnosticController.getPublicCatalog);

// Catalog: everyone signed in can read it (doctors and patients see active tests only).
router.get("/tests", checkAuth(Role.ADMIN, Role.SUPER_ADMIN, Role.DOCTOR, Role.PATIENT, Role.LAB_TECHNICIAN, Role.RECEPTIONIST), DiagnosticController.getTests);
router.post("/tests", admin, audit("labTest.create", "diagnosticTest"), validateRequest(DiagnosticValidation.createDiagnosticTestZodSchema), DiagnosticController.createTest);
router.patch("/tests/:id", admin, audit("labTest.update", "diagnosticTest"), validateRequest(DiagnosticValidation.updateDiagnosticTestZodSchema), DiagnosticController.updateTest);
router.delete("/tests/:id", admin, audit("labTest.delete", "diagnosticTest"), DiagnosticController.deleteTest);

// Patient: their prescribed tests, and paying for them with Stripe.
router.get("/my-tests", checkAuth(Role.PATIENT), DiagnosticController.getMyTests);
router.post("/my-tests/:prescriptionId/checkout", checkAuth(Role.PATIENT), checkoutLimiter, idempotent, DiagnosticController.createCheckout);
router.get("/verify-session/:sessionId", checkAuth(Role.PATIENT), DiagnosticController.verifySession);

// Admin: every prescription's tests and whether they're paid.
router.get("/orders", labOrDesk, DiagnosticController.getOrders);
router.post("/orders/:prescriptionId/record-cash", frontDesk, audit("labPayment.cash", "prescription"), validateRequest(DiagnosticValidation.recordCashZodSchema), idempotent, DiagnosticController.recordCashPayment);
router.post("/orders/:prescriptionId/refund", admin, audit("labPayment.refund", "prescription"), validateRequest(DiagnosticValidation.refundZodSchema), DiagnosticController.refundPayment);
router.post("/orders/:prescriptionId/resend-invoice", admin, audit("labPayment.resendInvoice", "prescription"), DiagnosticController.resendInvoice);
// The invoice PDF: patients their own, admins any.
router.get("/orders/:prescriptionId/invoice", checkAuth(Role.PATIENT, ...FRONT_DESK), DiagnosticController.getInvoicePdf);

// Lab progress on each prescribed test.
router.patch("/ordered-tests/:testId/status", lab, audit("labOrder.status", "prescriptionTest"), validateRequest(DiagnosticValidation.testStatusZodSchema), DiagnosticController.setTestStatus);
router.post("/ordered-tests/:testId/report", lab, audit("labOrder.reportUpload", "prescriptionTest"), uploadLimiter, uploadLabReport, DiagnosticController.uploadReport);
router.delete("/ordered-tests/:testId/report", lab, audit("labOrder.reportDelete", "prescriptionTest"), DiagnosticController.removeReport);
router.put("/ordered-tests/:testId/results", lab, audit("labOrder.resultsSave", "prescriptionTest"), validateRequest(DiagnosticValidation.resultsZodSchema), DiagnosticController.saveResults);
router.delete("/ordered-tests/:testId/results", lab, audit("labOrder.resultsClear", "prescriptionTest"), DiagnosticController.clearResults);
router.get("/ordered-tests/:testId/report/view", checkAuth(Role.PATIENT, Role.DOCTOR, ...LAB), DiagnosticController.getReportViewUrl);

export const DiagnosticRoutes = router;
