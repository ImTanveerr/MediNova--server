import { AppointmentStatus } from "../../../generated/prisma/enums";

/** Stripe needs an integer amount in the smallest currency unit (poisha for BDT). */
export const toStripeAmount = (fee: number) => Math.round(fee * 100);

/** Completed or cancelled appointments can't change any more (serial history stays consistent). */
export const FINAL_STATUSES: AppointmentStatus[] = [AppointmentStatus.COMPLETED, AppointmentStatus.CANCELED];

/** Status moves a doctor may make on their own appointments. */
export const DOCTOR_TRANSITIONS: Partial<Record<AppointmentStatus, AppointmentStatus[]>> = {
    [AppointmentStatus.SCHEDULED]: [AppointmentStatus.INPROGRESS, AppointmentStatus.CANCELED],
    [AppointmentStatus.INPROGRESS]: [AppointmentStatus.COMPLETED],
};

/** Who the visit is for, shown next to the account holder's name. */
export const FAMILY_MEMBER_SELECT = { familyMember: { select: { id: true, name: true, relation: true } } } as const;

/** A visit can be moved this many times. */
export const MAX_RESCHEDULES = 2;
/** …and no later than this many minutes before the patient's expected time. */
export const RESCHEDULE_CUTOFF_MINUTES = 60;

/** Why this appointment can't be moved now, or null when it can. */
export const rescheduleBlockReason = (
    appointment: { status: AppointmentStatus; noShowAt: Date | null; rescheduleCount: number; expectedTime: Date },
    now = new Date(),
    /** The doctor is on leave that day: moving is always allowed and doesn't count. */
    doctorOnLeave = false,
): string | null => {
    if (appointment.status !== AppointmentStatus.SCHEDULED) return "Only upcoming visits can be moved.";
    if (doctorOnLeave) return null;
    if (appointment.noShowAt) return "This visit was marked as missed. Please book a new one.";
    if (appointment.rescheduleCount >= MAX_RESCHEDULES) {
        return `This visit was already moved ${MAX_RESCHEDULES} times. Cancel it and book again instead.`;
    }
    if (appointment.expectedTime.getTime() - now.getTime() < RESCHEDULE_CUTOFF_MINUTES * 60_000) {
        return `Visits can be moved up to ${RESCHEDULE_CUTOFF_MINUTES} minutes before your expected time.`;
    }
    return null;
};
