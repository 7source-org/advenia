-- CreateEnum
CREATE TYPE "AssistantRole" AS ENUM ('user', 'assistant');

-- CreateEnum
CREATE TYPE "AssistantMessageStatus" AS ENUM ('streaming', 'complete', 'stopped', 'interrupted');

-- CreateTable
CREATE TABLE "assistantConversation" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "pinnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistantMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" "AssistantRole" NOT NULL,
    "content" TEXT NOT NULL,
    "status" "AssistantMessageStatus" NOT NULL DEFAULT 'complete',
    "rating" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistantConversation_linkId_updatedAt_idx" ON "assistantConversation"("linkId", "updatedAt");

-- CreateIndex
CREATE INDEX "assistantMessage_conversationId_createdAt_idx" ON "assistantMessage"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "assistantConversation" ADD CONSTRAINT "assistantConversation_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistantMessage" ADD CONSTRAINT "assistantMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "assistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
