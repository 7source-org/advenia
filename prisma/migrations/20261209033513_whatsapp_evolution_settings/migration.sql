-- CreateEnum
CREATE TYPE "WhatsAppProvider" AS ENUM ('off', 'evolution');

-- AlterTable
ALTER TABLE "church" ADD COLUMN     "evolutionConnected" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsappProvider" "WhatsAppProvider" NOT NULL DEFAULT 'off';

-- CreateTable
CREATE TABLE "evolutionSettings" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "serverUrl" TEXT,
    "apiKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "evolutionSettings_pkey" PRIMARY KEY ("id")
);
