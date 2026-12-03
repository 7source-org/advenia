-- CreateTable
CREATE TABLE "responseLink" (
    "id" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "responseLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "responseLink_assignmentId_idx" ON "responseLink"("assignmentId");

-- CreateIndex
CREATE INDEX "responseLink_notificationId_idx" ON "responseLink"("notificationId");

-- CreateIndex
CREATE INDEX "responseLink_personId_idx" ON "responseLink"("personId");

-- CreateIndex
CREATE INDEX "responseLink_expiresAt_idx" ON "responseLink"("expiresAt");
