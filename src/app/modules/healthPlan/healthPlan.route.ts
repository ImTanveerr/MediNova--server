import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { HealthPlanController } from "./healthPlan.controller";
import { HealthPlanValidation } from "./healthPlan.validation";
import { submissionLimiter } from "../../middleware/rateLimiter";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const patient = checkAuth(Role.PATIENT);

// Public: active plans (no sign-in).
router.get("/", HealthPlanController.getPublicPlans);

// Patient: request a plan and follow their requests.
router.get("/my-requests", patient, HealthPlanController.getMyRequests);
router.patch("/my-requests/:id/cancel", patient, HealthPlanController.cancelMyRequest);
router.post("/:id/request", patient, submissionLimiter, validateRequest(HealthPlanValidation.requestPlanZodSchema), HealthPlanController.requestPlan);

// Admin: manage plans and handle requests.
router.get("/all", admin, HealthPlanController.getAllPlans);
router.get("/requests", admin, HealthPlanController.getRequests);
router.patch("/requests/:id", admin, validateRequest(HealthPlanValidation.updateRequestZodSchema), HealthPlanController.updateRequest);
router.post("/", admin, validateRequest(HealthPlanValidation.createPlanZodSchema), HealthPlanController.createPlan);
router.patch("/:id", admin, validateRequest(HealthPlanValidation.updatePlanZodSchema), HealthPlanController.updatePlan);
router.delete("/:id", admin, HealthPlanController.deletePlan);

export const HealthPlanRoutes = router;
