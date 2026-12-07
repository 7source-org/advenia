-- CreateIndex
CREATE INDEX "service_churchId_seriesId_idx" ON "service"("churchId", "seriesId");

-- CreateIndex
CREATE INDEX "serviceSeriesPosition_revisionId_idx" ON "serviceSeriesPosition"("revisionId");

-- CreateIndex
CREATE INDEX "swapRequest_ministryId_idx" ON "swapRequest"("ministryId");

-- CreateIndex
CREATE INDEX "swapRequest_resultRequesterAssignmentId_idx" ON "swapRequest"("resultRequesterAssignmentId");

-- CreateIndex
CREATE INDEX "swapRequest_resultRecipientAssignmentId_idx" ON "swapRequest"("resultRecipientAssignmentId");
