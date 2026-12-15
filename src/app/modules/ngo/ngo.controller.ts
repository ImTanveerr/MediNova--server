import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { NgoService } from "./ngo.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });

export const NgoController = {
    createInquiry: catchAsync(async (req: Request, res: Response) =>
        send(res, "Thank you. Our partnerships team will contact you soon.", await NgoService.createInquiry(req.body), status.CREATED)),
    getInquiries: catchAsync(async (req: Request, res: Response) => send(res, "NGO requests", await NgoService.getInquiries(req.query as { status?: string }))),
    updateInquiry: catchAsync(async (req: Request, res: Response) => send(res, "Request updated", await NgoService.updateInquiry(String(req.params.id), req.body))),
};
