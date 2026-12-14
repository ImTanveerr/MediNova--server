import status from "http-status";
import { AppointmentStatus, MedicineOrderStatus, PaymentStatus } from "../../../generated/prisma/enums";
import AppError from "../../errorHelpers/AppError";
import { prisma } from "../../lib/prisma";
import { addDaysToKey, APP_TIME_ZONE, clinicDateTime, isValidDateKey, localDateKey } from "../../utils/clinicTime";

const MAX_DAYS = 366;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Clinic-local range [from, to] (inclusive days) → instants. Defaults to the last 30 days. */
const resolveRange = (query: { from?: string; to?: string }) => {
    const today = localDateKey(new Date());
    const to = query.to && isValidDateKey(query.to) ? query.to : today;
    const from = query.from && isValidDateKey(query.from) ? query.from : addDaysToKey(to, -29);
    if (from > to) throw new AppError(status.BAD_REQUEST, "The start date must be before the end date.");
    const start = clinicDateTime(from, "00:00");
    const end = clinicDateTime(addDaysToKey(to, 1), "00:00");
    if ((end.getTime() - start.getTime()) / 86_400_000 > MAX_DAYS) throw new AppError(status.BAD_REQUEST, "Pick a range of one year or less.");
    return { from, to, start, end };
};

const monthKey = (date: Date) => localDateKey(date).slice(0, 7);
const weekdayIndex = (date: Date) => new Date(`${localDateKey(date)}T00:00:00.000Z`).getUTCDay();
const minutes = (a: Date, b: Date) => (a.getTime() - b.getTime()) / 60_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (values: number[]) => (values.length ? round1(values.reduce((s, v) => s + v, 0) / values.length) : null);
const money = (n: number) => Math.round(n * 100) / 100;

/** Visits whose patient was marked absent and never seen. */
const isNoShow = (a: { noShowAt: Date | null; status: AppointmentStatus }) =>
    !!a.noShowAt && a.status !== AppointmentStatus.COMPLETED && a.status !== AppointmentStatus.INPROGRESS;

const loadAppointments = (start: Date, end: Date) =>
    prisma.appointment.findMany({
        where: { sessionStart: { gte: start, lt: end } },
        select: {
            id: true, status: true, paymentStatus: true, sessionStart: true, expectedTime: true,
            startedAt: true, completedAt: true, noShowAt: true, tokenCode: true, createdAt: true,
            doctor: { select: { id: true, name: true, appointmentFee: true } },
            patient: { select: { name: true, email: true, contactNumber: true } },
            payment: { select: { amount: true, status: true, method: true } },
        },
        orderBy: { sessionStart: "asc" },
    });

/** GET /reports?from=YYYY-MM-DD&to=YYYY-MM-DD — clinic performance for admins. */
const getReport = async (query: { from?: string; to?: string }) => {
    const { from, to, start, end } = resolveRange(query);
    const inRange = { gte: start, lt: end };

    const [appointments, payments, labPayments, deliveredOrders, refunds, labRefunds, planRequests, medicineOrders] = await Promise.all([
        loadAppointments(start, end),
        prisma.payment.findMany({ where: { status: { in: [PaymentStatus.PAID, PaymentStatus.REFUNDED] }, paidAt: inRange }, select: { amount: true, paidAt: true } }),
        prisma.diagnosticPayment.findMany({ where: { status: { in: [PaymentStatus.PAID, PaymentStatus.REFUNDED] }, paidAt: inRange }, select: { amount: true, paidAt: true } }),
        prisma.medicineOrder.findMany({ where: { status: MedicineOrderStatus.DELIVERED, deliveredAt: inRange }, select: { total: true, deliveredAt: true } }),
        prisma.payment.findMany({ where: { refundedAt: inRange }, select: { amount: true, refundedAt: true } }),
        prisma.diagnosticPayment.findMany({ where: { refundedAt: inRange }, select: { amount: true, refundedAt: true } }),
        prisma.healthPlanRequest.count({ where: { createdAt: inRange } }),
        prisma.medicineOrder.count({ where: { createdAt: inRange } }),
    ]);

    // ---- visits
    const booked = appointments.filter((a) => a.status !== AppointmentStatus.CANCELED);
    const completed = appointments.filter((a) => a.status === AppointmentStatus.COMPLETED);
    const noShows = appointments.filter(isNoShow);
    const waits = completed.filter((a) => a.startedAt).map((a) => Math.max(0, minutes(a.startedAt!, a.expectedTime)));
    const consults = completed
        .filter((a) => a.startedAt && a.completedAt)
        .map((a) => minutes(a.completedAt!, a.startedAt!))
        .filter((m) => m >= 0 && m <= 240); // ignore visits left open by mistake
    const onTime = waits.filter((w) => w <= 10).length;

    // ---- per doctor
    const byDoctor = new Map<string, { doctorId: string; name: string; booked: number; completed: number; cancelled: number; noShows: number; waits: number[]; consults: number[]; revenue: number }>();
    for (const a of appointments) {
        const row = byDoctor.get(a.doctor.id) ?? { doctorId: a.doctor.id, name: a.doctor.name, booked: 0, completed: 0, cancelled: 0, noShows: 0, waits: [], consults: [], revenue: 0 };
        if (a.status === AppointmentStatus.CANCELED) row.cancelled++;
        else row.booked++;
        if (a.status === AppointmentStatus.COMPLETED) {
            row.completed++;
            if (a.startedAt) row.waits.push(Math.max(0, minutes(a.startedAt, a.expectedTime)));
            if (a.startedAt && a.completedAt) {
                const m = minutes(a.completedAt, a.startedAt);
                if (m >= 0 && m <= 240) row.consults.push(m);
            }
        }
        if (isNoShow(a)) row.noShows++;
        if (a.payment?.status === PaymentStatus.PAID) row.revenue += a.payment.amount;
        byDoctor.set(a.doctor.id, row);
    }
    const doctors = [...byDoctor.values()]
        .map(({ waits: w, consults: c, revenue, ...row }) => ({
            ...row,
            noShowRate: row.completed + row.noShows ? round1((row.noShows / (row.completed + row.noShows)) * 100) : null,
            avgWaitMinutes: avg(w),
            avgConsultMinutes: avg(c),
            revenue: money(revenue),
        }))
        .sort((a, b) => b.booked - a.booked);

    // ---- revenue by month (every month in the range, even empty ones)
    const months = new Map<string, { month: string; consultations: number; diagnostics: number; medicine: number; refunds: number }>();
    for (let key = from.slice(0, 7); key <= to.slice(0, 7); ) {
        months.set(key, { month: key, consultations: 0, diagnostics: 0, medicine: 0, refunds: 0 });
        const [y, m] = key.split("-").map(Number);
        key = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
    const add = (date: Date | null, field: "consultations" | "diagnostics" | "medicine" | "refunds", amount: number) => {
        const row = date && months.get(monthKey(date));
        if (row) row[field] += amount;
    };
    payments.forEach((p) => add(p.paidAt, "consultations", p.amount));
    labPayments.forEach((p) => add(p.paidAt, "diagnostics", p.amount));
    deliveredOrders.forEach((o) => add(o.deliveredAt, "medicine", o.total));
    refunds.forEach((r) => add(r.refundedAt, "refunds", r.amount));
    labRefunds.forEach((r) => add(r.refundedAt, "refunds", r.amount));
    const revenueByMonth = [...months.values()].map((m) => ({
        month: m.month,
        consultations: money(m.consultations),
        diagnostics: money(m.diagnostics),
        medicine: money(m.medicine),
        refunds: money(m.refunds),
        net: money(m.consultations + m.diagnostics + m.medicine - m.refunds),
    }));

    // ---- busiest days
    const weekdayCounts = WEEKDAYS.map((day) => ({ day, bookings: 0, noShows: 0 }));
    for (const a of booked) {
        const row = weekdayCounts[weekdayIndex(a.sessionStart)];
        row.bookings++;
        if (isNoShow(a)) row.noShows++;
    }

    const sum = (rows: { net: number }[]) => money(rows.reduce((s, r) => s + r.net, 0));
    return {
        range: { from, to, timeZone: APP_TIME_ZONE },
        summary: {
            bookings: booked.length,
            completed: completed.length,
            cancelled: appointments.length - booked.length,
            noShows: noShows.length,
            noShowRate: completed.length + noShows.length ? round1((noShows.length / (completed.length + noShows.length)) * 100) : null,
            avgWaitMinutes: avg(waits),
            avgConsultMinutes: avg(consults),
            onTimeRate: waits.length ? round1((onTime / waits.length) * 100) : null,
            timedVisits: waits.length,
            netRevenue: sum(revenueByMonth),
            refunds: money(revenueByMonth.reduce((s, r) => s + r.refunds, 0)),
            planRequests,
            medicineOrders,
        },
        doctors,
        revenueByMonth,
        byWeekday: weekdayCounts,
    };
};

// ---------------------------------------------------------------- CSV

const csvCell = (value: unknown) => {
    if (value === null || value === undefined) return "";
    let text = value instanceof Date ? value.toISOString() : String(value);
    // Stop spreadsheet apps from treating text as a formula.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const clinicTime = (date: Date | null) =>
    date ? new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, dateStyle: "short", timeStyle: "short" }).format(date) : "";

/** GET /reports/export/appointments — one row per visit in the range. */
const exportAppointments = async (query: { from?: string; to?: string }) => {
    const { from, to, start, end } = resolveRange(query);
    const rows = await loadAppointments(start, end);
    const csv = toCsv(
        ["Serial", "Doctor", "Patient", "Patient email", "Patient phone", "Session start", "Expected", "Started", "Completed", "Status", "Not here", "Payment", "Method", "Amount (BDT)", "Wait (min)"],
        rows.map((a) => [
            a.tokenCode, a.doctor.name, a.patient.name, a.patient.email, a.patient.contactNumber,
            clinicTime(a.sessionStart), clinicTime(a.expectedTime), clinicTime(a.startedAt), clinicTime(a.completedAt),
            a.status, isNoShow(a) ? "yes" : "", a.paymentStatus, a.payment?.method ?? "", a.payment?.amount ?? "",
            a.startedAt ? Math.max(0, Math.round(minutes(a.startedAt, a.expectedTime))) : "",
        ]),
    );
    return { filename: `appointments_${from}_to_${to}.csv`, csv };
};

/** GET /reports/export/payments — consultation, lab and delivered medicine money in the range. */
const exportPayments = async (query: { from?: string; to?: string }) => {
    const { from, to, start, end } = resolveRange(query);
    const inRange = { gte: start, lt: end };
    const [visit, lab, medicine] = await Promise.all([
        prisma.payment.findMany({
            where: { OR: [{ paidAt: inRange }, { refundedAt: inRange }] },
            select: { transactionId: true, amount: true, status: true, method: true, paidAt: true, refundedAt: true, refundReason: true,
                appointment: { select: { tokenCode: true, patient: { select: { name: true } }, doctor: { select: { name: true } } } } },
        }),
        prisma.diagnosticPayment.findMany({
            where: { OR: [{ paidAt: inRange }, { refundedAt: inRange }] },
            select: { transactionId: true, amount: true, status: true, method: true, paidAt: true, refundedAt: true, refundReason: true,
                patient: { select: { name: true } }, prescription: { select: { doctor: { select: { name: true } } } } },
        }),
        prisma.medicineOrder.findMany({
            where: { status: MedicineOrderStatus.DELIVERED, deliveredAt: inRange },
            select: { id: true, total: true, deliveredAt: true, patient: { select: { name: true } } },
        }),
    ]);
    const rows: unknown[][] = [
        ...visit.map((p) => ["Consultation", p.transactionId, p.appointment?.patient.name, p.appointment?.doctor.name, p.amount, p.status, p.method, clinicTime(p.paidAt), clinicTime(p.refundedAt), p.refundReason]),
        ...lab.map((p) => ["Lab tests", p.transactionId, p.patient.name, p.prescription.doctor.name, p.amount, p.status, p.method, clinicTime(p.paidAt), clinicTime(p.refundedAt), p.refundReason]),
        ...medicine.map((o) => ["Medicine", o.id, o.patient.name, "", o.total, "PAID", "CASH", clinicTime(o.deliveredAt), "", ""]),
    ];
    const csv = toCsv(["Type", "Reference", "Patient", "Doctor", "Amount (BDT)", "Status", "Method", "Paid", "Refunded", "Refund reason"], rows);
    return { filename: `payments_${from}_to_${to}.csv`, csv };
};

export const ReportService = { getReport, exportAppointments, exportPayments };
