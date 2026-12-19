-- CreateTable
CREATE TABLE "knowledgeCategory" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "knowledgeCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledgeSource" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT,
    "question" TEXT,
    "fileKey" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "visibility" TEXT NOT NULL,
    "targets" TEXT[],
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "priority" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "knowledgeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledgeChunk" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "section" TEXT,
    "page" INTEGER,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledgeCategory_churchId_idx" ON "knowledgeCategory"("churchId");

-- CreateIndex
CREATE INDEX "knowledgeSource_categoryId_idx" ON "knowledgeSource"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "knowledgeChunk_sourceId_revision_model_position_key" ON "knowledgeChunk"("sourceId", "revision", "model", "position");

-- AddForeignKey
ALTER TABLE "knowledgeCategory" ADD CONSTRAINT "knowledgeCategory_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledgeSource" ADD CONSTRAINT "knowledgeSource_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "knowledgeCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledgeChunk" ADD CONSTRAINT "knowledgeChunk_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "knowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

