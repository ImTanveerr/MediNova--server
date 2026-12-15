import status from "http-status";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { getPushPublicKey } from "../../integrations/webPush";

interface ISubscribeInput {
    endpoint: string;
    keys: { p256dh: string; auth: string };
}

const getPublicKey = () => ({ publicKey: getPushPublicKey() });

/** Saves this browser's subscription for the logged-in user (re-assigns it if someone else used it before). */
const subscribe = async (user: IRequestUser, input: ISubscribeInput, userAgent?: string) => {
    if (!getPushPublicKey()) throw new AppError(status.SERVICE_UNAVAILABLE, "Browser notifications aren't set up on this server.");
    const data = {
        userId: user.userId,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        userAgent: userAgent?.slice(0, 300),
    };
    await prisma.pushSubscription.upsert({
        where: { endpoint: input.endpoint },
        create: { endpoint: input.endpoint, ...data },
        update: data,
    });
    return { subscribed: true };
};

const unsubscribe = async (user: IRequestUser, endpoint: string) => {
    await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: user.userId } });
    return { subscribed: false };
};

export const PushService = { getPublicKey, subscribe, unsubscribe };
