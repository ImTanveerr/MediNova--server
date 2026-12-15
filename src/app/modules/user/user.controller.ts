import { Request, Response } from "express";
import status from "http-status";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { catchAsync } from "../../shared/catchAsync";
import { sendResponse } from "../../shared/sendResponse";
import { UserService } from "./user.service";

const createDoctor = catchAsync(
    async (req: Request, res: Response) => {
        const payload = req.body;

        const result = await UserService.createDoctor(payload);

        sendResponse(res, {
            httpStatusCode: status.CREATED,
            success: true,
            message: "Doctor registered successfully",
            data: result,
        })
    }
)

const createAdmin = catchAsync(
    async (req: Request, res: Response) => {
        const payload = req.body;

        const result = await UserService.createAdmin(payload, req.user as IRequestUser);

        sendResponse(res, {
            httpStatusCode: status.CREATED,
            success: true,
            message: "Admin registered successfully",
            data: result,
        })
    }
)

const updateMyProfile = catchAsync(
    async (req: Request, res: Response) => {
        // The upload step (config/multer.config.ts) puts the stored image's URL in file.path
        const uploadedPhotoUrl = req.file?.path;
        const result = await UserService.updateMyProfile(req.user, req.body, uploadedPhotoUrl);

        sendResponse(res, {
            httpStatusCode: status.OK,
            success: true,
            message: "Profile updated successfully",
            data: result,
        })
    }
)

const setLanguage = catchAsync(async (req: Request, res: Response) => {
    const result = await UserService.setLanguage(req.user, req.body.language);
    sendResponse(res, { httpStatusCode: status.OK, success: true, message: "Language saved", data: result });
});

export const UserController = {
    setLanguage,
    updateMyProfile,
    createDoctor,
    createAdmin,
};