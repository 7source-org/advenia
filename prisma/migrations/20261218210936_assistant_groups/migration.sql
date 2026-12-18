-- AlterTable
ALTER TABLE "assistantConversation" ADD COLUMN     "groupId" TEXT;

-- AlterTable
ALTER TABLE "assistantMessage" ADD COLUMN     "audience" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "assistantGroup" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ministryIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "operations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantGroup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assistantGroup_churchId_provider_providerId_key" ON "assistantGroup"("churchId", "provider", "providerId");

-- CreateIndex
CREATE INDEX "assistantConversation_groupId_idx" ON "assistantConversation"("groupId");

-- AddForeignKey
ALTER TABLE "assistantConversation" ADD CONSTRAINT "assistantConversation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "assistantGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistantGroup" ADD CONSTRAINT "assistantGroup_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
