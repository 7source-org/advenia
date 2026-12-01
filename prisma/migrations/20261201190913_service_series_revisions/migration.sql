-- CreateTable
CREATE TABLE "serviceSeriesRevision" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "effectiveDate" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "endsNextDay" BOOLEAN NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceSeriesRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "serviceSeriesRevision_seriesId_effectiveDate_key" ON "serviceSeriesRevision"("seriesId", "effectiveDate") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "serviceSeriesRevision" ADD CONSTRAINT "serviceSeriesRevision_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "serviceSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
