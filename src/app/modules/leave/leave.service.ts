import status from "http-status";
import { AppointmentStatus, NotificationLevel, NotificationType, WaitlistStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { addDaysToKey, clinicDateTime, dateKeyToDbDate, isValidDateKey, localDateKey } from "../../utils/clinicTime";
import { dr, LINKS, safely, when, whenBn, drBn, bnNum } from "../notification/notification.events.shared";
import { NotificationService } from "../notification/notification.service";
import { dbDateToKey } from "./leave.utils";

/** The longest single leave; longer absences are entered as several leaves. */
const MAX_LEAVE_DAYS = 90;

interface ILeaveInput {
    startDate: string;
    endDate: string;
    reason?: string | null;
}

const doctorOfUser = async (user: IRequestUser) => {
    const doctor = await prisma.doctor.findFirst({ where: { userId: user.userId, isDeleted: false }, select: { id: true } });
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor profile not found");
    return doctor.id;
};

/** Scheduled visits that fall on the leave's days. */
const affectedAppointments = (doctorId: string, startDate: string, endDate: string) =>
    prisma.appointment.findMany({
        where: {
            doctorId,
            status: AppointmentStatus.SCHEDULED,
            sessionStart: { gte: clinicDateTime(startDate, "00:00"), lt: clinicDateTime(addDaysToKey(endDate, 1), "00:00") },
        },
        select: {
            id: true,
            sessionStart: true,
            tokenNumber: true,
            patient: { select: { userId: true, contactNumber: true } },
            doctor: { select: { name: true } },
        },
        orderBy: [{ sessionStart: "asc" }, { tokenNumber: "asc" }],
    });

const create = async (doctorId: string, input: ILeaveInput, actor: IRequestUser) => {
    const { startDate, endDate } = input;
    if (!isValidDateKey(startDate) || !isValidDateKey(endDate)) throw new AppError(status.BAD_REQUEST, "Enter valid dates.");
    if (endDate < startDate) throw new AppError(status.BAD_REQUEST, "The last day can't be before the first day.");
    if (startDate < localDateKey(new Date())) throw new AppError(status.BAD_REQUEST, "Leave can't start in the past.");
    if (addDaysToKey(startDate, MAX_LEAVE_DAYS - 1) < endDate) {
        throw new AppError(status.BAD_REQUEST, `A leave can be at most ${MAX_LEAVE_DAYS} days. Add a second leave for longer.`);
    }

    const doctor = await prisma.doctor.findFirst({ where: { id: doctorId, isDeleted: false }, select: { id: true, name: true, userId: true } });
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor not found");

    const overlap = await prisma.doctorLeave.findFirst({
        where: { doctorId, startDate: { lte: dateKeyToDbDate(endDate) }, endDate: { gte: dateKeyToDbDate(startDate) } },
    });
    if (overlap) {
        throw new AppError(status.CONFLICT, `This overlaps a leave from ${dbDateToKey(overlap.startDate)} to ${dbDateToKey(overlap.endDate)}.`);
    }

    const leave = await prisma.doctorLeave.create({
        data: {
            doctorId,
            startDate: dateKeyToDbDate(startDate),
            endDate: dateKeyToDbDate(endDate),
            reason: input.reason?.trim() || null,
            createdById: actor.userId,
        },
    });

    // Patients already booked on those days: tell them and let them move the visit for free.
    const affected = await affectedAppointments(doctorId, startDate, endDate);
    await safely("leave: notify patients", () =>
        NotificationService.notify(
            affected.map((a) => ({
                userId: a.patient.userId,
                type: NotificationType.VISIT,
                level: NotificationLevel.WARNING,
                title: "Your doctor is away that day",
                message: `${dr(a.doctor.name)} is on leave on ${when(a.sessionStart)}. Please move your visit to another session; moving it is free.`,
                link: LINKS.patientAppointments,
                dedupeKey: `leave:${leave.id}:${a.id}`,
                sms: {
                    to: a.patient.contactNumber,
                    text: `${dr(a.doctor.name)} is on leave on ${when(a.sessionStart)}. Please move your visit (free) in the app.`,
                },
                bn: {
                    title: "ওই দিন আপনার ডাক্তার ছুটিতে",
                    message: `${whenBn(a.sessionStart)}-এ ${drBn(a.doctor.name)} ছুটিতে আছেন। অন্য একটি সেশনে ভিজিট সরান; সরানো বিনামূল্যে।`,
                    sms: `${whenBn(a.sessionStart)}-এ ${drBn(a.doctor.name)} ছুটিতে। অ্যাপে ভিজিট সরান (বিনামূল্যে)।`,
                },
            })),
        ),
    );

    // Nobody waiting for those sessions can get a serial any more.
    const sessionRange = { gte: clinicDateTime(startDate, "00:00"), lt: clinicDateTime(addDaysToKey(endDate, 1), "00:00") };
    const waiting = await prisma.waitlistEntry.findMany({
        where: { doctorId, status: WaitlistStatus.WAITING, sessionStart: sessionRange },
        select: { id: true, sessionStart: true, patient: { select: { userId: true } } },
    });
    if (waiting.length) {
        await prisma.waitlistEntry.updateMany({ where: { id: { in: waiting.map((w) => w.id) } }, data: { status: WaitlistStatus.EXPIRED } });
        await safely("leave: notify waitlist", () =>
            NotificationService.notify(
                waiting.map((w) => ({
                    userId: w.patient.userId,
                    type: NotificationType.VISIT,
                    level: NotificationLevel.INFO,
                    title: "Waitlist closed",
                    message: `${dr(doctor.name)} is on leave on ${when(w.sessionStart)}, so that session won't take bookings. Please pick another session.`,
                    link: LINKS.patientBook,
                    bn: {
                        title: "অপেক্ষমাণ তালিকা বন্ধ",
                        message: `${whenBn(w.sessionStart)}-এ ${drBn(doctor.name)} ছুটিতে, তাই ওই সেশনে বুকিং হবে না। অন্য সেশন বেছে নিন।`,
                    },
                })),
            ),
        );
    }

    // When an admin enters the leave, let the doctor know.
    if (actor.userId !== doctor.userId) {
        await safely("leave: notify doctor", () =>
            NotificationService.notify({
                userId: doctor.userId,
                type: NotificationType.SYSTEM,
                title: "Leave added",
                message: `The clinic added leave for you from ${startDate} to ${endDate}. ${affected.length} booked visit(s) were told to move.`,
                link: "/doctor/dashboard/leave",
                bn: {
                    title: "ছুটি যোগ করা হয়েছে",
                    message: `ক্লিনিক আপনার জন্য ${bnNum(startDate)} থেকে ${bnNum(endDate)} পর্যন্ত ছুটি যোগ করেছে। ${bnNum(affected.length)}টি বুক করা ভিজিটকে সরাতে বলা হয়েছে।`,
                },
            }),
        );
    }

    return { leave, affectedAppointments: affected.length };
};

const createMine = async (user: IRequestUser, input: ILeaveInput) => create(await doctorOfUser(user), input, user);

/** Upcoming and current leaves (ended ones are hidden). */
const list = async (doctorId?: string) =>
    prisma.doctorLeave.findMany({
        where: { ...(doctorId ? { doctorId } : {}), endDate: { gte: dateKeyToDbDate(localDateKey(new Date())) } },
        include: { doctor: { select: { id: true, name: true } } },
        orderBy: { startDate: "asc" },
    });

const listMine = async (user: IRequestUser) => list(await doctorOfUser(user));

const remove = async (id: string, doctorId?: string) => {
    const leave = await prisma.doctorLeave.findFirst({ where: { id, ...(doctorId ? { doctorId } : {}) } });
    if (!leave) throw new AppError(status.NOT_FOUND, "Leave not found");
    await prisma.doctorLeave.delete({ where: { id } });
    return leave;
};

const removeMine = async (user: IRequestUser, id: string) => remove(id, await doctorOfUser(user));

/** For the front desk: booked visits that still sit on a leave day (patients who haven't moved yet). */
const conflicts = async () => {
    const leaves = await list();
    const result = [];
    for (const leave of leaves) {
        const rows = await affectedAppointments(leave.doctorId, dbDateToKey(leave.startDate), dbDateToKey(leave.endDate));
        result.push(...rows.map((a) => ({ appointmentId: a.id, sessionStart: a.sessionStart, serial: a.tokenNumber, doctor: leave.doctor, leaveId: leave.id })));
    }
    return result;
};

export const LeaveService = { create, createMine, list, listMine, remove, removeMine, conflicts };
