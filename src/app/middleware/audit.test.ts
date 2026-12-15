import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn();
vi.mock("../modules/audit/audit.service", () => ({ AuditService: { record: (...a: unknown[]) => record(...a) } }));
const { audit } = await import("./audit");

/** Runs the middleware against a fake request, then "sends" a response with the given status. */
const run = (action: string, req: Record<string, unknown>, statusCode: number, responseBody: unknown = { success: true }) => {
    const res = Object.assign(new EventEmitter(), {
        statusCode,
        json: vi.fn((body: unknown) => body),
    });
    const next = vi.fn();
    audit(action, "payment")(
        { params: {}, body: {}, ip: "203.0.113.9", user: { userId: "admin-1", role: "ADMIN", email: "a@x.org" }, ...req } as never,
        res as never,
        next,
    );
    expect(next).toHaveBeenCalledOnce();
    res.json(responseBody);
    res.emit("finish");
};

beforeEach(() => record.mockReset());

describe("audit middleware", () => {
    it("records a successful action with who did it, the record id and the decision", () => {
        run("payment.refund", { params: { id: "pay-7" }, body: { reason: "Doctor unavailable", note: "patient phone 01712345678" } }, 200);
        expect(record).toHaveBeenCalledWith({
            action: "payment.refund",
            entityType: "payment",
            entityId: "pay-7",
            details: { reason: "Doctor unavailable" },
            actor: { userId: "admin-1", role: "ADMIN" },
            ip: "203.0.113.9",
        });
    });

    it("records nothing when the action failed", () => {
        run("payment.refund", { params: { id: "pay-7" } }, 409);
        run("payment.refund", { params: { id: "pay-7" } }, 500);
        expect(record).not.toHaveBeenCalled();
    });

    it("uses the new record's id for creates, and the body's userId for user actions", () => {
        run("doctor.create", { body: { password: "Secret1pass", doctor: { email: "d@x.org" } } }, 201, { data: { id: "doc-9" } });
        expect(record.mock.calls[0][0]).toMatchObject({ entityId: "doc-9", details: {} });
        expect(JSON.stringify(record.mock.calls[0][0])).not.toContain("Secret1pass");

        run("user.status", { body: { userId: "user-3", userStatus: "BLOCKED" } }, 200);
        expect(record.mock.calls[1][0]).toMatchObject({ entityId: "user-3", details: { userStatus: "BLOCKED" } });
    });
});
