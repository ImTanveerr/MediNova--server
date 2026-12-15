
import { Router } from "express";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { uploadLimiter } from "../../middleware/rateLimiter";
import { uploadSpecialtyIcon } from "../../middleware/upload/uploadSpecialtyIcon";
import { validateRequest } from "../../middleware/validateRequest";
import { SpecialtyController } from "./specialty.controller";
import { SpecialtyValidation } from "./specialty.validation";

const router = Router();

router.post('/', 
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN), audit("specialty.create", "specialty"), 
    uploadLimiter,
    uploadSpecialtyIcon,
    validateRequest(SpecialtyValidation.createSpecialtyZodSchema),
    SpecialtyController.createSpecialty);
router.get('/', SpecialtyController.getAllSpecialties);
router.delete('/:id', checkAuth(Role.ADMIN, Role.SUPER_ADMIN), audit("specialty.delete", "specialty"), SpecialtyController.deleteSpecialty);

export const SpecialtyRoutes = router;