-- CreateTable
CREATE TABLE "assistantUsage" (
    "id" TEXT NOT NULL,
    "churchId" TEXT,
    "channel" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "cachedTokens" INTEGER,
    "tokens" INTEGER,
    "embeddingTokens" INTEGER,
    "audioSeconds" DOUBLE PRECISION,
    "charge" DECIMAL(18,8),
    "currency" TEXT,
    "cost" DECIMAL(18,8),
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "reportingCurrency" TEXT NOT NULL,
    "rate" DECIMAL(18,8),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistantUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistantBudgetState" (
    "scope" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "alerted" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "gap" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantBudgetState_pkey" PRIMARY KEY ("scope")
);

-- CreateIndex
CREATE INDEX "assistantUsage_churchId_createdAt_idx" ON "assistantUsage"("churchId", "createdAt");

-- CreateIndex
CREATE INDEX "assistantUsage_createdAt_idx" ON "assistantUsage"("createdAt");

-- AddForeignKey
ALTER TABLE "assistantUsage" ADD CONSTRAINT "assistantUsage_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
