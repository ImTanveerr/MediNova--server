import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { ReportController } from "./report.controller";

const router = Router();
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);

// ?from=YYYY-MM-DD&to=YYYY-MM-DD (clinic dates, inclusive; default: last 30 days)
router.get("/", admin, ReportController.getReport);
router.get("/export/appointments", admin, ReportController.exportAppointments);
router.get("/export/payments", admin, ReportController.exportPayments);

export const ReportRoutes = router;
