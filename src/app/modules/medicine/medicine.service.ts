import status from "http-status";
import { MedicineForm, MedicineOrderStatus, NotificationLevel, NotificationType, Prisma } from "../../../generated/prisma/client";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { NotificationService } from "../notification/notification.service";
import { bnNum, moneyBn } from "../notification/notification.events.shared";

interface IMedicinePayload {
    name: string;
    genericName: string;
    strength?: string | null;
    form: MedicineForm;
    manufacturer?: string | null;
    unitPrice: number;
    requiresPrescription?: boolean;
    isActive?: boolean;
}

// ---------------------------------------------------------------- catalog

/**
 * GET /medicines — searchable, paged list. Public and patients see active medicines only;
 * admins (includeInactive) see everything.
 */
const getMedicines = async (query: Record<string, string | undefined>, includeInactive = false) => {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 24));
    const search = query.search?.trim();
    const form = Object.values(MedicineForm).includes(query.form as MedicineForm) ? (query.form as MedicineForm) : undefined;

    const where: Prisma.MedicineWhereInput = {
        ...(includeInactive ? {} : { isActive: true }),
        ...(form ? { form } : {}),
        ...(search
            ? { OR: [
                { name: { contains: search, mode: "insensitive" } },
                { genericName: { contains: search, mode: "insensitive" } },
                { manufacturer: { contains: search, mode: "insensitive" } },
            ] }
            : {}),
    };
    const [data, total] = await Promise.all([
        prisma.medicine.findMany({ where, orderBy: [{ name: "asc" }, { strength: "asc" }], skip: (page - 1) * limit, take: limit }),
        prisma.medicine.count({ where }),
    ]);
    return { meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }, data };
};

const assertUnique = async (p: Pick<IMedicinePayload, "name" | "strength" | "form">, exceptId?: string) => {
    const clash = await prisma.medicine.findFirst({
        where: { name: { equals: p.name, mode: "insensitive" }, strength: p.strength ?? null, form: p.form, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { id: true },
    });
    if (clash) throw new AppError(status.CONFLICT, `${p.name}${p.strength ? ` ${p.strength}` : ""} (${p.form.toLowerCase()}) is already in the list.`);
};

const createMedicine = async (payload: IMedicinePayload) => {
    await assertUnique(payload);
    return prisma.medicine.create({ data: payload });
};

const updateMedicine = async (id: string, payload: Partial<IMedicinePayload>) => {
    const existing = await prisma.medicine.findUnique({ where: { id } });
    if (!existing) throw new AppError(status.NOT_FOUND, "Medicine not found");
    const next = { name: payload.name ?? existing.name, strength: payload.strength !== undefined ? payload.strength : existing.strength, form: payload.form ?? existing.form };
    if (payload.name !== undefined || payload.strength !== undefined || payload.form !== undefined) await assertUnique(next, id);
    // Orders keep the price they were placed at (items store a snapshot).
    return prisma.medicine.update({ where: { id }, data: payload });
};

const deleteMedicine = async (id: string) => {
    const medicine = await prisma.medicine.findUnique({ where: { id }, include: { _count: { select: { orderItems: true } } } });
    if (!medicine) throw new AppError(status.NOT_FOUND, "Medicine not found");
    if (medicine._count.orderItems > 0) {
        throw new AppError(status.CONFLICT, `${medicine.name} is on ${medicine._count.orderItems} order(s), so it can't be deleted. Hide it instead.`);
    }
    await prisma.medicine.delete({ where: { id } });
    return null;
};

// ---------------------------------------------------------------- orders

const orderInclude = {
    items: { orderBy: { name: "asc" as const }, include: { medicine: { select: { strength: true, form: true, requiresPrescription: true } } } },
    patient: { select: { id: true, name: true, email: true, contactNumber: true } },
    prescription: { select: { id: true, createdAt: true, pdfUrl: true, doctor: { select: { name: true } } } },
};

const OPEN: MedicineOrderStatus[] = [MedicineOrderStatus.PENDING, MedicineOrderStatus.CONFIRMED, MedicineOrderStatus.OUT_FOR_DELIVERY];

interface IOrderInput {
    items: { medicineId: string; quantity: number }[];
    prescriptionId?: string | null;
    deliveryAddress: string;
    phone: string;
    note?: string | null;
}

/** POST /medicines/orders — a patient orders for delivery, paying cash on delivery. */
const createOrder = async (user: IRequestUser, input: IOrderInput) => {
    const patient = await prisma.patient.findFirst({ where: { email: user.email, isDeleted: false }, select: { id: true, name: true } });
    if (!patient) throw new AppError(status.FORBIDDEN, "Only patients can order medicine.");

    // Same medicine twice → add the quantities.
    const quantities = new Map<string, number>();
    for (const item of input.items) quantities.set(item.medicineId, (quantities.get(item.medicineId) ?? 0) + item.quantity);

    const medicines = await prisma.medicine.findMany({ where: { id: { in: [...quantities.keys()] }, isActive: true } });
    if (medicines.length !== quantities.size) throw new AppError(status.BAD_REQUEST, "Some medicines in your cart aren't available any more. Remove them and try again.");

    const needsPrescription = medicines.filter((m) => m.requiresPrescription);
    if (input.prescriptionId) {
        const ownPrescription = await prisma.prescription.findFirst({ where: { id: input.prescriptionId, patientId: patient.id }, select: { id: true } });
        if (!ownPrescription) throw new AppError(status.BAD_REQUEST, "Pick one of your own prescriptions.");
    } else if (needsPrescription.length) {
        throw new AppError(status.BAD_REQUEST, `${needsPrescription.map((m) => m.name).join(", ")} need${needsPrescription.length === 1 ? "s" : ""} a prescription. Attach one of your prescriptions.`);
    }

    const items = medicines.map((m) => ({
        medicineId: m.id,
        name: [m.name, m.strength].filter(Boolean).join(" "),
        unitPrice: m.unitPrice,
        quantity: quantities.get(m.id)!,
    }));
    const total = Math.round(items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0) * 100) / 100;

    const order = await prisma.medicineOrder.create({
        data: {
            patientId: patient.id,
            prescriptionId: input.prescriptionId ?? null,
            deliveryAddress: input.deliveryAddress,
            phone: input.phone,
            note: input.note ?? null,
            total,
            items: { create: items },
        },
        include: orderInclude,
    });

    await Promise.all([
        NotificationService.notify({
            userId: user.userId,
            type: NotificationType.MEDICINE,
            title: `Medicine order placed — BDT ${total}`,
            message: "The pharmacy will confirm it shortly. Pay cash when it's delivered.",
            link: "/dashboard/medicine-orders",
            bn: { title: `ওষুধের অর্ডার দেওয়া হয়েছে — ${moneyBn(total)}`, message: "ফার্মেসি শিগগিরই নিশ্চিত করবে। ডেলিভারির সময় নগদ পরিশোধ করুন।" },
        }),
        NotificationService.notifyAdmins({
            type: NotificationType.MEDICINE,
            title: "New medicine order",
            message: `${patient.name}: ${items.length} item(s), BDT ${total}.`,
            link: "/admin/dashboard/medicine-orders",
            bn: { title: "নতুন ওষুধের অর্ডার", message: `${patient.name}: ${bnNum(items.length)}টি আইটেম, ${moneyBn(total)}।` },
        }),
    ]);
    return order;
};

const getMyOrders = (user: IRequestUser) =>
    prisma.medicineOrder.findMany({ where: { patient: { email: user.email } }, include: orderInclude, orderBy: { createdAt: "desc" } });

/** Patients can cancel until the pharmacy has sent the order out. */
const cancelMyOrder = async (user: IRequestUser, id: string, reason?: string | null) => {
    const order = await prisma.medicineOrder.findFirst({ where: { id, patient: { email: user.email } } });
    if (!order) throw new AppError(status.NOT_FOUND, "Order not found");
    if (order.status !== MedicineOrderStatus.PENDING && order.status !== MedicineOrderStatus.CONFIRMED) {
        throw new AppError(status.BAD_REQUEST, order.status === MedicineOrderStatus.OUT_FOR_DELIVERY
            ? "This order is already on its way. Call the pharmacy to cancel it."
            : "This order is already closed.");
    }
    const updated = await prisma.medicineOrder.update({
        where: { id },
        data: { status: MedicineOrderStatus.CANCELLED, cancelReason: reason || "Cancelled by the patient" },
        include: orderInclude,
    });
    await NotificationService.notifyAdmins({
        type: NotificationType.MEDICINE,
        level: NotificationLevel.WARNING,
        title: "Medicine order cancelled by patient",
        message: `${updated.patient.name}'s order (BDT ${updated.total}) was cancelled.`,
        link: "/admin/dashboard/medicine-orders",
        bn: { title: "রোগী ওষুধের অর্ডার বাতিল করেছেন", message: `${updated.patient.name}-এর অর্ডার (${moneyBn(updated.total)}) বাতিল হয়েছে।` },
    });
    return updated;
};

const getOrders = (query: { status?: string }) => {
    const s = Object.values(MedicineOrderStatus).includes(query.status as MedicineOrderStatus) ? (query.status as MedicineOrderStatus) : undefined;
    return prisma.medicineOrder.findMany({ where: s ? { status: s } : {}, include: orderInclude, orderBy: { createdAt: "desc" }, take: 500 });
};

/** Allowed moves for the pharmacy. Delivered and cancelled orders are final. */
const NEXT: Record<MedicineOrderStatus, MedicineOrderStatus[]> = {
    PENDING: [MedicineOrderStatus.CONFIRMED, MedicineOrderStatus.CANCELLED],
    CONFIRMED: [MedicineOrderStatus.OUT_FOR_DELIVERY, MedicineOrderStatus.CANCELLED],
    OUT_FOR_DELIVERY: [MedicineOrderStatus.DELIVERED, MedicineOrderStatus.CANCELLED],
    DELIVERED: [],
    CANCELLED: [],
};

const PATIENT_MESSAGE_BN: Partial<Record<MedicineOrderStatus, { title: string; message: string }>> = {
    CONFIRMED: { title: "ওষুধের অর্ডার নিশ্চিত", message: "ফার্মেসি আপনার অর্ডার প্যাক করছে।" },
    OUT_FOR_DELIVERY: { title: "ওষুধের অর্ডার পথে", message: "ডেলিভারির জন্য নগদ টাকা তৈরি রাখুন।" },
    DELIVERED: { title: "ওষুধের অর্ডার পৌঁছেছে", message: "আপনার অর্ডার পৌঁছে গেছে। দ্রুত সুস্থ হয়ে উঠুন!" },
    CANCELLED: { title: "ওষুধের অর্ডার বাতিল", message: "ফার্মেসি আপনার অর্ডার বাতিল করেছে।" },
};

const PATIENT_MESSAGE: Partial<Record<MedicineOrderStatus, { title: string; message: string }>> = {
    CONFIRMED: { title: "Medicine order confirmed", message: "The pharmacy is packing your order." },
    OUT_FOR_DELIVERY: { title: "Medicine order on its way", message: "Keep the cash ready for the delivery person." },
    DELIVERED: { title: "Medicine order delivered", message: "Your order was delivered. Get well soon!" },
    CANCELLED: { title: "Medicine order cancelled", message: "The pharmacy cancelled your order." },
};

const updateOrderStatus = async (id: string, input: { status: MedicineOrderStatus; cancelReason?: string | null }) => {
    const order = await prisma.medicineOrder.findUnique({ where: { id }, include: { patient: { select: { userId: true } } } });
    if (!order) throw new AppError(status.NOT_FOUND, "Order not found");
    if (!NEXT[order.status].includes(input.status)) {
        throw new AppError(status.BAD_REQUEST, `An order that is ${order.status.toLowerCase().replace(/_/g, " ")} can't become ${input.status.toLowerCase().replace(/_/g, " ")}.`);
    }
    if (input.status === MedicineOrderStatus.CANCELLED && !input.cancelReason) {
        throw new AppError(status.BAD_REQUEST, "Give the patient a reason for cancelling.");
    }
    const updated = await prisma.medicineOrder.update({
        where: { id },
        data: {
            status: input.status,
            ...(input.status === MedicineOrderStatus.CANCELLED ? { cancelReason: input.cancelReason } : {}),
            ...(input.status === MedicineOrderStatus.DELIVERED ? { deliveredAt: new Date() } : {}),
        },
        include: orderInclude,
    });
    const note = PATIENT_MESSAGE[input.status];
    if (note) {
        await NotificationService.notify({
            userId: order.patient.userId,
            type: NotificationType.MEDICINE,
            level: input.status === MedicineOrderStatus.CANCELLED ? NotificationLevel.WARNING : input.status === MedicineOrderStatus.DELIVERED ? NotificationLevel.SUCCESS : NotificationLevel.INFO,
            title: note.title,
            message: input.status === MedicineOrderStatus.CANCELLED ? `${note.message} Reason: ${input.cancelReason}` : note.message,
            link: "/dashboard/medicine-orders",
            bn: PATIENT_MESSAGE_BN[input.status] && {
                title: PATIENT_MESSAGE_BN[input.status]!.title,
                message:
                    input.status === MedicineOrderStatus.CANCELLED
                        ? `${PATIENT_MESSAGE_BN[input.status]!.message} কারণ: ${input.cancelReason}`
                        : PATIENT_MESSAGE_BN[input.status]!.message,
            },
        });
    }
    return updated;
};

export const MedicineService = {
    getMedicines, createMedicine, updateMedicine, deleteMedicine,
    createOrder, getMyOrders, cancelMyOrder, getOrders, updateOrderStatus, OPEN,
};
