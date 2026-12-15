import z from "zod";
import { Role, UserStatus } from "../../../generated/prisma/enums";

export const updateAdminZodSchema = z.object({
    admin: z.object({
        name: z.string("Name must be a string").optional(),
        profilePhoto: z.url("Profile photo must be a valid URL").optional(),
        contactNumber: z.string("Contact number must be a string").min(11, "Contact number must be at least 11 characters").max(14, "Contact number must be at most 15 characters").optional(),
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
