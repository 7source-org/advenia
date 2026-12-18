-- CreateEnum
CREATE TYPE "AssistantTaskStatus" AS ENUM ('running', 'paused', 'limit', 'review', 'cancelled', 'complete', 'hardLimit', 'forbidden', 'failed');

-- CreateTable
CREATE TABLE "assistantTask" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "conversationId" TEXT,
    "title" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "status" "AssistantTaskStatus" NOT NULL DEFAULT 'running',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "claimed" BOOLEAN NOT NULL DEFAULT false,
    "allowance" INTEGER NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "plan" JSONB NOT NULL,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "answer" TEXT NOT NULL DEFAULT '',
    "correction" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistantTask_linkId_status_updatedAt_idx" ON "assistantTask"("linkId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "assistantTask_conversationId_idx" ON "assistantTask"("conversationId");

-- AddForeignKey
ALTER TABLE "assistantTask" ADD CONSTRAINT "assistantTask_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistantTask" ADD CONSTRAINT "assistantTask_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "assistantConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
