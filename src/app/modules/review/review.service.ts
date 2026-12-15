import status from "http-status";
import { Prisma } from "../../../generated/prisma/client";
import { PaymentStatus, Role } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { onReviewReceived, onReviewReplied } from "../notification/notification.events";
import { ICreateReviewPayload, IReviewReplyPayload, IUpdateReviewPayload } from "./review.interface";
import { PUBLIC_REVIEW_SELECT, summarizeRatings } from "./review.utils";

/** Keeps the doctor's stored average in step after a review is added, changed or removed. */
const refreshDoctorRating = async (tx: Prisma.TransactionClient, doctorId: string) => {
    const { _avg } = await tx.review.aggregate({ where: { doctorId }, _avg: { rating: true } });
    await tx.doctor.update({ where: { id: doctorId }, data: { averageRating: _avg.rating ?? 0 } });
};

const getPatient = (user: IRequestUser) => prisma.patient.findUniqueOrThrow({ where: { email: user.email } });
const getDoctor = (user: IRequestUser) => prisma.doctor.findUniqueOrThrow({ where: { email: user.email } });

/** The review must belong to this patient. */
const getOwnReview = async (user: IRequestUser, reviewId: string) => {
    const [patient, review] = await Promise.all([getPatient(user), prisma.review.findUniqueOrThrow({ where: { id: reviewId } })]);
    if (review.patientId !== patient.id) throw new AppError(status.FORBIDDEN, "This is not your review!");
    return review;
};

const giveReview = async (user: IRequestUser, payload: ICreateReviewPayload) => {
    const patient = await getPatient(user);
    const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: payload.appointmentId } });

    if (appointment.paymentStatus !== PaymentStatus.PAID) {
        throw new AppError(status.BAD_REQUEST, "You can only review after payment is done");
    }
    if (appointment.patientId !== patient.id) {
        throw new AppError(status.BAD_REQUEST, "You can only review for your own appointments");
    }
    if (await prisma.review.findFirst({ where: { appointmentId: payload.appointmentId } })) {
        throw new AppError(status.BAD_REQUEST, "You have already reviewed for this appointment. You can update your review instead.");
    }

    const review = await prisma.$transaction(async (tx) => {
        const created = await tx.review.create({
            data: { ...payload, patientId: appointment.patientId, doctorId: appointment.doctorId },
        });
        await refreshDoctorRating(tx, appointment.doctorId);
        return created;
    });

    await onReviewReceived(review.id);
    return review;
};

/** Public list (homepage, doctor profiles, admin table): names and photos only. */
const getAllReviews = (doctorId?: string) =>
    prisma.review.findMany({
        where: doctorId ? { doctorId } : undefined,
        select: PUBLIC_REVIEW_SELECT,
        orderBy: { createdAt: "desc" },
    });

const myReviews = async (user: IRequestUser) => {
    if (user.role === Role.DOCTOR) {
        const doctor = await getDoctor(user);
        return prisma.review.findMany({
            where: { doctorId: doctor.id },
            include: { patient: { select: { id: true, name: true, profilePhoto: true } }, appointment: true },
            orderBy: { createdAt: "desc" },
        });
    }
    if (user.role === Role.PATIENT) {
        const patient = await getPatient(user);
        return prisma.review.findMany({
            where: { patientId: patient.id },
            include: { doctor: { select: { id: true, name: true, profilePhoto: true, designation: true } }, appointment: true },
            orderBy: { createdAt: "desc" },
        });
    }
    throw new AppError(status.BAD_REQUEST, "Only patients and doctors have their own reviews");
};

const updateReview = async (user: IRequestUser, reviewId: string, payload: IUpdateReviewPayload) => {
    await getOwnReview(user, reviewId);
    return prisma.$transaction(async (tx) => {
        const updated = await tx.review.update({ where: { id: reviewId }, data: payload });
        await refreshDoctorRating(tx, updated.doctorId);
        return updated;
    });
};

const deleteReview = async (user: IRequestUser, reviewId: string) => {
    await getOwnReview(user, reviewId);
    return prisma.$transaction(async (tx) => {
        const deleted = await tx.review.delete({ where: { id: reviewId } });
        await refreshDoctorRating(tx, deleted.doctorId);
        return deleted;
    });
};

// ------------------------------------------------------------------ doctor replies

/** The doctor answers a review on their own profile (one reply; sending again edits it). */
const replyToReview = async (user: IRequestUser, reviewId: string, payload: IReviewReplyPayload) => {
    const [doctor, review] = await Promise.all([getDoctor(user), prisma.review.findUniqueOrThrow({ where: { id: reviewId } })]);
    if (review.doctorId !== doctor.id) throw new AppError(status.FORBIDDEN, "You can only reply to reviews about you");

    const isFirstReply = !review.doctorReply;
    const updated = await prisma.review.update({
        where: { id: reviewId },
        data: { doctorReply: payload.reply.trim(), repliedAt: new Date() },
        select: PUBLIC_REVIEW_SELECT,
    });
    if (isFirstReply) await onReviewReplied(reviewId);
    return updated;
};

const deleteReply = async (user: IRequestUser, reviewId: string) => {
    const [doctor, review] = await Promise.all([getDoctor(user), prisma.review.findUniqueOrThrow({ where: { id: reviewId } })]);
    if (review.doctorId !== doctor.id) throw new AppError(status.FORBIDDEN, "You can only manage replies to reviews about you");
    return prisma.review.update({ where: { id: reviewId }, data: { doctorReply: null, repliedAt: null }, select: PUBLIC_REVIEW_SELECT });
};

// ------------------------------------------------------------------ rating breakdown

/** Public: average, stars distribution and the last 12 months for one doctor. */
const getDoctorRatingSummary = async (doctorId: string) => {
    const doctor = await prisma.doctor.findFirst({ where: { id: doctorId, isDeleted: false }, select: { id: true } });
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor not found");
    const reviews = await prisma.review.findMany({ where: { doctorId }, select: { rating: true, createdAt: true, doctorReply: true } });
    return summarizeRatings(reviews);
};

const getMyRatingSummary = async (user: IRequestUser) => getDoctorRatingSummary((await getDoctor(user)).id);

export const ReviewService = {
    giveReview,
    getAllReviews,
    myReviews,
    updateReview,
    deleteReview,
    replyToReview,
    deleteReply,
    getDoctorRatingSummary,
    getMyRatingSummary,
};
