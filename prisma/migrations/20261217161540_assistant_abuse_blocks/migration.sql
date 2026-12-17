-- AlterTable
ALTER TABLE "link" ADD COLUMN     "assistantBlockedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "assistantStrike" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "messageKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistantStrike_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistantStrike_linkId_createdAt_idx" ON "assistantStrike"("linkId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "assistantStrike_linkId_messageKey_key" ON "assistantStrike"("linkId", "messageKey");

-- AddForeignKey
ALTER TABLE "assistantStrike" ADD CONSTRAINT "assistantStrike_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
