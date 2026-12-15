import { describe, expect, it } from "vitest";
import { Weekday } from "../../generated/prisma/enums";
import {
    addDaysToKey,
    clinicDateTime,
    dateKeyToDbDate,
    fromMinutes,
    isValidDateKey,
    localDateKey,
    toMinutes,
    weekdayOfKey,
} from "./clinicTime";

describe("clinic time (Asia/Dhaka, UTC+6)", () => {
    it("converts HH:mm to minutes and back", () => {
        expect(toMinutes("00:00")).toBe(0);
        expect(toMinutes("18:30")).toBe(1110);
        expect(fromMinutes(1110)).toBe("18:30");
        expect(fromMinutes(65)).toBe("01:05");
    });

    it("builds the instant of a clinic-local date and time", () => {
        expect(clinicDateTime("2026-12-12", "18:00").toISOString()).toBe("2026-12-12T12:00:00.000Z");
        // 03:00 in Dhaka is still the previous day in UTC
        expect(clinicDateTime("2026-12-12", "03:00").toISOString()).toBe("2026-12-11T21:00:00.000Z");
    });

    it("finds the clinic-local day of an instant, not the UTC day", () => {
        expect(localDateKey(new Date("2026-12-11T19:00:00.000Z"))).toBe("2026-12-12");
        expect(localDateKey(new Date("2026-12-11T17:59:00.000Z"))).toBe("2026-12-11");
    });

    it("adds days across month and year ends", () => {
        expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
        expect(addDaysToKey("2028-02-28", 1)).toBe("2028-02-29");
        expect(addDaysToKey("2026-03-01", -1)).toBe("2026-02-28");
    });

    it("knows the weekday of a date", () => {
        expect(weekdayOfKey("2026-12-12")).toBe(Weekday.SATURDAY);
        expect(weekdayOfKey("2026-12-18")).toBe(Weekday.FRIDAY);
    });

    it("validates date keys", () => {
        expect(isValidDateKey("2026-12-12")).toBe(true);
        expect(isValidDateKey("2026-02-30")).toBe(false);
        expect(isValidDateKey("12-12-2026")).toBe(false);
    });

    it("stores a clinic day as UTC midnight", () => {
        expect(dateKeyToDbDate("2026-12-12").toISOString()).toBe("2026-12-12T00:00:00.000Z");
    });
});
