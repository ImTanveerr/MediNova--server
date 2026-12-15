import status from "http-status";
import AppError from "../../errors/AppError";
import { logger } from "../../lib/logger";
import { prisma } from "../../lib/prisma";
import { AuditService } from "../audit/audit.service";

/**
 * Sign-in lockout: after MAX_FAILED_LOGINS wrong passwords in a row, the account can't sign in
 * for LOCK_MINUTES. A correct password or a password reset clears the count.
 *
 * Unknown emails are never counted or locked, and get the same "wrong email or password"
 * answer as before, so the lockout doesn't reveal which emails have accounts until an
 * account has actually been locked.
 */
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

const normalise = (email: string) => email.trim().toLowerCase();

const lockedMessage = (until: Date) => {
    const minutes = Math.max(1, Math.ceil((until.getTime() - Date.now()) / 60_000));
    return `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or reset your password.`;
};

/** Throws 429 if the account is locked right now. */
export const assertNotLocked = async (email: string) => {
    const user = await prisma.user.findUnique({ where: { email: normalise(email) }, select: { lockedUntil: true } });
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
        throw new AppError(status.TOO_MANY_REQUESTS, lockedMessage(user.lockedUntil));
    }
};

/** Counts one wrong password; locks the account when the limit is reached. */
export const recordFailedLogin = async (email: string) => {
    const where = { email: normalise(email) };
    const { count } = await prisma.user.updateMany({ where, data: { failedLoginCount: { increment: 1 } } });
    if (!count) return; // unknown email

    const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
    const locked = await prisma.user.updateMany({
        where: { ...where, failedLoginCount: { gte: MAX_FAILED_LOGINS } },
        data: { failedLoginCount: 0, lockedUntil },
    });
    if (locked.count) {
        logger.warn(`Account locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_LOGINS} failed sign-ins`);
        const user = await prisma.user.findUnique({ where, select: { id: true } });
        await AuditService.record({ action: "auth.lockout", entityType: "user", entityId: user?.id, details: { minutes: LOCK_MINUTES } });
        throw new AppError(status.TOO_MANY_REQUESTS, lockedMessage(lockedUntil));
    }
};

/** Clears the count and any lock (after a correct password or a password reset). */
export const clearFailedLogins = async (email: string) => {
    await prisma.user.updateMany({
        where: { email: normalise(email), OR: [{ failedLoginCount: { gt: 0 } }, { lockedUntil: { not: null } }] },
        data: { failedLoginCount: 0, lockedUntil: null },
    });
};
