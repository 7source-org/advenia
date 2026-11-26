-- CreateTable
CREATE TABLE "ministryLeader" (
    "id" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ministryLeader_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ministryLeader_ministryId_idx" ON "ministryLeader"("ministryId");

-- CreateIndex
CREATE INDEX "ministryLeader_linkId_idx" ON "ministryLeader"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "ministryLeader_ministryId_linkId_key" ON "ministryLeader"("ministryId", "linkId") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "ministryLeader" ADD CONSTRAINT "ministryLeader_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ministryLeader" ADD CONSTRAINT "ministryLeader_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
