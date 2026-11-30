-- CreateTable
CREATE TABLE "privacyNoticeDraft" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "texts" JSONB NOT NULL,
    "readyTextId" TEXT,
    "readyTextVersion" INTEGER,
    "retentionMonths" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "privacyNoticeDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privacyNoticeVersion" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "publishedById" TEXT,
    "summary" TEXT,
    "texts" JSONB NOT NULL,
    "retentionMonths" INTEGER,
    "fromReadyText" BOOLEAN NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "privacyNoticeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "privacyNoticeDraft_churchId_key" ON "privacyNoticeDraft"("churchId");

-- CreateIndex
CREATE UNIQUE INDEX "privacyNoticeVersion_churchId_number_key" ON "privacyNoticeVersion"("churchId", "number");

-- AddForeignKey
ALTER TABLE "privacyNoticeDraft" ADD CONSTRAINT "privacyNoticeDraft_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacyNoticeVersion" ADD CONSTRAINT "privacyNoticeVersion_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A published version never changes and is never deleted: what someone consented to must stay provable
CREATE FUNCTION "privacyNoticeVersion_immutable"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'A published Privacy notice version is immutable' USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "privacyNoticeVersion_immutable"
    BEFORE UPDATE OR DELETE ON "privacyNoticeVersion"
    FOR EACH ROW EXECUTE FUNCTION "privacyNoticeVersion_immutable"();
