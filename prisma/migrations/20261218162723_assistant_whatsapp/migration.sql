-- AlterTable
ALTER TABLE "assistantMessage" ADD COLUMN     "whatsappPending" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "assistantTask" ADD COLUMN     "whatsappConnection" TEXT,
ADD COLUMN     "whatsappPending" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "assistantInbound" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB,
    "personId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantInbound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistantThread" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "connection" TEXT NOT NULL,
    "linkId" TEXT,
    "choices" TEXT[],
    "inboundAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT,
    "offset" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistantThread_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assistantInbound_key_key" ON "assistantInbound"("key");

-- CreateIndex
CREATE INDEX "assistantInbound_createdAt_idx" ON "assistantInbound"("createdAt");

-- CreateIndex
CREATE INDEX "assistantInbound_personId_idx" ON "assistantInbound"("personId");

-- CreateIndex
CREATE INDEX "assistantThread_linkId_idx" ON "assistantThread"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "assistantThread_personId_connection_key" ON "assistantThread"("personId", "connection");
