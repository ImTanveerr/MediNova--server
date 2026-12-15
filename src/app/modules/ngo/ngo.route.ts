import { Router } from "express";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { contactFormLimiter } from "../../middleware/rateLimiter";
import { validateRequest } from "../../middleware/validateRequest";
import { NgoController } from "./ngo.controller";
import { NgoValidation } from "./ngo.validation";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);

// Public: an NGO asks to partner (no account needed).
router.post("/inquiries", contactFormLimiter, validateRequest(NgoValidation.createInquiryZodSchema), NgoController.createInquiry);

router.get("/inquiries", admin, NgoController.getInquiries);
router.patch("/inquiries/:id", admin, audit("ngoInquiry.status", "ngoInquiry"), validateRequest(NgoValidation.updateInquiryZodSchema), NgoController.updateInquiry);

export const NgoRoutes = router;
