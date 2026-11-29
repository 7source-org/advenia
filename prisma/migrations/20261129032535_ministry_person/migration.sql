-- CreateTable
CREATE TABLE "ministryPerson" (
    "id" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ministryPerson_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ministryPerson_ministryId_idx" ON "ministryPerson"("ministryId");

-- CreateIndex
CREATE INDEX "ministryPerson_linkId_idx" ON "ministryPerson"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "ministryPerson_ministryId_linkId_key" ON "ministryPerson"("ministryId", "linkId") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "ministryPerson" ADD CONSTRAINT "ministryPerson_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ministryPerson" ADD CONSTRAINT "ministryPerson_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
