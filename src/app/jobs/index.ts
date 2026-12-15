import crypto from "crypto";
import cron, { ScheduledTask } from "node-cron";
import { logger, requestContext } from "../lib/logger";
import { prisma } from "../lib/prisma";
import { AppointmentService } from "../modules/appointment/appointment.service";
import { sendDueReminders } from "../modules/notification/notification.events";
import { NotificationService } from "../modules/notification/notification.service";

/**
 * Scheduled background jobs.
 *
 * Each run takes a database lock first (a Postgres transaction-level advisory lock), so when more
 * than one copy of the server is running, only one of them does the work; the others skip that
 * run. The lock is released automatically when the run ends, or if the server dies mid-run.
 */

/** A run that takes longer than this is abandoned (and its lock released). */
const JOB_TIMEOUT_MS = 10 * 60_000;

/** Runs `work` only if no other server holds this job's lock. Resolves to whether it ran. */
export const runExclusive = async (name: string, work: () => Promise<void>): Promise<boolean> => {
    let ran = false;
    await prisma.$transaction(
        async (tx) => {
            const rows = await tx.$queryRaw<{ locked: boolean }[]>`
                SELECT pg_try_advisory_xact_lock(hashtext(${`medinova:job:${name}`})) AS locked`;
            if (!rows[0]?.locked) return;
            ran = true;
            await work();
        },
        { maxWait: 10_000, timeout: JOB_TIMEOUT_MS },
    );
    return ran;
};

const JOBS: { name: string; schedule: string; work: () => Promise<void> }[] = [
    {
        // Releases serials that were booked but never paid.
        name: "cancel-unpaid-appointments",
        schedule: "*/25 * * * *",
        work: async () => {
            await AppointmentService.cancelUnpaidAppointments();
        },
    },
    {
        // Serial reminders for patients and "session starts soon" for doctors (deduplicated).
        name: "send-reminders",
        schedule: "*/5 * * * *",
        work: async () => {
            const sent = await sendDueReminders();
            if (sent) logger.info(`Sent ${sent} reminder notification(s)`);
        },
    },
    {
        // Daily at 03:30 server time: drop read notifications older than 90 days.
        name: "purge-old-notifications",
        schedule: "30 3 * * *",
        work: () => NotificationService.purgeOldNotifications().then(() => undefined),
    },
];

let tasks: ScheduledTask[] = [];

export const startJobs = () => {
    tasks = JOBS.map((job) =>
        cron.schedule(
            job.schedule,
            () =>
                requestContext.run({ requestId: `job-${job.name}-${crypto.randomBytes(3).toString("hex")}` }, async () => {
                    const started = Date.now();
                    try {
                        const ran = await runExclusive(job.name, job.work);
                        if (ran) logger.debug(`Job ${job.name} finished in ${Date.now() - started}ms`);
                        else logger.debug(`Job ${job.name} skipped: another server is running it`);
                    } catch (error) {
                        logger.error(`Job ${job.name} failed`, error);
                    }
                }),
            // Also never overlap with itself inside this server.
            { name: job.name, noOverlap: true },
        ),
    );
    logger.info(`Scheduled ${tasks.length} background jobs`);
};

export const stopJobs = async () => {
    await Promise.allSettled(tasks.map((task) => task.stop()));
    tasks = [];
};
