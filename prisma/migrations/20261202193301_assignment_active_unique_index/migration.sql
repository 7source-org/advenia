-- DropIndex
DROP INDEX "assignment_scheduleId_positionId_linkId_key";

-- CreateIndex
CREATE UNIQUE INDEX "assignment_scheduleId_positionId_linkId_key" ON "assignment"("scheduleId", "positionId", "linkId") WHERE ("deletedAt" IS NULL AND "status" <> 'declined');
