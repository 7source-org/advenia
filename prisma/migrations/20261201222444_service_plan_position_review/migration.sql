-- AlterTable
ALTER TABLE "servicePosition" ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "serviceSeriesPosition" ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false;
