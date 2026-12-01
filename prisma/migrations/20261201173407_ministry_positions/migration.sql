-- CreateTable
CREATE TABLE "position" (
    "id" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "defaultCoverage" INTEGER NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "position_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "position_ministryId_idx" ON "position"("ministryId");

-- CreateIndex
CREATE UNIQUE INDEX "position_ministryId_nameKey_key" ON "position"("ministryId", "nameKey") WHERE ("archivedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "position" ADD CONSTRAINT "position_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
