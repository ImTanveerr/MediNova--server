-- Index tuning: indexes for reports and the unpaid-booking job; drop indexes that duplicate a unique constraint.
-- DropIndex
DROP INDEX "admins_email_idx";

-- DropIndex
DROP INDEX "appointments_patientId_idx";

-- DropIndex
DROP INDEX "appointments_status_idx";

-- DropIndex
DROP INDEX "idx_doctor_email";

-- DropIndex
DROP INDEX "medicine_orders_status_idx";

-- DropIndex
DROP INDEX "idx_patient_email";

-- DropIndex
DROP INDEX "patient_health_data_patientId_idx";

-- DropIndex
DROP INDEX "payments_appointmentId_idx";

-- DropIndex
DROP INDEX "payments_transactionId_idx";

-- DropIndex
DROP INDEX "prescriptions_appointmentId_idx";

-- DropIndex
DROP INDEX "reviews_appointmentId_idx";

-- DropIndex
DROP INDEX "idx_specialty_title";

-- CreateIndex
CREATE INDEX "appointments_patientId_sessionStart_idx" ON "appointments"("patientId", "sessionStart");

-- CreateIndex
CREATE INDEX "appointments_status_paymentStatus_createdAt_idx" ON "appointments"("status", "paymentStatus", "createdAt");

-- CreateIndex
CREATE INDEX "diagnostic_payments_paidAt_idx" ON "diagnostic_payments"("paidAt");

-- CreateIndex
CREATE INDEX "diagnostic_payments_refundedAt_idx" ON "diagnostic_payments"("refundedAt");

-- CreateIndex
CREATE INDEX "health_plan_requests_createdAt_idx" ON "health_plan_requests"("createdAt");

-- CreateIndex
CREATE INDEX "medicine_orders_status_deliveredAt_idx" ON "medicine_orders"("status", "deliveredAt");

-- CreateIndex
CREATE INDEX "medicine_orders_createdAt_idx" ON "medicine_orders"("createdAt");

-- CreateIndex
CREATE INDEX "payments_paidAt_idx" ON "payments"("paidAt");

-- CreateIndex
CREATE INDEX "payments_refundedAt_idx" ON "payments"("refundedAt");

