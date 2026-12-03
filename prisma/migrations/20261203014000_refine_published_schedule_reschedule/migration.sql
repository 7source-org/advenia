-- AlterTable
ALTER TABLE "schedule" ADD COLUMN     "pendingRescheduleFrom" JSONB;

-- Filter logically deleted Churches, skip cancelled Services, and retain the original
-- announced hours while a reschedule still leaves endpoints pending review.
CREATE OR REPLACE FUNCTION "refreshPublishedSchedulesOnServiceTimeChange"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    deadline_days integer;
    pending_from jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "schedule"
        WHERE "serviceId" = NEW."id" AND "status" = 'published' AND "deletedAt" IS NULL
    ) THEN
        RETURN NEW;
    END IF;

    SELECT "confirmationDeadlineDays" INTO deadline_days
    FROM "church"
    WHERE "id" = NEW."churchId" AND "deletedAt" IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    pending_from := CASE
        WHEN NEW."startsAt" IS NULL OR NEW."endsAt" IS NULL THEN jsonb_build_object(
            'localDate', OLD."localDate",
            'startTime', OLD."startTime",
            'endTime', OLD."endTime",
            'endsNextDay', OLD."endsNextDay"
        )
        ELSE NULL
    END;

    WITH refreshed AS (
        UPDATE "schedule"
        SET "publishedAt" = GREATEST(NEW."updatedAt", "publishedAt" + INTERVAL '1 millisecond'),
            "updatedAt" = GREATEST(NEW."updatedAt", "updatedAt" + INTERVAL '1 millisecond', "publishedAt" + INTERVAL '1 millisecond'),
            "requiresPublicationVersion" = true,
            "publishedFromFingerprint" = NULL,
            "confirmationDeadlineDate" = to_char(NEW."localDate"::date - deadline_days, 'YYYY-MM-DD'),
            "pendingRescheduleFrom" = CASE
                WHEN pending_from IS NOT NULL THEN COALESCE("pendingRescheduleFrom", pending_from)
                ELSE "pendingRescheduleFrom"
            END
        WHERE "serviceId" = NEW."id" AND "status" = 'published' AND "deletedAt" IS NULL
        RETURNING "id", "updatedAt"
    )
    UPDATE "assignment" AS assignment
    SET "status" = 'pending', "respondedAt" = NULL, "updatedAt" = refreshed."updatedAt"
    FROM refreshed
    WHERE assignment."scheduleId" = refreshed."id"
      AND assignment."status" = 'confirmed'
      AND assignment."deletedAt" IS NULL;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "refreshPublishedSchedulesOnServiceTimeChange" ON "service";

CREATE TRIGGER "refreshPublishedSchedulesOnServiceTimeChange"
AFTER UPDATE OF "localDate", "startTime", "endTime", "endsNextDay" ON "service"
FOR EACH ROW
WHEN (
    NEW."deletedAt" IS NULL
    AND NEW."cancelledAt" IS NULL
    AND COALESCE(OLD."startsAt", OLD."startReviewUntil") > NEW."updatedAt"
    AND COALESCE(NEW."startsAt", NEW."startReviewUntil") > NEW."updatedAt"
    AND (OLD."localDate", OLD."startTime", OLD."endTime", OLD."endsNextDay")
        IS DISTINCT FROM (NEW."localDate", NEW."startTime", NEW."endTime", NEW."endsNextDay")
)
EXECUTE FUNCTION "refreshPublishedSchedulesOnServiceTimeChange"();
