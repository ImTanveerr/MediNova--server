import { Request, Response } from "express";
import status from "http-status";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { HealthPlanService } from "./healthPlan.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });
const user = (req: Request) => req.user as IRequestUser;
const id = (req: Request) => String(req.params.id);

export const HealthPlanController = {
    getPublicPlans: catchAsync(async (_req, res) => send(res, "Health plans", await HealthPlanService.getPublicPlans())),
    getAllPlans: catchAsync(async (_req, res) => send(res, "All health plans", await HealthPlanService.getAllPlans())),
    createPlan: catchAsync(async (req: Request, res: Response) => send(res, "Plan created", await HealthPlanService.createPlan(req.body), status.CREATED)),
    updatePlan: catchAsync(async (req: Request, res: Response) => send(res, "Plan updated", await HealthPlanService.updatePlan(id(req), req.body))),
    deletePlan: catchAsync(async (req: Request, res: Response) => send(res, "Plan deleted", await HealthPlanService.deletePlan(id(req)))),
    requestPlan: catchAsync(async (req: Request, res: Response) =>
        send(res, "Request sent. The clinic will contact you.", await HealthPlanService.requestPlan(user(req), id(req), req.body), status.CREATED)),
    getMyRequests: catchAsync(async (req: Request, res: Response) => send(res, "Your plan requests", await HealthPlanService.getMyRequests(user(req)))),
    cancelMyRequest: catchAsync(async (req: Request, res: Response) => send(res, "Request cancelled", await HealthPlanService.cancelMyRequest(user(req), id(req)))),
    getRequests: catchAsync(async (req: Request, res: Response) =>
        send(res, "Plan requests", await HealthPlanService.getRequests(req.query as { status?: string }))),
    updateRequest: catchAsync(async (req: Request, res: Response) => send(res, "Request updated", await HealthPlanService.updateRequest(id(req), req.body))),
};
