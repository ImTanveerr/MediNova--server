import express from 'express';
import { PHARMACY } from "../../utils/roles";
import { audit } from "../../middleware/audit";
import { Role } from '../../../generated/prisma/enums';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { PrescriptionController } from './prescription.controller';
import { PrescriptionValidation } from './prescription.validation';

const router = express.Router();

router.get(
    '/',
    checkAuth(Role.SUPER_ADMIN, Role.ADMIN),
    PrescriptionController.getAllPrescriptions
);

// Follow-up visits the doctor asked for that the patient hasn't booked yet.
router.get('/my-follow-ups', checkAuth(Role.PATIENT), PrescriptionController.myFollowUps);

router.get(
    '/my-prescriptions',
    checkAuth(Role.PATIENT, Role.DOCTOR),
    PrescriptionController.myPrescriptions
)

// Short-lived link to view the prescription PDF stored on Cloudinary.
router.get(
    '/:id/pdf',
    checkAuth(Role.PATIENT, Role.DOCTOR, ...PHARMACY),
    PrescriptionController.getPrescriptionViewUrl
)

router.post(
    '/',
    checkAuth(Role.DOCTOR), audit("prescription.create", "prescription"),
    validateRequest(PrescriptionValidation.createPrescriptionZodSchema),
    PrescriptionController.givePrescription
)

router.patch(
    '/:id',
    checkAuth(Role.DOCTOR), audit("prescription.update", "prescription"),
    validateRequest(PrescriptionValidation.updatePrescriptionZodSchema),
    PrescriptionController.updatePrescription
)

router.delete(
    '/:id',
    checkAuth(Role.DOCTOR), audit("prescription.delete", "prescription"),
    PrescriptionController.deletePrescription
)


export const PrescriptionRoutes = router;