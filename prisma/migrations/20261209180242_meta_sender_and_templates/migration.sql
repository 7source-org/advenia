-- AlterEnum
ALTER TYPE "WhatsAppProvider" ADD VALUE 'meta';

-- CreateTable
CREATE TABLE "metaSettings" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "businessAccountId" TEXT,
    "phoneNumberId" TEXT,
    "displayPhoneNumber" TEXT,
    "accessToken" TEXT,
    "appSecret" TEXT,
    "verifyToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "metaSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "metaTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "metaName" TEXT NOT NULL,
    "metaLanguage" TEXT NOT NULL,
    "origin" TEXT,
    "metaTemplateId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "providerReason" TEXT,
    "statusEventAt" TIMESTAMP(3),
    "categoryEventAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "metaTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "metaTemplate_metaTemplateId_idx" ON "metaTemplate"("metaTemplateId");

-- CreateIndex
CREATE UNIQUE INDEX "metaTemplate_name_locale_key" ON "metaTemplate"("name", "locale");
