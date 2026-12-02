-- AlterTable
ALTER TABLE "church" ADD COLUMN     "confirmationDeadlineDays" INTEGER;

-- AlterTable
ALTER TABLE "schedule" ADD COLUMN     "confirmationDeadlineDate" TEXT;
