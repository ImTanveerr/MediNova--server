import { Router } from "express";
import { audit } from "../../middleware/audit";
import { Role } from "../../../generated/prisma/enums";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { AdminController } from "./admin.controller";
import { changeUserRoleZodSchema, changeUserStatusZodSchema, updateAdminZodSchema } from "./admin.validation";

const router = Router();

// Static paths must be registered before "/:id" or they get matched as an id.
router.patch("/change-user-status",
    checkAuth(Role.SUPER_ADMIN, Role.ADMIN), audit("user.status", "user"),
    validateRequest(changeUserStatusZodSchema),
    AdminController.changeUserStatus);
router.patch("/change-user-role",
    checkAuth(Role.SUPER_ADMIN), audit("user.role", "user"),
    validateRequest(changeUserRoleZodSchema),
    AdminController.changeUserRole);

router.get("/",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN),
    AdminController.getAllAdmins);
router.get("/:id",
    checkAuth(Role.ADMIN, Role.SUPER_ADMIN),
    AdminController.getAdminById);
router.patch("/:id",
    checkAuth(Role.SUPER_ADMIN), audit("admin.update", "admin"),
    validateRequest(updateAdminZodSchema), AdminController.updateAdmin);
router.delete("/:id",
    checkAuth(Role.SUPER_ADMIN), audit("admin.delete", "admin"),
    AdminController.deleteAdmin);



export const AdminRoutes = router;