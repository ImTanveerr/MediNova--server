import { Request, Response, Router } from "express";
import { prisma } from "../lib/prisma";
import { withTimeout } from "../utils/resilience";

/**
 * Health checks for uptime monitors and hosting platforms. No login, no rate limit, and no
 * details beyond up/down (no versions, hostnames or error text).
 *
 *   GET /health        the process is up (liveness)
 *   GET /health/ready  the database answers too (readiness); 503 if it doesn't
 */
const router = Router();

router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
});

router.get("/", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok", uptime: Math.round(process.uptime()) });
});

router.get("/ready", async (_req: Request, res: Response) => {
    try {
        await withTimeout(prisma.$queryRaw`SELECT 1`, 3_000, "Database health check");
        res.status(200).json({ status: "ok", checks: { database: "ok" } });
    } catch {
        res.status(503).json({ status: "unavailable", checks: { database: "down" } });
    }
});

export const HealthRoutes = router;
