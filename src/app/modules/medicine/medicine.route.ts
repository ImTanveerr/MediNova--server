import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { MedicineController } from "./medicine.controller";
import { MedicineValidation } from "./medicine.validation";
import { submissionLimiter } from "../../middleware/rateLimiter";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const patient = checkAuth(Role.PATIENT);

// Public price list (no sign-in): active medicines, ?search=&form=&page=&limit=
router.get("/", MedicineController.getCatalog);

// Patient orders (cash on delivery).
router.post("/orders", patient, submissionLimiter, validateRequest(MedicineValidation.createOrderZodSchema), MedicineController.createOrder);
router.get("/my-orders", patient, MedicineController.getMyOrders);
router.patch("/my-orders/:id/cancel", patient, validateRequest(MedicineValidation.cancelMyOrderZodSchema), MedicineController.cancelMyOrder);

// Admin: catalog and order handling.
router.get("/all", admin, MedicineController.getAll);
router.get("/orders", admin, MedicineController.getOrders);
router.patch("/orders/:id", admin, validateRequest(MedicineValidation.updateOrderZodSchema), MedicineController.updateOrder);
router.post("/", admin, validateRequest(MedicineValidation.createMedicineZodSchema), MedicineController.create);
router.patch("/:id", admin, validateRequest(MedicineValidation.updateMedicineZodSchema), MedicineController.update);
router.delete("/:id", admin, MedicineController.remove);

export const MedicineRoutes = router;
