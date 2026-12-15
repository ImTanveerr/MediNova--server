import status from "http-status";
import { Role } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { prescriptionItems } from "./prescription.service.shared";

/** Reading prescriptions: the patient's own and the admin list. */
export const myPrescriptions = async (user: IRequestUser) => {
    const isUserExists = await prisma.user.findUnique({
        where: {
            email: user?.email
        }
    });

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    if (isUserExists.role === Role.DOCTOR) {
        const prescriptions = await prisma.prescription.findMany({
            where: {
                doctor: {
                    email: user?.email
                }
            },
            include: {
                patient: true,
                doctor: true,
                appointment: true,
                ...prescriptionItems,
            }
        });
        return prescriptions;
    }

    if (isUserExists.role === Role.PATIENT) {
        const prescriptions = await prisma.prescription.findMany({
            where: {
                patient: {
                    email: user?.email
                }
            },
            include: {
                patient: true,
                doctor: true,
                appointment: true,
                ...prescriptionItems,
            }
        });
        return prescriptions;
    }


};

export const getAllPrescriptions = async () => {
    const result = await prisma.prescription.findMany({
        include: {
            patient: true,
            doctor: true,
            appointment: true,
            ...prescriptionItems,
        },
        orderBy: { createdAt: "desc" },
    })

    return result;
};
