import { describe, expect, it } from "vitest";
import { Role } from "../../generated/prisma/enums";
import { FRONT_DESK, isHospitalStaff, LAB, PHARMACY, WARD } from "./roles";

describe("staff role groups", () => {
    it("gives each staff role only its own area", () => {
        expect(LAB).toContain(Role.LAB_TECHNICIAN);
        expect(LAB).not.toContain(Role.PHARMACIST);
        expect(PHARMACY).toContain(Role.PHARMACIST);
        expect(PHARMACY).not.toContain(Role.RECEPTIONIST);
        expect(FRONT_DESK).toContain(Role.RECEPTIONIST);
        expect(FRONT_DESK).not.toContain(Role.NURSE);
        expect(WARD).toEqual(expect.arrayContaining([Role.NURSE, Role.RECEPTIONIST]));
    });

    it("never counts doctors or patients as hospital staff", () => {
        expect(isHospitalStaff(Role.DOCTOR)).toBe(false);
        expect(isHospitalStaff(Role.PATIENT)).toBe(false);
        expect(isHospitalStaff(Role.NURSE)).toBe(true);
    });
});
