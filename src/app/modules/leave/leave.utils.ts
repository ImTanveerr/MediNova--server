import { prisma } from "../../lib/prisma";
import { addDaysToKey, dateKeyToDbDate, localDateKey } from "../../utils/clinicTime";

/** "YYYY-MM-DD" of a DATE column (stored as UTC midnight). */
export const dbDateToKey = (date: Date) => date.toISOString().slice(0, 10);

/** The clinic dates (YYYY-MM-DD) between fromKey and toKey, inclusive, on which the doctor is on leave. */
export const leaveDaysFor = async (doctorId: string, fromKey: string, toKey: string) => {
    const leaves = await prisma.doctorLeave.findMany({
        where: { doctorId, startDate: { lte: dateKeyToDbDate(toKey) }, endDate: { gte: dateKeyToDbDate(fromKey) } },
        select: { startDate: true, endDate: true },
    });
    const days = new Set<string>();
    for (const leave of leaves) {
        let day = dbDateToKey(leave.startDate) < fromKey ? fromKey : dbDateToKey(leave.startDate);
        const last = dbDateToKey(leave.endDate) > toKey ? toKey : dbDateToKey(leave.endDate);
        while (day <= last) {
            days.add(day);
            day = addDaysToKey(day, 1);
        }
    }
    return days;
};

/** Whether the doctor is on leave on this clinic date. */
export const isOnLeave = async (doctorId: string, dateKey: string) => (await leaveDaysFor(doctorId, dateKey, dateKey)).has(dateKey);

/** Whether a visit (by its session start) falls on one of the doctor's leave days. */
export const isSessionOnLeave = (doctorId: string, sessionStart: Date) => isOnLeave(doctorId, localDateKey(sessionStart));
