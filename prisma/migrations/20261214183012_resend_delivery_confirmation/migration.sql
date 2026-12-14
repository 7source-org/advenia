-- AlterTable
ALTER TABLE "notificationDelivery" ADD COLUMN     "resendStatus" TEXT,
ADD COLUMN     "resendStatusAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "resendWebhookEvent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resendWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "resendWebhookEvent_createdAt_idx" ON "resendWebhookEvent"("createdAt");
