import { logger } from "./logger";

/**
 * "A serial in this session just became free" (a cancellation, a released unpaid booking, or a
 * visit moved elsewhere). Booking code announces it here; the waitlist listens. Keeping them apart
 * this way avoids an import cycle between booking and the waitlist.
 */
type Listener = (doctorId: string, sessionStart: Date) => Promise<unknown>;
const listeners: Listener[] = [];

export const onSerialFreed = (listener: Listener) => {
    listeners.push(listener);
};

/** Never throws: whatever a listener does must not undo the cancellation that freed the serial. */
export const announceSerialFreed = async (doctorId: string, sessionStart: Date) => {
    for (const listener of listeners) {
        try {
            await listener(doctorId, sessionStart);
        } catch (error) {
            logger.error("Handling a freed serial failed", error);
        }
    }
};
