-- AlterTable
ALTER TABLE "link" ADD COLUMN     "churchOffice" TEXT,
ADD COLUMN     "guest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "guestFrom" TEXT,
ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "webhookDelivery" ADD COLUMN     "personId" TEXT;

-- CreateIndex
CREATE INDEX "webhookDelivery_personId_idx" ON "webhookDelivery"("personId");

-- "Where from" belongs to the Guest mark: null unless it is on
ALTER TABLE "link" ADD CONSTRAINT "link_guest_from_needs_guest" CHECK ("guest" OR "guestFrom" IS NULL);
