import { createHash } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import status from "http-status";
import { Prisma } from "../../generated/prisma/client";
import AppError from "../errors/AppError";
import { logger } from "../lib/logger";
import { prisma } from "../lib/prisma";

/*
 * Double-click and retry protection for "book", "pay", "record cash" and "place order".
 *
 * The website sends an `Idempotency-Key` header, the same one for every attempt at one submission.
 * The first request runs; a repeat with the same key gets the first answer again (marked
 * `Idempotent-Replayed: true`) instead of doing the work twice. A repeat that arrives while the
 * first is still running is refused with 409. Only successful answers are kept: after an error the
 * same key can simply be tried again. Requests without the header work as before.
 */

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;
/** Kept this long; the purge-idempotency-keys job removes older rows. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const hashBody = (body: unknown) => createHash("sha256").update(JSON.stringify(body ?? {})).digest("hex");

export const idempotent = async (req: Request, res: Response, next: NextFunction) => {
    const key = req.header(IDEMPOTENCY_HEADER);
    const userId = req.user?.userId;
    if (!key || !userId) return next();
    if (!KEY_PATTERN.test(key)) {
        return next(new AppError(status.BAD_REQUEST, "The Idempotency-Key header must be 16-100 letters, digits, - or _."));
    }

    const route = `${req.method} ${req.baseUrl}${req.path}`;
    const requestHash = hashBody(req.body);
    const where = { userId_key: { userId, key } };

    try {
        await prisma.idempotencyKey.create({ data: { userId, key, route, requestHash } });
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) return next(error);

        const earlier = await prisma.idempotencyKey.findUnique({ where });
        if (!earlier) return next(new AppError(status.CONFLICT, "This request is already being processed. Please wait a moment."));
        if (earlier.route !== route || earlier.requestHash !== requestHash) {
            return next(new AppError(status.UNPROCESSABLE_ENTITY, "This request key was already used for a different request."));
        }
        if (earlier.statusCode === null) {
            return next(new AppError(status.CONFLICT, "This request is already being processed. Please wait a moment."));
        }
        res.setHeader("Idempotent-Replayed", "true");
        return res.status(earlier.statusCode).json(earlier.response);
    }

    // Keep the answer once it's known: a success is stored for repeats, anything else frees the key.
    let settled = false;
    const forget = () => prisma.idempotencyKey.delete({ where }).catch(() => undefined);
    const send = res.json.bind(res);
    res.json = ((body: unknown) => {
        settled = true;
        const statusCode = res.statusCode;
        const save =
            statusCode >= 200 && statusCode < 300
                ? prisma.idempotencyKey.update({ where, data: { statusCode, response: (body ?? null) as Prisma.InputJsonValue } }).catch((error) => {
                    logger.warn("Couldn't store an idempotent response", { message: (error as Error).message });
                    return forget();
                })
                : forget();
        void save.finally(() => send(body));
        return res;
    }) as Response["json"];
    // The client hung up or the answer wasn't JSON: don't leave the key stuck "in progress".
    res.on("close", () => {
        if (!settled) void forget();
    });

    return next();
};

/** Deletes keys older than a day (run daily). */
export const purgeOldIdempotencyKeys = async () => {
    const { count } = await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_TTL_MS) } } });
    return count;
};
