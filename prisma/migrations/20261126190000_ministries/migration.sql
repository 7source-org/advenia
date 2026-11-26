-- CreateTable
CREATE TABLE "ministry" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ministry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ministry_churchId_idx" ON "ministry"("churchId");

-- CreateIndex
CREATE UNIQUE INDEX "ministry_churchId_nameKey_key" ON "ministry"("churchId", "nameKey") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "ministry" ADD CONSTRAINT "ministry_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

