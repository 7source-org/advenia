-- CreateEnum
CREATE TYPE "ServiceCoverageSource" AS ENUM ('position', 'series', 'service');

-- AlterEnum
ALTER TYPE "ServiceExceptionField" ADD VALUE 'ministries';

-- CreateTable
CREATE TABLE "serviceSeriesPosition" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "revisionId" TEXT,
    "revisionKey" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "positionId" TEXT,
    "positionKey" TEXT NOT NULL,
    "coverageOverride" INTEGER,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceSeriesPosition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "servicePosition" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "positionId" TEXT,
    "positionKey" TEXT NOT NULL,
    "coverage" INTEGER NOT NULL,
    "coverageOverride" INTEGER,
    "coverageSource" "ServiceCoverageSource" NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "servicePosition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "serviceSeriesPosition_seriesId_revisionId_idx" ON "serviceSeriesPosition"("seriesId", "revisionId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE INDEX "serviceSeriesPosition_ministryId_idx" ON "serviceSeriesPosition"("ministryId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE INDEX "serviceSeriesPosition_positionId_idx" ON "serviceSeriesPosition"("positionId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "serviceSeriesPosition_seriesId_revisionKey_ministryId_posit_key" ON "serviceSeriesPosition"("seriesId", "revisionKey", "ministryId", "positionKey") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE INDEX "servicePosition_serviceId_idx" ON "servicePosition"("serviceId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE INDEX "servicePosition_ministryId_idx" ON "servicePosition"("ministryId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE INDEX "servicePosition_positionId_idx" ON "servicePosition"("positionId") WHERE ("deletedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "servicePosition_serviceId_ministryId_positionKey_key" ON "servicePosition"("serviceId", "ministryId", "positionKey") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "serviceSeriesPosition" ADD CONSTRAINT "serviceSeriesPosition_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "serviceSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceSeriesPosition" ADD CONSTRAINT "serviceSeriesPosition_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "serviceSeriesRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceSeriesPosition" ADD CONSTRAINT "serviceSeriesPosition_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceSeriesPosition" ADD CONSTRAINT "serviceSeriesPosition_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servicePosition" ADD CONSTRAINT "servicePosition_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servicePosition" ADD CONSTRAINT "servicePosition_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servicePosition" ADD CONSTRAINT "servicePosition_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "position"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
