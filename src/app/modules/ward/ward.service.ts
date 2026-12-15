import status from "http-status";
import { AdmissionStatus, BedStatus } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { prisma } from "../../lib/prisma";

/*
 * Wards and beds. Admins set them up; nurses and the front desk keep bed states current on the
 * bed board. A bed becomes OCCUPIED only through an admission, and CLEANING after a discharge.
 */

interface IWardInput {
    name: string;
    floor?: string | null;
    dailyRate?: number;
    isActive?: boolean;
}

const listWards = () =>
    prisma.ward.findMany({
        include: { beds: { orderBy: { label: "asc" } } },
        orderBy: { name: "asc" },
    });

/** The bed board: active wards, their beds, and who is in each occupied bed. */
const board = async () => {
    const wards = await prisma.ward.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        include: {
            beds: {
                where: { isActive: true },
                orderBy: { label: "asc" },
                include: {
                    admissions: {
                        where: { status: AdmissionStatus.ADMITTED },
                        take: 1,
                        select: {
                            id: true,
                            admittedAt: true,
                            reason: true,
                            patient: { select: { id: true, name: true } },
                            doctor: { select: { id: true, name: true } },
                        },
                    },
                },
            },
        },
    });
    return wards.map(({ beds, ...ward }) => ({
        ...ward,
        beds: beds.map(({ admissions, ...bed }) => ({ ...bed, admission: admissions[0] ?? null })),
    }));
};

const createWard = async (input: IWardInput) => {
    const exists = await prisma.ward.findUnique({ where: { name: input.name.trim() } });
    if (exists) throw new AppError(status.CONFLICT, "A ward with this name already exists.");
    return prisma.ward.create({ data: { name: input.name.trim(), floor: input.floor?.trim() || null, dailyRate: input.dailyRate ?? 0 } });
};

const updateWard = async (id: string, input: Partial<IWardInput>) => {
    const ward = await prisma.ward.findUnique({ where: { id } });
    if (!ward) throw new AppError(status.NOT_FOUND, "Ward not found");
    if (input.isActive === false) {
        const occupied = await prisma.bed.count({ where: { wardId: id, status: BedStatus.OCCUPIED } });
        if (occupied) throw new AppError(status.BAD_REQUEST, "Discharge or move the patients in this ward before closing it.");
    }
    if (input.name && input.name.trim() !== ward.name) {
        const clash = await prisma.ward.findUnique({ where: { name: input.name.trim() } });
        if (clash) throw new AppError(status.CONFLICT, "A ward with this name already exists.");
    }
    return prisma.ward.update({
        where: { id },
        data: {
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.floor !== undefined ? { floor: input.floor?.trim() || null } : {}),
            ...(input.dailyRate !== undefined ? { dailyRate: input.dailyRate } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
    });
};

/** Adds beds by label ("A-1", "A-2", ...). Labels already in the ward are skipped. */
const addBeds = async (wardId: string, labels: string[]) => {
    const ward = await prisma.ward.findUnique({ where: { id: wardId }, select: { id: true } });
    if (!ward) throw new AppError(status.NOT_FOUND, "Ward not found");
    const clean = [...new Set(labels.map((l) => l.trim()).filter(Boolean))];
    const { count } = await prisma.bed.createMany({ data: clean.map((label) => ({ wardId, label })), skipDuplicates: true });
    return { added: count, skipped: clean.length - count };
};

/** Nurses and the front desk: mark a bed cleaned, under maintenance, or back in use. */
const setBedStatus = async (bedId: string, next: BedStatus) => {
    if (next === BedStatus.OCCUPIED) throw new AppError(status.BAD_REQUEST, "A bed is occupied by admitting a patient to it.");
    const bed = await prisma.bed.findUnique({ where: { id: bedId } });
    if (!bed) throw new AppError(status.NOT_FOUND, "Bed not found");
    if (bed.status === BedStatus.OCCUPIED) throw new AppError(status.BAD_REQUEST, "This bed has a patient. Discharge or move them first.");
    return prisma.bed.update({ where: { id: bedId }, data: { status: next } });
};

/** Admins: rename a bed or take it out of use. */
const updateBed = async (bedId: string, input: { label?: string; isActive?: boolean }) => {
    const bed = await prisma.bed.findUnique({ where: { id: bedId } });
    if (!bed) throw new AppError(status.NOT_FOUND, "Bed not found");
    if (input.isActive === false && bed.status === BedStatus.OCCUPIED) {
        throw new AppError(status.BAD_REQUEST, "This bed has a patient. Discharge or move them first.");
    }
    if (input.label && input.label.trim() !== bed.label) {
        const clash = await prisma.bed.findFirst({ where: { wardId: bed.wardId, label: input.label.trim() } });
        if (clash) throw new AppError(status.CONFLICT, "This ward already has a bed with that label.");
    }
    return prisma.bed.update({
        where: { id: bedId },
        data: { ...(input.label ? { label: input.label.trim() } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}) },
    });
};

export const WardService = { listWards, board, createWard, updateWard, addBeds, setBedStatus, updateBed };
