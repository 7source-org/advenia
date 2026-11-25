-- CreateTable
CREATE TABLE "link" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "churchAdministrator" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "link_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "link_churchId_idx" ON "link"("churchId");

-- CreateIndex
CREATE UNIQUE INDEX "link_userId_churchId_key" ON "link"("userId", "churchId");

-- AddForeignKey
ALTER TABLE "link" ADD CONSTRAINT "link_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;
