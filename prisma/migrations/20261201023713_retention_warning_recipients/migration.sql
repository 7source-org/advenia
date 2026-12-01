-- AlterTable
ALTER TABLE "link" ADD COLUMN     "retentionWarningRecipients" TEXT[] DEFAULT ARRAY[]::TEXT[];
