import { NotificationLevel, NotificationType } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { APP_TIME_ZONE } from "../../utils/clinicTime";
import { INotificationInput } from "./notification.service";
import { logger } from "../../lib/logger";

/*
 * Domain events → in-app notifications. Every function here is best-effort and never throws, so it
 * can be awaited from any flow (booking, payment webhook, cron) without risking that flow.
 */

export const LINKS = {
    patientAppointments: "/dashboard/my-appointments",
    patientPrescriptions: "/dashboard/my-prescriptions",
    patientBook: "/consultation",
    doctorQueue: "/doctor/dashboard/patient-queue",
    doctorAppointments: "/doctor/dashboard/appointments",
    doctorReviews: "/doctor/dashboard/my-reviews",
    patientReviews: "/dashboard/my-reviews",
    adminPayments: "/admin/dashboard/payments-management",
    adminAppointments: "/admin/dashboard/appointments-management",
};

/** "Wed, 9 Dec · 6:40 PM" in clinic time. */
export const when = (date: Date) => {
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, weekday: "short", day: "numeric", month: "short" }).format(date);
    const time = new Intl.DateTimeFormat("en-US", { timeZone: APP_TIME_ZONE, hour: "numeric", minute: "2-digit" }).format(date);
    return `${day} · ${time}`;
};
export const timeOnly = (date: Date) =>
    new Intl.DateTimeFormat("en-US", { timeZone: APP_TIME_ZONE, hour: "numeric", minute: "2-digit" }).format(date);

/** "Dr. Akram Hossain" — doctor names are stored without the title (but tolerate ones that have it). */
export const dr = (name: string) => (/^dr\.?\s/i.test(name) ? name : `Dr. ${name}`);

export const money = (amount: number) => `BDT ${amount.toLocaleString("en-US")}`;

/** Serial survives cancellation in tokenCode ("…-07"), so use it when tokenNumber was cleared. */
export const serialOf = (a: { tokenNumber: number | null; tokenCode: string | null }) => {
    if (a.tokenNumber) return a.tokenNumber;
    const fromCode = Number(a.tokenCode?.split("-").pop());
    return Number.isFinite(fromCode) && fromCode > 0 ? fromCode : null;
};
export const serialLabel = (a: { tokenNumber: number | null; tokenCode: string | null }) => {
    const serial = serialOf(a);
    return serial ? `serial #${serial}` : "your appointment";
};

export const loadAppointment = (appointmentId: string) =>
    prisma.appointment.findUnique({
        where: { id: appointmentId },
        select: {
            id: true,
            status: true,
            paymentStatus: true,
            tokenNumber: true,
            tokenCode: true,
            expectedTime: true,
            patient: { select: { userId: true, name: true, contactNumber: true } },
            doctor: { select: { userId: true, name: true, appointmentFee: true } },
            payment: { select: { amount: true, paymentGatewayData: true } },
        },
    });
type LoadedAppointment = NonNullable<Awaited<ReturnType<typeof loadAppointment>>>;

export const isPayNow = (a: LoadedAppointment) =>
    (a.payment?.paymentGatewayData as { flow?: string } | null)?.flow === "PAY_NOW";

/** Runs an event handler without ever throwing. */
export const safely = async (label: string, run: () => Promise<unknown>) => {
    try {
        await run();
    } catch (error) {
        logger.error(`Notification event "${label}" failed:`, (error as Error).message);
    }
};

export const doctorNewBooking = (a: LoadedAppointment): INotificationInput => ({
    userId: a.doctor.userId,
    type: NotificationType.BOOKING,
    level: NotificationLevel.INFO,
    title: `New booking — ${serialLabel(a)}`,
    message: `${a.patient.name} booked ${serialLabel(a)} for ${when(a.expectedTime)}.`,
    link: LINKS.doctorQueue,
    bn: {
        title: `নতুন বুকিং — ${serialLabelBn(a)}`,
        message: `${a.patient.name} ${whenBn(a.expectedTime)}-এর জন্য ${serialLabelBn(a)} বুক করেছেন।`,
    },
});

// ------------------------------------------------------------------ Bangla versions of the helpers

/** Bangla digits: 7 → ৭. */
export const bnNum = (value: number | string) => String(value).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);

/** "সন্ধ্যা ৬:৪০" in clinic time (Bangla names the part of the day instead of AM/PM). */
export const timeOnlyBn = (date: Date) => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    const period = hour < 5 ? "রাত" : hour < 12 ? "সকাল" : hour < 15 ? "দুপুর" : hour < 18 ? "বিকাল" : hour < 20 ? "সন্ধ্যা" : "রাত";
    return `${period} ${bnNum(hour % 12 || 12)}:${bnNum(minute)}`;
};

/** "বুধ, ৯ ডিসে · সন্ধ্যা ৬:৪০" in clinic time. */
export const whenBn = (date: Date) => {
    const day = new Intl.DateTimeFormat("bn-BD", { timeZone: APP_TIME_ZONE, weekday: "short", day: "numeric", month: "short" }).format(date);
    return `${day} · ${timeOnlyBn(date)}`;
};

/** "ডা. আকরাম হোসেন" (names themselves stay as written). */
export const drBn = (name: string) => `ডা. ${name.replace(/^dr\.?\s+/i, "")}`;

export const moneyBn = (amount: number) => `৳${bnNum(amount.toLocaleString("en-US"))}`;

export const serialLabelBn = (a: { tokenNumber: number | null; tokenCode: string | null }) => {
    const serial = serialOf(a);
    return serial ? `সিরিয়াল #${bnNum(serial)}` : "আপনার অ্যাপয়েন্টমেন্ট";
};
