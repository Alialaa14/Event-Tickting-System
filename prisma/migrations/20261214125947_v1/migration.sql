/*
  Warnings:

  - A unique constraint covering the columns `[eventId,rowLabel,seatNumber,sectionId]` on the table `seats` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "seats_activeBookingId_key";

-- DropIndex
DROP INDEX "seats_eventId_rowLabel_seatNumber_key";

-- DropIndex
DROP INDEX "seats_eventId_status_idx";

-- AlterTable
ALTER TABLE "price_tiers" ALTER COLUMN "currency" SET DEFAULT 'Egp';

-- CreateIndex
CREATE INDEX "seats_eventId_sectionId_status_idx" ON "seats"("eventId", "sectionId", "status");

-- CreateIndex
CREATE INDEX "seats_activeBookingId_idx" ON "seats"("activeBookingId");

-- CreateIndex
CREATE INDEX "seats_status_heldUntil_idx" ON "seats"("status", "heldUntil");

-- CreateIndex
CREATE UNIQUE INDEX "seats_eventId_rowLabel_seatNumber_sectionId_key" ON "seats"("eventId", "rowLabel", "seatNumber", "sectionId");
