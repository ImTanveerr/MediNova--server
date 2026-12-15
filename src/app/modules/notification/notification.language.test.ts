import { describe, expect, it, vi } from "vitest";
import { NotificationType } from "../../../generated/prisma/enums";

const stored = vi.hoisted(() => ({ rows: [] as Array<{ userId: string; title: string; message: string }>, texts: [] as string[] }));

vi.mock("../../lib/prisma", () => ({
    prisma: {
        user: {
            findMany: vi.fn(async () => [
                { id: "bangla", language: "bn" },
                { id: "english", language: "en" },
            ]),
        },
        notification: {
            createMany: vi.fn(async ({ data }: { data: typeof stored.rows }) => {
                stored.rows.push(...data);
                return { count: data.length };
            }),
            createManyAndReturn: vi.fn(async ({ data }: { data: typeof stored.rows }) => {
                stored.rows.push(...data);
                return data.map((row, i) => ({ id: `n${i}`, link: null, dedupeKey: null, ...row }));
            }),
        },
    },
}));
vi.mock("../../integrations/sms", () => ({ isTextingEnabled: () => true, sendText: async (_to: string, text: string) => void stored.texts.push(text) }));
vi.mock("../../integrations/webPush", () => ({ isPushEnabled: () => false, sendPushToUsers: async () => undefined }));

const { NotificationService } = await import("./notification.service");

describe("notifications in each person's language", () => {
    it("sends the Bangla text only to people who chose Bangla", async () => {
        const alert = (userId: string) => ({
            userId,
            type: NotificationType.VISIT,
            title: "It's your turn",
            message: "Please go in.",
            sms: { to: "01700000000", text: "It's your turn." },
            bn: { title: "আপনার পালা", message: "ভেতরে যান।", sms: "আপনার পালা।" },
        });
        await NotificationService.notify([alert("bangla"), alert("english")]);

        expect(stored.rows.find((r) => r.userId === "bangla")).toMatchObject({ title: "আপনার পালা", message: "ভেতরে যান।" });
        expect(stored.rows.find((r) => r.userId === "english")).toMatchObject({ title: "It's your turn", message: "Please go in." });
        expect(stored.rows.every((r) => !("bn" in r) && !("sms" in r))).toBe(true);
        expect(stored.texts.sort()).toEqual(["It's your turn.", "আপনার পালা।"].sort());
    });
});
