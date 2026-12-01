-- AlterTable
ALTER TABLE "service" ADD COLUMN     "pausedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "serviceSeriesPause" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceSeriesPause_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "serviceSeriesPause_seriesId_startDate_idx" ON "serviceSeriesPause"("seriesId", "startDate") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "serviceSeriesPause" ADD CONSTRAINT "serviceSeriesPause_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "serviceSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
