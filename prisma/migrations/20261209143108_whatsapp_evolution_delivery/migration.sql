-- AlterTable
ALTER TABLE "notificationDelivery" ADD COLUMN     "confirmationUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "evolutionDeliveryAttempt" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "messageKey" TEXT,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "evolutionDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evolutionDeliveryReceipt" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evolutionDeliveryReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificationAssignmentState" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "replacesAssignmentId" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "positionId" TEXT,
    "status" TEXT,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notificationAssignmentState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "evolutionDeliveryAttempt_messageKey_key" ON "evolutionDeliveryAttempt"("messageKey");

-- CreateIndex
CREATE INDEX "evolutionDeliveryAttempt_deliveryId_idx" ON "evolutionDeliveryAttempt"("deliveryId");

-- CreateIndex
CREATE INDEX "evolutionDeliveryAttempt_scope_createdAt_idx" ON "evolutionDeliveryAttempt"("scope", "createdAt");

-- CreateIndex
CREATE INDEX "evolutionDeliveryReceipt_createdAt_idx" ON "evolutionDeliveryReceipt"("createdAt");

-- CreateIndex
CREATE INDEX "notificationAssignmentState_notificationId_idx" ON "notificationAssignmentState"("notificationId");

-- CreateIndex
CREATE INDEX "notificationAssignmentState_assignmentId_createdAt_idx" ON "notificationAssignmentState"("assignmentId", "createdAt");

-- AddForeignKey
ALTER TABLE "evolutionDeliveryAttempt" ADD CONSTRAINT "evolutionDeliveryAttempt_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "notificationDelivery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificationAssignmentState" ADD CONSTRAINT "notificationAssignmentState_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
