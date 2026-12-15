import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { LeaveService } from "./leave.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });

export const LeaveController = {
    listMine: catchAsync(async (req: Request, res: Response) => send(res, "Your leave", await LeaveService.listMine(req.user))),
    createMine: catchAsync(async (req: Request, res: Response) => send(res, "Leave added", await LeaveService.createMine(req.user, req.body), status.CREATED)),
    removeMine: catchAsync(async (req: Request, res: Response) => send(res, "Leave removed", await LeaveService.removeMine(req.user, String(req.params.id)))),
    list: catchAsync(async (req: Request, res: Response) =>
        send(res, "Doctor leave", await LeaveService.list(typeof req.query.doctorId === "string" ? req.query.doctorId : undefined))),
    create: catchAsync(async (req: Request, res: Response) =>
        send(res, "Leave added", await LeaveService.create(req.body.doctorId, req.body, req.user), status.CREATED)),
    remove: catchAsync(async (req: Request, res: Response) => send(res, "Leave removed", await LeaveService.remove(String(req.params.id)))),
    conflicts: catchAsync(async (_req: Request, res: Response) => send(res, "Visits on leave days", await LeaveService.conflicts())),
};
