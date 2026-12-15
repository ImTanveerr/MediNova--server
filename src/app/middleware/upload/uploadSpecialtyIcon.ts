import { NextFunction, Request, Response } from "express";
import status from "http-status";
import multer from "multer";
import { specialtyIconUpload } from "../../config/multer.config";
import AppError from "../../errors/AppError";

const MESSAGES: Partial<Record<multer.ErrorCode, string>> = {
    LIMIT_FILE_SIZE: "The icon must be 2 MB or smaller.",
    LIMIT_UNEXPECTED_FILE: "The icon must be a JPG, PNG or WebP image.",
    LIMIT_FILE_COUNT: "Upload one icon at a time.",
};

/** Accepts an optional `file` (the specialty icon) and uploads it to Cloudinary; problems become a readable 400. */
export const uploadSpecialtyIcon = (req: Request, res: Response, next: NextFunction) => {
    specialtyIconUpload.single("file")(req, res, (error: unknown) => {
        if (error instanceof multer.MulterError) {
            return next(new AppError(status.BAD_REQUEST, MESSAGES[error.code] ?? "Couldn't read the uploaded icon."));
        }
        if (error) {
            return next(new AppError(status.BAD_GATEWAY, "Couldn't upload the icon right now. Please try again."));
        }
        next();
    });
};
