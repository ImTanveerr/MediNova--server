import { APP_TIME_ZONE } from "../../utils/clinicTime";

/** Fields any visitor may see on a review: names and photos only, never contact details. */
export const PUBLIC_REVIEW_SELECT = {
    id: true,
    rating: true,
    comment: true,
    createdAt: true,
    updatedAt: true,
    appointmentId: true,
    patientId: true,
    doctorId: true,
    doctorReply: true,
    repliedAt: true,
    patient: { select: { id: true, name: true, profilePhoto: true } },
    doctor: { select: { id: true, name: true, profilePhoto: true, designation: true } },
} as const;

export interface IRatingMonth {
    /** Clinic-local month, "YYYY-MM". */
    month: string;
    count: number;
    /** Average for the month, one decimal; null when there were no reviews. */
    average: number | null;
}

export interface IRatingSummary {
    count: number;
    /** One decimal; 0 when there are no reviews. */
    average: number;
    /** How many reviews gave 1★ … 5★ (index 0 = 1★). */
    distribution: [number, number, number, number, number];
    /** Share of reviews the doctor has replied to, 0–100. */
    replyRate: number;
    /** The last `months` months, oldest first, including months without reviews. */
    monthly: IRatingMonth[];
}

const monthKey = (date: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIME_ZONE, year: "numeric", month: "2-digit" }).format(date).slice(0, 7);

/** The `count` month keys ending with the month of `now`, oldest first. */
export const lastMonthKeys = (now: Date, count: number) => {
    const [year, month] = monthKey(now).split("-").map(Number);
    return Array.from({ length: count }, (_, i) => {
        const d = new Date(Date.UTC(year, month - 1 - (count - 1 - i), 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    });
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Rating breakdown for one doctor: overall average, stars distribution and month by month. */
export const summarizeRatings = (
    reviews: { rating: number; createdAt: Date; doctorReply?: string | null }[],
    now = new Date(),
    months = 12,
): IRatingSummary => {
    const distribution: IRatingSummary["distribution"] = [0, 0, 0, 0, 0];
    const byMonth = new Map(lastMonthKeys(now, months).map((key) => [key, { sum: 0, count: 0 }]));
    let sum = 0;
    let replied = 0;

    for (const review of reviews) {
        const stars = Math.min(5, Math.max(1, Math.round(review.rating)));
        distribution[stars - 1]++;
        sum += review.rating;
        if (review.doctorReply?.trim()) replied++;
        const bucket = byMonth.get(monthKey(review.createdAt));
        if (bucket) {
            bucket.sum += review.rating;
            bucket.count++;
        }
    }

    return {
        count: reviews.length,
        average: reviews.length ? round1(sum / reviews.length) : 0,
        distribution,
        replyRate: reviews.length ? Math.round((replied / reviews.length) * 100) : 0,
        monthly: [...byMonth.entries()].map(([month, b]) => ({ month, count: b.count, average: b.count ? round1(b.sum / b.count) : null })),
    };
};
