import { randomUUID } from "node:crypto";
import { Gender, Role } from "../../generated/prisma/enums";
import { prisma } from "../../app/lib/prisma";
import type { ISessionWindow } from "../../app/utils/appointmentToken";

/** Empties every table, so each test starts from a blank database. */
export const resetDatabase = async () => {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length) {
        await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"public"."${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
    }
};

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export const makeUser = (role: Role, name = `Test ${role.toLowerCase()}`) => {
    const tag = unique();
    return prisma.user.create({ data: { id: randomUUID(), name, email: `${role.toLowerCase()}-${tag}@example.test`, role, emailVerified: true } });
};

export const makePatient = async (name = "Test patient") => {
    const user = await makeUser(Role.PATIENT, name);
    const patient = await prisma.patient.create({ data: { name, email: user.email, userId: user.id } });
    return { user, patient };
};

export const makeDoctor = async (name = "Karim Test", appointmentFee = 500) => {
    const user = await makeUser(Role.DOCTOR, name);
    const doctor = await prisma.doctor.create({
        data: {
            name,
            email: user.email,
            userId: user.id,
            registrationNumber: `REG-${unique()}`,
            gender: Gender.MALE,
            appointmentFee,
            qualification: "MBBS",
            currentWorkingPlace: "MediNova",
            designation: "Consultant",
        },
    });
    return { user, doctor };
};

/** A session a few days ahead (clinic time 18:00), with `capacity` serials of 15 minutes. */
export const futureSession = (capacity: number, daysAhead = 3): ISessionWindow => {
    const start = new Date(Date.now() + daysAhead * 86_400_000);
    start.setUTCHours(12, 0, 0, 0); // 18:00 in Dhaka
    const dateKey = new Date(start.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
    return {
        dateKey,
        startTime: "18:00",
        endTime: "20:00",
        sessionStart: start,
        sessionEnd: new Date(start.getTime() + capacity * 15 * 60_000),
        slotDurationMinutes: 15,
        capacity,
    };
};
