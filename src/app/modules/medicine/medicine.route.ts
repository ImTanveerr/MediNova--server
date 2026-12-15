import { Router } from "express";
import { PHARMACY } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { MedicineController } from "./medicine.controller";
import { MedicineValidation } from "./medicine.validation";
import { idempotent } from "../../middleware/idempotent";
import { submissionLimiter } from "../../middleware/rateLimiter";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const pharmacy = checkAuth(...PHARMACY);
const patient = checkAuth(Role.PATIENT);

// Public price list (no sign-in): active medicines, ?search=&form=&page=&limit=
router.get("/", MedicineController.getCatalog);

// Patient orders (cash on delivery).
router.post("/orders", patient, submissionLimiter, validateRequest(MedicineValidation.createOrderZodSchema), idempotent, MedicineController.createOrder);
router.get("/my-orders", patient, MedicineController.getMyOrders);
router.patch("/my-orders/:id/cancel", patient, validateRequest(MedicineValidation.cancelMyOrderZodSchema), MedicineController.cancelMyOrder);

// Admin: catalog and order handling.
router.get("/all", pharmacy, MedicineController.getAll);
router.get("/orders", pharmacy, MedicineController.getOrders);
router.patch("/orders/:id", pharmacy, audit("medicineOrder.status", "medicineOrder"), validateRequest(MedicineValidation.updateOrderZodSchema), MedicineController.updateOrder);
router.post("/", pharmacy, audit("medicine.create", "medicine"), validateRequest(MedicineValidation.createMedicineZodSchema), MedicineController.create);
router.patch("/:id", pharmacy, audit("medicine.update", "medicine"), validateRequest(MedicineValidation.updateMedicineZodSchema), MedicineController.update);
router.delete("/:id", admin, audit("medicine.delete", "medicine"), MedicineController.remove);

export const MedicineRoutes = router;
