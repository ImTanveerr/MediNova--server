import z from "zod";
import { Role, UserStatus } from "../../../generated/prisma/enums";

export const updateAdminZodSchema = z.object({
    admin: z.object({
        // Same limits as the website's edit-admin form.
        name: z.string("Name must be a string").trim().min(1, "Name is required").max(30, "Name must be at most 30 characters").optional(),
        profilePhoto: z.url("Profile photo must be a valid URL").optional(),
        contactNumber: z.string("Contact number must be a string").min(11, "Contact number must be at least 11 characters").max(14, "Contact number must be at most 14 characters").optional(),
    }).optional()
})

export const changeUserStatusZodSchema = z.object({
    userId: z.string("User is required").min(1, "User is required"),
    userStatus: z.enum(UserStatus, "Status must be ACTIVE, BLOCKED or DELETED"),
})

export const changeUserRoleZodSchema = z.object({
    userId: z.string("User is required").min(1, "User is required"),
    role: z.enum(Role, "Unknown role"),
})
