-- AlterTable
ALTER TABLE "link" ADD COLUMN     "consentBatchId" TEXT;

-- CreateIndex
CREATE INDEX "link_churchId_consentBatchId_idx" ON "link"("churchId", "consentBatchId");
