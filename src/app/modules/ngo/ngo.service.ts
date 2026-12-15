import status from "http-status";
import { NgoInquiryStatus, NotificationLevel, NotificationType } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { prisma } from "../../lib/prisma";
import { NotificationService } from "../notification/notification.service";

/*
 * NGO partnerships: organisations send a request from the public NGO page; admins follow up and
 * track where each conversation stands.
 */

export interface INgoInquiryPayload {
    organization: string;
    contactName: string;
    email: string;
    phone?: string | null;
    message: string;
}

const createInquiry = async (payload: INgoInquiryPayload) => {
    const inquiry = await prisma.ngoInquiry.create({ data: payload, select: { id: true, createdAt: true } });
    await NotificationService.notifyAdmins({
        type: NotificationType.SYSTEM,
        level: NotificationLevel.INFO,
        title: "New NGO partnership request",
        message: `${payload.organization} (${payload.contactName}) wants to partner with the hospital.`,
        link: "/admin/dashboard/ngo-requests",
        bn: { title: "নতুন এনজিও অংশীদারিত্বের অনুরোধ", message: `${payload.organization} (${payload.contactName}) হাসপাতালের সঙ্গে অংশীদার হতে চায়।` },
    }).catch(() => undefined);
    return inquiry;
};

const getInquiries = (query: { status?: string }) => {
    const statusFilter = Object.values(NgoInquiryStatus).find((s) => s === query.status);
    return prisma.ngoInquiry.findMany({
        where: statusFilter ? { status: statusFilter } : undefined,
        orderBy: { createdAt: "desc" },
    });
};

const updateInquiry = async (id: string, payload: { status?: NgoInquiryStatus; adminNote?: string | null }) => {
    const existing = await prisma.ngoInquiry.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new AppError(status.NOT_FOUND, "Request not found");
    return prisma.ngoInquiry.update({
        where: { id },
        data: { ...payload, ...(payload.adminNote !== undefined ? { adminNote: payload.adminNote || null } : {}) },
    });
};

export const NgoService = { createInquiry, getInquiries, updateInquiry };
