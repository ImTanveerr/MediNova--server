import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { FamilyController } from "./family.controller";
import { FamilyValidation } from "./family.validation";
import { submissionLimiter } from "../../middleware/rateLimiter";

const router = Router();
const patient = checkAuth(Role.PATIENT);

router.get("/", patient, FamilyController.getMyFamily);
router.post("/", patient, submissionLimiter, validateRequest(FamilyValidation.createFamilyMemberZodSchema), FamilyController.addMember);
router.patch("/:id", patient, validateRequest(FamilyValidation.updateFamilyMemberZodSchema), FamilyController.updateMember);
router.delete("/:id", patient, FamilyController.removeMember);

export const FamilyRoutes = router;
