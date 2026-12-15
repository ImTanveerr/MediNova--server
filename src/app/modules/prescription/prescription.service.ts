import { givePrescription } from "./prescription.write.service";
import { myPrescriptions, getAllPrescriptions } from "./prescription.read.service";
import { updatePrescription, deletePrescription } from "./prescription.edit.service";
import { getPrescriptionViewUrl } from "./prescription.pdf.service";

export const PrescriptionService = {
    getPrescriptionViewUrl,
    givePrescription,
    myPrescriptions,
    getAllPrescriptions,
    updatePrescription,
    deletePrescription
}
