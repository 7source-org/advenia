-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('draft', 'published');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('draft', 'pending');

-- AlterTable
ALTER TABLE "assignment" ADD COLUMN     "status" "AssignmentStatus" NOT NULL DEFAULT 'draft';

-- AlterTable
ALTER TABLE "schedule" ADD COLUMN     "publishedAt" TIMESTAMP(3),
ADD COLUMN     "publishedById" TEXT,
ADD COLUMN     "publishedPositions" JSONB,
ADD COLUMN     "status" "ScheduleStatus" NOT NULL DEFAULT 'draft';
