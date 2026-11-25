-- AlterTable
ALTER TABLE "auditLog" ADD COLUMN     "churchId" TEXT;

-- CreateIndex
CREATE INDEX "auditLog_churchId_createdAt_idx" ON "auditLog"("churchId", "createdAt");

-- AddForeignKey
ALTER TABLE "auditLog" ADD CONSTRAINT "auditLog_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
