-- CreateTable
CREATE TABLE "schedule" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "targetOverrides" JSONB NOT NULL DEFAULT '{}',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "schedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "schedule_serviceId_idx" ON "schedule"("serviceId");

-- CreateIndex
CREATE INDEX "schedule_ministryId_idx" ON "schedule"("ministryId");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_serviceId_ministryId_key" ON "schedule"("serviceId", "ministryId") WHERE ("deletedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule" ADD CONSTRAINT "schedule_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
