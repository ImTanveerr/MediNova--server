import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { codeLimiter, loginLimiter, registerLimiter } from "../../middleware/rateLimiter";
import { validateRequest } from "../../middleware/validateRequest";
import { AuthController } from "./auth.controller";
import { AuthValidation } from "./auth.validation";

const router = Router()

router.post("/register", registerLimiter, validateRequest(AuthValidation.registerZodSchema), AuthController.registerPatient)
router.post("/login", loginLimiter, validateRequest(AuthValidation.loginZodSchema), AuthController.loginUser)
router.get("/me", checkAuth(Role.ADMIN, Role.DOCTOR, Role.PATIENT, Role.SUPER_ADMIN), AuthController.getMe)
router.post("/refresh-token", AuthController.getNewToken)
router.post("/change-password", checkAuth(Role.ADMIN, Role.DOCTOR, Role.PATIENT, Role.SUPER_ADMIN), codeLimiter, validateRequest(AuthValidation.changePasswordZodSchema), AuthController.changePassword)
router.post("/logout", checkAuth(Role.ADMIN, Role.DOCTOR, Role.PATIENT, Role.SUPER_ADMIN), AuthController.logoutUser)
router.post("/verify-email", codeLimiter, validateRequest(AuthValidation.verifyEmailZodSchema), AuthController.verifyEmail)
router.post("/forget-password", codeLimiter, validateRequest(AuthValidation.forgetPasswordZodSchema), AuthController.forgetPassword)
router.post("/reset-password", codeLimiter, validateRequest(AuthValidation.resetPasswordZodSchema), AuthController.resetPassword)

router.get("/login/google", AuthController.googleLogin);
router.get("/google/success", AuthController.googleLoginSuccess);
router.get("/oauth/error", AuthController.handleOAuthError);

export const AuthRoutes = router;