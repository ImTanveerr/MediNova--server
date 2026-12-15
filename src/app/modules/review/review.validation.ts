import { z } from 'zod';

const createReviewZodSchema = z.object({
    appointmentId: z.string("Appointment ID is required"),
    rating: z.number("Rating is required").min(1, "Rating must be at least 1").max(5, "Rating cannot be more than 5"),
    comment: z.string("Comment is required").min(1, "Comment cannot be empty")
});

const updateReviewZodSchema = z.object({
    rating: z.number("Rating is required").min(1, "Rating must be at least 1").max(5, "Rating cannot be more than 5").optional(),
    comment: z.string("Comment is required").min(1, "Comment cannot be empty").optional()
});

const replyZodSchema = z.object({
    reply: z.string("Write a reply").trim().min(1, "Reply cannot be empty").max(1000, "Keep the reply under 1000 characters"),
});

export const ReviewValidation = {
    createReviewZodSchema,
    updateReviewZodSchema,
    replyZodSchema,
};