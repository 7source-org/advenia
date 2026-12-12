-- CreateEnum
CREATE TYPE "ChurchExportStatus" AS ENUM ('queued', 'generating', 'ready', 'failed', 'expired');

-- CreateTable
CREATE TABLE "churchExport" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "ChurchExportStatus" NOT NULL DEFAULT 'queued',
    "failureCode" TEXT,
    "fileKey" TEXT,
    "size" BIGINT,
    "formatVersion" INTEGER NOT NULL,
    "sealedKey" TEXT,
    "readyAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "churchExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "churchExport_churchId_createdAt_idx" ON "churchExport"("churchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "churchExport_churchId_key" ON "churchExport"("churchId") WHERE ("status" IN ('queued', 'generating'));

-- AddForeignKey
ALTER TABLE "churchExport" ADD CONSTRAINT "churchExport_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
