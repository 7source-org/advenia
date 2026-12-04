-- CreateEnum
CREATE TYPE "UnavailabilityKind" AS ENUM ('dates', 'weekly');

-- CreateTable
CREATE TABLE "unavailability" (
    "id" TEXT NOT NULL,
    "personId" TEXT,
    "linkId" TEXT,
    "kind" "UnavailabilityKind" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "weekday" INTEGER,
    "startTime" TEXT,
    "endTime" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unavailability_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unavailability_personId_idx" ON "unavailability"("personId");

-- CreateIndex
CREATE INDEX "unavailability_linkId_idx" ON "unavailability"("linkId");

-- CreateIndex
CREATE INDEX "unavailability_endDate_idx" ON "unavailability"("endDate");

-- AddForeignKey
ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Owned in exactly one way: the person's own (Person) or a Church's (Link)
ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_one_owner"
    CHECK (("personId" IS NULL) <> ("linkId" IS NULL));

-- `dates` has no weekday; `weekly` has one, Sunday first
ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_kind_shape"
    CHECK (("kind" = 'dates' AND "weekday" IS NULL) OR ("kind" = 'weekly' AND "weekday" BETWEEN 0 AND 6));

ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_end_not_before_start"
    CHECK ("endDate" IS NULL OR "endDate" >= "startDate");

-- Both hours or neither, `HH:mm`, the end after the start on the same day
ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_hours"
    CHECK (
        ("startTime" IS NULL AND "endTime" IS NULL)
        OR ("startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "endTime" > "startTime")
    );

ALTER TABLE "unavailability" ADD CONSTRAINT "unavailability_reason_length"
    CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 200);

-- Only a Person with a login owns one
CREATE FUNCTION "unavailability_owner_has_login"() RETURNS trigger AS $$
BEGIN
    IF NEW."personId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "person" WHERE "id" = NEW."personId" AND "userId" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Only a Person with a login owns an Unavailability' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "unavailability_owner_has_login"
    BEFORE INSERT OR UPDATE OF "personId" ON "unavailability"
    FOR EACH ROW EXECUTE FUNCTION "unavailability_owner_has_login"();
