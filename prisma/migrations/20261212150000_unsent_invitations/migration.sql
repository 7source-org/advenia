-- AlterTable
ALTER TABLE "church" ADD COLUMN     "importActivatedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "invitation" ALTER COLUMN "tokenHash" DROP NOT NULL,
ALTER COLUMN "sentAt" DROP NOT NULL,
ALTER COLUMN "expiresAt" DROP NOT NULL;

-- An Invitation was sent, with a link and its dates, or wasn't, with none of them. The version still running while this
-- migration deploys always writes the three
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_sent_whole" CHECK (
    ("tokenHash" IS NULL) = ("sentAt" IS NULL) AND ("sentAt" IS NULL) = ("expiresAt" IS NULL)
);
