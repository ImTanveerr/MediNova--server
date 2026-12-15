import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { AuditController } from "./audit.controller";

const router = Router();

// Read-only, and only for the super admin. Entries can't be changed or deleted through the API.
router.get("/", checkAuth(Role.SUPER_ADMIN), AuditController.list);

export const AuditRoutes = router;
