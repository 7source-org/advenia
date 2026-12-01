-- AlterTable
ALTER TABLE "link" ADD COLUMN     "retentionWarningId" TEXT,
ADD COLUMN     "retentionWarningPending" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "retentionWarningQueuedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "privacyNoticeMailing" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "cursor" TEXT,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "privacyNoticeMailing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "privacyNoticeMailing_churchId_number_key" ON "privacyNoticeMailing"("churchId", "number");

-- AddForeignKey
ALTER TABLE "privacyNoticeMailing" ADD CONSTRAINT "privacyNoticeMailing_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
