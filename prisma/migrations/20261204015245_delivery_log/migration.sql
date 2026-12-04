-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "ministryIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "notificationDelivery" ALTER COLUMN "address" DROP NOT NULL;

-- Backfill: the Ministries of the Assignments each Notification states, removed ones included, as they were when it
-- was sent (adr-0004: allow-deleted)
UPDATE "notification" AS n
SET "ministryIds" = COALESCE((
    SELECT array_agg(DISTINCT s."ministryId")
    FROM jsonb_array_elements(n."content"->'assignments') AS item
    JOIN "assignment" AS a ON a."id" = item->>'assignmentId'
    JOIN "schedule" AS s ON s."id" = a."scheduleId"
), ARRAY[]::TEXT[]);

-- Backfill: the in-app copy of each Notification a login sees, as a delivery that was sent when it was written
INSERT INTO "notificationDelivery" ("id", "notificationId", "channel", "address", "recipient", "status", "attempts", "sentAt", "createdAt", "updatedAt")
SELECT gen_random_uuid()::TEXT, n."id", 'inApp', NULL, 'person', 'sent', 0, n."createdAt", n."createdAt", n."createdAt"
FROM "notification" AS n
WHERE n."userId" IS NOT NULL;

CREATE INDEX "notification_ministryIds_idx" ON "notification" USING GIN ("ministryIds");
CREATE INDEX "notificationDelivery_createdAt_idx" ON "notificationDelivery"("createdAt");
