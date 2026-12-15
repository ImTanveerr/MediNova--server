import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { UserController } from "./user.controller";
import { uploadProfilePhoto } from "../../middleware/upload/uploadProfilePhoto";
import { createAdminZodSchema, createDoctorZodSchema, updateMyProfileZodSchema } from "./user.validation";
import { uploadLimiter } from "../../middleware/rateLimiter";


const router = Router();


router.post("/create-doctor",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN),
    validateRequest(createDoctorZodSchema),
    UserController.createDoctor);


router.post("/create-admin",
    checkAuth(Role.SUPER_ADMIN, Role.ADMIN),
    validateRequest(createAdminZodSchema),
    UserController.createAdmin);

// Any signed-in user: edit own name/contact/address and profile photo (multipart, field "profilePhoto").
router.patch("/me",
    checkAuth(Role.SUPER_ADMIN, Role.ADMIN, Role.DOCTOR, Role.PATIENT),
    uploadLimiter,
    uploadProfilePhoto,
    validateRequest(updateMyProfileZodSchema),
    UserController.updateMyProfile);

export const UserRoutes = router;