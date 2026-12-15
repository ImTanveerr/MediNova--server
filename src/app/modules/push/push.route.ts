import express from "express";
import { ALL_ROLES } from "../../utils/roles";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { PushController } from "./push.controller";
import { PushValidation } from "./push.validation";

const router = express.Router();
const anyUser = checkAuth(...ALL_ROLES);

// The VAPID public key is public by design; browsers need it to subscribe.
router.get("/public-key", PushController.getPublicKey);
router.post("/subscribe", anyUser, validateRequest(PushValidation.subscribeZodSchema), PushController.subscribe);
router.post("/unsubscribe", anyUser, validateRequest(PushValidation.unsubscribeZodSchema), PushController.unsubscribe);

export const PushRoutes = router;
