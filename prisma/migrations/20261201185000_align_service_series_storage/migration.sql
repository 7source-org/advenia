-- This table was introduced by the same unreleased batch.
ALTER TABLE "service_series" RENAME TO "serviceSeries";
ALTER TABLE "serviceSeries" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "serviceSeries" RENAME CONSTRAINT "service_series_pkey" TO "serviceSeries_pkey";
ALTER TABLE "serviceSeries" RENAME CONSTRAINT "service_series_churchId_fkey" TO "serviceSeries_churchId_fkey";
ALTER TABLE "serviceSeries" RENAME CONSTRAINT "service_series_weekday_check" TO "serviceSeries_weekday_check";
ALTER INDEX "service_series_churchId_id_key" RENAME TO "serviceSeries_churchId_id_key";
ALTER INDEX "service_series_churchId_effectiveStartDate_idx" RENAME TO "serviceSeries_churchId_effectiveStartDate_idx";
