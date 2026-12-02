-- AlterTable
ALTER TABLE "service" ADD COLUMN     "endTimeOutOfOrder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "startReviewUntil" TIMESTAMP(3),
ADD COLUMN     "timeRulesWrittenAt" TIMESTAMP(3);

-- A previous application release can still write while replicas are being replaced.
-- Invalidate rule provenance when it changes a time without supplying a fresh stamp.
CREATE FUNCTION "invalidateLegacyServiceTimeRules"() RETURNS trigger AS $$
DECLARE
    start_changed boolean;
    end_changed boolean;
BEGIN
    IF NEW."timeRulesWrittenAt" IS DISTINCT FROM OLD."timeRulesWrittenAt" THEN
        RETURN NEW;
    END IF;

    start_changed := ROW(NEW."localDate", NEW."startTime", NEW."timeZone", NEW."startsAt", NEW."startOffsets")
        IS DISTINCT FROM ROW(OLD."localDate", OLD."startTime", OLD."timeZone", OLD."startsAt", OLD."startOffsets");
    end_changed := ROW(NEW."localDate", NEW."endTime", NEW."endsNextDay", NEW."timeZone", NEW."endsAt", NEW."endOffsets")
        IS DISTINCT FROM ROW(OLD."localDate", OLD."endTime", OLD."endsNextDay", OLD."timeZone", OLD."endsAt", OLD."endOffsets");

    IF start_changed OR end_changed THEN
        NEW."timeRulesVersion" := NULL;
        NEW."timeRulesWrittenAt" := NULL;
    END IF;
    IF start_changed THEN
        NEW."startOffsetChosen" := false;
        NEW."startReviewUntil" := NULL;
    END IF;
    IF end_changed THEN
        NEW."endOffsetChosen" := false;
        NEW."endTimeOutOfOrder" := false;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "invalidateLegacyServiceTimeRules"
    BEFORE UPDATE OF "localDate", "startTime", "endTime", "endsNextDay", "timeZone", "startsAt", "endsAt", "startOffsets", "endOffsets"
    ON "service" FOR EACH ROW EXECUTE FUNCTION "invalidateLegacyServiceTimeRules"();
