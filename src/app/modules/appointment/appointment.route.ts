import { Router } from "express";
import { FRONT_DESK } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { AppointmentController } from "./appointment.controller";
import { AppointmentValidation } from "./appointment.validation";
import { idempotent } from "../../middleware/idempotent";
import { bookingLimiter, checkoutLimiter } from "../../middleware/rateLimiter";

const router = Router();

router.post("/book-appointment", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.bookAppointmentZodSchema), idempotent, AppointmentController.bookAppointment);
router.get("/my-appointments", checkAuth(Role.PATIENT, Role.DOCTOR), AppointmentController.getMyAppointments);
router.patch("/change-appointment-status/:id", checkAuth(Role.PATIENT, Role.DOCTOR, ...FRONT_DESK), audit("appointment.status", "appointment"), validateRequest(AppointmentValidation.changeStatusZodSchema), AppointmentController.changeAppointmentStatus);
router.patch("/:id/reschedule", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.rescheduleZodSchema), AppointmentController.rescheduleAppointment);
router.patch("/:id/no-show", checkAuth(Role.DOCTOR, ...FRONT_DESK), audit("appointment.noShow", "appointment"), validateRequest(AppointmentValidation.noShowZodSchema), AppointmentController.setNoShow);
router.get("/my-single-appointment/:id", checkAuth(Role.PATIENT, Role.DOCTOR), AppointmentController.getMySingleAppointment);
router.get("/all-appointments", checkAuth(...FRONT_DESK), AppointmentController.getAllAppointments);
router.post("/book-appointment-with-pay-later", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.bookAppointmentZodSchema), idempotent, AppointmentController.bookAppointmentWithPayLater);
router.post("/initiate-payment/:id", checkAuth(Role.PATIENT), checkoutLimiter, idempotent, AppointmentController.initiatePayment);

export const AppointmentRoutes = router;