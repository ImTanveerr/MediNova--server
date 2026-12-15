-- CreateEnum
CREATE TYPE "FamilyRelation" AS ENUM ('CHILD', 'PARENT', 'SPOUSE', 'SIBLING', 'OTHER');

-- CreateEnum
CREATE TYPE "NgoInquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'PARTNERED', 'DECLINED');

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "familyMemberId" TEXT,
ADD COLUMN     "rescheduleCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "diagnostic_tests" ADD COLUMN     "parameters" JSONB;

-- AlterTable
ALTER TABLE "prescription_tests" ADD COLUMN     "results" JSONB,
ADD COLUMN     "resultsEnteredAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "doctorReply" TEXT,
ADD COLUMN     "repliedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "family_members" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relation" "FamilyRelation" NOT NULL,
    "dateOfBirth" DATE,
    "gender" "Gender",
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "patientId" TEXT NOT NULL,

    CONSTRAINT "family_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ngo_inquiries" (
    "id" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "message" TEXT NOT NULL,
    "status" "NgoInquiryStatus" NOT NULL DEFAULT 'NEW',
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ngo_inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "family_members_patientId_idx" ON "family_members"("patientId");

-- CreateIndex
CREATE INDEX "ngo_inquiries_status_idx" ON "ngo_inquiries"("status");

-- CreateIndex
CREATE INDEX "appointments_familyMemberId_idx" ON "appointments"("familyMemberId");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_familyMemberId_fkey" FOREIGN KEY ("familyMemberId") REFERENCES "family_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_members" ADD CONSTRAINT "family_members_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

