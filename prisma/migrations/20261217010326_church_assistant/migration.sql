-- AlterTable
ALTER TABLE "church" ADD COLUMN     "assistant" JSONB;

-- AlterTable
ALTER TABLE "link" ADD COLUMN     "assistantAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "assistantOptOut" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "assistantPreferences" TEXT;

-- CreateIndex
CREATE INDEX "link_guardianEmail_idx" ON "link"("guardianEmail");

-- Also invalidate authorization on Guardian edits by older app versions during a rolling deployment.
CREATE FUNCTION invalidate_assistant_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW."assistantAcceptedAt" := NULL;
    NEW."assistantPreferences" := NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER assistant_guardian_changed BEFORE UPDATE ON "link"
FOR EACH ROW WHEN (
    OLD."guardianName" IS DISTINCT FROM NEW."guardianName" OR
    OLD."guardianEmail" IS DISTINCT FROM NEW."guardianEmail" OR
    OLD."guardianPhone" IS DISTINCT FROM NEW."guardianPhone"
)
EXECUTE FUNCTION invalidate_assistant_acceptance();
