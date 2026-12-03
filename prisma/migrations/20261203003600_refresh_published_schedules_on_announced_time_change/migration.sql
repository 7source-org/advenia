-- Keep the announced version, deadline and responses in the Service write's transaction,
-- including when a previous app version writes during a rolling deployment.
CREATE FUNCTION "refreshPublishedSchedulesOnServiceTimeChange"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    deadline_days integer;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "schedule"
        WHERE "serviceId" = NEW."id" AND "status" = 'published' AND "deletedAt" IS NULL
    ) THEN
        RETURN NEW;
    END IF;

    SELECT "confirmationDeadlineDays" INTO deadline_days
    FROM "church" WHERE "id" = NEW."churchId"
    FOR UPDATE;

    WITH refreshed AS (
        UPDATE "schedule"
        SET "publishedAt" = GREATEST(NEW."updatedAt", "publishedAt" + INTERVAL '1 millisecond'),
            "updatedAt" = GREATEST(NEW."updatedAt", "updatedAt" + INTERVAL '1 millisecond', "publishedAt" + INTERVAL '1 millisecond'),
            "requiresPublicationVersion" = true,
            "publishedFromFingerprint" = NULL,
            "confirmationDeadlineDate" = to_char(NEW."localDate"::date - deadline_days, 'YYYY-MM-DD')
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

-- Reconciliation of instants deliberately does not satisfy this predicate.
CREATE TRIGGER "refreshPublishedSchedulesOnServiceTimeChange"
AFTER UPDATE OF "localDate", "startTime", "endTime", "endsNextDay" ON "service"
FOR EACH ROW
WHEN (
    NEW."deletedAt" IS NULL
    AND COALESCE(OLD."startsAt", OLD."startReviewUntil") > NEW."updatedAt"
    AND COALESCE(NEW."startsAt", NEW."startReviewUntil") > NEW."updatedAt"
    AND (OLD."localDate", OLD."startTime", OLD."endTime", OLD."endsNextDay")
        IS DISTINCT FROM (NEW."localDate", NEW."startTime", NEW."endTime", NEW."endsNextDay")
)
EXECUTE FUNCTION "refreshPublishedSchedulesOnServiceTimeChange"();
