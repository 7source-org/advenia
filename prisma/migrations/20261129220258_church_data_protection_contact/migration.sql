-- AlterTable
ALTER TABLE "church" ADD COLUMN     "dataProtectionContactEmail" TEXT,
ADD COLUMN     "dataProtectionContactName" TEXT,
ADD COLUMN     "dataProtectionContactPhone" TEXT;

-- The contact is whole or absent: name and e-mail together, a phone only beside them
ALTER TABLE "church" ADD CONSTRAINT "church_dataProtectionContact_whole" CHECK (
    ("dataProtectionContactName" IS NULL) = ("dataProtectionContactEmail" IS NULL)
    AND ("dataProtectionContactPhone" IS NULL OR "dataProtectionContactName" IS NOT NULL)
);
