-- CreateTable
CREATE TABLE "assignment" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "linkId" TEXT,
    "positionId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assignment_scheduleId_idx" ON "assignment"("scheduleId");

-- CreateIndex
CREATE INDEX "assignment_linkId_idx" ON "assignment"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "assignment_scheduleId_positionId_linkId_key" ON "assignment"("scheduleId", "positionId", "linkId") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "schedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE SET NULL ON UPDATE CASCADE;
