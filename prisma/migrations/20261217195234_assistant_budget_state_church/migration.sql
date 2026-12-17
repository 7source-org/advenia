-- The budget state belongs to one Church: `scope` becomes `churchId`, and goes with its Church.
DELETE FROM "assistantBudgetState" WHERE "scope" NOT IN (SELECT "id" FROM "church");
ALTER TABLE "assistantBudgetState" RENAME COLUMN "scope" TO "churchId";

-- AddForeignKey
ALTER TABLE "assistantBudgetState" ADD CONSTRAINT "assistantBudgetState_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
