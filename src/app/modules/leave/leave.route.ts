import { Router } from "express";
import { FRONT_DESK } from "../../utils/roles";
import { Role } from "../../../generated/prisma/enums";
import { audit } from "../../middleware/audit";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { LeaveController } from "./leave.controller";
import { createLeaveZodSchema, createMyLeaveZodSchema } from "./leave.validation";

const router = Router();
const doctor = checkAuth(Role.DOCTOR);
const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);

// A doctor's own leave.
router.get("/my", doctor, LeaveController.listMine);
router.post("/my", doctor, audit("leave.create", "doctorLeave"), validateRequest(createMyLeaveZodSchema), LeaveController.createMine);
router.delete("/my/:id", doctor, audit("leave.delete", "doctorLeave"), LeaveController.removeMine);

// Admins manage any doctor's leave; the front desk can see it and the visits it affects.
router.get("/", checkAuth(...FRONT_DESK), LeaveController.list);
router.get("/conflicts", checkAuth(...FRONT_DESK), LeaveController.conflicts);
router.post("/", admin, audit("leave.create", "doctorLeave"), validateRequest(createLeaveZodSchema), LeaveController.create);
router.delete("/:id", admin, audit("leave.delete", "doctorLeave"), LeaveController.remove);

export const LeaveRoutes = router;
