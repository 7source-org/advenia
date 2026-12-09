-- CreateTable
CREATE TABLE "metaDeliveryAttempt" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "messageKey" TEXT,
    "number" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "metaDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "metaDeliveryAttempt_messageKey_key" ON "metaDeliveryAttempt"("messageKey");

-- CreateIndex
CREATE UNIQUE INDEX "metaDeliveryAttempt_deliveryId_number_key" ON "metaDeliveryAttempt"("deliveryId", "number");

-- AddForeignKey
ALTER TABLE "metaDeliveryAttempt" ADD CONSTRAINT "metaDeliveryAttempt_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "notificationDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;
