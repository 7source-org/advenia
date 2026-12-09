-- Receipts keep their provider message digest in its own column; existing rows reuse it as both keys.
ALTER TABLE "evolutionDeliveryReceipt" ADD COLUMN "messageKey" TEXT;
UPDATE "evolutionDeliveryReceipt" SET "messageKey" = "id";
ALTER TABLE "evolutionDeliveryReceipt" ALTER COLUMN "messageKey" SET NOT NULL;
ALTER TABLE "evolutionDeliveryReceipt" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "evolutionDeliveryReceipt" ALTER COLUMN "updatedAt" DROP DEFAULT;
CREATE UNIQUE INDEX "evolutionDeliveryReceipt_messageKey_key" ON "evolutionDeliveryReceipt"("messageKey");

-- Existing snapshots were last changed when created or applied.
ALTER TABLE "notificationAssignmentState" ADD COLUMN "updatedAt" TIMESTAMP(3);
UPDATE "notificationAssignmentState" SET "updatedAt" = COALESCE("appliedAt", "createdAt");
ALTER TABLE "notificationAssignmentState" ALTER COLUMN "updatedAt" SET NOT NULL;
