import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppointmentStatus, Role } from "../../../generated/prisma/enums";

const db = vi.hoisted(() => ({
    appointment: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    payment: { findUnique: vi.fn() },
    $transaction: vi.fn(),
}));
vi.mock("../../lib/prisma", () => ({ prisma: db }));
vi.mock("../../config/stripe.config", () => ({ stripe: { checkout: { sessions: { retrieve: vi.fn(), expire: vi.fn() } } } }));
vi.mock("../notification/notification.events", () => ({
    onAppointmentCancelled: vi.fn(),
    onMarkedNoShow: vi.fn(),
    onQueueAdvanced: vi.fn(),
    onVisitStatusChanged: vi.fn(),
}));
vi.mock("../queue/queue.service", () => ({ QueueService: { notifyQueueChanged: vi.fn() } }));
vi.mock("./appointment.notifications", () => ({ sendAppointmentCancelledEmail: vi.fn() }));

const { AppointmentStatusService } = await import("./appointment.status.service");

const doctor = { userId: "d", email: "doctor@test.local", role: Role.DOCTOR };
const patient = { userId: "p", email: "patient@test.local", role: Role.PATIENT };
const admin = { userId: "a", email: "admin@test.local", role: Role.ADMIN };

const appointment = (status: AppointmentStatus, over: Record<string, unknown> = {}) => ({
    id: "appt-1",
    status,
    doctorId: "doc-1",
    sessionStart: new Date(Date.now() - 3_600_000),
    startedAt: null,
    noShowAt: null,
    doctor: { email: doctor.email },
    patient: { email: patient.email },
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db));
    db.appointment.update.mockImplementation(async ({ data }: { data: object }) => ({ id: "appt-1", ...data }));
    db.payment.findUnique.mockResolvedValue(null);
});

describe("changing a visit's status", () => {
    it("never reopens a completed or cancelled visit", async () => {
        db.appointment.findUniqueOrThrow.mockResolvedValue(appointment(AppointmentStatus.COMPLETED));
        await expect(AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.SCHEDULED, admin)).rejects.toThrow("already completed");
    });

    it("lets the doctor start their own visit and records the start time", async () => {
        db.appointment.findUniqueOrThrow.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED, { noShowAt: new Date() }));
        const updated = await AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.INPROGRESS, doctor);
        expect(updated).toMatchObject({ status: AppointmentStatus.INPROGRESS, noShowAt: null });
        expect((updated as { startedAt?: Date }).startedAt).toBeInstanceOf(Date);
    });

    it("stops a doctor from skipping straight to completed", async () => {
        db.appointment.findUniqueOrThrow.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED));
        await expect(AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.COMPLETED, doctor)).rejects.toThrow("can't move");
    });

    it("stops a doctor from changing another doctor's visit", async () => {
        db.appointment.findUniqueOrThrow.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED, { doctor: { email: "other@test.local" } }));
        await expect(AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.INPROGRESS, doctor)).rejects.toThrow("not your appointment");
    });

    it("lets a patient only cancel, and frees the serial", async () => {
        db.appointment.findUniqueOrThrow.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED));
        await expect(AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.INPROGRESS, patient)).rejects.toThrow("only cancel");
        const updated = await AppointmentStatusService.changeAppointmentStatus("appt-1", AppointmentStatus.CANCELED, patient);
        expect(updated).toMatchObject({ status: AppointmentStatus.CANCELED, tokenNumber: null });
    });
});

describe("marking a patient absent", () => {
    it("only works once the session has started", async () => {
        db.appointment.findUnique.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED, { sessionStart: new Date(Date.now() + 3_600_000) }));
        await expect(AppointmentStatusService.setNoShow("appt-1", true, doctor)).rejects.toThrow("hasn't started");
    });

    it("can't mark a visit that's already in progress", async () => {
        db.appointment.findUnique.mockResolvedValue(appointment(AppointmentStatus.INPROGRESS));
        await expect(AppointmentStatusService.setNoShow("appt-1", true, doctor)).rejects.toThrow("waiting patient");
    });

    it("marks a waiting patient absent", async () => {
        db.appointment.findUnique.mockResolvedValue(appointment(AppointmentStatus.SCHEDULED));
        const updated = await AppointmentStatusService.setNoShow("appt-1", true, doctor);
        expect((updated as { noShowAt?: Date }).noShowAt).toBeInstanceOf(Date);
    });
});
