import express from 'express';
import { audit } from "../../middleware/audit";
import { Role } from '../../../generated/prisma/enums';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { ReviewController } from './review.controller';
import { ReviewValidation } from './review.validation';
import { submissionLimiter } from "../../middleware/rateLimiter";

const router = express.Router();

router.get('/', ReviewController.getAllReviews);

router.post(
    '/',
    checkAuth(Role.PATIENT),
    submissionLimiter,
    validateRequest(ReviewValidation.createReviewZodSchema),
    ReviewController.giveReview
);

router.get('/my-reviews', checkAuth(Role.PATIENT, Role.DOCTOR), ReviewController.myReviews);
router.get('/my-summary', checkAuth(Role.DOCTOR), ReviewController.getMyRatingSummary);
router.get('/doctors/:doctorId/summary', ReviewController.getDoctorRatingSummary);

// Doctors answer reviews about them (one reply per review; PUT again to edit it).
router.put('/:id/reply', checkAuth(Role.DOCTOR), audit("review.reply", "review"), validateRequest(ReviewValidation.replyZodSchema), ReviewController.replyToReview);
router.delete('/:id/reply', checkAuth(Role.DOCTOR), audit("review.replyDelete", "review"), ReviewController.deleteReply);

router.patch('/:id', checkAuth(Role.PATIENT), validateRequest(ReviewValidation.updateReviewZodSchema), ReviewController.updateReview);

router.delete('/:id', checkAuth(Role.PATIENT), ReviewController.deleteReview);

export const ReviewRoutes = router;
