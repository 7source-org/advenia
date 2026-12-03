-- PendingNotification and Notification: updatedAt (rows are changed after creation)
ALTER TABLE "pendingNotification" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "pendingNotification" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "notification" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "notification" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CommunicatedAssignment: its own id, timestamps and the status told; existing rows (development only) are backfilled
ALTER TABLE "communicatedAssignment" ADD COLUMN "id" TEXT;
UPDATE "communicatedAssignment" SET "id" = gen_random_uuid()::text WHERE "id" IS NULL;
ALTER TABLE "communicatedAssignment" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "communicatedAssignment" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "communicatedAssignment" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "communicatedAssignment" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "communicatedAssignment" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "communicatedAssignment" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "communicatedAssignment" DROP CONSTRAINT "communicatedAssignment_pkey";
ALTER TABLE "communicatedAssignment" ADD CONSTRAINT "communicatedAssignment_pkey" PRIMARY KEY ("id");
CREATE UNIQUE INDEX "communicatedAssignment_assignmentId_key" ON "communicatedAssignment"("assignmentId");
CREATE INDEX "communicatedAssignment_notificationId_idx" ON "communicatedAssignment"("notificationId");
