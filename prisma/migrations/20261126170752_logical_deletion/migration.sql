-- DropIndex
DROP INDEX "church_slug_key";

-- AlterTable
ALTER TABLE "church" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "webhookEndpoint" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "church_slug_key" ON "church"("slug") WHERE ("deletedAt" IS NULL);
