import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { AdmissionService } from "./admission.service";
import { WardService } from "./ward.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });
const id = (req: Request) => String(req.params.id);
const q = (req: Request) => req.query as Record<string, string | undefined>;

export const WardController = {
    listWards: catchAsync(async (_req, res) => send(res, "Wards", await WardService.listWards())),
    board: catchAsync(async (_req, res) => send(res, "Bed board", await WardService.board())),
    createWard: catchAsync(async (req, res) => send(res, "Ward created", await WardService.createWard(req.body), status.CREATED)),
    updateWard: catchAsync(async (req, res) => send(res, "Ward updated", await WardService.updateWard(id(req), req.body))),
    addBeds: catchAsync(async (req, res) => send(res, "Beds added", await WardService.addBeds(id(req), req.body.labels), status.CREATED)),
    updateBed: catchAsync(async (req, res) => send(res, "Bed updated", await WardService.updateBed(id(req), req.body))),
    setBedStatus: catchAsync(async (req, res) => send(res, "Bed updated", await WardService.setBedStatus(id(req), req.body.status))),
};

export const AdmissionController = {
    admit: catchAsync(async (req, res) => send(res, "Patient admitted", await AdmissionService.admit(req.body, req.user), status.CREATED)),
    list: catchAsync(async (req: Request, res: Response) => {
        const { data, meta } = await AdmissionService.list(q(req));
        sendResponse(res, { success: true, httpStatusCode: status.OK, message: "Admissions", data, meta });
    }),
    listForDoctor: catchAsync(async (req: Request, res: Response) => {
        const { data, meta } = await AdmissionService.listForDoctor(req.user, q(req));
        sendResponse(res, { success: true, httpStatusCode: status.OK, message: "Your inpatients", data, meta });
    }),
    listForPatient: catchAsync(async (req, res) => send(res, "Your hospital stays", await AdmissionService.listForPatient(req.user))),
    getOne: catchAsync(async (req, res) => send(res, "Admission", await AdmissionService.getVisible(id(req), req.user))),
    transfer: catchAsync(async (req, res) => send(res, "Patient moved", await AdmissionService.transfer(id(req), req.body.bedId))),
    discharge: catchAsync(async (req, res) => send(res, "Patient discharged", await AdmissionService.discharge(id(req), req.body, req.user))),
    summary: catchAsync(async (req, res) => send(res, "Discharge summary", await AdmissionService.summaryUrl(id(req), req.user))),
};
