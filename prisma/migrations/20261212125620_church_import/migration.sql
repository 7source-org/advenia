-- CreateEnum
CREATE TYPE "ChurchImportStatus" AS ENUM ('queued', 'checking', 'importing', 'done', 'failed');

-- AlterTable
ALTER TABLE "auditLog" ADD COLUMN     "imported" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "church" ADD COLUMN     "importedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "churchImport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "uploadId" TEXT,
    "fileKey" TEXT,
    "slug" TEXT NOT NULL,
    "sourceChurchName" TEXT NOT NULL,
    "status" "ChurchImportStatus" NOT NULL DEFAULT 'queued',
    "failureCode" TEXT,
    "churchId" TEXT,
    "sealedKey" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "churchImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "churchImport_churchId_idx" ON "churchImport"("churchId");

-- CreateIndex
CREATE INDEX "churchImport_createdAt_idx" ON "churchImport"("createdAt");

-- AddForeignKey
ALTER TABLE "churchImport" ADD CONSTRAINT "churchImport_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE SET NULL ON UPDATE CASCADE;
