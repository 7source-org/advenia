-- AlterTable
ALTER TABLE "church" ADD COLUMN     "reminderDays" INTEGER[] DEFAULT ARRAY[7, 1]::INTEGER[];

-- AlterTable
ALTER TABLE "ministry" ADD COLUMN     "note" TEXT;

-- AlterTable
ALTER TABLE "person" ADD COLUMN     "receiveReminders" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "sentReminder" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sentReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sentReminder_notificationId_idx" ON "sentReminder"("notificationId");

-- CreateIndex
CREATE UNIQUE INDEX "sentReminder_personId_serviceId_key_key" ON "sentReminder"("personId", "serviceId", "key");

-- AddForeignKey
ALTER TABLE "sentReminder" ADD CONSTRAINT "sentReminder_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
