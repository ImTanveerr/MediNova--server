import { Prisma, Role } from "../../../generated/prisma/client";
import { logger, requestContext } from "../../lib/logger";
import { prisma } from "../../lib/prisma";

export interface IAuditEntry {
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Record<string, unknown>;
    actor?: { userId?: string; role?: string } | null;
    ip?: string | null;
}

/** Adds one entry. Never throws: a failed audit write must not undo the action it describes. */
const record = async (entry: IAuditEntry) => {
    try {
        const ctx = requestContext.getStore();
        await prisma.auditLog.create({
            data: {
                action: entry.action,
                entityType: entry.entityType,
                entityId: entry.entityId ?? null,
                details: entry.details && Object.keys(entry.details).length ? (entry.details as Prisma.InputJsonValue) : Prisma.DbNull,
                actorId: entry.actor?.userId ?? ctx?.userId ?? null,
                actorRole: (entry.actor?.role as Role | undefined) ?? null,
                ip: entry.ip ?? null,
                requestId: ctx?.requestId ?? null,
            },
        });
    } catch (error) {
        logger.error(`Couldn't write audit entry "${entry.action}"`, error);
    }
};

export interface IAuditQuery {
    page?: number;
    limit?: number;
    action?: string;
    entityType?: string;
    entityId?: string;
    actorId?: string;
    from?: string;
    to?: string;
}

const list = async (query: IAuditQuery) => {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const where: Prisma.AuditLogWhereInput = {
        ...(query.action ? { action: { startsWith: query.action } } : {}),
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(query.actorId ? { actorId: query.actorId } : {}),
        ...(query.from || query.to
            ? { createdAt: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } }
            : {}),
    };
    const [rows, total] = await Promise.all([
        prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
        prisma.auditLog.count({ where }),
    ]);

    // Show who did it by name; the account may since have been deleted.
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
    const actors = actorIds.length
        ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })
        : [];
    const byId = new Map(actors.map((a) => [a.id, a]));

    return {
        data: rows.map((r) => ({ ...r, actor: r.actorId ? byId.get(r.actorId) ?? null : null })),
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
};

export const AuditService = { record, list };
