-- AlterTable
ALTER TABLE "notificationDelivery" ADD COLUMN     "recipient" TEXT NOT NULL DEFAULT 'person';

-- AlterTable
ALTER TABLE "responseLink" ADD COLUMN     "recipient" TEXT NOT NULL DEFAULT 'person';
