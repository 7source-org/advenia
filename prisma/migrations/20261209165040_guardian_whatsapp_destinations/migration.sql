-- AlterTable
ALTER TABLE "link" ADD COLUMN     "whatsAppToGuardian" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsAppToMinor" BOOLEAN NOT NULL DEFAULT false;
