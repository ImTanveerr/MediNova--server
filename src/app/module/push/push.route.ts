import express from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { PushController } from "./push.controller";
import { PushValidation } from "./push.validation";

const router = express.Router();
const anyUser = checkAuth(Role.SUPER_ADMIN, Role.ADMIN, Role.DOCTOR, Role.PATIENT);

// The VAPID public key is public by design; browsers need it to subscribe.
router.get("/public-key", PushController.getPublicKey);
router.post("/subscribe", anyUser, validateRequest(PushValidation.subscribeZodSchema), PushController.subscribe);
router.post("/unsubscribe", anyUser, validateRequest(PushValidation.unsubscribeZodSchema), PushController.unsubscribe);

export const PushRoutes = router;
