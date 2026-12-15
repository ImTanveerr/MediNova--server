import { AppointmentStatus, NotificationLevel, NotificationType, PaymentStatus } from "../../../generated/prisma/enums";
import { INotificationInput, NotificationService } from "./notification.service";
import { LINKS, when, dr, money, serialOf, serialLabel, loadAppointment, isPayNow, safely, doctorNewBooking, whenBn, drBn, moneyBn, serialLabelBn, bnNum } from "./notification.events.shared";

/** Booking and payment events → in-app notifications. */
/** A booking was created. Pay-later bookings are confirmed now; pay-now ones wait for payment. */
export const onAppointmentBooked = (appointmentId: string, flow: "PAY_NOW" | "PAY_LATER") =>
    safely("appointment booked", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        const fee = money(a.payment?.amount ?? a.doctor.appointmentFee);
        const feeBn = moneyBn(a.payment?.amount ?? a.doctor.appointmentFee);

        if (flow === "PAY_LATER") {
            await NotificationService.notify([
                {
                    userId: a.patient.userId,
                    type: NotificationType.BOOKING,
                    level: NotificationLevel.SUCCESS,
                    title: `Booked — ${serialLabel(a)} with ${dr(a.doctor.name)}`,
                    message: `You're expected around ${when(a.expectedTime)}. Please pay ${fee} before your visit.`,
                    link: LINKS.patientAppointments,
                    bn: {
                        title: `বুক হয়েছে — ${drBn(a.doctor.name)}-এর কাছে ${serialLabelBn(a)}`,
                        message: `আপনার আনুমানিক সময় ${whenBn(a.expectedTime)}। ভিজিটের আগে ${feeBn} পরিশোধ করুন।`,
                    },
                },
                doctorNewBooking(a),
            ]);
        } else {
            // The doctor is told once the payment goes through (abandoned checkouts are released).
            await NotificationService.notify({
                userId: a.patient.userId,
                type: NotificationType.BOOKING,
                level: NotificationLevel.INFO,
                title: `${serialOf(a) ? `Serial #${serialOf(a)}` : "Your serial"} reserved — complete payment`,
                message: `Pay ${fee} within 30 minutes to confirm your visit with ${dr(a.doctor.name)} on ${when(a.expectedTime)}.`,
                link: LINKS.patientAppointments,
                bn: {
                    title: `${serialOf(a) ? `সিরিয়াল #${bnNum(serialOf(a)!)}` : "আপনার সিরিয়াল"} রাখা হয়েছে — পেমেন্ট সম্পন্ন করুন`,
                    message: `${whenBn(a.expectedTime)}-এ ${drBn(a.doctor.name)}-এর সঙ্গে ভিজিট নিশ্চিত করতে ৩০ মিনিটের মধ্যে ${feeBn} পরিশোধ করুন।`,
                },
            });
        }
    });

/** A booking request was rejected (session full, slot taken, outside the booking window, …). */
export const onBookingFailed = (userId: string | undefined, reason: string) =>
    safely("booking failed", async () => {
        if (!userId) return;
        await NotificationService.notify({
            userId,
            type: NotificationType.BOOKING,
            level: NotificationLevel.ERROR,
            title: "Booking failed",
            message: reason || "We couldn't book that appointment. Please choose another session.",
            link: LINKS.patientBook,
            bn: { title: "বুকিং হয়নি", message: "অ্যাপয়েন্টমেন্টটি বুক করা যায়নি। অন্য একটি সেশন বেছে নিন।" },
        });
    });

// ================================================================== payments

/** Payment recorded (card via Stripe, or cash at the counter). */
export const onPaymentSucceeded = (appointmentId: string, method: "CARD" | "CASH", wasPayNow: boolean) =>
    safely("payment succeeded", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        const amount = money(a.payment?.amount ?? a.doctor.appointmentFee);
        const amountBn = moneyBn(a.payment?.amount ?? a.doctor.appointmentFee);

        const rows: INotificationInput[] = [
            {
                userId: a.patient.userId,
                type: NotificationType.PAYMENT,
                level: NotificationLevel.SUCCESS,
                title: `Payment received — ${amount}`,
                message: `Your ${serialLabel(a)} with ${dr(a.doctor.name)} on ${when(a.expectedTime)} is confirmed. The invoice was emailed to you.`,
                link: LINKS.patientAppointments,
                bn: {
                    title: `পেমেন্ট পাওয়া গেছে — ${amountBn}`,
                    message: `${whenBn(a.expectedTime)}-এ ${drBn(a.doctor.name)}-এর সঙ্গে আপনার ${serialLabelBn(a)} নিশ্চিত হয়েছে। ইনভয়েস ইমেইলে পাঠানো হয়েছে।`,
                },
            },
        ];
        // Pay-now bookings reach the doctor only once they're paid.
        if (wasPayNow) rows.push(doctorNewBooking(a));
        await NotificationService.notify(rows);

        if (method === "CARD") {
            await NotificationService.notifyAdmins({
                type: NotificationType.PAYMENT,
                level: NotificationLevel.SUCCESS,
                title: `Card payment — ${amount}`,
                message: `${a.patient.name} paid for ${serialLabel(a)} with ${dr(a.doctor.name)} (${when(a.expectedTime)}).`,
                link: LINKS.adminPayments,
                bn: { title: `কার্ড পেমেন্ট — ${amountBn}`, message: `${a.patient.name} ${whenBn(a.expectedTime)}-এ ${drBn(a.doctor.name)}-এর কাছে ${serialLabelBn(a)}-এর জন্য পরিশোধ করেছেন।` },
            });
        }
    });

/** Stripe declined the card. */
export const onPaymentFailed = (appointmentId: string, reason?: string) =>
    safely("payment failed", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a || a.status === AppointmentStatus.CANCELED || a.paymentStatus === PaymentStatus.PAID) return;
        await NotificationService.notify({
            userId: a.patient.userId,
            type: NotificationType.PAYMENT,
            level: NotificationLevel.ERROR,
            title: "Payment failed",
            message: `${reason ? `${reason} ` : ""}Your ${serialLabel(a)} with ${dr(a.doctor.name)} isn't paid yet — try again from My appointments${isPayNow(a) ? " within 30 minutes to keep it" : ""}.`,
            link: LINKS.patientAppointments,
            bn: {
                title: "পেমেন্ট হয়নি",
                message: `${drBn(a.doctor.name)}-এর সঙ্গে আপনার ${serialLabelBn(a)} এখনও পরিশোধ হয়নি — "আমার অ্যাপয়েন্টমেন্ট" থেকে ${isPayNow(a) ? "৩০ মিনিটের মধ্যে " : ""}আবার চেষ্টা করুন।`,
            },
        });
    });

/** Money arrived for an appointment that was already cancelled — staff must refund it. */
export const onPaidAfterCancellation = (appointmentId: string) =>
    safely("paid after cancellation", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notifyAdmins({
            type: NotificationType.REFUND,
            level: NotificationLevel.WARNING,
            title: "Refund needed",
            message: `${a.patient.name} paid ${money(a.payment?.amount ?? a.doctor.appointmentFee)} for a cancelled appointment with ${dr(a.doctor.name)}.`,
            link: LINKS.adminPayments,
            bn: { title: "রিফান্ড দরকার", message: `${a.patient.name} ${drBn(a.doctor.name)}-এর বাতিল হওয়া অ্যাপয়েন্টমেন্টের জন্য ${moneyBn(a.payment?.amount ?? a.doctor.appointmentFee)} পরিশোধ করেছেন।` },
        });
    });

/** A card payment arrived for a visit that was already paid (e.g. in cash) or refunded. */
export const onPaidTwice = (appointmentId: string) =>
    safely("paid twice", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notifyAdmins({
            type: NotificationType.REFUND,
            level: NotificationLevel.WARNING,
            title: "Refund needed",
            message: `${a.patient.name} paid by card for a visit with ${dr(a.doctor.name)} that was already paid or refunded. Refund the card payment in Stripe.`,
            link: LINKS.adminPayments,
            bn: { title: "রিফান্ড দরকার", message: `${a.patient.name} ${drBn(a.doctor.name)}-এর এমন একটি ভিজিটের জন্য কার্ডে পরিশোধ করেছেন, যা আগেই পরিশোধিত বা রিফান্ড হয়েছে। Stripe-এ কার্ড পেমেন্টটি রিফান্ড করুন।` },
        });
    });

/** Payment refunded (by an admin here, or detected from the Stripe dashboard). */
export const onRefunded = (appointmentId: string, amount: number, isCard: boolean, reason?: string | null) =>
    safely("refunded", async () => {
        const a = await loadAppointment(appointmentId);
        if (!a) return;
        await NotificationService.notify({
            userId: a.patient.userId,
            type: NotificationType.REFUND,
            level: NotificationLevel.INFO,
            title: `Refund issued — ${money(amount)}`,
            message:
                `Your payment for the appointment with ${dr(a.doctor.name)} (${when(a.expectedTime)}) was refunded` +
                (isCard ? " to your card. It can take 5–10 business days to appear." : ". Please collect it at the clinic counter.") +
                (reason ? ` Reason: ${reason}` : ""),
            link: LINKS.patientAppointments,
            bn: {
                title: `টাকা ফেরত দেওয়া হয়েছে — ${moneyBn(amount)}`,
                message:
                    `${drBn(a.doctor.name)}-এর সঙ্গে (${whenBn(a.expectedTime)}) অ্যাপয়েন্টমেন্টের পেমেন্ট ফেরত দেওয়া হয়েছে` +
                    (isCard ? " আপনার কার্ডে। দেখাতে ৫–১০ কর্মদিবস লাগতে পারে।" : "। ক্লিনিকের কাউন্টার থেকে সংগ্রহ করুন।") +
                    (reason ? ` কারণ: ${reason}` : ""),
            },
        });
    });
