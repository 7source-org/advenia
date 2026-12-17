-- CreateEnum
CREATE TYPE "AssistantConfirmationStatus" AS ENUM ('pending', 'executing', 'executed', 'failed', 'rejected', 'expired', 'cancelled', 'invalidated');

-- CreateTable
CREATE TABLE "assistantConfirmation" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "conversationId" TEXT,
    "operation" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "mode" TEXT NOT NULL,
    "status" "AssistantConfirmationStatus" NOT NULL DEFAULT 'pending',
    "summary" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "reason" TEXT,
    "replacedById" TEXT,
    "outcome" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantConfirmation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistantConfirmation_linkId_status_idx" ON "assistantConfirmation"("linkId", "status");

-- CreateIndex
CREATE INDEX "assistantConfirmation_conversationId_idx" ON "assistantConfirmation"("conversationId");

-- AddForeignKey
ALTER TABLE "assistantConfirmation" ADD CONSTRAINT "assistantConfirmation_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistantConfirmation" ADD CONSTRAINT "assistantConfirmation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "assistantConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
