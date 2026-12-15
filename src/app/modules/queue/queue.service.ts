import status from "http-status";
import { AppointmentStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { prisma } from "../../lib/prisma";
import { clinicDateTime, localDateKey } from "../../utils/clinicTime";
import { buildQueueSessions, pickCurrentSession, type IQueueSession, type IQueueSnapshot } from "./queue.utils";
import { logger } from "../../lib/logger";

export type { IQueueSession, IQueueSnapshot };

/*
 * The live queue of one doctor for today, as shown on the waiting-room screen and to patients.
 * Public: it contains serial numbers only, never patient names or contact details.
 */

const getDoctor = async (doctorId: string) => {
    const doctor = await prisma.doctor.findFirst({
        where: { id: doctorId, isDeleted: false },
        select: { id: true, name: true, designation: true, profilePhoto: true, currentWorkingPlace: true },
    });
    if (!doctor) throw new AppError(status.NOT_FOUND, "Doctor not found");
    return doctor;
};

const buildSnapshot = async (doctor: Awaited<ReturnType<typeof getDoctor>>, now = new Date()): Promise<IQueueSnapshot> => {
    const date = localDateKey(now);
    const appointments = await prisma.appointment.findMany({
        where: {
            doctorId: doctor.id,
            sessionStart: { gte: clinicDateTime(date, "00:00"), lte: clinicDateTime(date, "23:59") },
            status: { not: AppointmentStatus.CANCELED },
            tokenNumber: { not: null },
        },
        select: { tokenNumber: true, status: true, sessionStart: true, sessionEnd: true, expectedTime: true, startedAt: true, noShowAt: true },
        orderBy: [{ sessionStart: "asc" }, { tokenNumber: "asc" }],
    });

    const sessions = buildQueueSessions(appointments, now);
    const current = pickCurrentSession(sessions, now);

    return {
        doctor: {
            id: doctor.id,
            name: doctor.name,
            designation: doctor.designation,
            profilePhoto: doctor.profilePhoto,
            workplace: doctor.currentWorkingPlace,
        },
        date,
        current,
        sessions,
        generatedAt: now.toISOString(),
    };
};

const getSnapshot = async (doctorId: string) => buildSnapshot(await getDoctor(doctorId));

// ------------------------------------------------------------------ live updates

type Listener = (snapshot: IQueueSnapshot) => void;

interface Watcher {
    doctor: Awaited<ReturnType<typeof getDoctor>>;
    listeners: Set<Listener>;
    /** Snapshot without generatedAt, to tell whether anything actually changed. */
    lastState: string;
    timer: NodeJS.Timeout;
    refreshing: boolean;
}

/** How often an open screen re-checks the database (catches bookings, cron cancellations, refunds...). */
const POLL_MS = 5_000;

const watchers = new Map<string, Watcher>();

const stateOf = (snapshot: IQueueSnapshot) => JSON.stringify({ ...snapshot, generatedAt: undefined });

const refresh = async (watcher: Watcher, force = false) => {
    if (watcher.refreshing) return;
    watcher.refreshing = true;
    try {
        const snapshot = await buildSnapshot(watcher.doctor);
        const state = stateOf(snapshot);
        if (force || state !== watcher.lastState) {
            watcher.lastState = state;
            watcher.listeners.forEach((listener) => listener(snapshot));
        }
    } catch (error) {
        logger.error(`Couldn't refresh the live queue for doctor ${watcher.doctor.id}:`, (error as Error).message);
    } finally {
        watcher.refreshing = false;
    }
};

/**
 * Calls `listener` with the current snapshot now and again whenever the queue changes.
 * One database watcher per doctor is shared by all open screens. Returns an unsubscribe function.
 */
const subscribe = async (doctorId: string, listener: Listener) => {
    let watcher = watchers.get(doctorId);
    if (!watcher) {
        const doctor = await getDoctor(doctorId);
        watcher = watchers.get(doctorId); // another request may have created it meanwhile
        if (!watcher) {
            const created: Watcher = { doctor, listeners: new Set(), lastState: "", timer: undefined!, refreshing: false };
            created.timer = setInterval(() => void refresh(created), POLL_MS);
            created.timer.unref();
            watchers.set(doctorId, created);
            watcher = created;
        }
    }

    watcher.listeners.add(listener);
    const snapshot = await buildSnapshot(watcher.doctor);
    watcher.lastState = stateOf(snapshot);
    listener(snapshot);

    const active = watcher;
    return () => {
        active.listeners.delete(listener);
        if (active.listeners.size === 0) {
            clearInterval(active.timer);
            watchers.delete(doctorId);
        }
    };
};

/** Push the change to open screens right away (otherwise they'd see it on the next poll). */
const notifyQueueChanged = (doctorId: string) => {
    const watcher = watchers.get(doctorId);
    if (watcher) void refresh(watcher);
};

export const QueueService = { getSnapshot, subscribe, notifyQueueChanged };
