-- CreateTable
CREATE TABLE "idempotencyKey" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" INTEGER,
    "body" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idempotencyKey_createdAt_idx" ON "idempotencyKey"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "idempotencyKey_scope_key_key" ON "idempotencyKey"("scope", "key");
