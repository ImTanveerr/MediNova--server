import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { PushService } from "./push.service";

const getPublicKey = catchAsync(async (_req: Request, res: Response) => {
    sendResponse(res, {
        success: true,
        httpStatusCode: status.OK,
        message: "Push public key",
        data: PushService.getPublicKey(),
    });
});

const subscribe = catchAsync(async (req: Request, res: Response) => {
    const result = await PushService.subscribe(req.user, req.body, req.get("user-agent"));
    sendResponse(res, {
        success: true,
        httpStatusCode: status.OK,
        message: "Browser notifications turned on",
        data: result,
    });
});

const unsubscribe = catchAsync(async (req: Request, res: Response) => {
    const result = await PushService.unsubscribe(req.user, req.body.endpoint);
    sendResponse(res, {
        success: true,
        httpStatusCode: status.OK,
        message: "Browser notifications turned off",
        data: result,
    });
});

export const PushController = { getPublicKey, subscribe, unsubscribe };
