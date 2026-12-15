-- AlterTable
ALTER TABLE "ministryPerson" ADD COLUMN "allPositions" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ministryPersonPosition" (
    "id" TEXT NOT NULL,
    "ministryPersonId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ministryPersonPosition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ministryPersonPosition_positionId_idx" ON "ministryPersonPosition"("positionId");

-- CreateIndex
CREATE UNIQUE INDEX "ministryPersonPosition_ministryPersonId_positionId_key" ON "ministryPersonPosition"("ministryPersonId", "positionId");

-- AddForeignKey
ALTER TABLE "ministryPersonPosition" ADD CONSTRAINT "ministryPersonPosition_ministryPersonId_fkey" FOREIGN KEY ("ministryPersonId") REFERENCES "ministryPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ministryPersonPosition" ADD CONSTRAINT "ministryPersonPosition_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "position"("id") ON DELETE CASCADE ON UPDATE CASCADE;
