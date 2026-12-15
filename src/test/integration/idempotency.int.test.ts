import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Role } from "../../generated/prisma/enums";
import { prisma } from "../../app/lib/prisma";
import { globalErrorHandler } from "../../app/middleware/globalErrorHandler";
import { idempotent, purgeOldIdempotencyKeys } from "../../app/middleware/idempotent";
import { makeUser, resetDatabase } from "./factory";

/*
 * The real middleware and table, in a tiny app: "place order" is slow and counts how often it runs.
 */
let ordersPlaced = 0;
let failNext = false;
let baseUrl = "";
let userId = "";
let server: ReturnType<express.Express["listen"]>;

beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.user = { userId, role: Role.PATIENT, email: "patient@example.test" };
        next();
    });
    app.post("/orders", idempotent, async (req, res, next) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (failNext) {
            failNext = false;
            return next(new Error("Database hiccup"));
        }
        ordersPlaced += 1;
        res.status(201).json({ success: true, data: { order: ordersPlaced, items: req.body.items } });
    });
    app.use(globalErrorHandler);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(async () => {
    await resetDatabase();
    userId = (await makeUser(Role.PATIENT)).id;
    ordersPlaced = 0;
    failNext = false;
});

const KEY = "order-attempt-0000000001";
const place = (body: unknown, key: string | null = KEY) =>
    fetch(`${baseUrl}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
        body: JSON.stringify(body),
    });

describe("double-click protection on a real database", () => {
    it("places one order when the same submission arrives twice at once", async () => {
        const [first, second] = await Promise.all([place({ items: 2 }), place({ items: 2 })]);

        expect([first.status, second.status].sort()).toEqual([201, 409]);
        expect(ordersPlaced).toBe(1);
    });

    it("answers a later retry with the first result instead of ordering again", async () => {
        const first = await place({ items: 2 });
        const retry = await place({ items: 2 });

        expect(retry.status).toBe(201);
        expect(retry.headers.get("idempotent-replayed")).toBe("true");
        expect(await retry.json()).toEqual(await first.json());
        expect(ordersPlaced).toBe(1);
    });

    it("refuses the same key for a different request", async () => {
        await place({ items: 2 });
        const other = await place({ items: 5 });

        expect(other.status).toBe(422);
        expect(ordersPlaced).toBe(1);
    });

    it("lets the same key try again after a failure", async () => {
        failNext = true;
        const failed = await place({ items: 2 });
        const again = await place({ items: 2 });

        expect(failed.status).toBe(500);
        expect(again.status).toBe(201);
        expect(again.headers.get("idempotent-replayed")).toBeNull();
        expect(ordersPlaced).toBe(1);
    });

    it("works as before without the header, and refuses a malformed key", async () => {
        expect((await place({ items: 1 }, null)).status).toBe(201);
        expect((await place({ items: 1 }, null)).status).toBe(201);
        expect((await place({ items: 1 }, "short")).status).toBe(400);
        expect(ordersPlaced).toBe(2);
    });

    it("forgets keys after a day", async () => {
        await place({ items: 2 });
        await prisma.idempotencyKey.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });

        expect(await purgeOldIdempotencyKeys()).toBe(1);
        expect((await place({ items: 2 })).headers.get("idempotent-replayed")).toBeNull();
        expect(ordersPlaced).toBe(2);
    });
});
