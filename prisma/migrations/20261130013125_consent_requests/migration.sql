-- AlterTable
ALTER TABLE "church" ADD COLUMN     "requireConsent" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "link" ADD COLUMN     "consentChannel" TEXT,
ADD COLUMN     "consentDate" TIMESTAMP(3),
ADD COLUMN     "consentExpiresAt" TIMESTAMP(3),
ADD COLUMN     "consentGivenBy" TEXT,
ADD COLUMN     "consentLanguage" TEXT,
ADD COLUMN     "consentManageNonce" TEXT,
ADD COLUMN     "consentNonce" TEXT,
ADD COLUMN     "consentRecipient" TEXT,
ADD COLUMN     "consentSentAt" TIMESTAMP(3),
ADD COLUMN     "consentState" TEXT NOT NULL DEFAULT 'notRequested',
ADD COLUMN     "consentVersion" INTEGER;
