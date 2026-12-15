import status from "http-status";
import { FamilyRelation, Gender } from "../../../generated/prisma/enums";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { dateKeyToDbDate } from "../../utils/clinicTime";

/*
 * Family members an account holder books for. Their visits stay on the account holder's patient
 * record, labelled with the member's name, so one login manages the whole family.
 */

export interface IFamilyMemberPayload {
    name: string;
    relation: FamilyRelation;
    dateOfBirth?: string | null;
    gender?: Gender | null;
}

/** Up to 10 people per account keeps the booking picker usable. */
export const MAX_FAMILY_MEMBERS = 10;

const PUBLIC_FIELDS = { id: true, name: true, relation: true, dateOfBirth: true, gender: true, createdAt: true } as const;

const getPatientId = async (user: IRequestUser) =>
    (await prisma.patient.findUniqueOrThrow({ where: { email: user.email }, select: { id: true } })).id;

const toData = (payload: Partial<IFamilyMemberPayload>) => ({
    ...payload,
    ...(payload.dateOfBirth === undefined ? {} : { dateOfBirth: payload.dateOfBirth ? dateKeyToDbDate(payload.dateOfBirth) : null }),
});

/** The member, if it belongs to this patient and wasn't removed. Used by booking too. */
const getOwnMember = async (patientId: string, memberId: string) => {
    const member = await prisma.familyMember.findFirst({ where: { id: memberId, patientId, isDeleted: false }, select: PUBLIC_FIELDS });
    if (!member) throw new AppError(status.NOT_FOUND, "Family member not found");
    return member;
};

const getMyFamily = async (user: IRequestUser) => {
    const patientId = await getPatientId(user);
    const members = await prisma.familyMember.findMany({
        where: { patientId, isDeleted: false },
        select: { ...PUBLIC_FIELDS, _count: { select: { appointments: true } } },
        orderBy: { createdAt: "asc" },
    });
    return members.map(({ _count, ...member }) => ({ ...member, visitCount: _count.appointments }));
};

const addMember = async (user: IRequestUser, payload: IFamilyMemberPayload) => {
    const patientId = await getPatientId(user);
    const count = await prisma.familyMember.count({ where: { patientId, isDeleted: false } });
    if (count >= MAX_FAMILY_MEMBERS) {
        throw new AppError(status.BAD_REQUEST, `You can add up to ${MAX_FAMILY_MEMBERS} family members.`);
    }
    return prisma.familyMember.create({ data: { ...toData(payload), name: payload.name, relation: payload.relation, patientId }, select: PUBLIC_FIELDS });
};

const updateMember = async (user: IRequestUser, memberId: string, payload: Partial<IFamilyMemberPayload>) => {
    await getOwnMember(await getPatientId(user), memberId);
    return prisma.familyMember.update({ where: { id: memberId }, data: toData(payload), select: PUBLIC_FIELDS });
};

/** Removed members disappear from the picker but stay on their past visits. */
const removeMember = async (user: IRequestUser, memberId: string) => {
    const patientId = await getPatientId(user);
    await getOwnMember(patientId, memberId);
    const upcoming = await prisma.appointment.count({ where: { familyMemberId: memberId, status: { in: ["SCHEDULED", "INPROGRESS"] } } });
    if (upcoming) {
        throw new AppError(status.BAD_REQUEST, "This person has an upcoming visit. Cancel it first, then remove them.");
    }
    await prisma.familyMember.update({ where: { id: memberId }, data: { isDeleted: true } });
    return { id: memberId };
};

export const FamilyService = { getMyFamily, addMember, updateMember, removeMember, getOwnMember };
