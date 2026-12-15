import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { updateAdminZodSchema } from "./modules/admin/admin.validation";
import { strongPassword } from "./modules/auth/auth.validation";
import { createAdminZodSchema, createDoctorZodSchema, updateMyProfileZodSchema } from "./modules/user/user.validation";

/*
 * The website checks the same rules before it sends a form. contracts/validation-rules.json lists
 * samples both sides must accept or refuse, so a rule changed on one side only fails a test.
 */

type Sample = string | { repeat: string; times: number };
interface Rule { accept: Sample[]; reject: Sample[] }
const contractPath = path.resolve(__dirname, "../../contracts/validation-rules.json");
const contract = JSON.parse(fs.readFileSync(contractPath, "utf8")) as { rules: Record<string, Rule> };
const text = (sample: Sample) => (typeof sample === "string" ? sample : sample.repeat.repeat(sample.times));

const doctor = createDoctorZodSchema.shape.doctor.shape;
const admin = createAdminZodSchema.shape.admin.shape;
const editAdmin = updateAdminZodSchema.shape.admin.unwrap().shape;
const profile = updateMyProfileZodSchema.shape;

/** Every API rule that has a twin on the website. */
const RULES: Record<string, ZodType[]> = {
    password: [strongPassword],
    accountName: [doctor.name, admin.name],
    editAdminName: [editAdmin.name.unwrap()],
    accountContact: [doctor.contactNumber, admin.contactNumber.unwrap(), editAdmin.contactNumber.unwrap()],
    doctorAddress: [doctor.address.unwrap()],
    doctorDetail: [doctor.qualification, doctor.currentWorkingPlace, doctor.designation],
    profileName: [profile.name.unwrap()],
    profilePhone: [profile.contactNumber.unwrap()],
    profileAddress: [profile.address.unwrap()],
};

describe("API form rules match the shared contract", () => {
    it("covers every rule in the contract", () => {
        expect(Object.keys(RULES).sort()).toEqual(Object.keys(contract.rules).sort());
    });

    for (const [name, rule] of Object.entries(contract.rules)) {
        it(name, () => {
            for (const schema of RULES[name] ?? []) {
                for (const sample of rule.accept) expect(schema.safeParse(text(sample)).success, `${name} should accept "${text(sample)}"`).toBe(true);
                for (const sample of rule.reject) expect(schema.safeParse(text(sample)).success, `${name} should refuse "${text(sample)}"`).toBe(false);
            }
        });
    }

    // Both projects keep a copy; when they sit side by side (local checkout), they must be identical.
    const websiteCopy = path.resolve(__dirname, "../../../L2B6-Frontend-PH-Healthcare-Management-System/contracts/validation-rules.json");
    it.skipIf(!fs.existsSync(websiteCopy))("is the same file as the website's copy", () => {
        expect(fs.readFileSync(websiteCopy, "utf8").replace(/\r\n/g, "\n")).toBe(fs.readFileSync(contractPath, "utf8").replace(/\r\n/g, "\n"));
    });
});
