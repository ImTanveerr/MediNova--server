import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { audit } from "../../middleware/audit";
import { checkAuth } from "../../middleware/checkAuth";
import { validateRequest } from "../../middleware/validateRequest";
import { WARD } from "../../utils/roles";
import { AdmissionController, WardController } from "./ward.controller";
import {
    addBedsZodSchema,
    admitZodSchema,
    bedStatusZodSchema,
    createWardZodSchema,
    dischargeZodSchema,
    transferZodSchema,
    updateBedZodSchema,
    updateWardZodSchema,
} from "./ward.validation";

const admin = checkAuth(Role.ADMIN, Role.SUPER_ADMIN);
const ward = checkAuth(...WARD);

// ---- /wards: set-up (admins) and the bed board (ward staff)
const wards = Router();
wards.get("/board", ward, WardController.board);
wards.get("/", ward, WardController.listWards);
wards.post("/", admin, audit("ward.create", "ward"), validateRequest(createWardZodSchema), WardController.createWard);
wards.patch("/:id", admin, audit("ward.update", "ward"), validateRequest(updateWardZodSchema), WardController.updateWard);
wards.post("/:id/beds", admin, audit("ward.addBeds", "ward"), validateRequest(addBedsZodSchema), WardController.addBeds);
wards.patch("/beds/:id", admin, audit("ward.bedUpdate", "bed"), validateRequest(updateBedZodSchema), WardController.updateBed);
wards.patch("/beds/:id/status", ward, audit("ward.bedStatus", "bed"), validateRequest(bedStatusZodSchema), WardController.setBedStatus);

// ---- /admissions
const admissions = Router();
admissions.get("/my", checkAuth(Role.PATIENT), AdmissionController.listForPatient);
admissions.get("/my-inpatients", checkAuth(Role.DOCTOR), AdmissionController.listForDoctor);
admissions.get("/", ward, AdmissionController.list);
admissions.post("/", ward, audit("admission.admit", "admission"), validateRequest(admitZodSchema), AdmissionController.admit);
admissions.get("/:id", checkAuth(Role.PATIENT, Role.DOCTOR, ...WARD), AdmissionController.getOne);
admissions.get("/:id/summary", checkAuth(Role.PATIENT, Role.DOCTOR, ...WARD), AdmissionController.summary);
admissions.patch("/:id/transfer", ward, audit("admission.transfer", "admission"), validateRequest(transferZodSchema), AdmissionController.transfer);
admissions.post(
    "/:id/discharge",
    checkAuth(Role.DOCTOR, Role.ADMIN, Role.SUPER_ADMIN),
    audit("admission.discharge", "admission"),
    validateRequest(dischargeZodSchema),
    AdmissionController.discharge,
);

export const WardRoutes = wards;
export const AdmissionRoutes = admissions;
