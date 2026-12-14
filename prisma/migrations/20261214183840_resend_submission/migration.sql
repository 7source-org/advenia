-- CreateTable
CREATE TABLE "resendSubmission" (
    "id" TEXT NOT NULL,
    "sendKey" TEXT NOT NULL,
    "notificationDeliveryId" TEXT,
    "sealedMail" TEXT,
    "messageId" TEXT,
    "accountStatus" TEXT,
    "accountStatusAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resendSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "resendSubmission_sendKey_key" ON "resendSubmission"("sendKey");

-- CreateIndex
CREATE UNIQUE INDEX "resendSubmission_notificationDeliveryId_key" ON "resendSubmission"("notificationDeliveryId");

-- CreateIndex
CREATE UNIQUE INDEX "resendSubmission_messageId_key" ON "resendSubmission"("messageId");

-- CreateIndex
CREATE INDEX "resendSubmission_createdAt_idx" ON "resendSubmission"("createdAt");

-- AddForeignKey
ALTER TABLE "resendSubmission" ADD CONSTRAINT "resendSubmission_notificationDeliveryId_fkey" FOREIGN KEY ("notificationDeliveryId") REFERENCES "notificationDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
