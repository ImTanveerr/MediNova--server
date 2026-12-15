import { describe, expect, it } from "vitest";
import { lastMonthKeys, summarizeRatings } from "./review.utils";

const now = new Date("2026-12-15T06:00:00Z");

describe("rating summary", () => {
    it("lists the last months oldest first, across a year end", () => {
        expect(lastMonthKeys(now, 3)).toEqual(["2026-10", "2026-11", "2026-12"]);
        expect(lastMonthKeys(new Date("2027-01-10T00:00:00Z"), 2)).toEqual(["2026-12", "2027-01"]);
    });

    it("uses the clinic's month, not the UTC month", () => {
        // 30 Nov 20:00 UTC is already 1 Dec in Dhaka
        const s = summarizeRatings([{ rating: 4, createdAt: new Date("2026-11-30T20:00:00Z") }], now, 2);
        expect(s.monthly).toEqual([
            { month: "2026-11", count: 0, average: null },
            { month: "2026-12", count: 1, average: 4 },
        ]);
    });

    it("counts stars, averages and replies", () => {
        const s = summarizeRatings(
            [
                { rating: 5, createdAt: new Date("2026-12-01T06:00:00Z"), doctorReply: "Thank you!" },
                { rating: 4, createdAt: new Date("2026-12-02T06:00:00Z") },
                { rating: 2, createdAt: new Date("2026-10-02T06:00:00Z"), doctorReply: "  " },
            ],
            now,
            3,
        );
        expect(s.count).toBe(3);
        expect(s.average).toBe(3.7);
        expect(s.distribution).toEqual([0, 1, 0, 1, 1]);
        expect(s.replyRate).toBe(33);
        expect(s.monthly.map((m) => m.average)).toEqual([2, null, 4.5]);
    });

    it("is empty without reviews", () => {
        const s = summarizeRatings([], now, 1);
        expect(s).toMatchObject({ count: 0, average: 0, distribution: [0, 0, 0, 0, 0], replyRate: 0 });
    });
});
