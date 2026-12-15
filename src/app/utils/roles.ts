import { Role } from "../../generated/prisma/enums";

/*
 * Who may do what, in one place. Routes pass these groups to checkAuth(...); services use the
 * helpers below. Each hospital staff role sees only its own part of the work.
 */

export const ADMIN_ROLES = [Role.SUPER_ADMIN, Role.ADMIN] as const;

/** Staff with a limited dashboard. Their accounts use the same profile table as admins. */
export const STAFF_ROLES = [Role.RECEPTIONIST, Role.NURSE, Role.LAB_TECHNICIAN, Role.PHARMACIST] as const;

/** Roles an admin account (Admin profile) can have: admins plus hospital staff. */
/** Every signed-in account, for routes about the user themselves (profile, notifications, password). */
export const ALL_ROLES = Object.values(Role);

export const ADMIN_PROFILE_ROLES = [...ADMIN_ROLES, ...STAFF_ROLES] as const;

/** Front desk: appointments, cash at the counter, patients, waitlist and leave. */
export const FRONT_DESK = [...ADMIN_ROLES, Role.RECEPTIONIST] as const;
/** Lab: ordered tests, results and reports. */
export const LAB = [...ADMIN_ROLES, Role.LAB_TECHNICIAN] as const;
/** Pharmacy: medicine catalog and orders. */
export const PHARMACY = [...ADMIN_ROLES, Role.PHARMACIST] as const;
/** Wards: the bed board and admissions. */
export const WARD = [...ADMIN_ROLES, Role.RECEPTIONIST, Role.NURSE] as const;

export const isAdminRole = (role: Role | string) => (ADMIN_ROLES as readonly string[]).includes(role);
export const isStaffRole = (role: Role | string) => (STAFF_ROLES as readonly string[]).includes(role);
/** Admins and hospital staff: anyone working for the hospital except doctors. */
export const isHospitalStaff = (role: Role | string) => isAdminRole(role) || isStaffRole(role);
