import { Router } from "express";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { optionalAuth } from "../../middleware/optionalAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { DoctorController } from "./doctor.controller";
import { updateDoctorZodSchema } from "./doctor.validation";

const router = Router();

// Public list; admins (detected via optionalAuth) get full records, others public-safe fields only.
router.get("/",
    optionalAuth,
    DoctorController.getAllDoctors);
// Public, patient-facing profile (safe field whitelist). The full record below stays admin-only
// because it includes every appointment with patient records and prescriptions.
router.get("/:id/public",
    DoctorController.getPublicDoctorById);
router.get("/:id",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN),
    DoctorController.getDoctorById);
router.patch("/:id",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN), audit("doctor.update", "doctor"),
    validateRequest(updateDoctorZodSchema), DoctorController.updateDoctor);
router.delete("/:id",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN), audit("doctor.delete", "doctor"),
    DoctorController.deleteDoctor);

export const DoctorRoutes = router;