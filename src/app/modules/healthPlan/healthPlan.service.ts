import status from "http-status";
import { NotificationLevel, NotificationType, PlanRequestStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { localDateKey } from "../../utils/clinicTime";
import { NotificationService } from "../notification/notification.service";

interface IPlanPayload {
    name: string;
    summary: string;
    description?: string | null;
    audience?: string | null;
    price: number;
    includesConsultation?: boolean;
    features?: string[];
    testIds?: string[];
    isActive?: boolean;
    sortOrder?: number;
}

const planInclude = {
    tests: {
        select: { test: { select: { id: true, name: true, category: true, preparation: true, price: true, isActive: true } } },
        orderBy: { test: { name: "asc" as const } },
    },
    _count: { select: { requests: true } },
};

type PlanRow = Awaited<ReturnType<typeof loadPlans>>[number];
const loadPlans = (where: object) =>
    prisma.healthPlan.findMany({ where, include: planInclude, orderBy: [{ sortOrder: "asc" }, { price: "asc" }] });

/** Flattens tests and adds what they'd cost separately, so the page can show the saving. */
const toPlan = (plan: PlanRow) => {
    const tests = plan.tests.map((t) => t.test);
    const testsValue = Math.round(tests.reduce((sum, t) => sum + t.price, 0) * 100) / 100;
    const { _count, ...rest } = plan;
    return { ...rest, tests, testsValue, requestCount: _count.requests };
};

const validTestIds = async (testIds: string[] | undefined) => {
    if (!testIds) return undefined;
    const unique = [...new Set(testIds)];
    const found = await prisma.diagnosticTest.findMany({ where: { id: { in: unique } }, select: { id: true } });
    if (found.length !== unique.length) throw new AppError(status.BAD_REQUEST, "Some of the chosen tests don't exist any more.");
    return unique;
};

const assertNameFree = async (name: string, exceptId?: string) => {
    const clash = await prisma.healthPlan.findFirst({
        where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { id: true },
    });
    if (clash) throw new AppError(status.CONFLICT, `A plan called "${name}" already exists.`);
};

// ---------------------------------------------------------------- catalog

/** GET /health-plans — public: active plans with their tests. */
const getPublicPlans = async () => (await loadPlans({ isActive: true })).map(toPlan);

/** GET /health-plans/all — admin: every plan, with request counts. */
const getAllPlans = async () => (await loadPlans({})).map(toPlan);

const createPlan = async ({ testIds, ...payload }: IPlanPayload) => {
    await assertNameFree(payload.name);
    const ids = await validTestIds(testIds);
    const plan = await prisma.healthPlan.create({
        data: { ...payload, features: payload.features ?? [], tests: ids ? { create: ids.map((testId) => ({ testId })) } : undefined },
        include: planInclude,
    });
    return toPlan(plan);
};

const updatePlan = async (id: string, { testIds, ...payload }: Partial<IPlanPayload>) => {
    const existing = await prisma.healthPlan.findUnique({ where: { id }, select: { name: true } });
    if (!existing) throw new AppError(status.NOT_FOUND, "Plan not found");
    if (payload.name && payload.name.toLowerCase() !== existing.name.toLowerCase()) await assertNameFree(payload.name, id);
    const ids = await validTestIds(testIds);

    const plan = await prisma.$transaction(async (tx) => {
        if (ids) {
            await tx.healthPlanTest.deleteMany({ where: { planId: id } });
            if (ids.length) await tx.healthPlanTest.createMany({ data: ids.map((testId) => ({ planId: id, testId })) });
        }
        return tx.healthPlan.update({ where: { id }, data: payload, include: planInclude });
    });
    return toPlan(plan);
};

/** Plans with requests are kept for the record: deactivate them instead. */
const deletePlan = async (id: string) => {
    const plan = await prisma.healthPlan.findUnique({ where: { id }, include: { _count: { select: { requests: true } } } });
    if (!plan) throw new AppError(status.NOT_FOUND, "Plan not found");
    if (plan._count.requests > 0) {
        throw new AppError(status.CONFLICT, `"${plan.name}" has ${plan._count.requests} request(s), so it can't be deleted. Hide it instead.`);
    }
    await prisma.healthPlan.delete({ where: { id } });
    return null;
};

// ---------------------------------------------------------------- requests

const OPEN: PlanRequestStatus[] = [PlanRequestStatus.NEW, PlanRequestStatus.CONTACTED, PlanRequestStatus.SCHEDULED];

/** POST /health-plans/:id/request — a patient asks the clinic to arrange this plan. */
const requestPlan = async (user: IRequestUser, planId: string, input: { phone: string; preferredDate?: string | null; note?: string | null }) => {
    const [plan, patient] = await Promise.all([
        prisma.healthPlan.findFirst({ where: { id: planId, isActive: true } }),
        prisma.patient.findFirst({ where: { email: user.email, isDeleted: false }, select: { id: true, name: true } }),
    ]);
    if (!plan) throw new AppError(status.NOT_FOUND, "This plan isn't available any more.");
    if (!patient) throw new AppError(status.FORBIDDEN, "Only patients can request a plan.");
    if (input.preferredDate && input.preferredDate < localDateKey(new Date())) {
        throw new AppError(status.BAD_REQUEST, "Pick today or a later date.");
    }
    const open = await prisma.healthPlanRequest.findFirst({ where: { planId, patientId: patient.id, status: { in: OPEN } }, select: { id: true } });
    if (open) throw new AppError(status.CONFLICT, "You already have an open request for this plan. The clinic will contact you.");

    const request = await prisma.healthPlanRequest.create({
        data: { planId, patientId: patient.id, price: plan.price, phone: input.phone, preferredDate: input.preferredDate ?? null, note: input.note ?? null },
    });

    await Promise.all([
        NotificationService.notify({
            userId: user.userId,
            type: NotificationType.HEALTH_PLAN,
            title: `Request received — ${plan.name}`,
            message: "The clinic will call you to fix a date. You'll see updates here.",
            link: "/dashboard/health-plans",
            bn: { title: `অনুরোধ পাওয়া গেছে — ${plan.name}`, message: "তারিখ ঠিক করতে ক্লিনিক আপনাকে ফোন করবে। আপডেট এখানে দেখবেন।" },
        }),
        NotificationService.notifyAdmins({
            type: NotificationType.HEALTH_PLAN,
            title: `New health plan request — ${plan.name}`,
            message: `${patient.name} (${input.phone})${input.preferredDate ? ` would like ${input.preferredDate}` : ""}.`,
            link: "/admin/dashboard/health-plan-requests",
            bn: { title: `নতুন হেলথ প্ল্যান অনুরোধ — ${plan.name}`, message: `${patient.name} (${input.phone})${input.preferredDate ? ` — পছন্দের তারিখ ${input.preferredDate}` : ""}।` },
        }),
    ]);
    return request;
};

const requestInclude = {
    plan: { select: { id: true, name: true, includesConsultation: true } },
    patient: { select: { id: true, name: true, email: true, contactNumber: true } },
};

/** GET /health-plans/my-requests */
const getMyRequests = (user: IRequestUser) =>
    prisma.healthPlanRequest.findMany({ where: { patient: { email: user.email } }, include: requestInclude, orderBy: { createdAt: "desc" } });

/** PATCH /health-plans/my-requests/:id/cancel — the patient withdraws an open request. */
const cancelMyRequest = async (user: IRequestUser, id: string) => {
    const request = await prisma.healthPlanRequest.findFirst({ where: { id, patient: { email: user.email } } });
    if (!request) throw new AppError(status.NOT_FOUND, "Request not found");
    if (!OPEN.includes(request.status)) throw new AppError(status.BAD_REQUEST, "This request is already closed.");
    return prisma.healthPlanRequest.update({ where: { id }, data: { status: PlanRequestStatus.CANCELLED }, include: requestInclude });
};

/** GET /health-plans/requests — admin, newest first, optionally by status. */
const getRequests = (query: { status?: string }) => {
    const statusFilter = Object.values(PlanRequestStatus).includes(query.status as PlanRequestStatus) ? (query.status as PlanRequestStatus) : undefined;
    return prisma.healthPlanRequest.findMany({ where: statusFilter ? { status: statusFilter } : {}, include: requestInclude, orderBy: { createdAt: "desc" }, take: 500 });
};

const STATUS_BN: Partial<Record<PlanRequestStatus, { label: string; message: string }>> = {
    CONTACTED: { label: "যোগাযোগ হয়েছে", message: "আপনার প্ল্যান নিয়ে ক্লিনিক যোগাযোগ করেছে।" },
    SCHEDULED: { label: "তারিখ ঠিক হয়েছে", message: "আপনার প্ল্যানের তারিখ ঠিক হয়েছে।" },
    COMPLETED: { label: "সম্পন্ন", message: "আপনার প্ল্যান সম্পন্ন। রিপোর্ট হেলথ রেকর্ডে দেখা যাবে।" },
    CANCELLED: { label: "বাতিল", message: "আপনার প্ল্যানের অনুরোধ বাতিল হয়েছে।" },
};

const STATUS_MESSAGE: Partial<Record<PlanRequestStatus, string>> = {
    CONTACTED: "The clinic has been in touch about your plan.",
    SCHEDULED: "Your plan has been scheduled.",
    COMPLETED: "Your plan is complete. Your reports will appear in Health Records.",
    CANCELLED: "Your plan request was cancelled.",
};

/** PATCH /health-plans/requests/:id — admin moves a request along and can leave a note for the patient. */
const updateRequest = async (id: string, input: { status: PlanRequestStatus; adminNote?: string | null }) => {
    const existing = await prisma.healthPlanRequest.findUnique({ where: { id }, include: { patient: { select: { userId: true } }, plan: { select: { name: true } } } });
    if (!existing) throw new AppError(status.NOT_FOUND, "Request not found");

    const updated = await prisma.healthPlanRequest.update({
        where: { id },
        data: { status: input.status, ...(input.adminNote !== undefined ? { adminNote: input.adminNote } : {}) },
        include: requestInclude,
    });

    const message = STATUS_MESSAGE[input.status];
    if (message && (input.status !== existing.status || (input.adminNote && input.adminNote !== existing.adminNote))) {
        await NotificationService.notify({
            userId: existing.patient.userId,
            type: NotificationType.HEALTH_PLAN,
            level: input.status === PlanRequestStatus.CANCELLED ? NotificationLevel.WARNING : NotificationLevel.INFO,
            title: `${existing.plan.name}: ${input.status.charAt(0) + input.status.slice(1).toLowerCase()}`,
            message: input.adminNote ? `${message} ${input.adminNote}` : message,
            link: "/dashboard/health-plans",
            bn: STATUS_BN[input.status] && {
                title: `${existing.plan.name}: ${STATUS_BN[input.status]!.label}`,
                message: input.adminNote ? `${STATUS_BN[input.status]!.message} ${input.adminNote}` : STATUS_BN[input.status]!.message,
            },
        });
    }
    return updated;
};

export const HealthPlanService = {
    getPublicPlans, getAllPlans, createPlan, updatePlan, deletePlan,
    requestPlan, getMyRequests, cancelMyRequest, getRequests, updateRequest,
};
