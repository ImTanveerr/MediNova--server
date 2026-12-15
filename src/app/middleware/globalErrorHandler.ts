/* eslint-disable @typescript-eslint/no-unused-vars */
import { NextFunction, Request, Response } from "express";
import status from "http-status";
import z from "zod";
import { Prisma } from "../../generated/prisma/client";
import { envVars } from "../config/env";
import AppError from "../errors/AppError";
import { handlePrismaClientKnownRequestError, handlePrismaClientUnknownError, handlePrismaClientValidationError, handlerPrismaClientInitializationError, handlerPrismaClientRustPanicError } from "../errors/handlePrismaErrors";
import { handleZodError } from "../errors/handleZodError";
import { TErrorResponse, TErrorSources } from "../interfaces/error.interface";
import { deleteUploadedFilesFromGlobalErrorHandler } from "../errors/deleteUploadedFiles";
import { logger } from "../lib/logger";

/** A 4xx status carried by a library error (better-auth APIError, Stripe, ...), if any. */
const getClientErrorStatus = (err: Error): number | null => {
    const code: unknown = (err as unknown as { statusCode?: unknown }).statusCode;
    return typeof code === "number" && code >= 400 && code < 500 ? code : null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const globalErrorHandler = async (err: any, req: Request, res: Response, next: NextFunction) => {
    // Expected errors (validation, not found, wrong password, …) are only logged at debug level;
    // real failures are logged with the request id, so a user's "reference" can be traced.
    const expected = err instanceof AppError || err instanceof z.ZodError || (err instanceof Error && getClientErrorStatus(err) !== null);
    if (expected) logger.debug(`Request failed: ${err?.message ?? err}`);
    else logger.error(`Unhandled error on ${req.method} ${req.originalUrl.split("?")[0]}`, err);

    await deleteUploadedFilesFromGlobalErrorHandler(req);

    let errorSources: TErrorSources[] = []
    let statusCode: number = status.INTERNAL_SERVER_ERROR;
    let message: string = 'Internal Server Error';
    let stack: string | undefined = undefined;

    // Prisma and Zod errors each have a mapper that returns status, message and field errors.
    const simplified =
        err instanceof Prisma.PrismaClientKnownRequestError ? handlePrismaClientKnownRequestError(err) :
        err instanceof Prisma.PrismaClientUnknownRequestError ? handlePrismaClientUnknownError(err) :
        err instanceof Prisma.PrismaClientValidationError ? handlePrismaClientValidationError(err) :
        err instanceof Prisma.PrismaClientRustPanicError ? handlerPrismaClientRustPanicError() :
        err instanceof Prisma.PrismaClientInitializationError ? handlerPrismaClientInitializationError(err) :
        err instanceof z.ZodError ? handleZodError(err) :
        null;

    if (simplified) {
        statusCode = simplified.statusCode as number;
        message = simplified.message;
        errorSources = [...simplified.errorSources];
        stack = err.stack;
    } else if (err instanceof AppError) {
        statusCode = err.statusCode;
        message = err.message;
        stack = err.stack;
        errorSources = [
            {
                path: '',
                message: err.message
            }
        ]
    }
    else if (err instanceof Error && getClientErrorStatus(err) !== null) {
        // Errors that carry their own client-error status, e.g. better-auth's APIError
        // (401 wrong password, 403 email not verified) or Stripe request errors.
        statusCode = getClientErrorStatus(err) as number;
        // Express body-parser errors: give a plain message instead of the parser's internals.
        const bodyErrorType = (err as unknown as { type?: string }).type;
        message =
            bodyErrorType === "entity.too.large" ? "The request is too large." :
            bodyErrorType === "entity.parse.failed" ? "The request body is not valid JSON." :
            err.message;
        stack = err.stack;
        errorSources = [
            {
                path: '',
                message
            }
        ]
    }
    else if (err instanceof Error) {
        statusCode = status.INTERNAL_SERVER_ERROR;
        // Unexpected errors can carry internal details (SQL, file paths, keys): only show them
        // in development. The full error is logged on the server either way.
        message = envVars.NODE_ENV === 'development' ? err.message : 'Something went wrong on our side. Please try again.'
        stack = err.stack;
        errorSources = [
            {
                path: '',
                message
            }
        ]
    }


    const errorResponse: TErrorResponse = {
        success: false,
        message: message,
        errorSources,
        error: envVars.NODE_ENV === 'development' ? err : undefined,
        stack: envVars.NODE_ENV === 'development' ? stack : undefined,
        // For unexpected failures: a reference the user can quote, matching the server log.
        requestId: statusCode >= 500 ? res.locals.requestId : undefined,
    }

    res.status(statusCode).json(errorResponse);
}