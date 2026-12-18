-- AlterTable
ALTER TABLE "assistantConfirmation" ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'web';

-- AlterTable
ALTER TABLE "assistantMessage" ADD COLUMN     "scope" JSONB;

-- CreateTable
CREATE TABLE "assistantSummary" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "coveredUntil" TIMESTAMP(3) NOT NULL,
    "scope" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assistantSummary_conversationId_key" ON "assistantSummary"("conversationId");

-- CreateIndex
CREATE INDEX "assistantSummary_linkId_idx" ON "assistantSummary"("linkId");

-- CreateIndex
CREATE INDEX "assistantSummary_updatedAt_idx" ON "assistantSummary"("updatedAt");

-- AddForeignKey
ALTER TABLE "assistantSummary" ADD CONSTRAINT "assistantSummary_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistantSummary" ADD CONSTRAINT "assistantSummary_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "assistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
