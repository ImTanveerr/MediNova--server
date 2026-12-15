import { NextFunction, Request, Response } from "express";
import status from "http-status";
import z from "zod";
import AppError from "../errors/AppError";

/**
 * Checks the request body against a Zod schema and replaces it with the parsed (cleaned) value.
 * Multipart requests send their fields as a JSON string in `data`; that string is parsed first.
 * A missing body or malformed JSON is a 400, never a crash.
 */
export const validateRequest = (zodSchema: z.ZodObject) => {
    return (req: Request, res: Response, next: NextFunction) => {
        let body: unknown = req.body ?? {};

        if (typeof (body as { data?: unknown }).data === "string") {
            try {
                body = JSON.parse((body as { data: string }).data);
            } catch {
                return next(new AppError(status.BAD_REQUEST, "The request data is not valid JSON."));
            }
        }

        const parsedResult = zodSchema.safeParse(body);

        if (!parsedResult.success) {
            return next(parsedResult.error);
        }

        req.body = parsedResult.data;
        next();
    };
};
