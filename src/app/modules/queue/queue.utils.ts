import { AppointmentStatus } from "../../../generated/prisma/enums";

/*
 * Pure queue maths (no database): turns today's appointments into per-session queue state.
 * Kept separate from queue.service.ts so it can be unit-tested.
 */

export interface IQueueSession {
    start: string;
    end: string;
    /** Serial being seen now (status INPROGRESS), if any. */
    nowServing: number | null;
    /** Highest serial already seen, so the screen can show progress between patients. */
    lastCompleted: number | null;
    /** Serials still waiting, in order (patients marked absent are left out). */
    waiting: number[];
    /** Serials the doctor called but who weren't there; they can still be seen if they turn up. */
    missed: number[];
    completedCount: number;
    total: number;
    /**
     * How far behind schedule the session is, in minutes (0 when on time). Add it to a waiting
     * patient's expected time for a realistic estimate.
     */
    delayMinutes: number;
}

export interface IQueueSnapshot {
    doctor: { id: string; name: string; designation: string; profilePhoto: string | null; workplace: string };
    /** Clinic-local date, YYYY-MM-DD. */
    date: string;
    /** The session the screen should show: running now, else the next one today, else the last one. */
    current: IQueueSession | null;
    /** Every session today, earliest first (for patients booked into a later one). */
    sessions: IQueueSession[];
    generatedAt: string;
}

/** The appointment fields the queue needs. */
export interface IQueueAppointment {
    tokenNumber: number | null;
    status: AppointmentStatus;
    sessionStart: Date;
    sessionEnd: Date;
    expectedTime: Date;
    startedAt: Date | null;
    noShowAt: Date | null;
}

/** Groups appointments (sorted by session, then serial) into sessions with progress and delay. */
export const buildQueueSessions = (appointments: IQueueAppointment[], now: Date): IQueueSession[] => {
    const bySession = new Map<string, IQueueSession>();
    // Per session: the latest moment someone should already have been called but wasn't.
    const lateBy = new Map<string, number>();
    const noteLate = (key: string, ms: number) => lateBy.set(key, Math.max(lateBy.get(key) ?? 0, ms));
    const nowMs = now.getTime();

    for (const a of appointments) {
        const key = a.sessionStart.toISOString();
        const session = bySession.get(key) ?? {
            start: key,
            end: a.sessionEnd.toISOString(),
            nowServing: null,
            lastCompleted: null,
            waiting: [],
            missed: [],
            completedCount: 0,
            total: 0,
            delayMinutes: 0,
        };
        const serial = a.tokenNumber!;
        session.total++;
        if (a.status === AppointmentStatus.INPROGRESS) {
            session.nowServing = serial;
            // Started late → everyone behind is late by the same amount.
            if (a.startedAt) noteLate(key, a.startedAt.getTime() - a.expectedTime.getTime());
        } else if (a.status === AppointmentStatus.COMPLETED) {
            session.completedCount++;
            session.lastCompleted = Math.max(session.lastCompleted ?? 0, serial);
        } else if (a.noShowAt) {
            session.missed.push(serial);
        } else {
            // Due already but not called yet: the queue is behind by at least this much.
            if (session.waiting.length === 0) noteLate(key, nowMs - a.expectedTime.getTime());
            session.waiting.push(serial);
        }
        bySession.set(key, session);
    }

    const sessions = [...bySession.values()];
    for (const session of sessions) {
        const behind = session.waiting.length ? lateBy.get(session.start) ?? 0 : 0;
        // Round to 5 minutes so the estimate doesn't jitter every poll.
        session.delayMinutes = behind > 0 ? Math.round(behind / 60_000 / 5) * 5 : 0;
    }
    return sessions;
};

/** The session the screen should show: running now, else the next one today, else the last one. */
export const pickCurrentSession = (sessions: IQueueSession[], now: Date): IQueueSession | null => {
    const time = now.getTime();
    return (
        sessions.find((s) => s.nowServing !== null) ??
        sessions.find((s) => new Date(s.start).getTime() <= time && time <= new Date(s.end).getTime()) ??
        sessions.find((s) => new Date(s.start).getTime() > time) ??
        sessions.at(-1) ??
        null
    );
};
