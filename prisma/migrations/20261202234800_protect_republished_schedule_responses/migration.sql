ALTER TABLE "schedule" ADD COLUMN "requiresPublicationVersion" BOOLEAN NOT NULL DEFAULT false;

-- Schedules already republished by the previous version also require a fresh response.
UPDATE "schedule" AS schedule
SET "requiresPublicationVersion" = true
WHERE EXISTS (
    SELECT 1 FROM "auditLog" AS audit
    WHERE audit."entityId" = schedule."id"
      AND audit."action" = 'schedule.publish'
      AND audit."metadata" @> '{"republished":true}'::jsonb
);
