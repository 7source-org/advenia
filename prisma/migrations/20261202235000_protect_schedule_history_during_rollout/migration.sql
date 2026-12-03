-- Deployments apply migrations before switching app versions. Preserve the old
-- publication even when an older app instance performs the transition.
CREATE FUNCTION "preserveSchedulePublication"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD."status" = 'published' AND NEW."status" = 'draft' THEN
        UPDATE "assignment" AS assignment
        SET "declinedPositionName" = position.value->>'name'
        FROM jsonb_array_elements(OLD."publishedPositions") AS position(value)
        WHERE assignment."scheduleId" = OLD."id"
          AND assignment."deletedAt" IS NULL
          AND assignment."status" = 'declined'
          AND assignment."declinedPositionName" IS NULL
          AND position.value->>'positionId' = assignment."positionId"
          AND position.value->>'name' IS NOT NULL;
    ELSIF OLD."status" = 'draft' AND NEW."status" = 'published' AND OLD."publishedAt" IS NOT NULL THEN
        NEW."requiresPublicationVersion" := true;
        IF NEW."publishedAt" <= OLD."publishedAt" THEN
            NEW."publishedAt" := OLD."publishedAt" + INTERVAL '1 millisecond';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "preserveSchedulePublication"
BEFORE UPDATE OF "status" ON "schedule"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION "preserveSchedulePublication"();

-- Cover any legacy republication committed after the first backfill and before the trigger was installed.
UPDATE "schedule" AS schedule
SET "requiresPublicationVersion" = true
WHERE NOT schedule."requiresPublicationVersion"
  AND EXISTS (
    SELECT 1 FROM "auditLog" AS audit
    WHERE audit."entity" = 'schedule'
      AND audit."entityId" = schedule."id"
      AND audit."action" = 'schedule.publish'
      AND audit."metadata" @> '{"republished":true}'::jsonb
);
