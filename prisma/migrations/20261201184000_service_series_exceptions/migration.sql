CREATE TYPE "ServiceExceptionField" AS ENUM ('name', 'localDate', 'startTime', 'endTime', 'endsNextDay');

ALTER TABLE "service" ADD COLUMN "exceptionFields" "ServiceExceptionField"[] NOT NULL DEFAULT ARRAY[]::"ServiceExceptionField"[],
    ADD CONSTRAINT "service_exception_fields_check" CHECK ("seriesId" IS NOT NULL OR cardinality("exceptionFields") = 0);
