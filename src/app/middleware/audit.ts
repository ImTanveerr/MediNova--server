import { NextFunction, Request, Response } from "express";
import { AuditService } from "../modules/audit/audit.service";

/** Request-body fields worth keeping in an entry: decisions, not personal data or free text. */
const KEPT_FIELDS = ["status", "role", "userStatus", "reason", "refundReason", "cancelReason", "method", "isActive"] as const;

const pickDetails = (body: unknown) => {
    if (!body || typeof body !== "object") return undefined;
    const details: Record<string, unknown> = {};
    for (const key of KEPT_FIELDS) {
        const value = (body as Record<string, unknown>)[key];
        if (value === undefined || value === null || value === "") continue;
        details[key] = typeof value === "string" ? value.slice(0, 200) : value;
    }
    return details;
};

/**
 * Records an audit entry for this route once it has succeeded (2xx). The entity id is taken from
 * the URL (:id, :prescriptionId, :testId), the body's userId, or, for creates, the new record's id.
 *
 *   router.post("/:id/refund", checkAuth(Role.ADMIN), audit("payment.refund", "payment"), ...)
 */
export const audit = (action: string, entityType: string) => (req: Request, res: Response, next: NextFunction) => {
    let createdId: string | undefined;
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
        const data = (body as { data?: { id?: unknown } } | null)?.data;
        if (data && typeof data.id === "string") createdId = data.id;
        return json(body);
    };

    res.on("finish", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return;
        const params = req.params as Record<string, string | undefined>;
        const bodyUserId = (req.body as { userId?: unknown } | undefined)?.userId;
        void AuditService.record({
            action,
            entityType,
            entityId: params.id ?? params.prescriptionId ?? params.testId ?? (typeof bodyUserId === "string" ? bodyUserId : undefined) ?? createdId,
            details: pickDetails(req.body),
            actor: req.user ? { userId: req.user.userId, role: req.user.role } : null,
            ip: req.ip ?? null,
        });
    });
    next();
};
