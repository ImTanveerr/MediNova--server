import { Router } from "express";
import { FRONT_DESK } from "../../utils/roles";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { bookingLimiter } from "../../middleware/rateLimiter";
import { validateRequest } from "../../middleware/validateRequest";
import { WaitlistController } from "./waitlist.controller";
import { joinWaitlistZodSchema } from "./waitlist.validation";

const router = Router();
const patient = checkAuth(Role.PATIENT);

router.post("/", patient, bookingLimiter, validateRequest(joinWaitlistZodSchema), WaitlistController.join);
router.get("/my", patient, WaitlistController.listMine);
router.delete("/my/:id", patient, WaitlistController.leave);
router.get("/", checkAuth(...FRONT_DESK), WaitlistController.listWaiting);

export const WaitlistRoutes = router;
