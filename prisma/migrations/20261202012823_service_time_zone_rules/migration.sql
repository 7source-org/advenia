-- AlterTable
ALTER TABLE "service" ADD COLUMN     "endOffsetChosen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "startOffsetChosen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "timeRulesVersion" TEXT;

-- CreateIndex
CREATE INDEX "service_timeRulesVersion_churchId_idx" ON "service"("timeRulesVersion", "churchId") WHERE ("deletedAt" IS NULL);
