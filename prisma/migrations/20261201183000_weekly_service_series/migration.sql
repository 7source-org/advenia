CREATE TABLE "service_series" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "effectiveStartDate" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "endsNextDay" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_series_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_series_weekday_check" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "service_series_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "service_series_churchId_id_key" ON "service_series"("churchId", "id");
CREATE INDEX "service_series_churchId_effectiveStartDate_idx" ON "service_series"("churchId", "effectiveStartDate");

ALTER TABLE "service" ADD COLUMN "seriesId" TEXT, ADD COLUMN "originalWeek" TEXT,
    ADD CONSTRAINT "service_series_week_check" CHECK (("seriesId" IS NULL) = ("originalWeek" IS NULL)),
    ADD CONSTRAINT "service_churchId_seriesId_fkey" FOREIGN KEY ("churchId", "seriesId") REFERENCES "service_series"("churchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "service_seriesId_originalWeek_key" ON "service"("seriesId", "originalWeek");
