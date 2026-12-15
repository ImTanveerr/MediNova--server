import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdmissionStatus, BedStatus, Role } from "../../../generated/prisma/enums";

const state = vi.hoisted(() => ({ bedFree: true, alreadyAdmitted: false, bedStatus: "AVAILABLE" as string, admission: null as null | Record<string, unknown> }));
const tx = {
    $queryRaw: vi.fn(async () => [{ locked: "" }]),
    admission: {
        findFirst: vi.fn(async () => (state.alreadyAdmitted ? { id: "old" } : null)),
        create: vi.fn(async () => ({ id: "adm-1", bed: { label: "A-1", ward: { name: "General" } } })),
    },
    bed: { updateMany: vi.fn(async () => ({ count: state.bedFree ? 1 : 0 })) },
};
vi.mock("../../lib/prisma", () => ({
    prisma: {
        patient: { findFirst: vi.fn(async () => ({ id: "p1", name: "Rahim", userId: "u-p1" })) },
        doctor: { findFirst: vi.fn(async () => ({ id: "d1", name: "Karim", userId: "u-d1" })) },
        bed: {
            findUnique: vi.fn(async () => ({ id: "b1", status: state.bedStatus })),
            update: vi.fn(async ({ data }: { data: { status: string } }) => ({ id: "b1", status: data.status })),
        },
        admission: { findUnique: vi.fn(async () => state.admission) },
        $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)),
    },
}));
vi.mock("../../config/cloudinary.config", () => ({ uploadPdfToCloudinary: vi.fn(), getSignedPdfViewUrl: vi.fn() }));
vi.mock("../notification/notification.service", () => ({ NotificationService: { notify: vi.fn() } }));

const { AdmissionService } = await import("./admission.service");
const { WardService } = await import("./ward.service");
const staff = { userId: "u-r", role: Role.RECEPTIONIST, email: "desk@example.com" };
const admitInput = { patientId: "p1", bedId: "b1", doctorId: "d1", reason: "Observation" };

beforeEach(() => {
    state.bedFree = true;
    state.alreadyAdmitted = false;
    state.bedStatus = BedStatus.AVAILABLE;
    state.admission = null;
});

describe("admitting a patient", () => {
    it("admits into a free bed", async () => {
        await expect(AdmissionService.admit(admitInput, staff)).resolves.toMatchObject({ id: "adm-1" });
    });

    it("refuses a bed someone else just took", async () => {
        state.bedFree = false;
        await expect(AdmissionService.admit(admitInput, staff)).rejects.toMatchObject({ statusCode: 409 });
    });

    it("refuses a patient who is already admitted", async () => {
        state.alreadyAdmitted = true;
        await expect(AdmissionService.admit(admitInput, staff)).rejects.toThrow(/already admitted/);
    });
});

describe("discharging", () => {
    it("only lets the doctor in charge discharge", async () => {
        state.admission = { id: "adm-1", status: AdmissionStatus.ADMITTED, bedId: "b1", doctor: { userId: "u-d1" }, patient: { userId: "u-p1" } };
        const otherDoctor = { userId: "u-d2", role: Role.DOCTOR, email: "other@example.com" };
        await expect(AdmissionService.discharge("adm-1", { diagnosis: "Flu" }, otherDoctor)).rejects.toMatchObject({ statusCode: 403 });
    });

    it("keeps another patient's stay hidden", async () => {
        state.admission = { id: "adm-1", status: AdmissionStatus.ADMITTED, doctor: { userId: "u-d1" }, patient: { userId: "u-p1" } };
        const otherPatient = { userId: "u-p2", role: Role.PATIENT, email: "p2@example.com" };
        await expect(AdmissionService.getVisible("adm-1", otherPatient)).rejects.toMatchObject({ statusCode: 404 });
    });
});

describe("bed states", () => {
    it("can't be set to occupied by hand", async () => {
        await expect(WardService.setBedStatus("b1", BedStatus.OCCUPIED)).rejects.toMatchObject({ statusCode: 400 });
    });

    it("can't change while a patient is in the bed", async () => {
        state.bedStatus = BedStatus.OCCUPIED;
        await expect(WardService.setBedStatus("b1", BedStatus.CLEANING)).rejects.toThrow(/has a patient/);
    });

    it("marks a cleaned bed available", async () => {
        state.bedStatus = BedStatus.CLEANING;
        await expect(WardService.setBedStatus("b1", BedStatus.AVAILABLE)).resolves.toMatchObject({ status: BedStatus.AVAILABLE });
    });
});
