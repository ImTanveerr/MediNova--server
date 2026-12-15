import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { WaitlistService } from "./waitlist.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });

export const WaitlistController = {
    join: catchAsync(async (req: Request, res: Response) => send(res, "You're on the waitlist", await WaitlistService.join(req.user, req.body), status.CREATED)),
    listMine: catchAsync(async (req: Request, res: Response) => send(res, "Your waitlist", await WaitlistService.listMine(req.user))),
    leave: catchAsync(async (req: Request, res: Response) => send(res, "Left the waitlist", await WaitlistService.leave(req.user, String(req.params.id)))),
    listWaiting: catchAsync(async (req: Request, res: Response) =>
        send(res, "Waitlist", await WaitlistService.listWaiting(typeof req.query.doctorId === "string" ? req.query.doctorId : undefined))),
};
