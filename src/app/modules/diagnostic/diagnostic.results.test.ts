import { describe, expect, it } from "vitest";
import { countOutOfRange, flagResult, readResults } from "./diagnostic.results";

describe("lab result flags", () => {
    it("compares numbers with the normal range", () => {
        expect(flagResult({ value: "11.2", low: 12, high: 16 })).toBe("LOW");
        expect(flagResult({ value: "13.4", low: 12, high: 16 })).toBe("NORMAL");
        expect(flagResult({ value: "16", low: 12, high: 16 })).toBe("NORMAL");
        expect(flagResult({ value: "16.1", low: 12, high: 16 })).toBe("HIGH");
    });

    it("works with one-sided ranges and thousands separators", () => {
        expect(flagResult({ value: "240", high: 200 })).toBe("HIGH");
        expect(flagResult({ value: "45", low: 40 })).toBe("NORMAL");
        expect(flagResult({ value: "450,000", low: 150000, high: 400000 })).toBe("HIGH");
    });

    it("can't judge text results or values without a range", () => {
        expect(flagResult({ value: "Negative", low: 0, high: 1 })).toBeNull();
        expect(flagResult({ value: "5.5" })).toBeNull();
        expect(flagResult({ value: " ", low: 1, high: 2 })).toBeNull();
    });

    it("reads stored results safely and counts values needing attention", () => {
        const results = readResults([{ name: "Haemoglobin", value: "10", low: 12, high: 16, unit: "g/dL" }, { name: "Bad" }, "junk", { name: "Glucose", value: "5", low: 4, high: 6 }]);
        expect(results?.map((r) => [r.name, r.flag])).toEqual([["Haemoglobin", "LOW"], ["Glucose", "NORMAL"]]);
        expect(countOutOfRange(results)).toBe(1);
        expect(readResults(null)).toBeNull();
        expect(readResults([])).toBeNull();
    });
});
