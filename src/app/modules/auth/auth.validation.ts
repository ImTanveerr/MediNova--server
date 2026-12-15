import z from "zod";

/** Same rules as the website's password checklist (sign-up, reset and change password). */
export const strongPassword = z
    .string("Password is required")
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters")
    .regex(/[a-z]/, "Password needs a lowercase letter")
    .regex(/[A-Z]/, "Password needs an uppercase letter")
    .regex(/\d/, "Password needs a number");

const email = z.email("Enter a valid email address").max(254, "Email is too long");
const otp = z.string("Code is required").regex(/^\d{6}$/, "The code is 6 digits");

const registerZodSchema = z.object({
    name: z.string("Name is required").trim().min(2, "Name must be at least 2 characters").max(100, "Name must be at most 100 characters"),
    email,
    password: strongPassword,
});

/**
 * Login only checks that a password was sent: admin-created accounts start with a short
 * temporary password, and strength rules apply when a password is set, not when it's used.
 */
const loginZodSchema = z.object({
    email,
    password: z.string("Password is required").min(1, "Password is required").max(128, "Password is too long"),
});

const changePasswordZodSchema = z.object({
    currentPassword: z.string("Current password is required").min(1, "Current password is required").max(128, "Password is too long"),
    newPassword: strongPassword,
});

const verifyEmailZodSchema = z.object({ email, otp });

const forgetPasswordZodSchema = z.object({ email });

const resetPasswordZodSchema = z.object({ email, otp, newPassword: strongPassword });

export const AuthValidation = {
    registerZodSchema,
    loginZodSchema,
    changePasswordZodSchema,
    verifyEmailZodSchema,
    forgetPasswordZodSchema,
    resetPasswordZodSchema,
};
