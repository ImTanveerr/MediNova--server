import { Router } from "express";
import { ALL_ROLES } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { UserController } from "./user.controller";
import { uploadProfilePhoto } from "../../middleware/upload/uploadProfilePhoto";
import { createAdminZodSchema, createDoctorZodSchema, updateMyProfileZodSchema, setLanguageZodSchema } from "./user.validation";
import { uploadLimiter } from "../../middleware/rateLimiter";


const router = Router();


router.post("/create-doctor",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN), audit("doctor.create", "doctor"),
    validateRequest(createDoctorZodSchema),
    UserController.createDoctor);


router.post("/create-admin",
    checkAuth(Role.SUPER_ADMIN, Role.ADMIN), audit("admin.create", "admin"),
    validateRequest(createAdminZodSchema),
    UserController.createAdmin);

// Any signed-in user: edit own name/contact/address and profile photo (multipart, field "profilePhoto").
router.patch("/me",
    checkAuth(...ALL_ROLES),
    uploadLimiter,
    uploadProfilePhoto,
    validateRequest(updateMyProfileZodSchema),
    UserController.updateMyProfile);

// Any signed-in user: the language of their emails, texts and alerts.
router.patch("/me/language", checkAuth(...ALL_ROLES), validateRequest(setLanguageZodSchema), UserController.setLanguage);

export const UserRoutes = router;