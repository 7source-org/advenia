-- Webhook endpoints belong to a Church and receive only its events. Earlier instance-wide endpoints have no
-- Church to belong to: they are dropped with their delivery history (no production data exists).
DELETE FROM "webhookEndpoint";

-- AlterTable
ALTER TABLE "webhookEndpoint" ADD COLUMN     "churchId" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "webhookEndpoint_churchId_idx" ON "webhookEndpoint"("churchId");

-- AddForeignKey
ALTER TABLE "webhookEndpoint" ADD CONSTRAINT "webhookEndpoint_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
