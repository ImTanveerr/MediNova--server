import { Request, Response } from "express";
import status from "http-status";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { MedicineService } from "./medicine.service";

const send = (res: Response, message: string, data: unknown, code: number = status.OK) =>
    sendResponse(res, { success: true, httpStatusCode: code, message, data });
const user = (req: Request) => req.user as IRequestUser;
const id = (req: Request) => String(req.params.id);
const query = (req: Request) => req.query as Record<string, string | undefined>;

export const MedicineController = {
    getCatalog: catchAsync(async (req: Request, res: Response) => send(res, "Medicines", await MedicineService.getMedicines(query(req)))),
    getAll: catchAsync(async (req: Request, res: Response) => send(res, "All medicines", await MedicineService.getMedicines(query(req), true))),
    create: catchAsync(async (req: Request, res: Response) => send(res, "Medicine added", await MedicineService.createMedicine(req.body), status.CREATED)),
    update: catchAsync(async (req: Request, res: Response) => send(res, "Medicine updated", await MedicineService.updateMedicine(id(req), req.body))),
    remove: catchAsync(async (req: Request, res: Response) => send(res, "Medicine deleted", await MedicineService.deleteMedicine(id(req)))),
    createOrder: catchAsync(async (req: Request, res: Response) => send(res, "Order placed", await MedicineService.createOrder(user(req), req.body), status.CREATED)),
    getMyOrders: catchAsync(async (req: Request, res: Response) => send(res, "Your medicine orders", await MedicineService.getMyOrders(user(req)))),
    cancelMyOrder: catchAsync(async (req: Request, res: Response) =>
        send(res, "Order cancelled", await MedicineService.cancelMyOrder(user(req), id(req), req.body?.reason))),
    getOrders: catchAsync(async (req: Request, res: Response) => send(res, "Medicine orders", await MedicineService.getOrders(query(req)))),
    updateOrder: catchAsync(async (req: Request, res: Response) => send(res, "Order updated", await MedicineService.updateOrderStatus(id(req), req.body))),
};
