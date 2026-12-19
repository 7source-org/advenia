-- AlterTable
ALTER TABLE "assistantBudgetState" ADD COLUMN     "knowledgeAlerted" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- AlterTable
ALTER TABLE "knowledgeSource" ADD COLUMN     "approval" TEXT NOT NULL DEFAULT 'approved',
ADD COLUMN     "checkedAt" TIMESTAMP(3),
ADD COLUMN     "fetchError" TEXT,
ADD COLUMN     "fetchedAt" TIMESTAMP(3),
ADD COLUMN     "fileSize" INTEGER,
ADD COLUMN     "refreshMinutes" INTEGER,
ADD COLUMN     "url" TEXT;

-- CreateTable
CREATE TABLE "knowledgeDelegate" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "knowledgeDelegate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledgeDelegate_linkId_idx" ON "knowledgeDelegate"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "knowledgeDelegate_categoryId_linkId_key" ON "knowledgeDelegate"("categoryId", "linkId") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "knowledgeDelegate" ADD CONSTRAINT "knowledgeDelegate_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "knowledgeCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledgeDelegate" ADD CONSTRAINT "knowledgeDelegate_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
