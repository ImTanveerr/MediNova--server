import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { logger, requestContext } from "../lib/logger";

/** A caller-supplied id is kept only if it looks like an id (no spaces, no control characters). */
const VALID_ID = /^[A-Za-z0-9._:-]{8,64}$/;

/** Paths not worth a log line on every call. */
const QUIET = (path: string) => path === "/health" || path.startsWith("/health/");

/**
 * Gives every request an id, returns it in the X-Request-Id header and attaches it to every log
 * line written while the request is handled. Logs one line per finished request
 * (method, path without the query string, status, duration) — never bodies or query values.
 */
export const requestId = (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get("x-request-id");
    const id = incoming && VALID_ID.test(incoming) ? incoming : crypto.randomUUID();
    res.locals.requestId = id;
    res.setHeader("X-Request-Id", id);

    const started = process.hrtime.bigint();
    res.on("finish", () => {
        if (QUIET(req.path)) return;
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const line = `${req.method} ${req.originalUrl.split("?")[0]} ${res.statusCode} ${ms.toFixed(0)}ms`;
        requestContext.run({ requestId: id, userId: (req as Request & { user?: { userId?: string } }).user?.userId }, () => {
            if (res.statusCode >= 500) logger.error(line);
            else if (res.statusCode >= 400) logger.warn(line);
            else logger.info(line);
        });
    });

    requestContext.run({ requestId: id }, () => next());
};
