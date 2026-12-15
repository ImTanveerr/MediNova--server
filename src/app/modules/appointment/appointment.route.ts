import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { AppointmentController } from "./appointment.controller";
import { AppointmentValidation } from "./appointment.validation";
import { bookingLimiter, checkoutLimiter } from "../../middleware/rateLimiter";

const router = Router();

router.post("/book-appointment", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.bookAppointmentZodSchema), AppointmentController.bookAppointment);
router.get("/my-appointments", checkAuth(Role.PATIENT, Role.DOCTOR), AppointmentController.getMyAppointments);
router.patch("/change-appointment-status/:id", checkAuth(Role.PATIENT, Role.DOCTOR, Role.ADMIN, Role.SUPER_ADMIN), validateRequest(AppointmentValidation.changeStatusZodSchema), AppointmentController.changeAppointmentStatus);
router.patch("/:id/reschedule", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.rescheduleZodSchema), AppointmentController.rescheduleAppointment);
router.patch("/:id/no-show", checkAuth(Role.DOCTOR, Role.ADMIN, Role.SUPER_ADMIN), validateRequest(AppointmentValidation.noShowZodSchema), AppointmentController.setNoShow);
router.get("/my-single-appointment/:id", checkAuth(Role.PATIENT, Role.DOCTOR), AppointmentController.getMySingleAppointment);
router.get("/all-appointments", checkAuth(Role.ADMIN, Role.SUPER_ADMIN), AppointmentController.getAllAppointments);
router.post("/book-appointment-with-pay-later", checkAuth(Role.PATIENT), bookingLimiter, validateRequest(AppointmentValidation.bookAppointmentZodSchema), AppointmentController.bookAppointmentWithPayLater);
router.post("/initiate-payment/:id", checkAuth(Role.PATIENT), checkoutLimiter, AppointmentController.initiatePayment);

export const AppointmentRoutes = router;