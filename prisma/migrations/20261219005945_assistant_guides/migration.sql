-- CreateTable
CREATE TABLE "assistantGuide" (
    "id" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "release" TEXT NOT NULL,
    "discontinued" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "section" TEXT,
    "content" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantGuide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistantGuideSync" (
    "id" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "release" TEXT,
    "discontinued" BOOLEAN NOT NULL DEFAULT false,
    "guides" INTEGER NOT NULL DEFAULT 0,
    "installed" TEXT,
    "result" TEXT NOT NULL,
    "error" TEXT,
    "attemptedAt" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantGuideSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assistantGuide_locale_release_idx" ON "assistantGuide"("locale", "release");

-- CreateIndex
CREATE UNIQUE INDEX "assistantGuideSync_locale_key" ON "assistantGuideSync"("locale");
