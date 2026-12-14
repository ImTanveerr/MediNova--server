-- CreateEnum
CREATE TYPE "PlanRequestStatus" AS ENUM ('NEW', 'CONTACTED', 'SCHEDULED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MedicineForm" AS ENUM ('TABLET', 'CAPSULE', 'SYRUP', 'SUSPENSION', 'INJECTION', 'CREAM', 'OINTMENT', 'DROPS', 'INHALER', 'OTHER');

-- CreateEnum
CREATE TYPE "MedicineOrderStatus" AS ENUM ('PENDING', 'CONFIRMED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'HEALTH_PLAN';
ALTER TYPE "NotificationType" ADD VALUE 'MEDICINE';

-- CreateTable
CREATE TABLE "health_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "description" TEXT,
    "audience" TEXT,
    "price" DOUBLE PRECISION NOT NULL,
    "includesConsultation" BOOLEAN NOT NULL DEFAULT true,
    "features" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "health_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "health_plan_tests" (
    "planId" TEXT NOT NULL,
    "testId" TEXT NOT NULL,

    CONSTRAINT "health_plan_tests_pkey" PRIMARY KEY ("planId","testId")
);

-- CreateTable
CREATE TABLE "health_plan_requests" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "phone" TEXT NOT NULL,
    "preferredDate" TEXT,
    "note" TEXT,
    "status" "PlanRequestStatus" NOT NULL DEFAULT 'NEW',
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "health_plan_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicines" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "genericName" TEXT NOT NULL,
    "strength" TEXT,
    "form" "MedicineForm" NOT NULL,
    "manufacturer" TEXT,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "requiresPrescription" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medicines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_orders" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "prescriptionId" TEXT,
    "deliveryAddress" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "note" TEXT,
    "status" "MedicineOrderStatus" NOT NULL DEFAULT 'PENDING',
    "total" DOUBLE PRECISION NOT NULL,
    "cancelReason" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medicine_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_order_items" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "medicineId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "medicine_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "health_plans_name_key" ON "health_plans"("name");

-- CreateIndex
CREATE INDEX "health_plans_isActive_idx" ON "health_plans"("isActive");

-- CreateIndex
CREATE INDEX "health_plan_tests_testId_idx" ON "health_plan_tests"("testId");

-- CreateIndex
CREATE INDEX "health_plan_requests_patientId_idx" ON "health_plan_requests"("patientId");

-- CreateIndex
CREATE INDEX "health_plan_requests_status_idx" ON "health_plan_requests"("status");

-- CreateIndex
CREATE INDEX "medicines_isActive_idx" ON "medicines"("isActive");

-- CreateIndex
CREATE INDEX "medicines_genericName_idx" ON "medicines"("genericName");

-- CreateIndex
CREATE UNIQUE INDEX "medicines_name_strength_form_key" ON "medicines"("name", "strength", "form");

-- CreateIndex
CREATE INDEX "medicine_orders_patientId_idx" ON "medicine_orders"("patientId");

-- CreateIndex
CREATE INDEX "medicine_orders_status_idx" ON "medicine_orders"("status");

-- CreateIndex
CREATE INDEX "medicine_order_items_orderId_idx" ON "medicine_order_items"("orderId");

-- CreateIndex
CREATE INDEX "medicine_order_items_medicineId_idx" ON "medicine_order_items"("medicineId");

-- AddForeignKey
ALTER TABLE "health_plan_tests" ADD CONSTRAINT "health_plan_tests_planId_fkey" FOREIGN KEY ("planId") REFERENCES "health_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_plan_tests" ADD CONSTRAINT "health_plan_tests_testId_fkey" FOREIGN KEY ("testId") REFERENCES "diagnostic_tests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_plan_requests" ADD CONSTRAINT "health_plan_requests_planId_fkey" FOREIGN KEY ("planId") REFERENCES "health_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_plan_requests" ADD CONSTRAINT "health_plan_requests_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_orders" ADD CONSTRAINT "medicine_orders_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_orders" ADD CONSTRAINT "medicine_orders_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_order_items" ADD CONSTRAINT "medicine_order_items_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "medicine_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_order_items" ADD CONSTRAINT "medicine_order_items_medicineId_fkey" FOREIGN KEY ("medicineId") REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

