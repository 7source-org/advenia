-- AlterTable
ALTER TABLE "church" ADD COLUMN     "retentionMonths" INTEGER DEFAULT 24;

-- AlterTable
ALTER TABLE "link" ADD COLUMN     "retentionWarnedAt" TIMESTAMP(3);
