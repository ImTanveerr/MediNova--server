import { Server } from "http";
import app from "./app";
import { envVars } from "./app/config/env";
import { startJobs, stopJobs } from "./app/jobs";
import { logger } from "./app/lib/logger";
import { prisma } from "./app/lib/prisma";
import { seedSuperAdmin } from "./app/lib/seed";

let server: Server | undefined;
let shuttingDown = false;

/** Give in-flight requests this long to finish before the process exits anyway. */
const SHUTDOWN_GRACE_MS = 10_000;

const bootstrap = async () => {
    try {
        await seedSuperAdmin();
        server = app.listen(envVars.PORT, () => {
            logger.info(`Server is running on http://localhost:${envVars.PORT}`);
        });
        startJobs();
    } catch (error) {
        logger.error("Failed to start server", error);
        process.exit(1);
    }
};

/**
 * Stops taking new requests and jobs, lets in-flight requests finish, closes the database pool,
 * then exits. A normal stop (SIGTERM/SIGINT) exits with 0; a crash exits with 1.
 */
const shutdown = async (reason: string, exitCode: number, error?: unknown) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (error) logger.error(`${reason} — shutting down`, error);
    else logger.info(`${reason} — shutting down`);

    const force = setTimeout(() => {
        logger.error("Shutdown took too long; exiting now");
        process.exit(exitCode || 1);
    }, SHUTDOWN_GRACE_MS);
    force.unref();

    try {
        await stopJobs();
        if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
        await prisma.$disconnect();
    } catch (closeError) {
        logger.error("Error during shutdown", closeError);
    }
    process.exit(exitCode);
};

process.on("SIGTERM", () => void shutdown("SIGTERM received", 0));
process.on("SIGINT", () => void shutdown("SIGINT received", 0));
process.on("uncaughtException", (error) => void shutdown("Uncaught exception", 1, error));
process.on("unhandledRejection", (error) => void shutdown("Unhandled promise rejection", 1, error));

bootstrap();
