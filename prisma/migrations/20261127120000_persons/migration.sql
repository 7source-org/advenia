-- Persons and Links (ADR 0005): a Person beside every login, and Links re-keyed from the login to the Person.

-- CreateTable
CREATE TABLE "person" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "name" TEXT,
    "email" TEXT,
    "photoKey" TEXT,
    "language" TEXT,
    "phone" TEXT,
    "birthDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "person_pkey" PRIMARY KEY ("id"),
    -- Name, e-mail, photo and language are the Person's only while it has no login; without one, a name is required
    CONSTRAINT "person_identity_owner" CHECK (
        CASE WHEN "userId" IS NULL THEN "name" IS NOT NULL
        ELSE "name" IS NULL AND "email" IS NULL AND "photoKey" IS NULL AND "language" IS NULL END
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "person_userId_key" ON "person"("userId");

-- Every existing login gets its Person (development databases; there is no production data yet)
INSERT INTO "person" ("id", "userId", "updatedAt")
SELECT gen_random_uuid()::text, "id", CURRENT_TIMESTAMP FROM "user";

-- Re-key Links from the login to its Person
ALTER TABLE "link" ADD COLUMN "personId" TEXT;
UPDATE "link" SET "personId" = "person"."id" FROM "person" WHERE "person"."userId" = "link"."userId";
DELETE FROM "link" WHERE "personId" IS NULL;
ALTER TABLE "link" ALTER COLUMN "personId" SET NOT NULL;

-- DropIndex
DROP INDEX "link_userId_churchId_key";
ALTER TABLE "link" DROP COLUMN "userId";

-- CreateIndex
CREATE UNIQUE INDEX "link_personId_churchId_key" ON "link"("personId", "churchId");

-- AddForeignKey
ALTER TABLE "link" ADD CONSTRAINT "link_personId_fkey" FOREIGN KEY ("personId") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
