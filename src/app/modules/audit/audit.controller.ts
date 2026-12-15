import { Request, Response } from "express";
import status from "http-status";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { AuditService } from "./audit.service";
import { auditQueryZodSchema } from "./audit.validation";

export const AuditController = {
    list: catchAsync(async (req: Request, res: Response) => {
        const query = auditQueryZodSchema.parse(req.query);
        const { data, meta } = await AuditService.list(query);
        sendResponse(res, { success: true, httpStatusCode: status.OK, message: "Audit log", data, meta });
    }),
};
