-- AlterTable
ALTER TABLE "link" ADD COLUMN     "deactivatedAt" TIMESTAMP(3),
ADD COLUMN     "deactivationCause" TEXT;

-- Links already inactive were deactivated by an administrator (the only way so far), at their last change at the latest
UPDATE "link" SET "deactivatedAt" = "updatedAt", "deactivationCause" = 'administrator' WHERE NOT "active";

-- The date and its cause go together, and the cause is a known one. Not tied to `active`, so the version still running
-- while this migration deploys keeps deactivating and reactivating without them
ALTER TABLE "link" ADD CONSTRAINT "link_deactivation_cause" CHECK (
    ("deactivatedAt" IS NULL) = ("deactivationCause" IS NULL)
    AND ("deactivationCause" IS NULL OR "deactivationCause" IN ('administrator', 'consentRefused', 'consentRevoked'))
);
