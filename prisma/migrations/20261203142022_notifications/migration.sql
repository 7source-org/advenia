-- CreateTable
CREATE TABLE "pendingNotification" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "assignmentIds" TEXT[],
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pendingNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "personId" TEXT,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificationDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "communicatedAssignment" (
    "assignmentId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "positionId" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "communicatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "communicatedAssignment_pkey" PRIMARY KEY ("assignmentId")
);

-- CreateIndex
CREATE INDEX "pendingNotification_churchId_personId_idx" ON "pendingNotification"("churchId", "personId");

-- CreateIndex
CREATE INDEX "pendingNotification_dueAt_idx" ON "pendingNotification"("dueAt");

-- CreateIndex
CREATE INDEX "notification_userId_createdAt_idx" ON "notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "notification_churchId_createdAt_idx" ON "notification"("churchId", "createdAt");

-- CreateIndex
CREATE INDEX "notification_personId_idx" ON "notification"("personId");

-- CreateIndex
CREATE INDEX "notification_createdAt_idx" ON "notification"("createdAt");

-- CreateIndex
CREATE INDEX "notificationDelivery_notificationId_idx" ON "notificationDelivery"("notificationId");

-- CreateIndex
CREATE INDEX "communicatedAssignment_personId_idx" ON "communicatedAssignment"("personId");

-- AddForeignKey
ALTER TABLE "notificationDelivery" ADD CONSTRAINT "notificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
