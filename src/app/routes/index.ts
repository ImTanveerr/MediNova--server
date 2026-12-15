import { Router } from "express";
import { AdminRoutes } from "../modules/admin/admin.route";
import { AuditRoutes } from "../modules/audit/audit.route";
import { LeaveRoutes } from "../modules/leave/leave.route";
import { WaitlistRoutes } from "../modules/waitlist/waitlist.route";
import { AdmissionRoutes, WardRoutes } from "../modules/ward/ward.route";
import { AppointmentRoutes } from "../modules/appointment/appointment.route";
import { AuthRoutes } from "../modules/auth/auth.route";
import { AvailabilityRoutes } from "../modules/availability/availability.route";
import { DiagnosticRoutes } from "../modules/diagnostic/diagnostic.route";
import { HealthPlanRoutes } from "../modules/healthPlan/healthPlan.route";
import { MedicineRoutes } from "../modules/medicine/medicine.route";
import { PushRoutes } from "../modules/push/push.route";
import { ReportRoutes } from "../modules/report/report.route";
import { QueueRoutes } from "../modules/queue/queue.route";
import { FamilyRoutes } from "../modules/family/family.route";
import { NgoRoutes } from "../modules/ngo/ngo.route";
import { DoctorRoutes } from "../modules/doctor/doctor.route";
import { NotificationRoutes } from "../modules/notification/notification.route";
import { PatientRoutes } from "../modules/patient/patient.route";
import { PaymentRoutes } from "../modules/payment/payment.route";
import { PrescriptionRoutes } from "../modules/prescription/prescription.route";
import { ReviewRoutes } from "../modules/review/review.route";
import { SpecialtyRoutes } from "../modules/specialty/specialty.route";
import { StatsRoutes } from "../modules/stats/stats.route";
import { UserRoutes } from "../modules/user/user.route";

const router = Router();

router.use("/auth", AuthRoutes);
router.use("/specialties", SpecialtyRoutes)
router.use("/users", UserRoutes)
router.use("/patients", PatientRoutes)
router.use("/family", FamilyRoutes)
router.use("/ngos", NgoRoutes)
router.use("/doctors", DoctorRoutes)
router.use("/admins", AdminRoutes)
router.use("/availability", AvailabilityRoutes)
router.use("/appointments", AppointmentRoutes)
router.use("/prescriptions", PrescriptionRoutes)
router.use("/diagnostics", DiagnosticRoutes)
router.use("/queue", QueueRoutes);
router.use("/push", PushRoutes);
router.use("/health-plans", HealthPlanRoutes);
router.use("/medicines", MedicineRoutes);
router.use("/reports", ReportRoutes);
router.use("/reviews", ReviewRoutes)
router.use("/stats", StatsRoutes)
router.use("/payments", PaymentRoutes)
router.use("/notifications", NotificationRoutes)
router.use("/audit-logs", AuditRoutes)
router.use("/leaves", LeaveRoutes)
router.use("/waitlist", WaitlistRoutes)
router.use("/wards", WardRoutes)
router.use("/admissions", AdmissionRoutes)


export const IndexRoutes = router;