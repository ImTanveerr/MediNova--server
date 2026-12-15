/*
 * Lab result values. The catalog test lists what the lab measures (name, unit, normal range); the lab
 * enters a value for each, and patients see every value next to its normal range.
 */

export interface IResultParameter {
    name: string;
    unit?: string | null;
    /** Normal range; either end may be missing ("< 200" has only high). */
    low?: number | null;
    high?: number | null;
}

export interface ILabResult extends IResultParameter {
    /** As the lab wrote it: usually a number ("13.4"), sometimes text ("Negative"). */
    value: string;
    note?: string | null;
}

export type ResultFlag = "LOW" | "NORMAL" | "HIGH";

/** LOW / NORMAL / HIGH for a numeric value with a range; null when it can't be judged. */
export const flagResult = (result: Pick<ILabResult, "value" | "low" | "high">): ResultFlag | null => {
    const value = Number(String(result.value).trim().replace(/,/g, ""));
    const hasLow = typeof result.low === "number";
    const hasHigh = typeof result.high === "number";
    if (!String(result.value).trim() || !Number.isFinite(value) || (!hasLow && !hasHigh)) return null;
    if (hasLow && value < (result.low as number)) return "LOW";
    if (hasHigh && value > (result.high as number)) return "HIGH";
    return "NORMAL";
};

/** Results as stored (Json) → typed list with flags; anything malformed is dropped. */
export const readResults = (raw: unknown) => {
    if (!Array.isArray(raw)) return null;
    const results = raw
        .filter((r): r is ILabResult => !!r && typeof r === "object" && typeof (r as ILabResult).name === "string" && typeof (r as ILabResult).value === "string")
        .map((r) => ({ ...r, flag: flagResult(r) }));
    return results.length ? results : null;
};

/** How many values are outside their normal range (for a "2 values need attention" hint). */
export const countOutOfRange = (results: { flag: ResultFlag | null }[] | null) =>
    results?.filter((r) => r.flag === "LOW" || r.flag === "HIGH").length ?? 0;
