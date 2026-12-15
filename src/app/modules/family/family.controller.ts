import { Request, Response } from "express";
import status from "http-status";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { FamilyService } from "./family.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });
const user = (req: Request) => req.user as IRequestUser;
const id = (req: Request) => String(req.params.id);

export const FamilyController = {
    getMyFamily: catchAsync(async (req: Request, res: Response) => send(res, "Family members", await FamilyService.getMyFamily(user(req)))),
    addMember: catchAsync(async (req: Request, res: Response) => send(res, "Family member added", await FamilyService.addMember(user(req), req.body), status.CREATED)),
    updateMember: catchAsync(async (req: Request, res: Response) => send(res, "Family member updated", await FamilyService.updateMember(user(req), id(req), req.body))),
    removeMember: catchAsync(async (req: Request, res: Response) => send(res, "Family member removed", await FamilyService.removeMember(user(req), id(req)))),
};
