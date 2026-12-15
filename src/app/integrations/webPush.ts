import * as webpush from "web-push";
import { prisma } from "../lib/prisma";
import { logger } from "../lib/logger";

/**
 * Browser push notifications (Web Push with VAPID keys) — free alternative to SMS.
 * Off until VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set; generate a pair once with
 * `npx web-push generate-vapid-keys`. Never throws: a failed push must not break the request.
 */
const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? "";
const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";

const contactFromSmtp = () => {
    const match = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(process.env.SMTP_FROM ?? "");
    return match ? `mailto:${match[0]}` : "mailto:noreply@example.com";
};

let configured = false;
if (publicKey && privateKey) {
    try {
        webpush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || contactFromSmtp(), publicKey, privateKey);
        configured = true;
    } catch (error) {
        logger.error("Web push disabled — invalid VAPID settings:", (error as Error).message);
    }
}

export const isPushEnabled = () => configured;
export const getPushPublicKey = () => (configured ? publicKey : null);

export interface IPushMessage {
    title: string;
    body: string;
    /** Page to open when the notification is clicked. */
    url?: string;
    /** Same tag replaces the previous notification instead of stacking. */
    tag?: string;
}

/** Sends one message to every browser each user turned push on in. */
export const sendPushToUsers = async (messages: { userId: string; message: IPushMessage }[]) => {
    if (!configured || !messages.length) return;
    try {
        const userIds = [...new Set(messages.map((m) => m.userId))];
        const subscriptions = await prisma.pushSubscription.findMany({ where: { userId: { in: userIds } } });
        if (!subscriptions.length) return;

        const gone: string[] = [];
        await Promise.allSettled(
            messages.flatMap(({ userId, message }) =>
                subscriptions
                    .filter((s) => s.userId === userId)
                    .map(async (s) => {
                        try {
                            await webpush.sendNotification(
                                { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                                JSON.stringify(message),
                                { TTL: 60 * 60, timeout: 10_000 },
                            );
                        } catch (error) {
                            const code = (error as { statusCode?: number }).statusCode;
                            // 404/410: the browser dropped this subscription; forget it.
                            if (code === 404 || code === 410) gone.push(s.id);
                            else logger.error("Web push failed:", code ?? (error as Error).message);
                        }
                    }),
            ),
        );
        if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
    } catch (error) {
        logger.error("Web push failed:", (error as Error).message);
    }
};
