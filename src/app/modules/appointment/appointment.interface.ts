export interface IBookAppointmentPayload {
    doctorId : string,
    /** Session date, clinic-local "YYYY-MM-DD". */
    date : string,
    /** Session start, "HH:mm", as listed by GET /availability/doctors/:doctorId/sessions. */
    startTime : string,
    /** Book for someone on the account's family list instead of the account holder. */
    familyMemberId?: string | null,
}

/** Move a visit to another session of the same doctor. */
export interface IRescheduleAppointmentPayload {
    date: string;
    startTime: string;
}
