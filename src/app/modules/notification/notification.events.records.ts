import { NotificationLevel, NotificationType } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { NotificationService } from "./notification.service";
import { LINKS, when, dr, safely, whenBn, drBn, bnNum } from "./notification.events.shared";

/** Prescription and review events → notifications. */
export const onPrescriptionIssued = (prescriptionId: string, updated: boolean) =>
    safely("prescription", async () => {
        const rx = await prisma.prescription.findUnique({
            where: { id: prescriptionId },
            select: { followUpDate: true, patient: { select: { userId: true } }, doctor: { select: { name: true } } },
        });
        if (!rx) return;
        await NotificationService.notify({
            userId: rx.patient.userId,
            type: NotificationType.PRESCRIPTION,
            level: NotificationLevel.INFO,
            title: updated ? "Prescription updated" : "New prescription",
            message: `${dr(rx.doctor.name)} ${updated ? "updated" : "wrote"} your prescription. Follow-up: ${when(rx.followUpDate).split(" · ")[0]}.`,
            link: LINKS.patientPrescriptions,
            bn: {
                title: updated ? "প্রেসক্রিপশন হালনাগাদ হয়েছে" : "নতুন প্রেসক্রিপশন",
                message: `${drBn(rx.doctor.name)} আপনার প্রেসক্রিপশন ${updated ? "হালনাগাদ করেছেন" : "লিখেছেন"}। ফলো-আপ: ${whenBn(rx.followUpDate).split(" · ")[0]}।`,
            },
        });
    });

export const onReviewReceived = (reviewId: string) =>
    safely("review", async () => {
        const review = await prisma.review.findUnique({
            where: { id: reviewId },
            select: { rating: true, comment: true, patient: { select: { name: true } }, doctor: { select: { userId: true } } },
        });
        if (!review) return;
        const comment = review.comment?.trim();
        await NotificationService.notify({
            userId: review.doctor.userId,
            type: NotificationType.REVIEW,
            level: review.rating >= 4 ? NotificationLevel.SUCCESS : NotificationLevel.INFO,
            title: `New ${review.rating}★ review`,
            message: `${review.patient.name}${comment ? `: “${comment.length > 120 ? `${comment.slice(0, 117)}…` : comment}”` : " rated your consultation."}`,
            link: LINKS.doctorReviews,
            bn: {
                title: `নতুন ${bnNum(review.rating)}★ রিভিউ`,
                message: `${review.patient.name}${comment ? `: “${comment.length > 120 ? `${comment.slice(0, 117)}…` : comment}”` : " আপনার পরামর্শের রেটিং দিয়েছেন।"}`,
            },
        });
    });

/** The doctor answered the patient's review. */
export const onReviewReplied = (reviewId: string) =>
    safely("review-reply", async () => {
        const review = await prisma.review.findUnique({
            where: { id: reviewId },
            select: { patient: { select: { userId: true } }, doctor: { select: { name: true } } },
        });
        if (!review) return;
        await NotificationService.notify({
            userId: review.patient.userId,
            type: NotificationType.REVIEW,
            level: NotificationLevel.INFO,
            title: `${dr(review.doctor.name)} replied to your review`,
            message: "Open My Reviews to read the reply.",
            link: LINKS.patientReviews,
            bn: { title: `${drBn(review.doctor.name)} আপনার রিভিউর উত্তর দিয়েছেন`, message: "উত্তর পড়তে \"আমার রিভিউ\" খুলুন।" },
        });
    });
