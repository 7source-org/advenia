-- Re-runnable after an operator installs pgvector on an existing Instance.
ALTER TABLE "assistantGuide" ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_extension WHERE extname = 'vector') THEN
        CREATE EXTENSION vector WITH SCHEMA public;
    END IF;
    ALTER TABLE "assistantGuide" ADD COLUMN IF NOT EXISTS embedding public.halfvec;
    ALTER TABLE "knowledgeChunk" ADD COLUMN IF NOT EXISTS embedding public.halfvec;
EXCEPTION WHEN insufficient_privilege OR feature_not_supported OR undefined_file OR undefined_object THEN
    RAISE WARNING 'Install pgvector with halfvec in public and rerun the assistant_vectors migration for knowledge search. %', SQLERRM;
END $$;
