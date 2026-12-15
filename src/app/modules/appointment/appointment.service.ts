import status from "http-status";
import { isSessionOnLeave } from "../leave/leave.utils";
import { v7 as uuidv7 } from "uuid";
import { Prisma } from "../../../generated/prisma/client";
import { AppointmentStatus, PaymentStatus } from "../../../generated/prisma/enums";
import { envVars } from "../../config/env";
import { stripe } from "../../config/stripe.config";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { assignSerial, ISessionWindow, withTokenRetry } from "../../utils/appointmentToken";
import { AvailabilityService } from "../availability/availability.service";
import { FamilyService } from "../family/family.service";
import { onAppointmentBooked, onBookingFailed } from "../notification/notification.events";
import { AppointmentCleanupService } from "./appointment.cleanup.service";
import { IBookAppointmentPayload } from "./appointment.interface";
import { sendAppointmentConfirmationEmail } from "./appointment.notifications";
import { AppointmentRescheduleService } from "./appointment.reschedule.service";
import { AppointmentStatusService } from "./appointment.status.service";
import { FAMILY_MEMBER_SELECT, toStripeAmount } from "./appointment.utils";

/*
 * Booking (pay now / pay later), paying later, and the appointment lists. Status changes,
 * rescheduling and the unpaid-booking cleanup live in their own files next to this one.
 */

/** Looks up patient, doctor and the requested session, and rejects a second booking in the same session. */
const prepareBooking = async (payload: IBookAppointmentPayload, user: IRequestUser) => {
    const patientData = await prisma.patient.findUniqueOrThrow({
        where: { email: user.email },
    });

    const doctorData = await prisma.doctor.findUniqueOrThrow({
        where: { id: payload.doctorId, isDeleted: false },
    });

    const session = await AvailabilityService.resolveBookableSession(doctorData.id, payload.date, payload.startTime);

    // Booking for a family member: they must be on this account.
    const familyMember = payload.familyMemberId ? await FamilyService.getOwnMember(patientData.id, payload.familyMemberId) : null;

    // One serial per person per session (the account holder and each family member count separately).
    const alreadyBooked = await prisma.appointment.findFirst({
        where: {
            patientId: patientData.id,
            familyMemberId: familyMember?.id ?? null,
            doctorId: doctorData.id,
            sessionStart: session.sessionStart,
            status: { not: AppointmentStatus.CANCELED },
        },
        select: { tokenNumber: true },
    });
    if (alreadyBooked) {
        const who = familyMember ? `${familyMember.name} already has` : "You already have";
        throw new AppError(status.CONFLICT, `${who} serial #${alreadyBooked.tokenNumber} in this session.`);
    }

    return { patientData, doctorData, session, familyMemberId: familyMember?.id ?? null };
}

/** Creates the appointment with the next free serial in the session (inside the booking transaction). */
const createAppointmentWithSerial = async (
    tx: Prisma.TransactionClient,
    doctorId: string,
    patientId: string,
    session: ISessionWindow,
    familyMemberId: string | null,
) => {
    const serial = await assignSerial(tx, doctorId, session);
    if (!serial) {
        throw new AppError(status.CONFLICT, "This session is fully booked. Please pick another session.");
    }

    return tx.appointment.create({
        data: {
            doctorId,
            patientId,
            familyMemberId,
            videoCallingId: String(uuidv7()),
            ...serial,
        },
    });
}

// Pay Now Book Appointment
const bookAppointment = async (payload : IBookAppointmentPayload, user : IRequestUser) => {
    const { patientData, doctorData, session, familyMemberId } = await prepareBooking(payload, user);

    const result = await withTokenRetry(() => prisma.$transaction(async (tx) => {
        const appointmentData = await createAppointmentWithSerial(tx, doctorData.id, patientData.id, session, familyMemberId);

        const transactionId = String(uuidv7());

        const paymentData = await tx.payment.create({
            data : {
                appointmentId : appointmentData.id,
                amount : doctorData.appointmentFee,
                transactionId
            }
        });
        
        const checkoutSession = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            mode: 'payment',
            line_items :[
                {
                    price_data:{
                        currency:"bdt",
                        product_data:{
                            name : `Appointment with Dr. ${doctorData.name}`,
                        },
                        unit_amount : toStripeAmount(doctorData.appointmentFee),
                    },
                    quantity : 1,
                }
            ],
            metadata:{
                appointmentId : appointmentData.id,
                paymentId : paymentData.id,
            },

            success_url: `${envVars.FRONTEND_URL}/dashboard/payment/payment-success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${envVars.FRONTEND_URL}/dashboard/my-appointments?error=payment_cancelled`,
        })

        // Tag this as a pay-now checkout so the cleanup job can release the serial if it's abandoned.
        await tx.payment.update({
            where : { id : paymentData.id },
            data : { paymentGatewayData : { flow : "PAY_NOW", checkoutSessionId : checkoutSession.id } },
        });

        return {
            appointmentData,
            paymentData,
            paymentUrl : checkoutSession.url,
        };
    }));
    // The token email for pay-now bookings is sent once Stripe confirms payment.
    await onAppointmentBooked(result.appointmentData.id, "PAY_NOW");

    return {
        appointment : result.appointmentData,
        payment : result.paymentData,
        paymentUrl : result.paymentUrl,
    };
}

const getMyAppointments = async (user: IRequestUser) => {
    //user can be patient or doctor, so we need to check both
    const patientData = await prisma.patient.findUnique({
        where: {
            email: user?.email
        }
    });

    const doctorData = await prisma.doctor.findUnique({
        where: {
            email: user?.email
        }
    });

    let appointments = [];

    if (patientData) {
        appointments = await prisma.appointment.findMany({
            where: {
                patientId: patientData.id
            },
            include: {
                doctor: true,
                ...FAMILY_MEMBER_SELECT,
                payment: { select: { id: true, amount: true, status: true, invoiceUrl: true } },
            },
            orderBy: [{ sessionStart: "desc" }, { tokenNumber: "asc" }],
        });
        // Flag upcoming visits that fall on a doctor's leave day, so the patient is asked to move them.
        const upcoming = appointments.filter((a) => a.status === AppointmentStatus.SCHEDULED && a.sessionStart > new Date());
        const onLeave = new Set<string>();
        for (const a of upcoming) if (await isSessionOnLeave(a.doctorId, a.sessionStart)) onLeave.add(a.id);
        return appointments.map((a) => ({ ...a, doctorOnLeave: onLeave.has(a.id) }));
    } else if (doctorData) {
        appointments = await prisma.appointment.findMany({
            where: {
                doctorId: doctorData.id
            },
            include: {
                patient: true,
                ...FAMILY_MEMBER_SELECT,
                payment: { select: { id: true, amount: true, status: true } },
            },
            // Earliest visit first, then by serial: this list is the doctor's patient queue.
            orderBy: [{ sessionStart: "asc" }, { expectedTime: "asc" }],
        });
    } else {
        throw new Error("User not found");
    }

    return appointments;

}

const getMySingleAppointment = async (appointmentId: string, user: IRequestUser) => {

    const patientData = await prisma.patient.findUnique({
        where: {
            email: user?.email
        }
    });

    const doctorData = await prisma.doctor.findUnique({
        where: {
            email: user?.email
        }
    });

    let appointment;

    if (patientData) {
        appointment = await prisma.appointment.findFirst({
            where: {
                id: appointmentId,
                patientId: patientData.id
            },
            include: {
                doctor: true,
                ...FAMILY_MEMBER_SELECT,
            }
        });
    } else if (doctorData) {
        appointment = await prisma.appointment.findFirst({
            where: {
                id: appointmentId,
                doctorId: doctorData.id
            },
            include: {
                patient: true,
                ...FAMILY_MEMBER_SELECT,
            }
        });
    }

    if (!appointment) {
        throw new AppError(status.NOT_FOUND, "Appointment not found");
    }

    return appointment;
}

const getAllAppointments = async () => {
    const appointments = await prisma.appointment.findMany({
        include: {
            doctor: true,
            patient: true,
            ...FAMILY_MEMBER_SELECT,
            payment: { select: { id: true, amount: true, status: true, invoiceUrl: true } },
        },
        orderBy: [{ sessionStart: "desc" }, { expectedTime: "asc" }],
    });
    return appointments;
}

/**
 * Books the next free serial in a session, to be paid at the clinic, and sends the confirmation.
 * Used by pay-later booking and by the waitlist (when a serial frees up).
 */
export const bookPayLaterSerial = async (
    patientId: string,
    doctorData: { id: string; appointmentFee: number },
    session: ISessionWindow,
    familyMemberId: string | null,
) => {
    const result = await withTokenRetry(() => prisma.$transaction(async (tx) => {
        const appointmentData = await createAppointmentWithSerial(tx, doctorData.id, patientId, session, familyMemberId);

        const transactionId = String(uuidv7());

        const paymentData = await tx.payment.create({
            data: {
                appointmentId: appointmentData.id,
                amount: doctorData.appointmentFee,
                transactionId,
             }
        });

        return {
            appointment: appointmentData,
            payment: paymentData
        };

    }));

    // Booking is confirmed now (payment due before the visit), so send the token email.
    await sendAppointmentConfirmationEmail(result.appointment.id);
    await onAppointmentBooked(result.appointment.id, "PAY_LATER");

    return result;
}

const bookAppointmentWithPayLater = async (payload : IBookAppointmentPayload, user : IRequestUser) => {
    const { patientData, doctorData, session, familyMemberId } = await prepareBooking(payload, user);
    return bookPayLaterSerial(patientData.id, doctorData, session, familyMemberId);
}  

const initiatePayment = async (appointmentId: string, user : IRequestUser) => {
    const patientData = await prisma.patient.findUniqueOrThrow({
        where: {
            email: user.email,
        }
    });

    const appointmentData = await prisma.appointment.findUniqueOrThrow({
        where: {
            id: appointmentId,
            patientId: patientData.id,
        },
        include: {
            doctor: true,
            payment : true,
        }
    });

    if(!appointmentData){
        throw new AppError(status.NOT_FOUND, "Appointment not found");
    }

    if(!appointmentData.payment){
        throw new AppError(status.NOT_FOUND, "Payment data not found for this appointment");
    }

    if(appointmentData.payment?.status === PaymentStatus.PAID){
        throw new AppError(status.BAD_REQUEST, "Payment already completed for this appointment");
    };

    if(appointmentData.payment.status === PaymentStatus.REFUNDED){
        throw new AppError(status.BAD_REQUEST, "This payment was refunded. Please contact the clinic to pay again.");
    }

    if(appointmentData.status === AppointmentStatus.CANCELED){
        throw new AppError(status.BAD_REQUEST, "Appointment is canceled");
    }

    const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        mode: 'payment',
        line_items: [
            {
                price_data: {
                    currency: "bdt",
                    product_data: {
                        name: `Appointment with Dr. ${appointmentData.doctor.name}`,
                    },
                    unit_amount: toStripeAmount(appointmentData.doctor.appointmentFee),
                },
                quantity: 1,
            }
        ],
        metadata: {
            appointmentId: appointmentData.id,
            paymentId: appointmentData.payment.id,
        },

        success_url: `${envVars.FRONTEND_URL}/dashboard/payment/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${envVars.FRONTEND_URL}/dashboard/my-appointments?error=payment_cancelled`,
    })

    // Remember the checkout so the cleanup job can check/expire it before cancelling.
    // Keep the original flow tag (a pay-now booking stays pay-now).
    const previousFlow = (appointmentData.payment.paymentGatewayData as { flow?: string } | null)?.flow ?? "PAY_LATER";
    await prisma.payment.update({
        where: { id: appointmentData.payment.id },
        data: { paymentGatewayData: { flow: previousFlow, checkoutSessionId: session.id } },
    });

    return {
        paymentUrl: session.url,
    }
}

/** Records a "Booking failed" notification for rejected booking requests (4xx), then rethrows. */
const notifyOnBookingFailure = <A extends [IBookAppointmentPayload, IRequestUser], R>(book: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
        try {
            return await book(...args);
        } catch (error) {
            if (error instanceof AppError && error.statusCode < 500) {
                await onBookingFailed(args[1]?.userId, error.message);
            }
            throw error;
        }
    };

export const AppointmentService = {
    setNoShow: AppointmentStatusService.setNoShow,
    bookAppointment: notifyOnBookingFailure(bookAppointment),
    getMyAppointments,
    changeAppointmentStatus: AppointmentStatusService.changeAppointmentStatus,
    getMySingleAppointment,
    getAllAppointments,
    bookAppointmentWithPayLater: notifyOnBookingFailure(bookAppointmentWithPayLater),
    initiatePayment,
    cancelUnpaidAppointments: AppointmentCleanupService.cancelUnpaidAppointments,
    rescheduleAppointment: AppointmentRescheduleService.rescheduleAppointment,
}